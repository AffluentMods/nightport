// What a phone reads of the PC's library since 2.0, a chat with no project, and what it may change there.
import { beforeEach, describe, expect, it } from 'vitest';
import type { Result } from '../../electron/shared/types';
import { knowledgeFor } from '../../electron/knowledge/retrieve';
import { LinkService } from '../../electron/link/service';
import { parseInput, type Channel } from '../../electron/ipc/contract';

let calls: { channel: string; input: unknown }[];
let handlers: Record<string, (input: never) => unknown>;
let service: LinkService;
let phone: string;

const note = (id: number, status: string, text = `Fact ${id}`) => ({
  id,
  projectId: 1,
  projectName: 'Skylark',
  text,
  source: 'claude',
  status,
  createdAt: '2026-12-30 10:00:00',
  chatTitle: 'Offline forecasts',
});
let stored: ReturnType<typeof note>[];

beforeEach(() => {
  const settings = new Map<string, unknown>();
  const secrets = new Map<string, string | null>();
  const k = knowledgeFor({});
  calls = [];
  stored = [note(1, 'pending'), note(2, 'approved'), note(3, 'rejected')];
  handlers = {
    'recording:get': () => ({ on: false }),
    'knowledge:map': () => k.map(),
    'knowledge:topics': (i) => k.topics(i),
    'knowledge:search': (i) => k.search(i),
    'knowledge:read': (i) => k.read(i),
    'notes:list': ({ status }: { status: string }) => stored.filter((n) => n.status === status),
    'notes:decide': () => null,
    'settings:get': () => ({ whenPlanEmpty: 'ask', denyRules: ['secret'] }),
    'settings:setWhenPlanEmpty': () => null,
  };
  service = new LinkService({
    settings: {
      getSetting: <T>(key: string, f: T) => (settings.has(key) ? (settings.get(key) as T) : f),
      setSetting: (key, v) => void settings.set(key, v),
    },
    secrets: {
      get: (n) => secrets.get(n) ?? null,
      set: (n, v) => void secrets.set(n, v),
    },
    call: (channel, input) => {
      calls.push({ channel, input });
      const h = handlers[channel];
      if (!h) return undefined;
      // The same check as the window's own calls get.
      if (!parseInput(channel as Channel, input).success)
        return Promise.resolve({ ok: false, error: 'Invalid input.' });
      try {
        return Promise.resolve({
          ok: true,
          data: h(input as never),
        } as Result<unknown>);
      } catch (e) {
        return Promise.resolve({
          ok: false,
          error: (e as Error).message,
        } as Result<unknown>);
      }
    },
    isTemp: () => false,
    log: { info: () => undefined, warn: () => undefined },
    notify: () => undefined,
    appVersion: '2.0.0',
    edition: 'public',
  });
  phone = service.devices.pair('Test phone').device.id;
});

const ask = async (
  method: string,
  path: string,
  o: { body?: unknown; query?: Record<string, string>; remote?: boolean } = {},
) => {
  const r = await service.core.handle(phone, {
    method,
    path: `/api/v1/${path}`,
    query: o.query ?? {},
    json: () => Promise.resolve(o.body ?? null),
    remote: o.remote ?? false,
  });
  return {
    status: r.status,
    ...(r.body as { data?: any; code?: string; error?: string }),
  };
};
const ran = (channel: string) => calls.filter((c) => c.channel === channel).map((c) => c.input);

describe('the guides on a phone', () => {
  it('go from a kind of work to a topic to a guide, with its sources', async () => {
    const map = (await ask('GET', 'guides')).data;
    const w = map.workspaces[0];
    const topics = (await ask('GET', 'guides/topics', { query: { workspace: w.id } })).data.topics;
    const list = (
      await ask('GET', 'guides/topics', {
        query: { workspace: w.id, topic: topics[0].topic },
      })
    ).data;
    expect(list.entries[0]).toHaveProperty('evidence');
    const g = (await ask('GET', 'guides/read', { query: { id: list.entries[0].id } })).data;
    expect(g.title).toBe(list.entries[0].title);
    expect(g.body.length).toBeGreaterThan(50);
    expect(Array.isArray(g.sources)).toBe(true);
  });
  it('never show the Roblox ones, which need a project with its support on', async () => {
    expect((await ask('GET', 'guides')).data.workspaces.map((w: { id: string }) => w.id)).not.toContain('roblox');
    expect(ran('knowledge:map')).toEqual([{ projectId: null }]);
  });
  it('are searched, and say when nothing covers it', async () => {
    expect((await ask('GET', 'guides/search', { query: { q: 'sqlite backup' } })).data.entries.length).toBeGreaterThan(
      0,
    );
    expect((await ask('GET', 'guides/search', { query: { q: 'zzqqxx' } })).data).toMatchObject({
      entries: [],
      gap: 'none',
    });
  });
  it('refuse an id that is a path', async () => {
    for (const id of ['../../secrets', 'C:\\x', ''])
      expect((await ask('GET', 'guides/read', { query: { id } })).status).toBe(400);
    expect((await ask('GET', 'guides/read', { query: { id: 'web/none/none' } })).status).toBe(404);
  });
});

describe('what the AIs remember, on a phone', () => {
  it('shows what waits and what is known, without paths or keys', async () => {
    stored.push(note(4, 'approved', 'Builds are in C:\\Users\\someone\\work\\out, token=abcdefgh12345'));
    const m = (await ask('GET', 'memory')).data;
    expect(m.pending).toEqual([
      {
        id: '1',
        text: 'Fact 1',
        project: 'Skylark',
        chat: 'Offline forecasts',
      },
    ]);
    expect(m.known.map((n: { id: string }) => n.id)).toEqual(['2', '4']);
    expect(m.known[1].text).not.toMatch(/someone|abcdefgh/);
  });
  it('remembers a suggestion, turns one down and forgets a fact', async () => {
    expect((await ask('POST', 'memory/1', { body: { keep: true } })).status).toBe(200);
    expect((await ask('POST', 'memory/1', { body: { keep: false } })).status).toBe(200);
    expect((await ask('POST', 'memory/2', { body: { keep: false } })).status).toBe(200);
    expect(ran('notes:decide')).toEqual([
      { id: 1, approve: true },
      { id: 1, approve: false },
      { id: 2, approve: false },
    ]);
  });
  it('does not bring back what was turned down on the PC meanwhile', async () => {
    expect(await ask('POST', 'memory/3', { body: { keep: true } })).toMatchObject({ status: 409, code: 'changed' });
    expect((await ask('POST', 'memory/9', { body: { keep: false } })).status).toBe(404);
    expect(ran('notes:decide')).toEqual([]);
  });
  it('takes no yes to a fact that could not be read whole', async () => {
    stored.push(note(5, 'pending', 'word '.repeat(2000)));
    expect((await ask('GET', 'memory')).data.pending[1].answerOnPc).toBe(true);
    expect((await ask('POST', 'memory/5', { body: { keep: true } })).status).toBe(403);
    expect((await ask('POST', 'memory/5', { body: { keep: false } })).status).toBe(200);
  });
});

describe('from outside the home network, with this phone not allowed to approve', () => {
  it('reads, and changes nothing', async () => {
    service.devices.setApproveRemote(phone, false);
    expect((await ask('GET', 'memory', { remote: true })).status).toBe(200);
    expect((await ask('POST', 'memory/1', { body: { keep: true }, remote: true })).status).toBe(403);
    expect(
      (
        await ask('POST', 'plan-empty', {
          body: { value: 'wait' },
          remote: true,
        })
      ).status,
    ).toBe(403);
    expect([...ran('notes:decide'), ...ran('settings:setWhenPlanEmpty')]).toEqual([]);
  });
});

describe('a team on a phone', () => {
  it('says how far it is, and not what its tasks say', async () => {
    handlers['teams:list'] = () => [
      {
        id: 4,
        projectId: 1,
        folderId: 2,
        leadChatId: 7,
        builders: [8],
        jobs: { 8: { name: 'Screens', about: 'Everything you see' } },
        ideas: false,
        paused: null,
        stopAt: null,
        tasks: [
          {
            n: 1,
            title: 'The map',
            brief: 'PRIVATE',
            files: ['src/map.ts'],
            after: [],
            chatId: 8,
            state: 'doing',
            note: null,
            report: 'PRIVATE',
            holds: null,
          },
          {
            n: 2,
            title: 'Old idea',
            brief: '',
            files: [],
            after: [],
            chatId: null,
            state: 'dropped',
            note: null,
            report: null,
            holds: null,
          },
        ],
      },
    ];
    const r = (await ask('GET', 'teams')).data;
    expect(r).toEqual([
      {
        id: '4',
        projectId: '1',
        leadChatId: '7',
        builders: ['8'],
        jobs: { 8: 'Screens' },
        paused: null,
        tasks: [{ n: 1, title: 'The map', state: 'doing', chatId: '8' }],
      },
    ]);
  });
});

describe('what happens when a plan runs out', () => {
  it('is read without the other settings, and set', async () => {
    expect((await ask('GET', 'plan-empty')).data).toEqual({ value: 'ask' });
    expect((await ask('POST', 'plan-empty', { body: { value: 'wait' } })).data).toEqual({ value: 'wait' });
    expect((await ask('POST', 'plan-empty', { body: { value: 'pay' } })).status).toBe(400);
    expect(ran('settings:setWhenPlanEmpty')).toEqual([{ value: 'wait' }]);
  });
});

describe('a chat with no project', () => {
  it('goes to the place the PC has for them', async () => {
    const chat = {
      id: 9,
      projectId: 5,
      title: 'New chat',
      provider: 'claude',
      profileId: null,
      permissionMode: 'default',
      createdAt: '2026-12-30 10:00:00',
      activeAt: null,
    };
    handlers['projects:general'] = () => ({ id: 5 });
    handlers['chats:create'] = () => chat;
    handlers['chats:activity'] = () => [];
    handlers['chats:messagePage'] = () => ({ chat, messages: [], more: false });
    expect(
      await ask('POST', 'chats', {
        body: { projectId: null, provider: 'claude' },
      }),
    ).toMatchObject({
      status: 200,
      data: { id: '9', projectId: '5' },
    });
    expect(ran('chats:create')).toEqual([{ projectId: 5, provider: 'claude' }]);
    expect((await ask('POST', 'chats', { body: { provider: 'claude' } })).status).toBe(400);
  });
  it('is announced with the rest', async () => {
    expect((await ask('GET', 'hello')).data).toMatchObject({
      noProject: true,
      guides: true,
      memory: true,
      teams: true,
      planEmpty: true,
      huddleStop: true,
    });
  });
});

describe('"Stop and sum up" on a phone', () => {
  const st = (more: object) => ({ id: 3, round: 2, runIn: {}, members: [], ...more });
  const during = async (after: object) => {
    let now: object = st({ status: 'running' });
    handlers['huddle:list'] = () => [];
    handlers['huddle:get'] = () => now;
    handlers['huddle:stop'] = () => {
      // It winds down for a moment before it has stopped.
      setTimeout(() => (now = st({ status: 'stopped', ...after })), 300);
      return null;
    };
    handlers['huddle:finish'] = () => now;
    expect(await ask('POST', 'huddles/3/finish', { body: {} })).toMatchObject({ status: 200 });
    expect(ran('huddle:stop')).toEqual([{ id: 3 }]);
    expect(ran('huddle:finish')).toEqual([]);
    await new Promise((done) => setTimeout(done, 900));
    return ran('huddle:finish');
  };
  it('stops the ones who write, then has it written up', async () => {
    expect(await during({ ready: true, stoppedByMe: true })).toEqual([{ id: 3 }]);
  });
  it('only stops one where nobody has answered yet', async () => {
    expect(await during({ ready: false, stoppedByMe: false })).toEqual([]);
  });
});
