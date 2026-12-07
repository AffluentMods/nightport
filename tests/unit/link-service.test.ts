import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import https from 'node:https';
import type { Result } from '../../electron/shared/types';
import { LinkService, LINK_DEVICES_KEY, PHONE_NODES } from '../../electron/link/service';

// The Desktop link as the app runs it: settings, the certificate kept across runs, pairing, and
// each v1 call mapped onto the desktop's own handlers (here a fake table of them).
const PROFILE = '22222222-2222-4222-8222-222222222222';
const chat = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  projectId: 1,
  title: `Chat ${id}`,
  provider: 'api',
  profileId: PROFILE,
  activeAt: '2026-12-03 10:00:00',
  createdAt: '2026-12-03 09:00:00',
  ...extra,
});
const msg = (id: number, author: string, text: string) => ({
  type: 'message',
  id,
  ord: id,
  author,
  model: null,
  kind: 'text',
  text,
  providerMessageId: null,
  createdAt: '2026-12-03 10:00:00',
  attachments:
    id === 2 ? [{ id: 9, chatId: 7, messageId: 2, name: 'p.png', path: 'x', mime: 'image/png', size: 4 }] : [],
});

let settings: Map<string, unknown>;
let secret: string | null;
let calls: { channel: string; input: unknown }[];
let handlers: Record<string, (input: unknown) => unknown>;
let service: LinkService;
const notes: string[] = [];

const ok = (data: unknown): Result<unknown> => ({ ok: true, data });

function make() {
  return new LinkService({
    settings: {
      getSetting: <T>(k: string, f: T) => (settings.has(k) ? (structuredClone(settings.get(k)) as T) : f),
      setSetting: (k, v) => void settings.set(k, structuredClone(v)),
    },
    secrets: { get: () => secret, set: (_n, v) => void (secret = v) },
    call: (channel, input) => {
      calls.push({ channel, input });
      const h = handlers[channel];
      if (!h) return undefined;
      try {
        return Promise.resolve(ok(h(input)));
      } catch (e) {
        return Promise.resolve({ ok: false, error: (e as Error).message } as Result<unknown>);
      }
    },
    log: { info: () => undefined, warn: () => undefined },
    notify: (t) => void notes.push(t),
    appVersion: '1.2.0',
    edition: 'public',
    hostOverride: '127.0.0.1',
    port: 0,
  });
}

beforeEach(() => {
  settings = new Map();
  secret = null;
  calls = [];
  handlers = {
    'projects:list': () => [{ id: 1, name: 'demo', path: 'C:/x' }],
    'chats:list': () => [chat(7), chat(8, { provider: 'claude', profileId: null, activeAt: '2026-12-03 11:00:00' })],
    'chats:activity': () => [{ chatId: 7, busy: true, waiting: 1 }],
    'profiles:list': () => [{ id: PROFILE, name: 'Sage' }],
    'chats:messagePage': (i) => {
      const { before, limit } = i as { before: number | null; limit: number };
      const all = [msg(1, 'affluent', 'hi'), msg(2, 'claude', 'hello'), msg(3, 'app', 'note')];
      const end = before === null ? all.length : all.findIndex((m) => m.id === before);
      const start = Math.max(0, end - limit);
      return { chat: chat(7), messages: all.slice(start, end), more: start > 0 };
    },
    'chats:send': (i) => {
      if ((i as { text: string }).text === 'boom') throw new Error('Something went wrong. The details are in the log.');
      return { chatId: 7, projectId: 1, queued: 4 };
    },
    'huddle:startChat': () => {
      throw new Error('This chat already has a huddle going.');
    },
    'connections:list': () => [{ id: 'c', kind: 'anthropic', label: 'Mine', hasKey: true }],
    'crews:list': () => [],
    'chats:create': (i) => chat(9, { provider: (i as { provider?: string }).provider ?? 'api' }),
  };
  service = make();
});

afterEach(() => service.close());

function get(port: number, key: string, path: string): Promise<{ ok: boolean; data?: unknown; code?: string }> {
  return new Promise((resolve, reject) => {
    https
      .get(
        {
          host: '127.0.0.1',
          port,
          path,
          rejectUnauthorized: false,
          checkServerIdentity: () => undefined,
          headers: { authorization: `Bearer ${key}` },
        },
        (res) => {
          let b = '';
          res.on('data', (c: Buffer) => (b += c.toString()));
          res.on('end', () => resolve(JSON.parse(b)));
        },
      )
      .on('error', reject);
  });
}

function post(
  port: number,
  path: string,
  body: unknown,
  key?: string,
): Promise<{ ok: boolean; data?: unknown; code?: string; error?: string }> {
  return new Promise((resolve, reject) => {
    const raw = Buffer.from(JSON.stringify(body));
    const req = https.request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'POST',
        rejectUnauthorized: false,
        checkServerIdentity: () => undefined,
        headers: {
          'content-type': 'application/json',
          'content-length': raw.length,
          ...(key ? { authorization: `Bearer ${key}` } : {}),
        },
      },
      (res) => {
        let b = '';
        res.on('data', (c: Buffer) => (b += c.toString()));
        res.on('end', () => resolve(JSON.parse(b)));
      },
    );
    req.on('error', reject);
    req.end(raw);
  });
}

async function paired() {
  await service.setEnabled(true);
  const s = service.status();
  expect(s.listening).toBe(true);
  const p = await service.pair();
  expect(p.qr).toMatch(/^data:image\/png;base64,/);
  const r = await post(s.port, '/api/v1/pair', { token: p.code, deviceName: 'Phone', platform: 'ios' });
  return { port: s.port, key: (r.data as { deviceKey: string }).deviceKey };
}

describe('Desktop link service', () => {
  it('is off until turned on, keeps its certificate across runs, and pairs', async () => {
    expect(service.status()).toMatchObject({ enabled: false, listening: false });
    await expect(service.pair()).rejects.toThrow('Turn on Desktop link first');
    const { key } = await paired();
    expect(notes).toEqual(['A phone paired with Nightport']);
    const fp = service.status().fingerprint;
    expect(secret).toContain('PRIVATE KEY');
    await service.close();
    // A new run keeps the same certificate and the paired phone.
    service = make();
    expect(service.status().fingerprint).toBe(fp);
    expect(service.status().devices).toHaveLength(1);
    // If the key is lost, a new certificate is made and phones pair again.
    secret = null;
    service = make();
    expect(service.status().fingerprint).not.toBe(fp);
    expect(settings.get(LINK_DEVICES_KEY)).toEqual([]);
    expect(key).toBeTruthy();
  });

  it('maps projects, chats and paged messages to the contract shapes', async () => {
    const { port, key } = await paired();
    expect((await get(port, key, '/api/v1/hello')).data).toMatchObject({
      appVersion: '1.2.0',
      edition: 'public',
      contracts: { profiles: 1, events: 1, pairing: 1 },
    });
    expect((await get(port, key, '/api/v1/projects')).data).toEqual([{ id: '1', name: 'demo' }]);
    const chats = (await get(port, key, '/api/v1/chats')).data as Record<string, unknown>[];
    expect(chats.map((c) => c.id)).toEqual(['8', '7']);
    expect(chats[1]).toEqual({
      id: '7',
      projectId: '1',
      title: 'Chat 7',
      kind: 'profile',
      profileId: PROFILE,
      provider: 'api',
      busy: true,
      waitingOnMe: true,
      updatedAt: Date.parse('2026-12-03T10:00:00Z'),
    });
    expect(chats[0]).toMatchObject({ kind: 'subscription', busy: false });
    const page = (await get(port, key, '/api/v1/chats/7/messages?limit=2')).data as {
      messages: Record<string, unknown>[];
      more: boolean;
    };
    expect(page.more).toBe(true);
    expect(page.messages).toEqual([
      {
        id: '2',
        chatId: '7',
        author: 'model',
        name: 'Sage',
        profileId: PROFILE,
        text: 'hello',
        attachments: [{ id: '9', name: 'p.png', mime: 'image/png' }],
        at: Date.parse('2026-12-03T10:00:00Z'),
      },
      expect.objectContaining({ id: '3', author: 'app', name: 'Nightport', profileId: null }),
    ]);
    const older = (await get(port, key, '/api/v1/chats/7/messages?before=2')).data as {
      messages: { id: string; name: string }[];
      more: boolean;
    };
    expect(older).toEqual({ messages: [expect.objectContaining({ id: '1', name: 'You' })], more: false });
    // Only that page was asked for.
    expect(calls.filter((c) => c.channel === 'chats:messagePage').map((c) => c.input)).toEqual([
      { chatId: 7, before: null, limit: 2 },
      { chatId: 7, before: 2, limit: 50 },
    ]);
  });

  it('only plain sentences reach the phone: paths, addresses and keys in an error are not passed on', async () => {
    const { port, key } = await paired();
    handlers['chats:send'] = () => {
      throw new Error('Could not read C:/Users/someone/secret.txt');
    };
    expect(await post(port, '/api/v1/chats/7/send', { text: 'hi' }, key)).toEqual({
      ok: false,
      error: "The PC couldn't do that.",
      code: 'invalid',
    });
    handlers['connections:list'] = () => [
      {
        id: 'c',
        kind: 'openai-compatible',
        label: 'Box',
        hasKey: true,
        check: { ok: false, detail: '401 from https://box.example/v1 key sk-abcdef', at: 1 },
      },
    ];
    const profiles = (await get(port, key, '/api/v1/profiles')).data as { connections: { check: unknown }[] };
    expect(profiles.connections[0]!.check).toEqual({ ok: false, detail: 'The check failed.', at: 1 });
  });

  it('sends through the desktop handler, checks input, and maps errors', async () => {
    const { port, key } = await paired();
    expect(await post(port, '/api/v1/chats/7/send', { text: 'hi', attachmentIds: ['9'] }, key)).toEqual({
      ok: true,
      data: { chatId: '7', queued: true },
    });
    expect(calls.find((c) => c.channel === 'chats:send')!.input).toEqual({ chatId: 7, text: 'hi', attachmentIds: [9] });
    expect((await post(port, '/api/v1/chats/7/send', { text: '   ' }, key)).code).toBe('invalid');
    expect((await post(port, '/api/v1/chats/7/send', { text: 'x', attachmentIds: [9] }, key)).code).toBe('invalid');
    expect(await post(port, '/api/v1/chats/7/send', { text: 'boom' }, key)).toEqual({
      ok: false,
      error: 'Something went wrong on the PC.',
      code: 'failed',
    });
    const h = await post(port, '/api/v1/chats/7/huddle', { topic: 'x', profileIds: [PROFILE] }, key);
    expect(h).toMatchObject({ ok: false, code: 'busy' });
    expect(calls.find((c) => c.channel === 'huddle:startChat')!.input).toEqual({
      chatId: 7,
      topic: 'x',
      extras: [{ provider: 'api', profileId: PROFILE }],
    });
    expect((await get(port, key, '/api/v1/profiles')).data).toEqual({
      connections: [{ id: 'c', kind: 'anthropic', label: 'Mine', hasKey: true }],
      profiles: [{ id: PROFILE, name: 'Sage' }],
      crews: [],
    });
  });

  it("makes a chat with a profile or with one of the PC's own providers, never both or neither", async () => {
    const { port, key } = await paired();
    const made = await post(port, '/api/v1/chats', { projectId: '1', provider: 'claude' }, key);
    expect(made).toMatchObject({ ok: true, data: { id: '9', kind: 'subscription' } });
    expect(calls.find((c) => c.channel === 'chats:create')!.input).toEqual({ projectId: 1, provider: 'claude' });
    expect((await post(port, '/api/v1/chats', { projectId: '1', profileId: PROFILE }, key)).ok).toBe(true);
    for (const bad of [
      { projectId: '1' },
      { projectId: '1', profileId: PROFILE, provider: 'claude' },
      { projectId: '1', provider: 'api' },
      { projectId: '1', provider: 'ollama' },
      { projectId: 'x', provider: 'claude' },
    ])
      expect((await post(port, '/api/v1/chats', bad, key)).code, JSON.stringify(bad)).toBe('invalid');
  });

  it('turns drafts into deltas and history items into contract events', async () => {
    await paired();
    const out: Record<string, unknown>[] = [];
    const server = (service as unknown as { server: { publish(c: string | null, e: Record<string, unknown>): void } })
      .server;
    server.publish = (chatId, event) => void out.push({ chatId, ...event });
    service.chatEvent(7, { kind: 'draft', text: 'Hel' });
    service.chatEvent(7, { kind: 'draft', text: 'Hello' });
    service.chatEvent(7, { kind: 'draft', text: 'Bye' });
    service.chatEvent(7, { kind: 'busy', busy: false });
    service.chatEvent(7, { kind: 'cut', ord: 3 });
    service.chatEvent(7, { kind: 'tasks' });
    expect(out).toEqual([
      { chatId: '7', kind: 'text-delta', text: 'Hel' },
      { chatId: '7', kind: 'text-delta', text: 'lo' },
      { chatId: '7', kind: 'draft', text: 'Bye' },
      { chatId: '7', kind: 'busy', busy: false },
      { chatId: '7', kind: 'reload' },
    ]);
  });

  it('the Brain: a capped graph with its edges, a node without its disk path, and the assistant', async () => {
    const node = (id: string, type: string, degree = 0) => ({ id, type, label: id, time: 1, size: 1, degree });
    const many = Array.from({ length: PHONE_NODES + 50 }, (_, i) => node(`c:${i}`, 'chat', i));
    handlers['graph:snapshot'] = () => ({
      nodes: [node('p:1', 'project'), ...many],
      edges: [
        { from: 'c:649', to: 'p:1', kind: 'in', weight: 1 },
        { from: 'c:0', to: 'p:1', kind: 'in', weight: 1 },
      ],
      generatedAt: 5,
    });
    handlers['brain:activity'] = () => ({ 1: [0, 2] });
    handlers['brain:info'] = () => ({ hasKey: true, spent: 0.2, cap: 5 });
    handlers['graph:node'] = (i) => ({
      node: node((i as { id: string }).id, 'doc'),
      excerpt: 'Read me',
      outline: [],
      absPath: 'C:/Users/someone/repo/README.md',
      neighbors: [],
    });
    handlers['brain:ask'] = (i) => ({
      text: `About: ${(i as { question: string }).question}`,
      model: 'haiku',
      costUsd: 0.001,
      spentThisMonth: 0.201,
    });
    const { port, key } = await paired();
    const brain = (await get(port, key, '/api/v1/brain')).data as {
      nodes: { id: string }[];
      edges: { from: string }[];
      activity: unknown;
      assistant: unknown;
    };
    expect(brain.nodes).toHaveLength(PHONE_NODES);
    // Every project stays; then the best linked.
    expect(brain.nodes[0]!.id).toBe('p:1');
    expect(brain.nodes[1]!.id).toBe(`c:${PHONE_NODES + 49}`);
    // An edge to a node left out goes too.
    expect(brain.edges.map((e) => e.from)).toEqual(['c:649']);
    expect(brain.activity).toEqual({ 1: [0, 2] });
    expect(brain.assistant).toEqual({ hasKey: true, spent: 0.2, cap: 5 });
    const d = (await get(port, key, `/api/v1/brain/node?id=${encodeURIComponent('d:1:README.md')}`)).data as Record<
      string,
      unknown
    >;
    expect(d.excerpt).toBe('Read me');
    expect(d).not.toHaveProperty('absPath');
    expect(calls.find((c) => c.channel === 'graph:node')?.input).toEqual({ id: 'd:1:README.md' });
    expect((await get(port, key, '/api/v1/brain/node?id=')).code).toBe('invalid');
    const a = await post(port, '/api/v1/brain/ask', { question: "What's going on?", history: [] }, key);
    expect(a.data).toMatchObject({ text: "About: What's going on?", model: 'haiku' });
    expect(calls.find((c) => c.channel === 'brain:ask')?.input).toEqual({
      question: "What's going on?",
      history: [],
      model: 'haiku',
    });
    expect((await post(port, '/api/v1/brain/ask', { question: 'x', model: 'opus' }, key)).code).toBe('invalid');
  });

  it('turning it off stops listening and refuses a removed phone', async () => {
    const { port, key } = await paired();
    const id = service.status().devices[0]!.id;
    service.revoke(id);
    expect((await get(port, key, '/api/v1/hello')).code).toBe('unpaired');
    await service.setEnabled(false);
    expect(service.status().listening).toBe(false);
    // Its last event number is kept, so the next run's are all higher.
    expect(settings.get('desktopLinkSeq')).toBeGreaterThan(Date.now() * 1000 - 60_000_000);
    expect(() => service.revoke(id)).toThrow('no longer paired');
  });
});
