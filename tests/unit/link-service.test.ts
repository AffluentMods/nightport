import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import https from 'node:https';
import net, { type AddressInfo } from 'node:net';
import type { Result } from '../../electron/shared/types';
import { LinkService, LINK_DEVICES_KEY, type LinkServiceDeps, PHONE_NODES } from '../../electron/link/service';

const otherSecrets = new Map<string, string | null>();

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

function make(more: Partial<LinkServiceDeps> = {}) {
  return new LinkService({
    settings: {
      getSetting: <T>(k: string, f: T) => (settings.has(k) ? (structuredClone(settings.get(k)) as T) : f),
      setSetting: (k, v) => void settings.set(k, structuredClone(v)),
    },
    secrets: {
      // The certificate's key is the one these tests look at; any other secret is kept by its name.
      get: (n) => (n === 'link' ? secret : (otherSecrets.get(n) ?? null)),
      set: (n, v) => void (n === 'link' ? (secret = v) : otherSecrets.set(n, v)),
    },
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
    ...more,
  });
}

beforeEach(() => {
  settings = new Map();
  secret = null;
  calls = [];
  handlers = {
    'projects:list': () => [{ id: 1, name: 'demo', path: 'C:/x' }],
    'chats:list': () => [
      chat(7, { pausedAt: '2026-12-03 10:30:00', helperOf: 8 }),
      chat(8, { provider: 'claude', profileId: null, activeAt: '2026-12-03 11:00:00' }),
    ],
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
    await expect(service.pair()).rejects.toThrow('Turn on Let the Nightport phone app connect first');
    const { port, key } = await paired();
    // Said as the phone uses its key, which the app does at once.
    expect(notes).toEqual([]);
    for (let i = 0; i < 2; i++) await get(port, key, '/api/v1/hello');
    expect(notes).toEqual(['A phone paired with Nightport']);
    const fp = service.status().fingerprint;
    expect(secret).toContain('PRIVATE KEY');
    await service.close();
    // A new run keeps the same certificate and the paired phone.
    service = make();
    expect(service.status().fingerprint).toBe(fp);
    expect(service.status().devices).toHaveLength(1);
    // If the key is lost, a new certificate is made. The paired phones stay: they scan a new
    // code to trust the PC on the home network again, and a relay pairing is not touched.
    secret = null;
    service = make();
    expect(service.status().fingerprint).not.toBe(fp);
    expect(settings.get(LINK_DEVICES_KEY)).toHaveLength(1);
    expect(key).toBeTruthy();
  });

  it('maps projects, chats and paged messages to the contract shapes', async () => {
    const { port, key } = await paired();
    expect((await get(port, key, '/api/v1/hello')).data).toMatchObject({
      appVersion: '1.2.0',
      edition: 'public',
      contracts: { profiles: 1, events: 1, pairing: 1 },
    });
    expect((await get(port, key, '/api/v1/projects')).data).toEqual([
      { id: '1', name: 'demo', pinned: false, leadChatId: '8' },
    ]);
    const chats = (await get(port, key, '/api/v1/chats')).data as Record<string, unknown>[];
    expect(chats.map((c) => c.id)).toEqual(['8', '7']);
    expect(chats[1]).toMatchObject({
      id: '7',
      projectId: '1',
      title: 'Chat 7',
      kind: 'profile',
      profileId: PROFILE,
      provider: 'api',
      busy: true,
      waitingOnMe: true,
      paused: true,
      helper: true,
      updatedAt: Date.parse('2026-12-03T10:00:00Z'),
    });
    expect(chats[0]).toMatchObject({ kind: 'subscription', busy: false, paused: false, helper: false });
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
    expect(older).toMatchObject({ messages: [expect.objectContaining({ id: '1', name: 'You' })], more: false });
    // Only that page was asked for (and, for the list, how each chat ended: its last message).
    expect(
      calls
        .filter((c) => c.channel === 'chats:messagePage' && (c.input as { limit: number }).limit !== 1)
        .map((c) => c.input),
    ).toEqual([
      { chatId: 7, before: null, limit: 2 },
      { chatId: 7, before: 2, limit: 50 },
    ]);
  });

  it('says which of its own messages mean that a turn broke off', async () => {
    const { port, key } = await paired();
    handlers['chats:messagePage'] = () => ({
      chat: chat(7),
      messages: [msg(3, 'app', 'note'), { ...msg(4, 'app', 'The model stopped.'), kind: 'error' }],
      more: false,
    });
    const page = (await get(port, key, '/api/v1/chats/7/messages')).data as { messages: Record<string, unknown>[] };
    expect(page.messages.map((m) => m.kind)).toEqual([undefined, 'error']);
  });

  it('passes the reason for a no on with it, and never words with a yes', async () => {
    const { port, key } = await paired();
    expect((await get(port, key, '/api/v1/hello')).data).toMatchObject({ denyReason: true });
    handlers['chats:answerPermission'] = () => null;
    const answer = (body: Record<string, unknown>) => post(port, '/api/v1/chats/7/permission', body, key);
    expect((await answer({ requestId: 'r-1', allow: false, message: ' Use the test folder ' })).ok).toBe(true);
    expect((await answer({ requestId: 'r-2', allow: true, message: 'and more' })).ok).toBe(true);
    expect((await answer({ requestId: 'r-3', allow: false })).ok).toBe(true);
    expect((await answer({ requestId: 'r-4', allow: false, message: 'x'.repeat(2001) })).ok).toBe(false);
    expect((await answer({ requestId: 'r-5', allow: false, message: 7 })).ok).toBe(false);
    expect(calls.filter((c) => c.channel === 'chats:answerPermission').map((c) => c.input)).toEqual([
      { chatId: 7, requestId: 'r-1', allow: false, message: 'Use the test folder' },
      { chatId: 7, requestId: 'r-2', allow: true },
      { chatId: 7, requestId: 'r-3', allow: false },
    ]);
  });

  it('only plain sentences reach the phone: paths, addresses and keys in an error are not passed on', async () => {
    const { port, key } = await paired();
    handlers['chats:send'] = () => {
      throw new Error('Could not read C:/Users/someone/secret.txt');
    };
    expect(await post(port, '/api/v1/chats/7/send', { text: 'hi' }, key)).toEqual({
      ok: false,
      error: "Your computer couldn't do that.",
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

  it('a page says what is open now, so a phone that just started can answer it', async () => {
    const { port, key } = await paired();
    handlers['chats:snapshot'] = () => ({
      draft: 'So far',
      pending: [
        {
          requestId: 'r1',
          toolUseId: 't1',
          tool: 'Bash',
          input: { command: 'npm test', API_KEY: 'made-up' },
          canRemember: true,
          file: 'C:\\Users\\someone\\demo\\src\\app.ts',
        },
      ],
    });
    const page = (await get(port, key, '/api/v1/chats/7/messages')).data as Record<string, unknown>;
    expect(page).toMatchObject({
      draft: 'So far',
      waiting: [
        { requestId: 'r1', tool: 'Bash', input: { command: 'npm test', API_KEY: '[hidden]' }, file: 'src/app.ts' },
      ],
    });
    // An older page is only history.
    const older = (await get(port, key, '/api/v1/chats/7/messages?before=2')).data as Record<string, unknown>;
    expect(older).not.toHaveProperty('waiting');
    expect(older).not.toHaveProperty('draft');
  });

  it('a send asked for again with the same id is sent once; one that failed can be tried again', async () => {
    const { port, key } = await paired();
    const sends = () => calls.filter((c) => c.channel === 'chats:send').length;
    const id = 'a1b2c3d4-0000-4000-8000-000000000001';
    const first = await post(port, '/api/v1/chats/7/send', { text: 'hi', clientId: id }, key);
    expect(await post(port, '/api/v1/chats/7/send', { text: 'hi', clientId: id }, key)).toEqual(first);
    expect(sends()).toBe(1);
    await post(port, '/api/v1/chats/7/send', { text: 'hi', clientId: id.replace('1', '2') }, key);
    expect(sends()).toBe(2);
    const bad = 'a1b2c3d4-0000-4000-8000-000000000009';
    expect((await post(port, '/api/v1/chats/7/send', { text: 'boom', clientId: bad }, key)).ok).toBe(false);
    expect((await post(port, '/api/v1/chats/7/send', { text: 'fine now', clientId: bad }, key)).ok).toBe(true);
    expect((await post(port, '/api/v1/chats/7/send', { text: 'hi', clientId: 'no spaces' }, key)).code).toBe('invalid');
  });

  it('a new chat, a huddle, what is said in one and a broadcast are done once for one id', async () => {
    const { port, key } = await paired();
    const done = (channel: string) => calls.filter((c) => c.channel === channel).length;
    expect((await get(port, key, '/api/v1/hello')).data).toMatchObject({ actOnce: true });
    let started = 0;
    handlers['huddle:startChat'] = () => {
      if (++started === 1) throw new Error('This chat already has a huddle going.');
      return { id: 5, topic: 'x', members: [7], runIn: {}, round: 1, startedAt: 1, status: 'running' };
    };
    handlers['huddle:get'] = () => ({ id: 5, members: [7], runIn: {}, status: 'running' });
    handlers['huddle:say'] = () => null;
    handlers['broadcast:start'] = (i) => ({
      dispatchId: 'd',
      rows: (i as { chatIds: number[] }).chatIds.map((chatId) => ({ chatId, title: '', phase: 'queued', attempt: 1 })),
    });
    const id = 'a1b2c3d4-0000-4000-8000-00000000000a';
    for (const [path, body, channel] of [
      ['/api/v1/chats', { projectId: '1', provider: 'claude' }, 'chats:create'],
      ['/api/v1/broadcast', { chatIds: ['7'], text: 'Ship it' }, 'broadcast:start'],
      ['/api/v1/huddles/5/say', { text: 'Keep it short.' }, 'huddle:say'],
    ] as const) {
      const first = await post(port, path, { ...body, clientId: id }, key);
      expect(first.ok, path).toBe(true);
      expect(await post(port, path, { ...body, clientId: id }, key), path).toEqual(first);
      expect(done(channel), path).toBe(1);
      // Without an id, or with another, it is a new one.
      await post(port, path, body, key);
      await post(port, path, { ...body, clientId: `${id}2` }, key);
      expect(done(channel), path).toBe(3);
    }
    // One the PC refused can be tried again with the same id.
    const huddle = { topic: 'x', profileIds: [PROFILE], clientId: id };
    expect((await post(port, '/api/v1/chats/7/huddle', huddle, key)).ok).toBe(false);
    const second = await post(port, '/api/v1/chats/7/huddle', huddle, key);
    expect(second.ok).toBe(true);
    expect(await post(port, '/api/v1/chats/7/huddle', huddle, key)).toEqual(second);
    expect(started).toBe(2);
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
      error: 'Something went wrong on your computer.',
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

  it('says when a huddle waits for me and what ending it does; ends it, or keeps it going with what I write', async () => {
    const st = {
      id: 3,
      topic: 'Queue or locks?',
      members: [7, 8],
      runIn: {},
      status: 'running',
      paused: false,
      round: 2,
      startedAt: 5,
      ready: false,
      concluding: false,
      mode: 'talk',
    };
    handlers['huddle:list'] = () => [{ id: 3 }];
    handlers['huddle:get'] = () => st;
    handlers['huddle:say'] = () => null;
    handlers['huddle:continue'] = () => st;
    handlers['huddle:finish'] = () => st;
    const { port, key } = await paired();
    const now = async () => ((await get(port, key, '/api/v1/huddles')).data as Record<string, unknown>[])[0]!;
    expect(await now()).toMatchObject({ status: 'running', ending: null, writing: false });
    await post(port, '/api/v1/huddles/3/say', { text: 'And retries?' }, key);
    expect(calls.at(-1)).toEqual({ channel: 'huddle:say', input: { id: 3, text: 'And retries?' } });

    Object.assign(st, { status: 'agreed', ready: true });
    expect(await now()).toMatchObject({ status: 'ended', ending: 'handoff' });
    st.mode = 'plan';
    expect((await now()).ending).toBe('work');
    st.status = 'timeout';
    expect((await now()).ending).toBe('plan');
    await post(port, '/api/v1/huddles/3/say', { text: 'Go on.' }, key);
    expect(calls.at(-1)).toEqual({ channel: 'huddle:continue', input: { id: 3, text: 'Go on.' } });
    expect(await post(port, '/api/v1/huddles/3/finish', {}, key)).toEqual({ ok: true, data: null });
    expect(calls.at(-1)).toEqual({ channel: 'huddle:finish', input: { id: 3 } });
    Object.assign(st, { ready: false, concluding: true });
    expect(await now()).toMatchObject({ ending: null, writing: true });
    // One I stopped can still be ended with a handoff, and says that I stopped it.
    Object.assign(st, { status: 'stopped', ready: true, concluding: false, stoppedByMe: true });
    expect(await now()).toMatchObject({ status: 'ended', ending: 'plan', stopped: true });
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

  it('forwards incremental draft deltas as text-delta, clears on draft-clear, and maps history items', async () => {
    await paired();
    const out: Record<string, unknown>[] = [];
    // Events are published through the core, whether or not the server is listening.
    service.core.publish = (chatId, event) => void out.push({ chatId, ...event });
    service.chatEvent(7, { kind: 'draft', text: 'Hel' });
    service.chatEvent(7, { kind: 'draft', text: 'lo' });
    service.chatEvent(7, { kind: 'draft', text: ' world' });
    service.chatEvent(7, { kind: 'draft', text: '' });
    service.chatEvent(7, { kind: 'draft-clear' });
    service.chatEvent(7, { kind: 'busy', busy: false });
    service.chatEvent(7, { kind: 'cut', ord: 3 });
    service.chatEvent(7, { kind: 'tasks' });
    expect(out).toEqual([
      { chatId: '7', kind: 'text-delta', text: 'Hel' },
      { chatId: '7', kind: 'text-delta', text: 'lo' },
      { chatId: '7', kind: 'text-delta', text: ' world' },
      { chatId: '7', kind: 'draft', text: '' },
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

describe('when another program has the port', () => {
  let other: net.Server;
  let port: number;
  const asked: number[] = [];
  const portHolder = (p: number) => {
    asked.push(p);
    return Promise.resolve('Harbor Sync');
  };
  const free = () => new Promise<void>((r) => (other.listening ? other.close(() => r()) : r()));
  const pairOne = async () => {
    const p = await service.pair();
    const body = { token: p.code, deviceName: 'Phone', platform: 'ios' };
    await post(service.status().port, '/api/v1/pair', body);
    expect(service.status().devices).toHaveLength(1);
  };
  beforeEach(async () => {
    asked.length = 0;
    other = net.createServer();
    await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
    port = (other.address() as AddressInfo).port;
  });
  afterEach(free);

  it('takes a free one by itself while no phone knows the old one, and the code carries it', async () => {
    service = make({ port, portHolder });
    const s = await service.setEnabled(true);
    expect(s).toMatchObject({ listening: true, problem: null });
    expect(s.portTaken).toBeUndefined();
    expect(s.port).not.toBe(port);
    expect((await service.pair()).url).toContain(String(s.port));
    await pairOne();
    await service.close();
    // The phone knows that one now: it is kept, also when the first one is free again.
    await free();
    service = make({ port, portHolder });
    await service.apply();
    expect(service.status()).toMatchObject({ listening: true, port: s.port });
  });

  it('changes nothing behind a paired phone: says who has it, and takes another only when told to', async () => {
    await free();
    service = make({ port, portHolder });
    await service.setEnabled(true);
    await pairOne();
    await service.close();
    other = net.createServer();
    await new Promise<void>((r) => other.listen(port, '127.0.0.1', r));

    service = make({ port, portHolder });
    await service.apply();
    const s = service.status();
    expect(s).toMatchObject({ enabled: true, listening: false, portTaken: { port, by: 'Harbor Sync', relay: false } });
    expect(s.problem).toBe(
      'Another program, Harbor Sync, uses the connection your phone needs. Close it and press Try again.',
    );
    // Try again asks Windows again.
    await service.setEnabled(true);
    expect(asked).toEqual([port, port]);

    const moved = await service.usePort();
    expect(moved).toMatchObject({ listening: true, problem: null });
    expect(moved.port).not.toBe(port);
    expect(moved.devices).toHaveLength(1);
  });

  it('listens on the old one again once the other program is closed', async () => {
    await free();
    service = make({ port, portHolder });
    await service.setEnabled(true);
    await pairOne();
    await service.close();
    other = net.createServer();
    await new Promise<void>((r) => other.listen(port, '127.0.0.1', r));
    service = make({ port, portHolder });
    await service.apply();
    expect(service.status().listening).toBe(false);
    await free();
    expect(await service.setEnabled(true)).toMatchObject({ listening: true, port, problem: null });
    expect(service.status().portTaken).toBeUndefined();
  });
});
