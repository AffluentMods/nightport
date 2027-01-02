import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GenerationError,
  glbTriangles,
  liveAdapter,
  type CreateAdapterFn,
  type GenerationInput,
} from '../../electron/create/providers';
import { CreateStudioService } from '../../electron/create/service';
import { Secrets, type Cipher } from '../../electron/secrets';
import { openDatabase, parseMigrations } from '../../electron/store/db';
import { UserError } from '../../electron/store/repo';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

const fakeCipher: Cipher = {
  available: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (buf) => buf.toString('utf8').replace(/^enc:/, ''),
};

const migration = (name: string) => readFileSync(path.join(__dirname, '../../electron/store/migrations', name), 'utf8');

/** A .glb with one mesh of this many triangles, as far as its own description goes. */
function glb(triangles: number): Buffer {
  const json = Buffer.from(
    JSON.stringify({
      accessors: [{ count: triangles * 3 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 0 }] }],
    }),
  );
  const head = Buffer.alloc(20);
  head.write('glTF', 0, 'latin1');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + json.length, 8);
  head.writeUInt32LE(json.length, 12);
  head.write('JSON', 16, 'latin1');
  return Buffer.concat([head, json]);
}

function setup(adapter: CreateAdapterFn, root = makeTmp('np-create-')) {
  const db = openDatabase(
    path.join(root, 'test.db'),
    parseMigrations({
      '031_artwork_vault_create.sql': migration('031_artwork_vault_create.sql'),
      '041_create_remote_task.sql': migration('041_create_remote_task.sql'),
    }),
  );
  const secrets = new Secrets(path.join(root, 'keys'), fakeCipher);
  const service = new CreateStudioService(db, secrets, path.join(root, 'out'), adapter);
  for (const p of ['tripo3d', 'meshy', 'elevenlabs'] as const) service.setProviderKey(p, `${p}-test-key`);
  return { root, db, service };
}

const made = (calls: string[]): CreateAdapterFn => {
  return async (input) => {
    calls.push(`${input.provider}:${input.prompt}`);
    return { bytes: glb(1200), extension: '.glb', actualUsd: 0.4, triangles: 1200, license: 'Test' };
  };
};
const model = { provider: 'tripo3d', assetKind: '3d_model', prompt: 'a market crate' } as const;

describe('Create: spend caps and a fresh yes for every job', () => {
  it('runs nothing without the single-use token, then saves the file and logs where it came from', async () => {
    const calls: string[] = [];
    const { db, service } = setup(made(calls));
    const repo = makeTmp('np-create-game-');
    const job = service.requestJob({ ...model, gameId: 'stack-market' });
    expect(job).toMatchObject({ status: 'pending_approval', estimatedUsd: 0.4 });
    expect(CreateStudioService.sanitizeForRenderer(job).approvalToken).toBeNull();

    await expect(service.approve(job.id, 'wrong-token', repo)).rejects.toThrow(/approval token/i);
    expect(calls).toHaveLength(0);

    const done = await service.approve(job.id, job.approvalToken!, repo);
    expect(done).toMatchObject({ status: 'completed', approvalToken: null, provenanceLogged: true, actualUsd: 0.4 });
    expect(done.outputPath && existsSync(done.outputPath)).toBe(true);
    const provenance = readFileSync(path.join(repo, 'assets', 'provenance.md'), 'utf8');
    expect(provenance).toContain('BYO tripo3d');
    expect(provenance).toContain('1200');
    await expect(service.approve(job.id, job.approvalToken!, repo)).rejects.toThrow(/not awaiting approval/i);

    const second = service.requestJob({ ...model, provider: 'meshy' });
    expect(service.denyJob(second.id)).toMatchObject({ status: 'denied', approvalToken: null });
    expect(calls).toHaveLength(1);
    db.close();
  });

  it('refuses what a provider does not make, a description too long for it, a missing key, and a passed cap', () => {
    const { db, service } = setup(made([]));
    expect(() => service.requestJob({ ...model, provider: 'elevenlabs' })).toThrow(/sound effects/i);
    expect(() => service.requestJob({ ...model, assetKind: 'sfx' })).toThrow(/only makes 3D models/i);
    expect(() => service.requestJob({ ...model, provider: 'meshy', prompt: 'x'.repeat(801) })).toThrow(
      /800 characters/,
    );
    service.setProviderKey('meshy', null);
    expect(() => service.requestJob({ ...model, provider: 'meshy' })).toThrow(/Add your Meshy API key/);

    service.setSpendCap('global_daily', 0.3);
    expect(() => service.requestJob(model)).toThrow(/daily cap/i);
    service.setSpendCap('global_daily', 10);
    service.setSpendCap('game:lantern-ferry', 0.05);
    expect(() => service.requestJob({ ...model, gameId: 'lantern-ferry' })).toThrow(/project's cap/i);
    db.close();
  });

  it("checks the project's cap again at the yes, and counts a job that failed after it may have been charged", async () => {
    const { db, service } = setup(async () => {
      throw new Error('Upstream failed after accepting');
    });
    service.setSpendCap('game:demo', 1);
    const job = service.requestJob({ ...model, gameId: 'demo' });
    service.setSpendCap('game:demo', 0.05);
    await expect(service.approve(job.id, job.approvalToken!)).rejects.toThrow(/Project spend cap/i);
    service.setSpendCap('game:demo', 1);
    await expect(service.approve(job.id, job.approvalToken!)).rejects.toThrow(/Upstream failed/);
    expect(service.getSpendCap('global_daily').spentUsd).toBe(0.4);
    expect(service.getSpendCap('game:demo').spentUsd).toBe(0.4);
    db.close();
  });

  it('does not count a job the provider turned down', async () => {
    const { db, service } = setup(async () => {
      throw new GenerationError('Meshy says the account is out of credits.', 0);
    });
    const job = service.requestJob({ ...model, provider: 'meshy' });
    await expect(service.approve(job.id, job.approvalToken!)).rejects.toThrow(/out of credits/);
    expect(service.getSpendCap('global_daily')).toMatchObject({ spentUsd: 0, pendingUsd: 0 });
    db.close();
  });

  it("counts a job queued yesterday and approved today as today's, and keeps it in what is waiting until then", async () => {
    const { db, service } = setup(made([]));
    const job = service.requestJob(model);
    db.prepare('UPDATE create_jobs SET created_at = 1, updated_at = 1').run();
    expect(service.getSpendCap('global_daily')).toMatchObject({ spentUsd: 0, pendingUsd: 0.4 });
    await service.approve(job.id, job.approvalToken!);
    expect(service.getSpendCap('global_daily')).toMatchObject({ spentUsd: 0.4, pendingUsd: 0 });
    db.close();
  });
});

describe('Create: a model that takes minutes', () => {
  it('answers once the provider has taken the job, and goes on with it after a restart instead of starting another', async () => {
    const starts: (string | null)[] = [];
    let finish: () => void = () => undefined;
    const slow: CreateAdapterFn = async (input) => {
      starts.push(input.taskId);
      if (!input.taskId) {
        input.onTask('task-1');
        // The app closes while this one waits.
        return new Promise(() => undefined);
      }
      await new Promise<void>((r) => {
        finish = r;
      });
      return { bytes: glb(10), extension: '.glb', actualUsd: 0.4, triangles: 10, license: 'Test' };
    };
    const first = setup(slow);
    const job = first.service.requestJob(model);
    expect((await first.service.approve(job.id, job.approvalToken!)).status).toBe('running');
    // One the provider never confirmed: it isn't sent a second time.
    const lost = first.service.requestJob(model);
    first.db.prepare("UPDATE create_jobs SET status = 'running', approval_token = NULL WHERE id = ?").run(lost.id);
    first.db.close();

    const again = setup(slow, first.root);
    again.service.resumeRunning(() => null);
    expect(again.service.getJob(lost.id)).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/Check your/),
    });
    expect(starts).toEqual([null, 'task-1']);
    finish();
    await again.service.settled();
    const done = again.service.getJob(job.id)!;
    expect(done.status).toBe('completed');
    expect(readdirSync(path.dirname(done.outputPath!))).toHaveLength(1);
    again.db.close();
  });
});

/** Answers each request in turn, and remembers what was asked. */
function network(answers: (Response | Error)[]) {
  const seen: { url: string; method: string; auth: string | null; body: Record<string, unknown> | null }[] = [];
  const slept: number[] = [];
  let clock = 0;
  const adapter = liveAdapter({
    fetch: (async (url: string | URL, init?: RequestInit) => {
      seen.push({
        url: String(url),
        method: init?.method ?? 'GET',
        auth: new Headers(init?.headers).get('authorization') ?? new Headers(init?.headers).get('xi-api-key'),
        body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
      });
      const next = answers.shift();
      if (!next) throw new Error('nothing left to answer');
      if (next instanceof Error) throw next;
      return next;
    }) as typeof fetch,
    sleep: async (ms) => {
      slept.push(ms);
      clock += ms;
    },
    now: () => clock,
  });
  return { adapter, seen, slept };
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const file = (bytes: Buffer) => new Response(new Uint8Array(bytes));
const ask = (over: Partial<GenerationInput> = {}): GenerationInput => ({
  provider: 'tripo3d',
  assetKind: '3d_model',
  prompt: 'a lantern',
  polyTier: 'mid_poly',
  apiKey: 'key-1',
  taskId: null,
  onTask: () => undefined,
  ...over,
});

describe('Create: what goes to each provider', () => {
  it('Tripo: starts, waits through a dropped line and a busy answer, and downloads without the key', async () => {
    const ids: string[] = [];
    const { adapter, seen, slept } = network([
      json({ code: 0, data: { task_id: 't-9' } }),
      json({ code: 0, data: { status: 'queued' } }),
      new Error('socket closed'),
      json({}, 429, { 'retry-after': '7' }),
      json({
        code: 0,
        data: { status: 'success', cost_amount: '0.40', output: { model_url: 'https://files.test/m.glb' } },
      }),
      file(glb(5800)),
    ]);
    const r = await adapter(ask({ onTask: (id) => ids.push(id) }));
    expect(ids).toEqual(['t-9']);
    expect(r).toMatchObject({ extension: '.glb', actualUsd: 0.4, triangles: 5800 });
    expect(seen[0]).toMatchObject({
      url: 'https://openapi.tripo3d.ai/v3/generation/text-to-model',
      method: 'POST',
      auth: 'Bearer key-1',
      body: { prompt: 'a lantern', model: 'v3.5-20261108', face_limit: 6000 },
    });
    expect(seen[1]!.url).toBe('https://openapi.tripo3d.ai/v3/tasks/t-9');
    expect(slept).toEqual([5000, 5000, 7000]);
    expect(seen.at(-1)).toMatchObject({ url: 'https://files.test/m.glb', auth: null });
  });

  it('Meshy: the same, with its own fields, and its credits as money', async () => {
    const { adapter, seen } = network([
      json({ id: 'm-1' }),
      json({ status: 'SUCCEEDED', consumed_credits: 30, output: { model_urls: { glb: 'https://files.test/x.glb' } } }),
      file(glb(1)),
    ]);
    const r = await adapter(ask({ provider: 'meshy', polyTier: 'low_poly' }));
    expect(r.actualUsd).toBe(0.6);
    expect(seen[0]!.url).toBe('https://api.meshy.ai/openapi/v2/text-to-3d');
    expect(seen[0]!.body).toEqual({
      prompt: 'a lantern',
      texture_model: 'meshy-7',
      should_remesh: true,
      target_polycount: 2000,
    });
    expect(seen[1]!.url).toBe('https://api.meshy.ai/openapi/v2/tasks/m-1');
  });

  it('a job that is already running is only waited for', async () => {
    const { adapter, seen } = network([
      json({ data: { status: 'success', output: { model_url: 'https://files.test/m.glb' } } }),
      file(glb(1)),
    ]);
    await adapter(ask({ taskId: 't-3' }));
    expect(seen.map((s) => s.method)).toEqual(['GET', 'GET']);
  });

  it('says what went wrong, and what it cost', async () => {
    const failing = async (answers: (Response | Error)[], over: Partial<GenerationInput> = {}) =>
      network(answers)
        .adapter(ask(over))
        .then(
          () => null,
          (e: GenerationError) => ({ message: e.message, charged: e.chargedUsd }),
        );
    expect(await failing([json({ message: 'bad key' }, 401)])).toMatchObject({
      message: expect.stringMatching(/didn't accept the API key/),
      charged: 0,
    });
    expect(await failing([json({ code: 2010, message: 'Not enough credit' })])).toMatchObject({
      message: 'Tripo3D turned the request down: Not enough credit',
      charged: 0,
    });
    // The answer to the request that costs money was lost: nobody knows, so it counts.
    expect(await failing([new Error('reset')])).toMatchObject({ charged: null });
    expect(await failing([json({ message: 'down' }, 502)])).toMatchObject({ charged: null });
    expect(
      await failing([
        json({ data: { task_id: 't' } }),
        json({ data: { status: 'failed', error_message: 'moderated' } }),
      ]),
    ).toMatchObject({ message: "Tripo3D couldn't make it: moderated" });
    // The key never comes back in a reason, whichever way the reason arrives.
    expect(await failing([json({ message: 'got Bearer made-up-key' }, 422)], { apiKey: 'made-up-key' })).toMatchObject({
      message: 'Tripo3D turned the request down: got Bearer [REDACTED]',
      charged: 0,
    });
    expect(
      await failing([json({ data: { status: 'failed', error_message: 'made-up-key', cost_amount: '0.40' } })], {
        taskId: 't',
        apiKey: 'made-up-key',
      }),
    ).toMatchObject({ message: "Tripo3D couldn't make it: [REDACTED]", charged: 0.4 });
    const done = (url: string) =>
      json({ data: { status: 'success', cost_amount: '0.40', output: { model_url: url } } });
    expect(await failing([done('http://files.test/m.glb')], { taskId: 't' })).toMatchObject({
      message: expect.stringMatching(/isn't secure/),
      charged: 0.4,
    });
    expect(
      await failing([done('https://files.test/m.glb'), file(Buffer.from('<html>'))], { taskId: 't' }),
    ).toMatchObject({
      message: expect.stringMatching(/isn't a .glb/),
    });
  });

  it('stops waiting after 20 minutes', async () => {
    const { adapter } = network(Array.from({ length: 400 }, () => json({ data: { status: 'running' } })));
    await expect(adapter(ask({ taskId: 't' }))).rejects.toThrow(/20 minutes/);
  });

  it('counts triangles, and says 0 for a file it cannot read', () => {
    expect(glbTriangles(glb(42))).toBe(42);
    expect(glbTriangles(Buffer.from('glTF'))).toBe(0);
  });
});

describe('a picture for a project', () => {
  const png = { bytes: Buffer.from('png'), mime: 'image/png', model: 'gemini-x', costUsd: 0.03 };
  const ask = { projectId: 7, prompt: 'A lighthouse | at night', maker: 'gemini', estimatedUsd: 0.0336 } as const;

  it('starts at once, lands in its assets with where it came from, and counts as spent', async () => {
    const { db, service } = setup(made([]));
    const repo = makeTmp('np-picture-');
    const job = service.makePicture({ ...ask, repo, make: async () => png });
    expect(job).toMatchObject({ status: 'running', assetKind: 'picture', gameId: '7', approvalToken: null });
    await service.settled();
    const done = service.getJob(job.id)!;
    expect(done).toMatchObject({ status: 'completed', actualUsd: 0.03, provenanceLogged: true });
    expect(path.dirname(done.outputPath!)).toBe(path.join(repo, 'assets', 'generated'));
    expect(path.extname(done.outputPath!)).toBe('.png');
    const row = readFileSync(path.join(repo, 'assets', 'provenance.md'), 'utf8');
    expect(row).toContain('Made with Gemini');
    expect(row).toContain('A lighthouse / at night');
    expect(service.getSpendCap('global_daily').spentUsd).toBeCloseTo(0.03);
    db.close();
  });

  it('says why it failed, and asks nobody once the cap is reached', async () => {
    const { db, service } = setup(made([]));
    const repo = makeTmp('np-picture-');
    const job = service.makePicture({
      ...ask,
      repo,
      make: async () => {
        throw new UserError('Gemini said no.');
      },
    });
    await service.settled();
    expect(service.getJob(job.id)).toMatchObject({ status: 'failed', error: 'Gemini said no.', actualUsd: 0 });
    service.setSpendCap('global_daily', 0.01);
    let asked = 0;
    const make = async () => (asked++, png);
    expect(() => service.makePicture({ ...ask, repo, make })).toThrow(/daily cap/i);
    expect(asked).toBe(0);
    // This PC's own maker is free.
    service.makePicture({ ...ask, maker: 'local', estimatedUsd: 0, repo, make });
    await service.settled();
    expect(asked).toBe(1);
    db.close();
  });
});
