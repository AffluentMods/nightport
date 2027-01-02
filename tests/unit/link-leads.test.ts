import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import https from 'node:https';
import type { Result } from '../../electron/shared/types';
import { LinkService } from '../../electron/link/service';

let settings: Map<string, unknown>;
let secret: string | null;
let calls: { channel: string; input: unknown }[];
let handlers: Record<string, (input: unknown) => unknown>;
let tempIds: Set<number>;
let huddleGuestIds: Set<number>;
let service: LinkService;

const ok = (data: unknown): Result<unknown> => ({ ok: true, data });

function make() {
  return new LinkService({
    settings: {
      getSetting: <T>(k: string, f: T) => (settings.has(k) ? (structuredClone(settings.get(k)) as T) : f),
      setSetting: (k, v) => void settings.set(k, structuredClone(v)),
    },
    secrets: {
      get: (n) => (n === 'link' ? secret : null),
      set: (n, v) => void (n === 'link' ? (secret = v) : undefined),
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
    isTemp: (cid) => tempIds.has(cid),
    isHuddleChat: (cid) => huddleGuestIds.has(cid),
    log: { info: () => undefined, warn: () => undefined },
    notify: () => undefined,
    appVersion: '1.4.0',
    edition: 'public',
    hostOverride: '127.0.0.1',
    port: 0,
  });
}

function request(
  method: 'GET' | 'POST',
  port: number,
  key: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; ok: boolean; data?: unknown; code?: string; error?: string }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = https.request(
      {
        host: '127.0.0.1',
        port,
        path,
        method,
        rejectUnauthorized: false,
        checkServerIdentity: () => undefined,
        headers: {
          authorization: `Bearer ${key}`,
          ...(payload !== null
            ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            ok: boolean;
            data?: unknown;
            code?: string;
            error?: string;
          };
          resolve({ status: res.statusCode ?? 0, ...parsed });
        });
      },
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function startAndPair() {
  const st = await service.setEnabled(true);
  const offer = await service.pair();
  const paired = await request('POST', st.port, '', '/api/v1/pair', {
    token: offer.code,
    deviceName: 'Test Phone',
    platform: 'android',
  });
  return {
    port: st.port,
    key: (paired.data as { deviceKey: string }).deviceKey,
    deviceId: (paired.data as { deviceId: string }).deviceId,
  };
}

// What a phone hears about who leads a project and who is in a huddle: the desktop's own rule, and only chats a
// phone may know of.
type Lead = { id: string; leadChatId: string | null };
type Who = { chatId: string; name: string; provider: string; profileId: string | null };

const chat = (id: number, projectId: number, more: Record<string, unknown> = {}) => ({
  id,
  projectId,
  title: `Chat ${id}`,
  provider: 'claude',
  profileId: null,
  helperOf: null,
  createdAt: '2026-12-26 10:00:00',
  ...more,
});
const team = (projectId: number, leadChatId: number | null) => ({
  id: projectId * 10,
  projectId,
  leadChatId,
  builders: [],
});

let project: Record<string, unknown>;
let chats: ReturnType<typeof chat>[];
let huddle: Record<string, unknown>;

beforeEach(() => {
  settings = new Map();
  secret = null;
  calls = [];
  tempIds = new Set([42, 99]);
  huddleGuestIds = new Set([42]);
  project = { id: 1, name: 'Atlas', pinned: false };
  chats = [chat(17, 1), chat(18, 1)];
  huddle = {
    id: 7,
    chatId: 17,
    folderId: 0,
    topic: 'Keep the old cache?',
    status: 'running',
    paused: false,
    members: [17, 42],
    runIn: {},
    round: 1,
    startedAt: 1764720000000,
    ready: false,
  };
  const all = () => [...chats, chat(42, 1, { provider: 'codex' }), chat(99, 1, { provider: 'gemini' })];
  handlers = {
    'recording:get': () => ({ on: false }),
    'projects:list': () => [project],
    // As the store does it: a chat that is only there for a while is not listed.
    'chats:list': () => chats,
    'chats:activity': () => [],
    'teams:list': () => [],
    'gameStudio:statuses': () => [],
    'profiles:list': () => [{ id: 'p1', name: 'Careful reader bob@example.com' }],
    'huddle:list': () => [{ id: 7 }],
    'huddle:get': () => huddle,
    'chats:messagePage': (raw) => {
      const c = all().find((x) => x.id === (raw as { chatId: number }).chatId);
      if (!c) throw new Error('This chat no longer exists.');
      return { chat: c, messages: [], more: false };
    },
  };
  service = make();
});
afterEach(() => service.close());

describe('who leads a project', () => {
  const lead = async () => {
    const { port, key } = await startAndPair();
    const res = await request('GET', port, key, '/api/v1/projects');
    expect(res.status).toBe(200);
    return (res.data as Lead[])[0]!.leadChatId;
  };

  it('is the chat I picked, before the lead of its team', async () => {
    project.leadChatId = 18;
    handlers['teams:list'] = () => [team(1, 17)];
    expect(await lead()).toBe('18');
  });

  it('is else the lead of its team, and nobody when two teams each have one', async () => {
    handlers['teams:list'] = () => [team(1, 17), team(2, 18)];
    expect(await lead()).toBe('17');
    handlers['teams:list'] = () => [team(1, 17), team(1, 18)];
    expect(await lead()).toBeNull();
  });

  it('is else the lead its workspace setup made', async () => {
    handlers['gameStudio:statuses'] = () => [
      { projectId: 2, members: [{ chatId: 17, roleId: 'studio-lead' }] },
      { projectId: 1, members: [{ chatId: 18, roleId: 'studio-lead' }] },
    ];
    expect(await lead()).toBe('18');
  });

  it('is never a chat that is gone, nor a helper', async () => {
    project.leadChatId = 5;
    chats = [chat(17, 1), chat(18, 1), chat(19, 1, { helperOf: 17 })];
    handlers['teams:list'] = () => [team(1, 19)];
    expect(await lead()).toBeNull();
  });

  it('is its only chat, and no project is looked into for that', async () => {
    chats = [chat(17, 1)];
    expect(await lead()).toBe('17');
    expect(calls.some((c) => c.channel === 'gameStudio:statuses')).toBe(false);
  });

  it('is left open when it cannot be told: the list of projects still comes', async () => {
    delete handlers['teams:list'];
    delete handlers['gameStudio:statuses'];
    expect(await lead()).toBeNull();
    handlers['chats:list'] = () => {
      throw new Error('no');
    };
    expect(await lead()).toBeNull();
  });
});

describe('who is in a huddle', () => {
  const read = async () => {
    const { port, key } = await startAndPair();
    const get = async () => {
      const res = await request('GET', port, key, '/api/v1/huddles');
      expect(res.status).toBe(200);
      return (res.data as { chatIds: string[]; members: Who[] }[])[0]!;
    };
    return { first: await get(), get };
  };

  it('is each of its chats, guests too, in its order', async () => {
    const { first } = await read();
    expect(first.members).toEqual([
      { chatId: '17', name: 'Claude', provider: 'claude', profileId: null },
      { chatId: '42', name: 'ChatGPT', provider: 'codex', profileId: null },
    ]);
  });

  it('is the chats it runs in, when those are stand-ins', async () => {
    huddle.runIn = { 17: 42 };
    const { first } = await read();
    expect(first.chatIds).toEqual(['42']);
    expect(first.members.map((m) => m.chatId)).toEqual(['42']);
  });

  it('never names a chat no phone may know of, nor one that is gone', async () => {
    huddle.members = [17, 99, 5];
    const { first } = await read();
    expect(first.members.map((m) => m.chatId)).toEqual(['17']);
  });

  it("says a profile's name without an address in it", async () => {
    chats = [chat(17, 1, { provider: 'api', profileId: 'p1' })];
    huddle.members = [17];
    const { first } = await read();
    expect(first.members).toEqual([{ chatId: '17', name: 'Careful reader', provider: 'api', profileId: 'p1' }]);
  });

  it('says my own version of an AI by its name, and never as a model on a key', async () => {
    handlers['versions:list'] = () => [{ id: 'v1', name: 'Fast Claude bob@example.com' }];
    chats = [chat(17, 1, { profileId: 'v1' }), chat(18, 1, { profileId: 'gone' })];
    huddle.members = [17, 18];
    const { first } = await read();
    expect(first.members).toEqual([
      { chatId: '17', name: 'Fast Claude', provider: 'claude', profileId: null },
      { chatId: '18', name: 'Claude', provider: 'claude', profileId: null },
    ]);
  });

  it('a list of chats says it too, and stays when the PC cannot tell', async () => {
    handlers['versions:list'] = () => [{ id: 'v1', name: 'Fast Claude' }];
    chats = [chat(17, 1, { profileId: 'v1' }), chat(18, 1)];
    const { port, key } = await startAndPair();
    const list = async () =>
      (
        (await request('GET', port, key, '/api/v1/chats')).data as { versionName: string | null; profileId: null }[]
      ).map((c) => [c.versionName, c.profileId]);
    expect(await list()).toEqual([
      ['Fast Claude', null],
      [null, null],
    ]);
    delete handlers['versions:list'];
    expect((await list())[0]).toEqual([null, null]);
  });

  it('stays what it was once the huddle is over', async () => {
    const { get } = await read();
    huddle.status = 'agreed';
    expect((await get()).members).toHaveLength(2);
    // Its guest is thrown away on the PC, and I put the chat on another AI.
    chats = [chat(17, 1, { provider: 'gemini' })];
    expect((await get()).members.map((m) => m.name)).toEqual(['Claude', 'ChatGPT']);
  });
});
