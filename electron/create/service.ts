// Create: makes 3D models (Tripo3D, Meshy) and sound effects (ElevenLabs) with my own API keys.
// Security and cost invariants:
// 1. Every job starts in pending_approval with a main-process single-use approval token (never sent to renderer).
// 2. Hard daily and per-project USD spend caps block both requests and approvals before any network call.
// 3. API keys stay strictly inside OS-encrypted Secrets (never SQLite, logs, or renderer IPC).
// 4. Generated files log provenance automatically to <projectPath>/assets/provenance.md.
// 5. A job that was started is never started twice: its id at the provider is saved the moment it is
//    known, and after a restart the app only goes on waiting for it.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { appendProvenanceRow } from '../assets/vault';
import type { Secrets } from '../secrets';
import { UserError } from '../store/repo';
import {
  ESTIMATE_USD,
  GenerationError,
  PROMPT_MAX,
  PROVIDER_NAMES,
  liveAdapter,
  type CreateAdapterFn,
} from './providers';
import {
  CREATE_PROVIDERS,
  type CreateAssetKind,
  type CreateJobRecord,
  type CreateJobStatus,
  type CreateProvider,
  type CreateProviderStatus,
  type CreateSpendCap,
  type PictureMaker,
  type ProviderGenerationResult,
  type RequestCreateJobInput,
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
  remote_task_id: string | null;
  created_at: number;
  updated_at: number;
}

const DEFAULT_DAILY_CAP_USD = 5.0;

/** What counts as spent: jobs that ran or may have been charged. A job that was turned down has cost 0 (see fail). */
const SPENT = `CASE WHEN status IN ('completed','running','approved','failed') AND approval_token IS NULL
  THEN CASE WHEN actual_usd > 0 THEN actual_usd ELSE estimated_usd END ELSE 0 END`;
const PENDING = `CASE WHEN status = 'pending_approval' THEN estimated_usd ELSE 0 END`;

const LICENSE_NOTES: Record<CreateProvider, string> = {
  meshy: 'Paid Meshy plan outputs belong to you and may be used commercially (original prompts only).',
  tripo3d: 'Paid Tripo3D plan outputs belong to you commercially (do not redistribute Community Gallery models).',
  elevenlabs:
    'BYO project audio only. ElevenLabs Exhibit 4 prohibits bundling generated audio inside standalone sound packs.',
};

const PICTURE_EXT: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

const nameOf = (by: CreateJobRecord['provider']): string =>
  by === 'gemini' ? 'Gemini' : by === 'local' ? 'ComfyUI' : (PROVIDER_NAMES[by] ?? by);

function toJobRecord(row: JobRow): CreateJobRecord {
  return {
    id: row.id,
    gameId: row.game_id,
    provider: row.provider as CreateJobRecord['provider'],
    assetKind: row.asset_kind as CreateJobRecord['assetKind'],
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

export class CreateStudioService {
  /** Jobs being worked on now, by id: each ends when its row says how it went. */
  private readonly working = new Map<string, Promise<void>>();

  constructor(
    private readonly db: DatabaseSync,
    private readonly secrets: Secrets,
    private readonly defaultOutDir: string,
    private readonly adapter: CreateAdapterFn = liveAdapter(),
  ) {}

  providerStatuses(): CreateProviderStatus[] {
    const labels: Record<CreateProvider, string> = {
      tripo3d: 'Tripo3D (your API key)',
      meshy: 'Meshy (your API key)',
      elevenlabs: 'ElevenLabs sound effects (your API key)',
    };
    return CREATE_PROVIDERS.map((provider) => ({
      provider,
      label: labels[provider],
      configured: this.secrets.has(provider),
      licenseNote: LICENSE_NOTES[provider],
      estimateUsd: ESTIMATE_USD[provider],
    }));
  }

  setProviderKey(provider: CreateProvider, apiKey: string | null): void {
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

    // The day's spend goes by when a job last moved, not when it was asked for: one queued yesterday
    // and approved today is today's money. What waits for a yes counts whatever day it is from.
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    const spentRow = (cleanScope === 'global_daily'
      ? this.db
          .prepare(
            `SELECT COALESCE(SUM(CASE WHEN updated_at >= ? THEN ${SPENT} ELSE 0 END), 0) AS spent,
                      COALESCE(SUM(${PENDING}), 0) AS pending FROM create_jobs`,
          )
          .get(day.getTime())
      : this.db
          .prepare(
            `SELECT COALESCE(SUM(${SPENT}), 0) AS spent, COALESCE(SUM(${PENDING}), 0) AS pending
               FROM create_jobs WHERE game_id = ?`,
          )
          .get(cleanScope.slice('game:'.length))) as unknown as { spent: number; pending: number };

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
        `The daily cap ($${daily.maxUsd.toFixed(2)}) would be passed: $${daily.spentUsd.toFixed(2)} spent, $${daily.pendingUsd.toFixed(2)} waiting for your yes, and this is about $${additionalUsd.toFixed(2)}.`,
      );
    }
    if (gameId) {
      const gameCap = this.getSpendCap(`game:${gameId}`, now);
      if (gameCap.spentUsd + gameCap.pendingUsd + additionalUsd > gameCap.maxUsd + 1e-6) {
        throw new UserError(
          `This project's cap ($${gameCap.maxUsd.toFixed(2)}) would be passed: $${gameCap.spentUsd.toFixed(2)} spent and $${gameCap.pendingUsd.toFixed(2)} waiting for your yes.`,
        );
      }
    }
  }

  /**
   * Queues a generation request as pending_approval with a fresh one-time approval token.
   * Never calls the external API until approve is explicitly invoked with that token.
   */
  requestJob(input: RequestCreateJobInput): CreateJobRecord {
    const prompt = input.prompt.trim();
    if (!prompt) throw new UserError('Prompt cannot be empty.');
    if ((input.provider === 'elevenlabs') !== (input.assetKind === 'sfx')) {
      throw new UserError(
        input.provider === 'elevenlabs'
          ? 'ElevenLabs only makes sound effects here.'
          : `${PROVIDER_NAMES[input.provider]} only makes 3D models.`,
      );
    }
    const max = PROMPT_MAX[input.provider];
    if (prompt.length > max)
      throw new UserError(
        `${PROVIDER_NAMES[input.provider]} takes up to ${max} characters; this description has ${prompt.length}.`,
      );
    if (!this.secrets.has(input.provider))
      throw new UserError(
        `Add your ${PROVIDER_NAMES[input.provider]} API key first, with its button at the top of Create.`,
      );

    const estimatedUsd = ESTIMATE_USD[input.provider];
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

  /** The newest jobs; the ones waiting or running always come along, however old. */
  listJobs(limit = 50): CreateJobRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM create_jobs ORDER BY (status IN ('pending_approval', 'running')) DESC, created_at DESC LIMIT ?`,
      )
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

  /**
   * Approves a pending job with its single-use token and starts it. Answers as soon as the provider has
   * taken it (a model takes minutes; the row says when it is done), or with the error if it never did.
   */
  async approve(jobId: string, approvalToken: string, gameRepoPath?: string | null): Promise<CreateJobRecord> {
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

    let taken: () => void = () => undefined;
    const accepted = new Promise<void>((resolve) => {
      taken = resolve;
    });
    await Promise.race([accepted, this.work(job, null, gameRepoPath ?? null, taken)]);

    const now = this.getJob(jobId)!;
    if (now.status === 'failed') throw new UserError(now.error ?? 'The job failed.');
    return now;
  }

  /**
   * After a start: goes on waiting for the jobs that were running when the app closed. One the provider
   * never confirmed isn't sent again: it may have been charged, so it ends and says so.
   */
  resumeRunning(repoPathOf: (gameId: string | null) => string | null): void {
    const rows = this.db.prepare("SELECT * FROM create_jobs WHERE status = 'running'").all() as unknown as JobRow[];
    for (const row of rows) {
      if (this.working.has(row.id)) continue;
      const job = toJobRecord(row);
      const name = nameOf(job.provider);
      if (row.remote_task_id) void this.work(job, row.remote_task_id, repoPathOf(job.gameId), () => undefined);
      else
        this.fail(
          job.id,
          new Error(
            `Nightport closed before ${name} confirmed this. Check your ${name} account before you run it again.`,
          ),
        );
    }
  }

  /** Waits for every job being worked on now. */
  async settled(): Promise<void> {
    await Promise.all(this.working.values());
  }

  /**
   * Starts a picture for a project at once: its price was on the button, and there is nothing to wait for a yes on.
   * It counts for the same caps, is saved and written down like the rest, and ends in its row.
   */
  makePicture(o: {
    projectId: number;
    prompt: string;
    maker: PictureMaker;
    estimatedUsd: number;
    repo: string;
    make(): Promise<{ bytes: Buffer; mime: string; model: string; costUsd: number }>;
  }): CreateJobRecord {
    const gameId = String(o.projectId);
    this.assertWithinCaps(gameId, o.estimatedUsd);
    const id = randomUUID();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO create_jobs (
          id, game_id, provider, asset_kind, prompt, poly_tier, estimated_usd, actual_usd,
          status, approval_token, output_path, provenance_logged, error, created_at, updated_at
        ) VALUES (?, ?, ?, 'picture', ?, 'low_poly', ?, 0, 'running', NULL, NULL, 0, NULL, ?, ?)`,
      )
      .run(id, gameId, o.maker, o.prompt.trim(), o.estimatedUsd, now, now);
    const job = this.getJob(id)!;
    const run = (async () => {
      try {
        const made = await o.make();
        this.save(
          job,
          {
            bytes: made.bytes,
            extension: PICTURE_EXT[made.mime] ?? '.png',
            actualUsd: made.costUsd,
            license:
              o.maker === 'gemini'
                ? "Google's Gemini API terms"
                : 'Made on this computer: see the licence of its model',
          },
          o.repo,
        );
      } catch (err) {
        this.fail(id, err);
      }
    })().finally(() => this.working.delete(id));
    this.working.set(id, run);
    return job;
  }

  /** Runs one job to its end, once: how it went is in its row, so this never throws. */
  private work(job: CreateJobRecord, taskId: string | null, repo: string | null, taken: () => void): Promise<void> {
    const run = (async () => {
      try {
        const result = await this.adapter({
          // Only what requestJob made comes here: never a picture.
          provider: job.provider as CreateProvider,
          assetKind: job.assetKind as CreateAssetKind,
          prompt: job.prompt,
          polyTier: job.polyTier,
          apiKey: this.secrets.get(job.provider as CreateProvider),
          taskId,
          onTask: (id) => {
            this.db.prepare('UPDATE create_jobs SET remote_task_id = ? WHERE id = ?').run(id, job.id);
            taken();
          },
        });
        this.save(job, result, repo);
      } catch (err) {
        this.fail(job.id, err);
      }
    })().finally(() => this.working.delete(job.id));
    this.working.set(job.id, run);
    return run;
  }

  /** What the provider said it cost, else the estimate: a job that may have been charged counts. */
  private fail(jobId: string, err: unknown): void {
    const charged = err instanceof UserError ? 0 : err instanceof GenerationError ? err.chargedUsd : null;
    this.db
      .prepare(
        `UPDATE create_jobs SET status = 'failed', error = ?, updated_at = ?,
           actual_usd = COALESCE(?, estimated_usd), estimated_usd = COALESCE(?, estimated_usd) WHERE id = ?`,
      )
      .run(err instanceof Error ? err.message : String(err), Date.now(), charged, charged, jobId);
  }

  private save(job: CreateJobRecord, result: ProviderGenerationResult, gameRepoPath: string | null): void {
    const repo = gameRepoPath && existsSync(path.resolve(gameRepoPath)) ? path.resolve(gameRepoPath) : null;
    const targetBase = repo
      ? path.join(repo, 'assets', 'generated')
      : path.join(path.resolve(this.defaultOutDir), 'generated');
    let outputPath: string;
    let provenanceLogged = 0;
    try {
      mkdirSync(targetBase, { recursive: true });
      const slug =
        job.prompt
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .slice(0, 40)
          .replace(/^-|-$/g, '') || 'asset';
      outputPath = path.join(targetBase, `${job.provider}_${slug}_${job.id.slice(0, 8)}${result.extension}`);
      writeFileSync(outputPath, result.bytes);
      if (repo) {
        appendProvenanceRow({
          gameRepoPath: repo,
          assetName: job.prompt.slice(0, 64),
          sourceLabel:
            job.assetKind === 'picture'
              ? `Made with ${nameOf(job.provider)}`
              : `BYO ${job.provider} (${job.assetKind})`,
          license: result.license,
          attribution: 'Generated by owner account',
          triangles: result.triangles ?? 0,
          sha256: createHash('sha256').update(result.bytes).digest('hex'),
          destRelPath: path.relative(repo, outputPath).replace(/\\/g, '/'),
        });
        provenanceLogged = 1;
      }
    } catch (e) {
      throw new GenerationError(
        `It was made, but couldn't be saved to ${targetBase}: ${e instanceof Error ? e.message : String(e)}`,
        result.actualUsd,
      );
    }
    this.db
      .prepare(
        `UPDATE create_jobs
         SET status = 'completed', actual_usd = ?, output_path = ?, provenance_logged = ?, error = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(result.actualUsd, outputPath, provenanceLogged, Date.now(), job.id);
  }
}
