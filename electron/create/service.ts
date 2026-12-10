// Create Studio service: connects your own Meshy, Tripo3D, ElevenLabs, and local ComfyUI keys/endpoints.
// Security and cost invariants:
// 1. Every generation job starts in pending_approval with a main-process single-use approval token (never sent to renderer).
// 2. Hard daily and per-project USD spend caps block both requests and approvals before any network call.
// 3. API keys stay strictly inside OS-encrypted Secrets (never SQLite, logs, or renderer IPC).
// 4. Generated files log provenance automatically to <projectPath>/assets/provenance.md.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { appendProvenanceRow } from '../assets/vault';
import type { Secrets } from '../secrets';
import { UserError } from '../store/repo';
import type {
  CreateAssetKind,
  CreateJobRecord,
  CreateJobStatus,
  CreateProvider,
  CreateProviderStatus,
  CreateSpendCap,
  ProviderGenerationResult,
  RequestCreateJobInput,
} from './types';

interface JobRow {
  id: string;
  game_id: string | null;
  provider: string;
  asset_kind: string;
  prompt: string;
  poly_tier: string;
  estimated_usd: number;
  actual_usd: number;
  status: string;
  approval_token: string | null;
  output_path: string | null;
  provenance_logged: number;
  error: string | null;
  created_at: number;
  updated_at: number;
}

export type CreateAdapterFn = (input: {
  provider: CreateProvider;
  assetKind: CreateAssetKind;
  prompt: string;
  polyTier: string;
  apiKey: string | null;
  comfyUrl: string;
}) => Promise<ProviderGenerationResult>;

const DEFAULT_DAILY_CAP_USD = 5.0;

/** Conservative per-job USD estimates used for approval cards and spend-cap reservations. */
export function estimateJobUsd(provider: CreateProvider, kind: CreateAssetKind): number {
  if (provider === 'comfyui') return 0;
  if (provider === 'elevenlabs') return 0.03;
  if (provider === 'tripo3d') return kind === '3d_kit' ? 0.12 : 0.08;
  return kind === '3d_kit' ? 0.16 : 0.12; // meshy
}

const LICENSE_NOTES: Record<CreateProvider, string> = {
  meshy: 'Paid Meshy plan outputs belong to you and may be used commercially (original prompts only).',
  tripo3d: 'Paid Tripo3D plan outputs belong to you commercially (do not redistribute Community Gallery models).',
  elevenlabs:
    'BYO project audio only. ElevenLabs Exhibit 4 prohibits bundling generated audio inside standalone sound packs.',
  comfyui: 'Local generation ($0 API cost). Verify your local checkpoint license before commercial distribution.',
};

function toJobRecord(row: JobRow): CreateJobRecord {
  return {
    id: row.id,
    gameId: row.game_id,
    provider: row.provider as CreateProvider,
    assetKind: row.asset_kind as CreateAssetKind,
    prompt: row.prompt,
    polyTier: row.poly_tier as CreateJobRecord['polyTier'],
    estimatedUsd: row.estimated_usd,
    actualUsd: row.actual_usd,
    status: row.status as CreateJobStatus,
    approvalToken: row.approval_token,
    outputPath: row.output_path,
    provenanceLogged: row.provenance_logged === 1,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function tokensMatch(a: string | null, b: string): boolean {
  if (!a || !b) return false;
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** Default live HTTP adapter for BYO provider APIs. */
async function defaultProviderAdapter(input: {
  provider: CreateProvider;
  assetKind: CreateAssetKind;
  prompt: string;
  polyTier: string;
  apiKey: string | null;
  comfyUrl: string;
}): Promise<ProviderGenerationResult> {
  if (input.provider === 'elevenlabs') {
    if (!input.apiKey) throw new UserError('ElevenLabs API key is not configured.');
    const res = await fetch('https://api.elevenlabs.io/v1/sound-generation', {
      method: 'POST',
      headers: {
        'xi-api-key': input.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: input.prompt, duration_seconds: 3.0 }),
    });
    if (!res.ok) throw new Error(`ElevenLabs returned HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    return {
      bytes,
      extension: '.mp3',
      actualUsd: estimateJobUsd('elevenlabs', input.assetKind),
      license: 'ElevenLabs BYO (project-only, not for sound pack resale)',
    };
  }

  if (input.provider === 'tripo3d') {
    if (!input.apiKey) throw new UserError('Tripo3D API key is not configured.');
    const res = await fetch('https://api.tripo3d.ai/v2/openapi/task', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'text_to_model',
        prompt: input.prompt,
      }),
    });
    if (!res.ok) throw new Error(`Tripo3D returned HTTP ${res.status}`);
    const data = (await res.json()) as { data?: { task_id?: string } };
    const receipt = JSON.stringify({ provider: 'tripo3d', taskId: data.data?.task_id ?? null, prompt: input.prompt }, null, 2);
    return {
      bytes: Buffer.from(receipt, 'utf8'),
      extension: '.tripo-task.json',
      actualUsd: estimateJobUsd('tripo3d', input.assetKind),
      license: 'Tripo3D Paid Commercial',
    };
  }

  if (input.provider === 'meshy') {
    if (!input.apiKey) throw new UserError('Meshy API key is not configured.');
    const res = await fetch('https://api.meshy.ai/openapi/v2/text-to-3d', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'preview',
        prompt: input.prompt,
        art_style: input.polyTier === 'low_poly' ? 'sculpture' : 'realistic',
      }),
    });
    if (!res.ok) throw new Error(`Meshy returned HTTP ${res.status}`);
    const data = (await res.json()) as { result?: string };
    const receipt = JSON.stringify({ provider: 'meshy', taskId: data.result ?? null, prompt: input.prompt }, null, 2);
    return {
      bytes: Buffer.from(receipt, 'utf8'),
      extension: '.meshy-task.json',
      actualUsd: estimateJobUsd('meshy', input.assetKind),
      license: 'Meshy Paid Commercial',
    };
  }

  // ComfyUI local endpoint check
  const health = await fetch(`${input.comfyUrl.replace(/\/$/, '')}/system_stats`);
  if (!health.ok) throw new Error(`Local ComfyUI at ${input.comfyUrl} returned HTTP ${health.status}`);
  const receipt = JSON.stringify({ provider: 'comfyui', endpoint: input.comfyUrl, prompt: input.prompt }, null, 2);
  return {
    bytes: Buffer.from(receipt, 'utf8'),
    extension: '.comfy-job.json',
    actualUsd: 0,
    license: 'Local ComfyUI Checkpoint',
  };
}

export class CreateStudioService {
  private readonly adapter: CreateAdapterFn;

  constructor(
    private readonly db: DatabaseSync,
    private readonly secrets: Secrets,
    private readonly defaultOutDir: string,
    private readonly getComfyUrl: () => string,
    adapter?: CreateAdapterFn,
  ) {
    this.adapter = adapter ?? defaultProviderAdapter;
  }

  providerStatuses(): CreateProviderStatus[] {
    const comfyUrl = this.getComfyUrl().trim();
    return [
      {
        provider: 'tripo3d',
        label: 'Tripo3D (your API key)',
        configured: this.secrets.has('tripo3d'),
        localFree: false,
        licenseNote: LICENSE_NOTES.tripo3d,
      },
      {
        provider: 'meshy',
        label: 'Meshy (your API key)',
        configured: this.secrets.has('meshy'),
        localFree: false,
        licenseNote: LICENSE_NOTES.meshy,
      },
      {
        provider: 'elevenlabs',
        label: 'ElevenLabs sound effects (your API key)',
        configured: this.secrets.has('elevenlabs'),
        localFree: false,
        licenseNote: LICENSE_NOTES.elevenlabs,
      },
      {
        provider: 'comfyui',
        label: 'Local ComfyUI',
        configured: Boolean(comfyUrl),
        localFree: true,
        endpointUrl: comfyUrl || 'http://127.0.0.1:8188',
        licenseNote: LICENSE_NOTES.comfyui,
      },
    ];
  }

  setProviderKey(provider: 'meshy' | 'tripo3d' | 'elevenlabs', apiKey: string | null): void {
    this.secrets.set(provider, apiKey && apiKey.trim() ? apiKey.trim() : null);
  }

  setSpendCap(scope: string, maxUsd: number): CreateSpendCap {
    if (!Number.isFinite(maxUsd) || maxUsd < 0 || maxUsd > 10_000) {
      throw new UserError('Spend cap must be between $0 and $10,000.');
    }
    const cleanScope = scope === 'global_daily' ? 'global_daily' : scope.startsWith('game:') ? scope : `game:${scope}`;
    this.db
      .prepare(
        `INSERT INTO create_spend_caps (scope, max_usd, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(scope) DO UPDATE SET max_usd = excluded.max_usd, updated_at = excluded.updated_at`,
      )
      .run(cleanScope, Number(maxUsd.toFixed(2)), Date.now());
    return this.getSpendCap(cleanScope);
  }

  getSpendCap(scope: string, now = Date.now()): CreateSpendCap {
    const cleanScope = scope === 'global_daily' ? 'global_daily' : scope.startsWith('game:') ? scope : `game:${scope}`;
    const capRow = this.db.prepare('SELECT max_usd FROM create_spend_caps WHERE scope = ?').get(cleanScope) as
      | { max_usd: number }
      | undefined;
    const maxUsd = capRow ? capRow.max_usd : cleanScope === 'global_daily' ? DEFAULT_DAILY_CAP_USD : 25.0;

    let spentRow: { spent: number; pending: number };
    if (cleanScope === 'global_daily') {
      const startOfDay = new Date(now);
      startOfDay.setHours(0, 0, 0, 0);
      spentRow = this.db
        .prepare(
          `SELECT
            COALESCE(SUM(CASE WHEN status IN ('completed','running','approved') OR (status = 'failed' AND approval_token IS NULL) THEN CASE WHEN actual_usd > 0 THEN actual_usd ELSE estimated_usd END ELSE 0 END), 0) AS spent,
            COALESCE(SUM(CASE WHEN status = 'pending_approval' THEN estimated_usd ELSE 0 END), 0) AS pending
           FROM create_jobs WHERE created_at >= ?`,
        )
        .get(startOfDay.getTime()) as unknown as { spent: number; pending: number };
    } else {
      const gameId = cleanScope.slice('game:'.length);
      spentRow = this.db
        .prepare(
          `SELECT
            COALESCE(SUM(CASE WHEN status IN ('completed','running','approved') OR (status = 'failed' AND approval_token IS NULL) THEN CASE WHEN actual_usd > 0 THEN actual_usd ELSE estimated_usd END ELSE 0 END), 0) AS spent,
            COALESCE(SUM(CASE WHEN status = 'pending_approval' THEN estimated_usd ELSE 0 END), 0) AS pending
           FROM create_jobs WHERE game_id = ?`,
        )
        .get(gameId) as unknown as { spent: number; pending: number };
    }

    const spentUsd = Number(spentRow.spent.toFixed(4));
    const pendingUsd = Number(spentRow.pending.toFixed(4));
    const remainingUsd = Number(Math.max(0, maxUsd - spentUsd - pendingUsd).toFixed(4));
    return { scope: cleanScope, maxUsd, spentUsd, pendingUsd, remainingUsd };
  }

  private assertWithinCaps(gameId: string | null, additionalUsd: number, now = Date.now()): void {
    if (additionalUsd <= 0) return;
    const daily = this.getSpendCap('global_daily', now);
    if (daily.spentUsd + daily.pendingUsd + additionalUsd > daily.maxUsd + 1e-6) {
      throw new UserError(
        `Daily Create Studio spend cap ($${daily.maxUsd.toFixed(2)}) would be exceeded (used $${(daily.spentUsd + daily.pendingUsd).toFixed(2)}, requested $${additionalUsd.toFixed(2)}).`,
      );
    }
    if (gameId) {
      const gameCap = this.getSpendCap(`game:${gameId}`, now);
      if (gameCap.spentUsd + gameCap.pendingUsd + additionalUsd > gameCap.maxUsd + 1e-6) {
        throw new UserError(
          `Project spend cap ($${gameCap.maxUsd.toFixed(2)}) for ${gameId} would be exceeded.`,
        );
      }
    }
  }

  /**
   * Queues a generation request as pending_approval with a fresh one-time approval token.
   * Never calls the external API until approveAndRun is explicitly invoked with that token.
   */
  requestJob(input: RequestCreateJobInput): CreateJobRecord {
    const prompt = input.prompt.trim();
    if (!prompt) throw new UserError('Prompt cannot be empty.');
    if (input.provider === 'elevenlabs' && input.assetKind !== 'sfx') {
      throw new UserError('ElevenLabs only supports sound effects (sfx) generation.');
    }

    const estimatedUsd = estimateJobUsd(input.provider, input.assetKind);
    this.assertWithinCaps(input.gameId ?? null, estimatedUsd);

    const id = randomUUID();
    const token = randomBytes(24).toString('hex');
    const now = Date.now();
    const polyTier = input.polyTier ?? 'low_poly';

    this.db
      .prepare(
        `INSERT INTO create_jobs (
          id, game_id, provider, asset_kind, prompt, poly_tier, estimated_usd, actual_usd,
          status, approval_token, output_path, provenance_logged, error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'pending_approval', ?, NULL, 0, NULL, ?, ?)`,
      )
      .run(id, input.gameId ?? null, input.provider, input.assetKind, prompt, polyTier, estimatedUsd, token, now, now);

    return this.getJob(id)!;
  }

  listJobs(limit = 50): CreateJobRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM create_jobs ORDER BY created_at DESC LIMIT ?')
      .all(Math.min(Math.max(limit, 1), 200)) as unknown as JobRow[];
    return rows.map(toJobRecord);
  }

  getJob(jobId: string): CreateJobRecord | null {
    const row = this.db.prepare('SELECT * FROM create_jobs WHERE id = ?').get(jobId) as unknown as JobRow | undefined;
    return row ? toJobRecord(row) : null;
  }

  denyJob(jobId: string): CreateJobRecord {
    const job = this.getJob(jobId);
    if (!job) throw new UserError(`Create job not found: ${jobId}`);
    if (job.status !== 'pending_approval') {
      throw new UserError(`Only pending jobs can be denied (current status: ${job.status}).`);
    }
    this.db
      .prepare(`UPDATE create_jobs SET status = 'denied', approval_token = NULL, updated_at = ? WHERE id = ?`)
      .run(Date.now(), jobId);
    return this.getJob(jobId)!;
  }

  /** Strips the main-process-only approvalToken before sending a job record over IPC to the renderer. */
  static sanitizeForRenderer(job: CreateJobRecord): CreateJobRecord {
    return { ...job, approvalToken: null };
  }

  /** Approves a pending job using its single-use token, runs the provider adapter, saves output, and logs provenance. */
  async approveAndRun(jobId: string, approvalToken: string, gameRepoPath?: string | null): Promise<CreateJobRecord> {
    const job = this.getJob(jobId);
    if (!job) throw new UserError(`Create job not found: ${jobId}`);
    if (job.status !== 'pending_approval') {
      throw new UserError(`Job ${jobId} is not awaiting approval (status: ${job.status}).`);
    }
    if (!tokensMatch(job.approvalToken, approvalToken)) {
      throw new UserError('Fresh approval token is invalid or already consumed.');
    }

    // Re-check both daily and per-project spend caps right before execution (excluding this job's own reservation).
    const daily = this.getSpendCap('global_daily');
    const dailyWithoutSelf = Math.max(0, daily.spentUsd + daily.pendingUsd - job.estimatedUsd);
    if (job.estimatedUsd > 0 && dailyWithoutSelf + job.estimatedUsd > daily.maxUsd + 1e-6) {
      throw new UserError(`Daily spend cap ($${daily.maxUsd.toFixed(2)}) reached before execution.`);
    }
    if (job.gameId && job.estimatedUsd > 0) {
      const projectCap = this.getSpendCap(`game:${job.gameId}`);
      const projectWithoutSelf = Math.max(0, projectCap.spentUsd + projectCap.pendingUsd - job.estimatedUsd);
      if (projectWithoutSelf + job.estimatedUsd > projectCap.maxUsd + 1e-6) {
        throw new UserError(
          `Project spend cap ($${projectCap.maxUsd.toFixed(2)}) for ${job.gameId} reached before execution.`,
        );
      }
    }

    // Consume single-use token atomically before hitting any network endpoint.
    this.db
      .prepare(`UPDATE create_jobs SET status = 'running', approval_token = NULL, updated_at = ? WHERE id = ?`)
      .run(Date.now(), jobId);

    const apiKey =
      job.provider === 'comfyui' ? null : this.secrets.get(job.provider as 'meshy' | 'tripo3d' | 'elevenlabs');

    try {
      const result = await this.adapter({
        provider: job.provider,
        assetKind: job.assetKind,
        prompt: job.prompt,
        polyTier: job.polyTier,
        apiKey,
        comfyUrl: this.getComfyUrl() || 'http://127.0.0.1:8188',
      });

      const targetBase =
        gameRepoPath && existsSync(path.resolve(gameRepoPath))
          ? path.join(path.resolve(gameRepoPath), 'assets', 'generated')
          : path.join(path.resolve(this.defaultOutDir), 'generated');
      mkdirSync(targetBase, { recursive: true });

      const slug = job.prompt
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'asset';
      const fileName = `${job.provider}_${slug}_${job.id.slice(0, 8)}${result.extension}`;
      const outputPath = path.join(targetBase, fileName);
      writeFileSync(outputPath, result.bytes);

      let provenanceLogged = 0;
      if (gameRepoPath && existsSync(path.resolve(gameRepoPath))) {
        const sha = createHash('sha256').update(result.bytes).digest('hex');
        const relDest = path.relative(path.resolve(gameRepoPath), outputPath).replace(/\\/g, '/');
        appendProvenanceRow({
          gameRepoPath,
          assetName: job.prompt.slice(0, 64),
          sourceLabel: `BYO ${job.provider} (${job.assetKind})`,
          license: result.license,
          attribution: 'Generated by owner account',
          triangles: result.triangles ?? 0,
          sha256: sha,
          destRelPath: relDest,
        });
        provenanceLogged = 1;
      }

      this.db
        .prepare(
          `UPDATE create_jobs
           SET status = 'completed', actual_usd = ?, output_path = ?, provenance_logged = ?, error = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(result.actualUsd, outputPath, provenanceLogged, Date.now(), jobId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.db
        .prepare(
          `UPDATE create_jobs SET status = 'failed', actual_usd = CASE WHEN actual_usd > 0 THEN actual_usd ELSE estimated_usd END, error = ?, updated_at = ? WHERE id = ?`,
        )
        .run(msg, Date.now(), jobId);
      throw err;
    }

    return this.getJob(jobId)!;
  }
}
