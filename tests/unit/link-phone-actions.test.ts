// What a phone may do with a chat since 2.0: rename, archive and delete it, keep its changes, make it ask more
// often, and see why it stopped. Each through the window's own checked call.
import { beforeEach, describe, expect, it } from 'vitest';
import type { Result, UiEvent } from '../../electron/shared/types';
import { LinkService } from '../../electron/link/service';

let calls: { channel: string; input: unknown }[];
let handlers: Record<string, (input: never) => unknown>;
let service: LinkService;
let phone: string;

const chat = (over: Record<string, unknown> = {}) => ({
  id: 7,
  projectId: 1,
  title: 'Offline forecasts',
  provider: 'claude',
  profileId: null,
  permissionMode: 'acceptEdits',
  createdAt: '2026-12-30 10:00:00',
  activeAt: '2026-12-30 11:00:00',
  ...over,
});
const change = (path: string) => ({ path, name: path, kind: 'changed', added: 1, removed: 0, origPath: null });

beforeEach(() => {
  const settings = new Map<string, unknown>();
  const secrets = new Map<string, string | null>();
  calls = [];
  handlers = {
    'recording:get': () => ({ on: false }),
    'chats:activity': () => [],
    'chats:queueList': () => [],
    'chats:messagePage': () => ({ chat: chat(), messages: [], more: false }),
    'chats:archive': () => null,
    'chats:deleteForever': () => null,
    'git:commit': () => ({ sha: 'abc1234' }),
  };
  service = new LinkService({
    settings: {
      getSetting: <T>(k: string, f: T) => (settings.has(k) ? (settings.get(k) as T) : f),
      setSetting: (k, v) => void settings.set(k, v),
    },
    secrets: { get: (n) => secrets.get(n) ?? null, set: (n, v) => void secrets.set(n, v) },
    call: (channel, input) => {
      calls.push({ channel, input });
      const h = handlers[channel];
      if (!h) return undefined;
      try {
        return Promise.resolve({ ok: true, data: h(input as never) } as Result<unknown>);
      } catch (e) {
        return Promise.resolve({ ok: false, error: (e as Error).message } as Result<unknown>);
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

const ask = async (method: string, path: string, body?: unknown, remote = false) => {
  const r = await service.core.handle(phone, {
    method,
    path: `/api/v1/${path}`,
    json: () => Promise.resolve(body ?? null),
    remote,
  });
  return { status: r.status, ...(r.body as { data?: unknown; code?: string; error?: string }) };
};
const ran = (channel: string) => calls.filter((c) => c.channel === channel).map((c) => c.input);

describe('a chat from the phone', () => {
  it('gets another name', async () => {
    handlers['chats:rename'] = (i: { title: string }) => chat({ title: i.title });
    expect(await ask('POST', 'chats/7/rename', { title: '  Forecasts ' })).toMatchObject({
      status: 200,
      data: { id: '7', title: 'Forecasts' },
    });
    expect((await ask('POST', 'chats/7/rename', { title: ' ' })).status).toBe(400);
    expect(ran('chats:rename')).toEqual([{ id: 7, title: 'Forecasts' }]);
  });

  for (const [what, channel] of [
    ['archive', 'chats:archive'],
    ['delete', 'chats:deleteForever'],
  ] as const)
    it(`${what}: says first what of its own copy would go, and does it once the phone is sure`, async () => {
      handlers['chats:archiveCheck'] = () => ({
        isWorktree: true,
        uncommitted: ['a.ts', 'b.ts'],
        unmerged: [{ sha: '1' }],
        checkpoints: [],
      });
      expect((await ask('POST', `chats/7/${what}`, {})).data).toEqual({
        done: false,
        loses: { files: 2, commits: 1, points: 0 },
      });
      expect(ran(channel)).toEqual([]);
      expect((await ask('POST', `chats/7/${what}`, { sure: true })).data).toEqual({ done: true });
      expect(ran(channel)).toEqual([{ id: 7 }]);
    });

  it('archives at once what works in the project folder itself', async () => {
    handlers['chats:archiveCheck'] = () => ({ isWorktree: false, uncommitted: [], unmerged: [], checkpoints: [] });
    expect((await ask('POST', 'chats/7/archive', {})).data).toEqual({ done: true });
  });

  it('away from home with its switch off it archives, deletes and loosens nothing, and hears why', async () => {
    service.devices.setApproveRemote(phone, false);
    for (const [path, body] of [
      ['archive', {}],
      ['delete', { sure: true }],
      ['options', { permissionMode: 'default' }],
    ] as const) {
      const r = await ask('POST', `chats/7/${path}`, body, true);
      expect(r).toMatchObject({ status: 403, code: 'forbidden' });
      expect(r.error).toContain('outside your network');
    }
    expect(calls).toEqual([]);
    expect((await ask('GET', 'hello', undefined, true)).data).toMatchObject({ mayApproveAway: false });
  });

  it('a talk is started and finished from away only with the switch on, and at home as before', async () => {
    const talk = { id: 3, chatId: 7, topic: 'Tides', status: 'done', members: [7], runIn: {}, round: 1, startedAt: 1 };
    handlers['huddle:startChat'] = () => ({ ...talk, status: 'running' });
    handlers['huddle:get'] = () => talk;
    handlers['huddle:finish'] = () => talk;
    handlers['huddle:list'] = () => [];
    const start = (remote: boolean) =>
      ask('POST', 'chats/7/huddle', { topic: 'Tides', providers: ['codex'], mode: 'plan' }, remote);
    service.devices.setApproveRemote(phone, false);
    for (const r of [await start(true), await ask('POST', 'huddles/3/finish', {}, true)]) {
      expect(r).toMatchObject({ status: 403, code: 'forbidden' });
      expect(r.error).toContain('outside your network');
    }
    expect(calls).toEqual([]);
    expect((await start(false)).status).toBe(200);
    expect((await ask('POST', 'huddles/3/finish', {}, false)).status).toBe(200);
    service.devices.setApproveRemote(phone, true);
    expect((await start(true)).status).toBe(200);
    expect((await ask('POST', 'huddles/3/finish', {}, true)).status).toBe(200);
    expect(ran('huddle:startChat')).toHaveLength(2);
    expect(ran('huddle:finish')).toHaveLength(2);
  });

  it('says why it stopped, and waits for its plan', async () => {
    const plan = { kind: 'plan', backAt: 1_800_000_000_000, goesOn: null };
    handlers['chats:trouble'] = () => plan;
    handlers['chats:waitForPlan'] = () => ({ ...plan, goesOn: { id: 3, at: 1_800_000_060_000 } });
    expect((await ask('GET', 'chats/7/trouble')).data).toEqual({ kind: 'plan', backAt: plan.backAt, goesOnAt: null });
    expect((await ask('POST', 'chats/7/wait-for-plan')).data).toMatchObject({ goesOnAt: 1_800_000_060_000 });
  });

  it('a list says which stand still, read once until something happens in the chat', async () => {
    let text = 'You have hit your usage limit.';
    handlers['chats:list'] = () => [chat()];
    handlers['projects:list'] = () => [{ id: 1, name: 'Skylark' }];
    handlers['chats:messagePage'] = () => ({
      chat: chat(),
      messages: [{ type: 'message', id: 1, author: 'app', kind: 'error', text }],
      more: false,
    });
    const ended = async () => ((await ask('GET', 'chats')).data as { ended: unknown }[])[0]!.ended;
    expect(await ended()).toBe('plan');
    text = 'The connection was lost.';
    expect(await ended()).toBe('plan');
    service.chatEvent(7, { kind: 'busy', busy: false } as UiEvent);
    expect(await ended()).toBe('stopped');
  });
});

describe('what an AI may do, from the phone', () => {
  const set = (permissionMode: string, now: Record<string, unknown> = {}) => {
    handlers['chats:messagePage'] = () => ({ chat: chat(now), messages: [], more: false });
    handlers['chats:setOptions'] = (i: { permissionMode: string }) =>
      chat({ ...now, permissionMode: i.permissionMode });
    return ask('POST', 'chats/7/options', { permissionMode });
  };

  it('gets stricter', async () => {
    expect((await set('plan')).data).toMatchObject({ permissionMode: 'plan' });
    expect((await set('default', { permissionMode: 'fullAuto' })).data).toMatchObject({ permissionMode: 'default' });
    // Claude asks on each step there.
    expect((await set('default', { permissionMode: 'plan' })).status).toBe(200);
  });

  it('never gets looser', async () => {
    for (const mode of ['acceptEdits', 'auto', 'fullAuto', 'bypassPermissions'])
      expect((await set(mode)).status, mode).toBe(400);
    // ChatGPT can't ask: from looking only to that would be more, not the same.
    expect((await set('default', { provider: 'codex', permissionMode: 'plan' })).status).toBe(400);
    expect((await set('plan', { provider: 'gemini' })).status).toBe(400);
    expect(ran('chats:setOptions')).toEqual([]);
  });
});

describe('keeping changes from the phone', () => {
  const keep = (files: unknown, remote = false, seen: string | null = 's1') =>
    ask('POST', 'chats/7/changes/keep', { message: 'Forecasts work offline', files, seen }, remote);
  const there = (files: ReturnType<typeof change>[], hiddenCount = 0) =>
    (handlers['git:phoneChanges'] = () => ({ files, total: files.length, hiddenCount, seen: 's1' }));

  it('commits exactly what the phone showed', async () => {
    there([change('src\\a.ts'), change('b.ts')]);
    expect((await keep(['src/a.ts', 'b.ts'])).data).toEqual({ kept: 2 });
    expect(ran('git:commit')).toEqual([{ chatId: 7, message: 'Forecasts work offline', all: true }]);
  });

  it('commits nothing when another file changed meanwhile', async () => {
    there([change('a.ts'), change('b.ts')]);
    expect(await keep(['a.ts'])).toMatchObject({ status: 409, code: 'changed' });
    there([change('a.ts')]);
    expect(await keep(['a.ts', 'b.ts'])).toMatchObject({ status: 409 });
    expect(await keep([])).toMatchObject({ status: 400 });
    expect(await keep(['a.ts'], false, null)).toMatchObject({ status: 400 });
    expect(ran('git:commit')).toEqual([]);
  });

  it('commits nothing when one of them was written again since the phone read it', async () => {
    there([change('a.ts')]);
    expect(await keep(['a.ts'], false, 's0')).toMatchObject({ status: 409, code: 'changed' });
    expect(ran('git:commit')).toEqual([]);
  });

  it('commits nothing with a file that may hold a key, which the phone never saw', async () => {
    there([change('a.ts')], 1);
    expect(await keep(['a.ts'])).toMatchObject({ status: 403, code: 'forbidden' });
    expect(ran('git:commit')).toEqual([]);
  });

  it('needs the switch that lets this phone approve, at home too', async () => {
    there([change('a.ts')]);
    service.devices.setApproveRemote(phone, false);
    expect(await keep(['a.ts'])).toMatchObject({ status: 403, code: 'forbidden' });
    service.devices.setApproveRemote(phone, true);
    expect((await keep(['a.ts'], true)).status).toBe(200);
  });
});

describe('who answers a chat', () => {
  beforeEach(() => {
    handlers['chats:switchTo'] = (i: { provider: string }) => chat({ provider: i.provider, permissionMode: 'auto' });
    handlers['chats:setOptions'] = (i: { permissionMode: string }) => chat({ permissionMode: i.permissionMode });
  });

  const isNow = (over: Record<string, unknown>) =>
    (handlers['chats:messagePage'] = () => ({ chat: chat(over), messages: [], more: false }));

  it('changes by the window its own call', async () => {
    isNow({ permissionMode: 'auto' });
    expect(await ask('POST', 'chats/7/switch', { provider: 'gemini' })).toMatchObject({
      status: 200,
      data: { id: '7', provider: 'gemini' },
    });
    expect((await ask('POST', 'chats/7/switch', { profileId: 'p1' })).status).toBe(200);
    expect(ran('chats:switchTo')).toEqual([
      { chatId: 7, provider: 'gemini' },
      { chatId: 7, provider: 'api', profileId: 'p1' },
    ]);
    for (const bad of [{}, { provider: 'claude-api' }, { provider: 'claude', profileId: 'p1' }, { provider: 7 }])
      expect((await ask('POST', 'chats/7/switch', bad)).status).toBe(400);
    expect(ran('chats:switchTo')).toHaveLength(2);
  });

  it('one that looks only or asks first never goes to an AI that can do neither, at home or away', async () => {
    service.devices.setApproveRemote(phone, true);
    for (const now of [
      { permissionMode: 'plan' },
      { permissionMode: 'default' },
      { permissionMode: 'acceptEdits' },
      { provider: 'codex', permissionMode: 'plan' },
      { provider: 'ollama', permissionMode: 'default' },
      { provider: 'api', profileId: 'p1', permissionMode: 'auto' },
    ])
      for (const away of [false, true]) {
        isNow(now);
        expect(await ask('POST', 'chats/7/switch', { provider: 'gemini' }, away)).toMatchObject({
          status: 400,
          error: expect.stringContaining('on your computer'),
        });
      }
    expect(ran('chats:switchTo')).toEqual([]);
    // ChatGPT can look only: the call itself holds the chat to that (chats:switchTo, asked from a phone).
    expect((await ask('POST', 'chats/7/switch', { provider: 'codex' })).status).toBe(200);
  });
});

describe('what stands in the way', () => {
  const all = [
    ['rename', { title: 'x' }],
    ['archive', { sure: true }],
    ['delete', { sure: true }],
    ['switch', { provider: 'claude' }],
    ['changes/keep', { message: 'x', files: ['a.ts'], seen: 's1' }],
  ] as const;

  it('a phone that was removed on the PC does nothing more', async () => {
    service.devices.revoke(phone);
    for (const [path, body] of all) expect((await ask('POST', `chats/7/${path}`, body)).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it('a switch turned off while the phone is connected counts from the next call', async () => {
    handlers['git:phoneChanges'] = () => ({ files: [change('a.ts')], total: 1, hiddenCount: 0, seen: 's1' });
    service.devices.setApproveRemote(phone, true);
    expect((await ask('POST', 'chats/7/archive', { sure: true }, true)).status).toBe(200);
    service.devices.setApproveRemote(phone, false);
    for (const [path, body] of all.slice(1))
      expect((await ask('POST', `chats/7/${path}`, body, true)).status).toBe(403);
    expect(ran('chats:archive')).toHaveLength(1);
    expect(ran('chats:deleteForever')).toEqual([]);
    expect(ran('git:commit')).toEqual([]);
  });

  it('the same changes are kept once, however often it is pressed', async () => {
    service.devices.setApproveRemote(phone, true);
    let files = [change('a.ts')];
    handlers['git:phoneChanges'] = () => ({ files, total: files.length, hiddenCount: 0, seen: 's1' });
    handlers['git:commit'] = () => {
      files = [];
      return { sha: 'abc1234' };
    };
    const keep = { message: 'x', files: ['a.ts'], seen: 's1' };
    expect((await ask('POST', 'chats/7/changes/keep', keep)).status).toBe(200);
    expect(await ask('POST', 'chats/7/changes/keep', keep)).toMatchObject({ status: 409, code: 'changed' });
    expect(ran('git:commit')).toHaveLength(1);
  });

  it('a chat that is gone says so', async () => {
    const gone = () => {
      throw new Error('That chat no longer exists.');
    };
    for (const c of ['chats:rename', 'chats:archive', 'chats:deleteForever', 'chats:archiveCheck', 'git:phoneChanges'])
      handlers[c] = gone;
    service.devices.setApproveRemote(phone, true);
    for (const [path, body] of all.filter(([p]) => p !== 'switch')) {
      const r = await ask('POST', `chats/99/${path}`, body);
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(r.error).toContain('no longer exists');
    }
  });
});
