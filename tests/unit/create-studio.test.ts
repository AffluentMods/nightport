import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CreateStudioService } from '../../electron/create/service';
import { Secrets, type Cipher } from '../../electron/secrets';
import { openDatabase, parseMigrations } from '../../electron/store/db';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length) {
    const dir = temps.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

const fakeCipher: Cipher = {
  available: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (buf) => buf.toString('utf8').replace(/^enc:/, ''),
};

function setupCreate(adapterCalls: string[]) {
  const root = makeTmp('bf-create-');
  const m31 = readFileSync(
    path.join(__dirname, '../../electron/store/migrations/031_artwork_vault_create.sql'),
    'utf8',
  );
  const db = openDatabase(path.join(root, 'test.db'), parseMigrations({ '031_artwork_vault_create.sql': m31 }));
  const secrets = new Secrets(path.join(root, 'keys'), fakeCipher);
  const service = new CreateStudioService(
    db,
    secrets,
    path.join(root, 'out'),
    () => 'http://127.0.0.1:8188',
    async (input) => {
      adapterCalls.push(`${input.provider}:${input.prompt}`);
      return {
        bytes: Buffer.from(`generated:${input.provider}:${input.prompt}`, 'utf8'),
        extension: input.provider === 'elevenlabs' ? '.mp3' : '.glb',
        actualUsd: input.provider === 'comfyui' ? 0 : 0.1,
        triangles: input.provider === 'elevenlabs' ? 0 : 1200,
        license: `${input.provider} Commercial`,
      };
    },
  );
  return { root, db, secrets, service };
}

describe('BYO Create Studio with spend caps and fresh approval cards', () => {
  it('requires a fresh single-use approval token before any API adapter runs and logs provenance', async () => {
    const calls: string[] = [];
    const { root, db, service } = setupCreate(calls);
    const gameRepo = makeTmp('bf-create-game-');

    service.setProviderKey('tripo3d', 'tripo-secret-123');
    expect(service.providerStatuses().find((p) => p.provider === 'tripo3d')?.configured).toBe(true);

    const job = service.requestJob({
      gameId: 'stack-market',
      provider: 'tripo3d',
      assetKind: '3d_kit',
      polyTier: 'low_poly',
      prompt: '16 stylized market crates and barrels grid',
    });

    expect(job.status).toBe('pending_approval');
    expect(job.approvalToken).toBeTruthy();
    expect(calls).toHaveLength(0);

    // Wrong token must fail and never invoke the adapter.
    await expect(service.approveAndRun(job.id, 'wrong-token', gameRepo)).rejects.toThrow(/approval token/i);
    expect(calls).toHaveLength(0);

    // Exact single-use token succeeds, writes output, and logs provenance.md.
    const completed = await service.approveAndRun(job.id, job.approvalToken!, gameRepo);
    expect(completed.status).toBe('completed');
    expect(completed.approvalToken).toBeNull();
    expect(completed.provenanceLogged).toBe(true);
    expect(completed.outputPath && existsSync(completed.outputPath)).toBe(true);
    expect(calls).toHaveLength(1);

    const prov = readFileSync(path.join(gameRepo, 'assets', 'provenance.md'), 'utf8');
    expect(prov).toContain('BYO tripo3d');
    expect(prov).toContain('1200');

    // Replaying the consumed token must fail.
    await expect(service.approveAndRun(job.id, job.approvalToken!, gameRepo)).rejects.toThrow(/not awaiting approval/i);
    expect(calls).toHaveLength(1);

    // Denying a pending job makes zero API calls.
    const job2 = service.requestJob({
      provider: 'meshy',
      assetKind: '3d_model',
      prompt: 'medieval lantern',
    });
    const denied = service.denyJob(job2.id);
    expect(denied.status).toBe('denied');
    expect(denied.approvalToken).toBeNull();
    expect(calls).toHaveLength(1);

    db.close();
    expect(root).toBeTruthy();
  });

  it('enforces hard daily and per-game USD spend caps and ElevenLabs SFX-only restriction', () => {
    const calls: string[] = [];
    const { db, service } = setupCreate(calls);

    // ElevenLabs only allows SFX.
    expect(() =>
      service.requestJob({
        provider: 'elevenlabs',
        assetKind: '3d_model',
        prompt: 'sword',
      }),
    ).toThrow(/sound effects/i);

    // Set tight daily cap ($0.10): Tripo 3d_kit ($0.12) must be hard-blocked.
    service.setSpendCap('global_daily', 0.1);
    expect(() =>
      service.requestJob({
        provider: 'tripo3d',
        assetKind: '3d_kit',
        prompt: 'rock kit',
      }),
    ).toThrow(/Daily Create Studio spend cap/i);

    // Local ComfyUI ($0) is still allowed even when USD cap is tight.
    const localJob = service.requestJob({
      provider: 'comfyui',
      assetKind: 'texture',
      prompt: 'seamless stylized cobblestone',
    });
    expect(localJob.estimatedUsd).toBe(0);

    // Per-project cap ($0.05) blocks a $0.08 Tripo model even if daily cap is raised.
    service.setSpendCap('global_daily', 10.0);
    service.setSpendCap('game:lantern-ferry', 0.05);
    expect(() =>
      service.requestJob({
        gameId: 'lantern-ferry',
        provider: 'tripo3d',
        assetKind: '3d_model',
        prompt: 'wooden ferry boat',
      }),
    ).toThrow(/Project spend cap/i);

    // sanitizeForRenderer strips approvalToken so it never reaches the renderer.
    expect(CreateStudioService.sanitizeForRenderer(localJob).approvalToken).toBeNull();

    db.close();
  });

  it('re-checks per-project cap at approval and keeps failed-after-accepted jobs in spend totals', async () => {
    const root = makeTmp('bf-create-fail-');
    const m31 = readFileSync(
      path.join(__dirname, '../../electron/store/migrations/031_artwork_vault_create.sql'),
      'utf8',
    );
    const db = openDatabase(path.join(root, 'test.db'), parseMigrations({ '031_artwork_vault_create.sql': m31 }));
    const secrets = new Secrets(path.join(root, 'keys'), fakeCipher);
    const service = new CreateStudioService(db, secrets, path.join(root, 'out'), () => 'http://127.0.0.1:8188', async () => {
      throw new Error('Upstream provider failed after accepting charge');
    });
    try {
      service.setSpendCap('global_daily', 5.0);
      service.setSpendCap('game:demo', 1.0);
      const job = service.requestJob({
        gameId: 'demo',
        provider: 'tripo3d',
        assetKind: '3d_model',
        prompt: 'stone bridge',
      });
      // Lowering per-project cap below the job cost must block approval.
      service.setSpendCap('game:demo', 0.05);
      await expect(service.approveAndRun(job.id, job.approvalToken!)).rejects.toThrow(/Project spend cap/i);

      // Restore cap, approve, and let provider fail after acceptance -> spend must still be counted.
      service.setSpendCap('game:demo', 1.0);
      await expect(service.approveAndRun(job.id, job.approvalToken!)).rejects.toThrow(/Upstream provider failed/);
      const capAfter = service.getSpendCap('global_daily');
      expect(capAfter.spentUsd).toBeGreaterThanOrEqual(0.08);
      const projAfter = service.getSpendCap('game:demo');
      expect(projAfter.spentUsd).toBeGreaterThanOrEqual(0.08);
    } finally {
      db.close();
    }
  });
});
