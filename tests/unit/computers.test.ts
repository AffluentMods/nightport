import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { SnapshotCache } from '../../electron/computers/cache';
import { READ_PATH, PAIR_PATH, askToPair, isNear, readInvite } from '../../electron/computers/wire';
import { COMPUTERS_KEY, Computers, type SourceView } from '../../electron/computers/service';
import { SNAPSHOT, buildSnapshot, revisionOf } from '../../electron/computers/snapshot';
import { makeLinkCert } from '../../electron/link/cert';
import { MAX_MESSAGE } from '../../electron/link/frame';
import { generateKeyPair } from '../../electron/link/noise';
import { LinkService, type LinkServiceDeps } from '../../electron/link/service';
import type { Result } from '../../electron/shared/types';
import { startFakeRelay, type FakeRelay } from '../fakes/fake-relay';

// Two made-up PCs, each a whole LinkService with its own settings and keys, talking over real TLS on
// this machine: pairing with a yes, reading, taking it back, going away and coming back.

const SECRET_WORDS = ['Zanzibar', 'C:\\Users', '/home/', 'mira@', 'sk-ant', 'acct-7', 'deploy the moon', 'src/hidden'];

const chat = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  projectId: 1,
  title: `Zanzibar first words ${id}`,
  provider: 'claude',
  worktreePath: 'C:\\Users\\demo\\wt',
  branch: 'secret-branch',
  claudeAccount: 'acct-7',
  helperOf: null,
  teamRoleName: null,
  named: false,
  activeAt: '2026-12-03 10:00:00',
  createdAt: '2026-12-03 09:00:00',
  ...extra,
});

const workspace = (): Record<string, (input: never) => unknown> => ({
  'projects:list': () => [
    { id: 1, name: 'Harbor', path: 'C:\\Users\\demo\\code\\harbor' },
    { id: 2, name: 'C:\\Users\\demo\\code\\lantern', path: 'C:\\Users\\demo\\code\\lantern' },
  ],
  'projectFolders:list': () => [{ id: 5, name: 'Night shift', color: '#ffffff' }],
  'chats:list': ({ projectId }: { projectId: number }) =>
    projectId === 1
      ? [
          chat(7, { title: 'Lead', named: true }),
          chat(8, { title: 'Docks sk-ant-REDACTED mira@example.com', named: true }),
          chat(9, { helperOf: 8, provider: 'codex' }),
        ]
      : [chat(11, { projectId: 2, teamRoleName: 'Scout' })],
  'chats:activity': () => [
    { chatId: 8, busy: true, waiting: 0 },
    { chatId: 9, busy: true, waiting: 1 },
  ],
  'teams:list': () => [
    {
      id: 3,
      projectId: 1,
      folderId: 5,
      leadChatId: 7,
      builders: [8, 9],
      jobs: { 8: { name: 'Docks', about: 'deploy the moon' } },
      paused: null,
      tasks: [
        { n: 4, chatId: 8, state: 'doing', title: 'deploy the moon', brief: 'Zanzibar', files: ['src/hidden'] },
        { n: 5, chatId: 9, state: 'stuck', title: 'x', brief: '', files: [], report: 'Zanzibar' },
        { n: 6, chatId: null, state: 'waiting', title: 'y', brief: '', files: [] },
      ],
    },
  ],
  'recording:get': () => ({ on: false }),
});

interface Pc {
  link: LinkService;
  settings: Map<string, unknown>;
  secrets: Map<string, string>;
  handlers: Record<string, (input: never) => unknown>;
  log: string[];
  notes: string[];
  port: number;
}

const open = new Set<LinkService>();
let relay: FakeRelay | null = null;
afterEach(async () => {
  for (const l of open) await l.close();
  open.clear();
  await relay?.close();
  relay = null;
});

/** A PC; `like` starts one again with what it had kept. */
function pc(like?: Pc, extra: Partial<LinkServiceDeps> = {}): Pc {
  const p: Pc = {
    link: null as never,
    settings: like?.settings ?? new Map(),
    secrets: like?.secrets ?? new Map(),
    handlers: like?.handlers ?? workspace(),
    log: like?.log ?? [],
    notes: like?.notes ?? [],
    port: like?.port ?? 0,
  };
  const say = (e: string, d?: Record<string, unknown>) => void p.log.push(JSON.stringify({ e, ...d }));
  p.link = new LinkService({
    settings: {
      getSetting: <T>(k: string, f: T) => (p.settings.has(k) ? (structuredClone(p.settings.get(k)) as T) : f),
      setSetting: (k, v) => void p.settings.set(k, structuredClone(v)),
    },
    secrets: {
      get: (n) => p.secrets.get(n) ?? null,
      set: (n, v) => void (v === null ? p.secrets.delete(n) : p.secrets.set(n, v)),
    },
    call: async (channel, input) => {
      const h = p.handlers[channel];
      return (h ? { ok: true, data: await h(input as never) } : { ok: false, error: 'no' }) as Result<unknown>;
    },
    log: { info: say, warn: say },
    notify: (t, b) => void p.notes.push(`${t} ${b}`),
    appVersion: '1.7.0',
    edition: 'public',
    hostOverride: '127.0.0.1',
    port: p.port,
    // Not faster than needed: plain Node 24.15 on Windows itself ends now and then (0xC0000409, about once in
    // 7,000 TLS connections, with a bare https.request too). Electron doesn't: tests/qa/computers/README.md.
    computersEveryMs: 400,
    computersWaitsMs: [150, 300],
    ...extra,
  });
  open.add(p.link);
  return p;
}

async function until<T>(get: () => T | null | undefined | false, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = get();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}
const source = (p: Pc) => p.link.computers.status().sources[0]!;
const reaches = (p: Pc, state: SourceView['state']) => until(() => source(p)?.state === state && source(p));

/** `host` shares, `viewer` follows it, and the host says yes. */
async function paired(
  o: { host?: Partial<LinkServiceDeps>; viewer?: Partial<LinkServiceDeps>; phones?: boolean } = {},
) {
  const host = pc(undefined, o.host);
  const viewer = pc(undefined, o.viewer);
  if (o.phones) await host.link.setEnabled(true);
  await host.link.computers.setSharing(true);
  host.port = host.link.status().port;
  const { link } = host.link.computers.invite();
  const { id, code } = await viewer.link.computers.follow(link);
  host.link.computers.approve(id);
  await reaches(viewer, 'online');
  return { host, viewer, id, code, link };
}

/** A raw call, as anything on the network could make it. */
function raw(port: number, method: string, path: string, o: { key?: string; body?: unknown } = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        agent: false,
        rejectUnauthorized: false,
        headers: {
          ...(o.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(o.key ? { authorization: `Bearer ${o.key}` } : {}),
        },
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode!));
      },
    );
    req.on('error', reject);
    req.end(o.body === undefined ? undefined : JSON.stringify(o.body));
  });
}

describe('two PCs of mine', () => {
  it('nothing is shared until I turn it on, and the phone link being on does not turn it on', async () => {
    const a = pc();
    await a.link.apply();
    expect(a.link.computers.status()).toMatchObject({ sharing: false, listening: false, readers: [], sources: [] });
    expect(() => a.link.computers.invite()).toThrow('Turn on sharing');
    await a.link.setEnabled(true);
    const { port } = a.link.status();
    for (const path of [PAIR_PATH, READ_PATH])
      expect(await raw(port, 'POST', path, { body: { id: 'a'.repeat(12), hello: 'x' } })).toBe(404);
  });

  it('asks, shows the same digits on both, and gives nothing before I say yes there', async () => {
    const host = pc();
    const viewer = pc();
    await host.link.computers.setSharing(true);
    const { id, code } = await viewer.link.computers.follow(host.link.computers.invite().link);
    const [asking] = host.link.computers.status().asking;
    expect(code).toMatch(/^\d{3} \d{3}$/);
    expect(asking).toMatchObject({ id, code, identity: viewer.link.computers.status().identity });
    expect(source(viewer).identity).toBe(host.link.computers.status().identity);
    expect(host.notes.join()).toContain(code);

    await viewer.link.computers.refresh(id);
    await viewer.link.computers.refresh(id);
    expect(source(viewer)).toMatchObject({ state: 'waiting', code, snapshot: null });
    expect(host.link.computers.status().readers).toEqual([]);

    host.link.computers.approve(id);
    const seen = await reaches(viewer, 'online');
    expect(seen.code).toBeNull();
    expect(seen.snapshot).toMatchObject({
      projects: [
        { id: 1, name: 'Harbor', leadChatId: 7 },
        { id: 2, name: 'lantern', leadChatId: 11 },
      ],
      teams: [
        {
          folder: 'Night shift',
          leadChatId: 7,
          builders: [
            { chatId: 8, job: 'Docks', task: 4, stuck: false },
            { chatId: 9, job: null, task: 5, stuck: true },
          ],
          tasks: { waiting: 1, doing: 1, check: 0, stuck: 1, done: 0 },
        },
      ],
      more: false,
    });
    const chats = new Map(seen.snapshot!.chats.map((c) => [c.id, c]));
    expect(chats.get(7)).toMatchObject({ title: 'Lead', state: 'idle' });
    expect(chats.get(8)).toMatchObject({ state: 'working' });
    expect(chats.get(9)).toMatchObject({ title: null, state: 'waiting', helperOf: 8, provider: 'codex' });
    expect(chats.get(11)).toMatchObject({ title: null, role: 'Scout' });
  });

  it('no path, key, account, message or task words leave, and no key or invitation is logged or kept', async () => {
    const { host, viewer, link } = await paired();
    const out = JSON.stringify(source(viewer).snapshot);
    for (const w of SECRET_WORDS) expect(out).not.toContain(w);
    expect(out).not.toContain('secret-branch');

    const token = readInvite(link).token;
    for (const p of [host, viewer]) {
      const kept = JSON.stringify([...p.settings]);
      const said = p.log.join('\n') + p.notes.join('\n');
      for (const s of [...p.secrets.values(), token]) {
        expect(kept).not.toContain(s);
        expect(said).not.toContain(s);
      }
      expect(said).not.toMatch(/[A-Za-z0-9_-]{40,}/);
    }
  });

  it('a change shows up by itself, and an unchanged workspace is not sent again', async () => {
    const { host, viewer } = await paired();
    const first = source(viewer);
    await until(() => source(viewer).readAt! > first.readAt!);
    expect(source(viewer).snapshot!.at).toBe(first.snapshot!.at);
    host.handlers['chats:activity'] = () => [];
    await until(() => source(viewer).snapshot!.chats.every((c) => c.state === 'idle'));
  });

  it('another lead picked there shows here by itself', async () => {
    const { host, viewer } = await paired();
    const picked = (leadChatId: number) =>
      (host.handlers['projects:list'] = () => [{ id: 1, name: 'Harbor', leadChatId }]);
    host.handlers['chats:activity'] = () => [];
    host.handlers['teams:list'] = () => [];
    for (const id of [7, 8, 7]) {
      picked(id);
      await until(() => source(viewer).snapshot!.projects[0]!.leadChatId === id);
    }
    expect(source(viewer).snapshot!.chats.every((c) => c.state === 'idle')).toBe(true);
  });

  it('a PC let in can only read: no phone call works for it, and phones stay out while only PCs are served', async () => {
    const { host, id } = await paired();
    // The phone link is off: whatever a phone asks, nobody answers.
    await expect(raw(host.port, 'GET', '/api/v1/hello')).rejects.toThrow();
    await expect(raw(host.port, 'POST', '/api/v1/pair', { body: {} })).rejects.toThrow();
    expect(host.link.status()).toMatchObject({ enabled: false, listening: false, host: null });

    await host.link.setEnabled(true);
    host.port = host.link.status().port;
    for (const [method, path] of [
      ['GET', '/api/v1/chats'],
      ['POST', '/api/v1/chats/7/send'],
    ] as const)
      expect(await raw(host.port, method, path, { key: id.padEnd(43, 'a'), body: {} })).toBe(401);
    for (const path of ['/api/v1/computers/send', '/api/v1/computers/'])
      expect(await raw(host.port, 'POST', path, { body: { id, hello: 'x' } })).toBe(404);
    expect(await raw(host.port, 'GET', READ_PATH)).toBe(404);
    // Knowing its id is not being it.
    expect(await raw(host.port, 'POST', READ_PATH, { body: { id, hello: 'AAAA' } })).toBe(401);
  });

  it('taking it back ends it at once, also for an answer being made, and for good', async () => {
    const { host, viewer, id } = await paired();
    let go = () => {};
    let reading = false;
    const held = new Promise<void>((r) => (go = r));
    host.handlers['projects:list'] = async () => {
      reading = true;
      await held;
      return [{ id: 1, name: 'Too late' }];
    };
    await until(() => reading);
    host.link.computers.removeReader(id);
    go();
    const gone = await reaches(viewer, 'removed');
    expect(gone).toMatchObject({ snapshot: null, readAt: null });
    expect(JSON.stringify(viewer.link.computers.status())).not.toContain('Too late');

    await viewer.link.close();
    const again = pc(viewer);
    await again.link.apply();
    await again.link.computers.refresh(id);
    expect(source(again)).toMatchObject({ state: 'removed', snapshot: null });
  });

  it('a no is a no, and turning sharing off stops the answers but keeps who was let in', async () => {
    const host = pc();
    const viewer = pc();
    await host.link.computers.setSharing(true);
    const { id } = await viewer.link.computers.follow(host.link.computers.invite().link);
    host.link.computers.refuse(id);
    expect((await reaches(viewer, 'removed')).problem).toContain("didn't let this one in");
    expect(() => host.link.computers.approve(id)).toThrow('no longer asking');

    // With the phone link on, the server stays up and says so itself.
    const next = await paired({ phones: true });
    await next.host.link.computers.setSharing(false);
    await until(() => source(next.viewer).problem?.includes("isn't sharing"));
    expect(source(next.viewer).snapshot).not.toBeNull();
    expect(next.host.link.computers.status().readers).toHaveLength(1);
  });

  it('comes back by itself after that PC was away, and after both were restarted', async () => {
    const { host, viewer } = await paired();
    await host.link.close();
    const away = await reaches(viewer, 'offline');
    expect(away.problem).toBeTruthy();
    expect(away.snapshot?.projects[0]?.name).toBe('Harbor');
    const back = pc(host);
    await back.link.apply();
    await reaches(viewer, 'online');

    await viewer.link.close();
    const viewer2 = pc(viewer);
    await viewer2.link.apply();
    expect((await reaches(viewer2, 'online')).snapshot?.projects[0]?.name).toBe('Harbor');
    expect(back.link.computers.status().readers).toHaveLength(1);
  });

  it('asked again after a lost answer, there is one request; the invitation works for no other PC', async () => {
    const host = pc();
    await host.link.computers.setSharing(true);
    const invite = readInvite(host.link.computers.invite().link);
    const me = { key: generateKeyPair(), pcId: '0f8fad5b-d9cb-469f-a165-70867728950e', name: 'Demo PC' };
    const never = new AbortController().signal;
    const first = await askToPair(invite, me, never);
    const second = await askToPair(invite, me, never);
    expect(second.id).toBe(first.id);
    expect(host.link.computers.status().asking).toEqual([expect.objectContaining({ id: first.id, code: second.code })]);
    host.link.computers.approve(first.id);
    expect((await askToPair(invite, me, never)).id).toBe(first.id);
    expect(host.link.computers.status()).toMatchObject({ asking: [], readers: [{ id: first.id }] });

    await expect(askToPair(invite, { ...me, key: generateKeyPair() }, never)).rejects.toMatchObject({ why: 'removed' });
    await expect(askToPair({ ...invite, token: 'x'.repeat(43) }, me, never)).rejects.toMatchObject({ why: 'removed' });
    expect(host.link.computers.status().asking).toEqual([]);
  });

  it('pairing the same PC again takes the old place instead of adding one', async () => {
    const { host, viewer, id } = await paired();
    const next = await viewer.link.computers.follow(host.link.computers.invite().link);
    host.link.computers.approve(next.id);
    await reaches(viewer, 'online');
    expect(next.id).not.toBe(id);
    expect(host.link.computers.status().readers.map((r) => r.id)).toEqual([next.id]);
    expect(viewer.link.computers.status().sources.map((s) => s.id)).toEqual([next.id]);
  });

  it('sends nothing to another machine at that address', async () => {
    const { host, viewer } = await paired();
    await host.link.close();
    const cert = makeLinkCert();
    let got = 0;
    const other = https.createServer({ key: cert.keyPem, cert: cert.certPem }, (_q, r) => {
      got++;
      r.end();
    });
    await new Promise<void>((r) => other.listen(host.port, '127.0.0.1', r));
    try {
      const s = await until(() => source(viewer).problem?.includes('different computer') && source(viewer));
      expect(s.state).toBe('offline');
      expect((other.address() as AddressInfo).port).toBe(host.port);
      expect(got).toBe(0);
    } finally {
      other.closeAllConnections();
      await new Promise((r) => other.close(r));
    }
  });

  it('locks out an address after ten wrong tries', async () => {
    const { host } = await paired();
    const codes = [];
    for (let i = 0; i < 12; i++)
      codes.push(await raw(host.port, 'POST', READ_PATH, { body: { id: 'f'.repeat(12), hello: 'AAAA' } }));
    expect(codes.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(codes.slice(10)).toEqual([429, 429]);
  });

  it('takes no invitation that leads outside my own network, is broken, or is this PC its own', async () => {
    const host = pc();
    await host.link.computers.setSharing(true);
    const { link } = host.link.computers.invite();
    await expect(host.link.computers.follow(link)).rejects.toThrow('from this computer');
    const away = link.replace('127.0.0.1', '203.0.113.9');
    await expect(pc().link.computers.follow(away)).rejects.toThrow('outside your own network');
    await expect(pc().link.computers.follow('nightport://pair?v=1')).rejects.toThrow("isn't an invitation");
    expect(['192.168.1.4', '10.1.1.1', '172.20.0.1', '100.100.1.1'].every(isNear)).toBe(true);
    expect(['8.8.8.8', '172.32.0.1', '169.254.1.1', 'example.com', '::1', ''].some(isNear)).toBe(false);
  });

  it('a PC that read nothing for 90 days has to be let in again', async () => {
    const { host, id } = await paired();
    const kept = host.settings.get(COMPUTERS_KEY) as { readers: { lastSeen: number }[] };
    kept.readers[0]!.lastSeen = Date.now() - 91 * 24 * 60 * 60 * 1000;
    expect(host.link.computers.identityKey(id)).toBeNull();
  });
});

describe('what is kept for when the other PC is off', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const kept = () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'np-kept-'));
    dirs.push(dir);
    const cipher = {
      available: () => true,
      encrypt: (s: string) => Buffer.from(Buffer.from(s).map((b) => b ^ 0x5a)),
      decrypt: (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x5a)).toString(),
    };
    return { dir, computersCache: new SnapshotCache(dir, cipher) };
  };

  it('its tree and the time it was read are there after a restart here, and it goes on when that PC is back', async () => {
    const { dir, computersCache } = kept();
    const { host, viewer, id } = await paired({ viewer: { computersCache } });
    await host.link.close();
    const { readAt } = await reaches(viewer, 'offline');
    await viewer.link.close();
    expect(readdirSync(dir)).toEqual([`${id}.snapshot`]);

    const again = pc(viewer, { computersCache });
    await again.link.apply();
    const s = await until(() => source(again).problem !== null && source(again));
    expect(s).toMatchObject({ state: 'offline', readAt });
    expect(s.snapshot?.projects[0]?.name).toBe('Harbor');
    const back = pc(host);
    await back.link.apply();
    expect((await reaches(again, 'online')).readAt).toBeGreaterThan(readAt!);
  });

  it('goes when that PC takes it back, also when I close Nightport right then', async () => {
    const { dir, computersCache } = kept();
    const { host, viewer, id } = await paired({ viewer: { computersCache } });
    expect(readdirSync(dir)).toHaveLength(1);
    host.link.computers.removeReader(id);
    await reaches(viewer, 'removed');
    expect(readdirSync(dir)).toEqual([]);
    await viewer.link.close();
    expect(readdirSync(dir)).toEqual([]);
  });

  it('goes when I remove that PC here, and nothing is kept before it said yes', async () => {
    const { dir, computersCache } = kept();
    const { viewer, id } = await paired({ viewer: { computersCache } });
    expect(readdirSync(dir)).toHaveLength(1);
    viewer.link.computers.unfollow(id);
    expect(readdirSync(dir)).toEqual([]);
    await viewer.link.close();
    expect(readdirSync(dir)).toEqual([]);

    const host = pc();
    const other = kept();
    const asks = pc(undefined, { computersCache: other.computersCache });
    await host.link.computers.setSharing(true);
    await asks.link.computers.follow(host.link.computers.invite().link);
    await asks.link.close();
    expect(existsSync(other.dir) ? readdirSync(other.dir) : []).toEqual([]);
  });

  it('after 90 days without a word it is not shown any more', async () => {
    const { computersCache } = kept();
    const { host, viewer, id } = await paired({ viewer: { computersCache } });
    await host.link.close();
    await viewer.link.close();
    const had = computersCache.get(id)!;
    computersCache.set(id, { ...had, readAt: Date.now() - 91 * 24 * 60 * 60 * 1000 });
    const again = pc(viewer, { computersCache });
    await again.link.apply();
    expect(source(again)).toMatchObject({ state: 'offline', snapshot: null, readAt: null });
    expect(computersCache.get(id)).toBeNull();
  });

  const DAY = 24 * 60 * 60 * 1000;
  /** The clock of both PCs, which run in this one process. */
  const clock = () => {
    const real = Date.now.bind(Date);
    const set = (now: () => number) => void vi.spyOn(Date, 'now').mockImplementation(now);
    return { stand: (at: number) => set(() => at), ahead: (ms: number) => set(() => real() + ms) };
  };
  afterEach(() => void vi.restoreAllMocks());

  it('also while Nightport stays open: gone after 90 days to the moment, and whole again once that PC is back', async () => {
    const { dir, computersCache } = kept();
    let told = 0;
    // Asked again only when the test does.
    const slow = { computersWaitsMs: [600_000] };
    const { host, viewer, id } = await paired({ viewer: { computersCache, changed: () => void told++ } });
    await viewer.link.close();
    const open = pc(viewer, { computersCache, changed: () => void told++, ...slow });
    await open.link.apply();
    const { rev } = computersCache.get(id)!;
    await reaches(open, 'online');
    await host.link.close();
    const { readAt } = await reaches(open, 'offline');

    const time = clock();
    time.stand(readAt! + 90 * DAY);
    expect(source(open)).toMatchObject({ readAt, snapshot: { pcName: expect.any(String) as string } });
    await open.link.computers.refresh(id);
    expect(source(open).snapshot).not.toBeNull();
    expect(readdirSync(dir)).toEqual([`${id}.snapshot`]);

    time.stand(readAt! + 90 * DAY + 1);
    expect(source(open)).toMatchObject({ state: 'offline', snapshot: null, readAt: null });
    const before = told;
    await open.link.computers.refresh(id);
    // The page hears of it, and nothing of it is left on the disk.
    expect(told).toBeGreaterThan(before);
    expect(readdirSync(dir)).toEqual([]);

    // That PC let this one in for longer than this one had anything to show.
    time.ahead(91 * DAY);
    const saved = host.settings.get(COMPUTERS_KEY) as { readers: { lastSeen: number }[] };
    saved.readers[0]!.lastSeen = Date.now();
    const back = pc(host);
    await back.link.apply();
    await open.link.computers.refresh(id);
    // Nothing changed there: only a PC that forgot the revision too gets all of it.
    expect(source(open)).toMatchObject({ state: 'online', snapshot: { projects: [{ name: 'Harbor' }, {}] } });
    expect(source(open).readAt).toBeGreaterThan(readAt! + 90 * DAY);
    expect(computersCache.get(id)).toMatchObject({ rev });
  });

  it('closing Nightport after 90 days keeps none of it either', async () => {
    const { dir, computersCache } = kept();
    const { host, viewer } = await paired({ viewer: { computersCache, computersWaitsMs: [150, 600_000] } });
    await host.link.close();
    const { readAt } = await reaches(viewer, 'offline');
    clock().stand(readAt! + 90 * DAY + 1);
    await viewer.link.close();
    expect(readdirSync(dir)).toEqual([]);
  });

  it('other files and folders beside it stop neither the start nor taking it back', async () => {
    const { dir, computersCache } = kept();
    mkdirSync(path.join(dir, 'folder'));
    writeFileSync(path.join(dir, 'unrelated.txt'), 'mine');
    const { host, viewer, id } = await paired({ viewer: { computersCache } });
    host.link.computers.removeReader(id);
    await reaches(viewer, 'removed');
    viewer.link.computers.unfollow(id);
    expect(viewer.link.computers.status().sources).toEqual([]);
    expect(readdirSync(dir).sort()).toEqual(['folder', 'unrelated.txt']);
  });

  it('what could not be deleted is tried again by itself, and only until it is gone', async () => {
    const asked: string[][] = [];
    const log: string[] = [];
    let busy = 2;
    const source = { id: 'a'.repeat(12), pcId: 'p', name: 'Lighthouse', hosts: [], port: 1, fingerprint: '', identityKey: Buffer.alloc(32).toString('base64url'), addedAt: 1, letIn: true, removed: false }; // prettier-ignore
    let saved: unknown = { sources: [source] };
    const c = new Computers({
      settings: {
        getSetting: <T>() => structuredClone(saved) as T,
        setSetting: (_k: string, v: unknown) => void (saved = v),
      },
      log: { info: () => undefined, warn: (e: string) => void log.push(e) },
      identity: () => generateKeyPair(),
      place: () => null,
      problem: () => null,
      cache: { get: () => null, set: () => true, keepOnly: (ids: string[]) => (asked.push(ids), busy-- <= 0) },
      sweepAgainMs: 5,
    } as unknown as ConstructorParameters<typeof Computers>[0]);
    expect(c.unfollow(source.id).sources).toEqual([]);
    await until(() => asked.length === 3);
    await new Promise((r) => setTimeout(r, 40));
    expect(asked).toEqual([[], [], []]);
    expect(log).toEqual(['computers_not_swept', 'computers_not_swept']);
  });
});

describe('over a relay (a made-up one, for tests only)', () => {
  it('reads when my own network does not reach that PC; the relay sees nothing, and removal closes the lane', async () => {
    relay = await startFakeRelay();
    const way = { url: relay.url, token: async () => 'good-token', computers: true };
    const { host, viewer, id } = await paired({ host: { relay: way }, viewer: { relay: way } });
    host.link.setRelay(true);
    await until(() => host.link.relayStatus().state === 'online');
    // Off the network at home, still on the relay.
    await (host.link as unknown as { stopServer(): Promise<void> }).stopServer();
    host.handlers['projects:list'] = () => [{ id: 1, name: 'Lighthouse' }];
    await until(() => source(viewer).snapshot?.projects[0]?.name === 'Lighthouse');
    expect(source(viewer).state).toBe('online');
    expect(host.link.relayStatus().phones).toBe(0);
    const passed = Buffer.concat(relay.seen.map((b) => Buffer.from(b)));
    expect(passed.includes('Lighthouse')).toBe(false);
    expect(passed.includes(READ_PATH)).toBe(false);

    // Its lane opens the one call there is.
    expect((await host.link.computers.onLane(id, 'GET', '/api/v1/chats', null)).status).toBe(404);
    host.link.computers.removeReader(id);
    await reaches(viewer, 'offline');
    expect((await host.link.computers.onLane(id, 'POST', READ_PATH, { have: null })).status).toBe(401);
  });

  it('is not used unless it is turned on for PCs', async () => {
    relay = await startFakeRelay();
    const way = { url: relay.url, token: async () => 'good-token' };
    const { host, viewer } = await paired({ host: { relay: way }, viewer: { relay: way } });
    host.link.setRelay(true);
    await until(() => host.link.relayStatus().state === 'online');
    await (host.link as unknown as { stopServer(): Promise<void> }).stopServer();
    await reaches(viewer, 'offline');
    await new Promise((r) => setTimeout(r, 200));
    expect(source(viewer).state).toBe('offline');
    expect(relay.seen).toHaveLength(0);
  });
});

describe('the snapshot', () => {
  const from = (handlers: Record<string, (input: never) => unknown>) =>
    buildSnapshot({
      run: async <T>(channel: string, input?: unknown) => {
        const h = handlers[channel];
        if (!h) throw new Error('no');
        return h(input as never) as T;
      },
      pcName: 'Demo PC',
      appVersion: '1.7.0',
      hidden: (id) => id === 9,
    });

  it('fits one sealed message however big the workspace is, and says what it left out', async () => {
    const h = workspace();
    h['chats:list'] = ({ projectId }: { projectId: number }) =>
      Array.from({ length: 2000 }, (_, i) =>
        chat(projectId * 10_000 + i, { projectId, named: true, title: '漢'.repeat(90), teamRoleName: '字'.repeat(90) }),
      );
    h['chats:activity'] = () => [{ chatId: 21_999, busy: true, waiting: 0 }];
    const s = await from(h);
    expect(Buffer.byteLength(JSON.stringify(s))).toBeLessThan(MAX_MESSAGE - 4096);
    expect(s.more).toBe(true);
    expect(s.chats[0]).toMatchObject({ id: 21_999, state: 'working' });
  });

  /** One project with these chats, nobody at work; `more` is what else that PC says. */
  const led = async (ids: number[], project = {}, more: Record<string, (input: never) => unknown> = {}) => {
    const s = await from({
      ...workspace(),
      'projects:list': () => [{ id: 1, name: 'Harbor', ...project }],
      'chats:list': () => ids.map((id) => chat(id)),
      'chats:activity': () => [],
      'teams:list': () => [],
      ...more,
    });
    return { s, lead: s.projects[0]!.leadChatId };
  };
  const team = (id: number, leadChatId: number | null, projectId = 1) => {
    const t = { id, projectId, folderId: null, leadChatId, builders: [], jobs: {}, paused: null, tasks: [] };
    return t;
  };
  const studio = (chatId: number | null) => ({
    'gameStudio:statuses': () => [
      { projectId: 2, members: [{ roleId: 'studio-lead', chatId: 7 }] },
      {
        projectId: 1,
        members: [
          { roleId: 'engineer', chatId: 7 },
          { roleId: 'studio-lead', chatId },
        ],
      },
    ],
  });

  it('names the lead I picked, and another pick is another revision', async () => {
    const a = await led([7, 8], { leadChatId: 7 });
    const b = await led([7, 8], { leadChatId: 8 });
    const none = await led([7, 8]);
    expect([a.lead, b.lead, none.lead]).toEqual([7, 8, null]);
    expect(new Set([a, b, none].map((x) => revisionOf(x.s))).size).toBe(3);
  });

  it('else the lead of its team, else of its workspace setup, else its only chat; two teams say nothing', async () => {
    const teams = (...list: unknown[]) => ({ 'teams:list': () => list });
    expect((await led([7, 8], {}, { ...teams(team(1, 8)), ...studio(7) })).lead).toBe(8);
    expect((await led([7, 8], {}, { ...teams(team(1, 7), team(2, 8)), ...studio(7) })).lead).toBeNull();
    expect((await led([7, 8], { leadChatId: 8 }, teams(team(1, 7), team(2, 8)))).lead).toBe(8);
    expect((await led([7, 8], {}, teams(team(1, 8, 2)))).lead).toBeNull();
    expect((await led([7, 8], {}, studio(8))).lead).toBe(8);
    expect((await led([7, 8], {}, studio(null))).lead).toBeNull();
    expect((await led([7])).lead).toBe(7);
    // Archived, or of another project: not in the list, so it doesn't lead.
    expect((await led([7, 8], { leadChatId: 99 })).lead).toBeNull();
  });

  it('says nobody where the lead is hidden, and never makes the one that is left the lead', async () => {
    // Chat 9 is hidden (see `from`).
    const picked = await led([7, 9], { leadChatId: 9 });
    expect(picked.lead).toBeNull();
    expect(picked.s.chats.map((c) => c.id)).toEqual([7]);
    expect((await led([7, 9])).lead).toBeNull();
    expect((await led([9])).lead).toBeNull();
    expect((await led([7], { general: true })).lead).toBeNull();
    expect((await led([7, 8], { general: true, leadChatId: 7 })).lead).toBeNull();
    // A name says nothing.
    const called = () => [chat(7, { title: 'Lead', named: true, teamRoleName: 'Lead' }), chat(8)];
    expect((await led([], {}, { 'chats:list': called })).lead).toBeNull();
  });

  it('keeps a quiet lead when not all chats fit, and names none that was left out', async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => 100 + i);
    const busy = { 'chats:activity': () => many(900).map((chatId) => ({ chatId, busy: true, waiting: 0 })) };
    const kept = await led([...many(900), 5000], { leadChatId: 5000 }, busy);
    expect(kept.s.more).toBe(true);
    expect(kept.lead).toBe(5000);
    expect(kept.s.chats[0]).toMatchObject({ id: 5000, state: 'idle' });

    // 200 projects and 50 big teams, all names long: not even every lead fits.
    const long = '\u{1F6A2}'.repeat(60);
    const s = await from({
      ...workspace(),
      'projects:list': () => many(200).map((id) => ({ id, name: long, leadChatId: id * 1000 })),
      'chats:list': ({ projectId }: { projectId: number }) => [
        chat(projectId * 1000, { projectId, title: long, named: true, teamRoleName: long }),
        chat(projectId * 1000 + 1, { projectId }),
      ],
      'chats:activity': () => [],
      'teams:list': () =>
        many(50).map((id) => ({
          ...team(id, null, id),
          builders: many(60).map((n) => n * 1000),
          jobs: Object.fromEntries(many(60).map((n) => [n * 1000, { name: long, about: '' }])),
        })),
    });
    const there = new Set(s.chats.map((c) => c.id));
    const out = s.projects.filter((p) => !there.has(p.id * 1000));
    expect(out.length).toBeGreaterThan(0);
    expect(out.length).toBeLessThan(200);
    for (const p of s.projects) expect(p.leadChatId).toBe(there.has(p.id * 1000) ? p.id * 1000 : null);
  });

  it('leaves out hidden chats, masks when it cannot tell about recording, and has one revision per content', async () => {
    const h = workspace();
    delete h['recording:get'];
    const s = await from(h);
    expect(s.chats.some((c) => c.id === 9)).toBe(false);
    expect(s.recording).toBe(true);
    expect(revisionOf(s)).toBe(revisionOf({ ...s, at: 1 }));
    expect(revisionOf(s)).not.toBe(revisionOf({ ...s, pcName: 'Other' }));
  });

  it('drops what it does not know and cleans names that come in', () => {
    const base = { v: 1, appVersion: '1', at: 1, recording: false, chats: [], teams: [], more: false };
    const s = SNAPSHOT.parse({
      ...base,
      pcName: 'A\u202eB\nC',
      projects: [{ id: 1, name: 'x'.repeat(500), leadChatId: null, path: 'C:\\a' }],
      extra: 1,
    });
    expect(s.pcName).toBe('A B C');
    expect(s).not.toHaveProperty('extra');
    expect(s.projects).toEqual([{ id: 1, name: 'x'.repeat(60), leadChatId: null }]);
  });
});
