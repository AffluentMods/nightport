// A chat that was archived, or whose project was removed, is closed to a phone, also where a call names it in its query
// or its body. So is one of the computer's own scratch chats.
import { beforeEach, describe, expect, it } from 'vitest';
import { LinkService } from '../../electron/link/service';
import type { Result } from '../../electron/shared/types';

const OPEN = 7;
const ARCHIVED = 8;
const REMOVED = 9;
const SCRATCH = 10;

let calls: string[];
let away: Map<number, 'chat' | 'project'>;
let talk: Record<string, unknown>;
let service: LinkService;
let phone: string;

beforeEach(() => {
  const settings = new Map<string, unknown>();
  const secrets = new Map<string, string | null>();
  calls = [];
  away = new Map([
    [ARCHIVED, 'chat'],
    [REMOVED, 'project'],
  ]);
  talk = { id: 3, chatId: OPEN, topic: 'Tides', status: 'done', members: [OPEN], runIn: {}, round: 1, startedAt: 1 };
  const answers: Record<string, () => unknown> = {
    'attachments:addData': () => ({ id: 1, name: 'a.txt', mime: 'text/plain' }),
    'chats:queueMove': () => ({ queued: true }),
    'chats:queueList': () => [],
    'huddle:get': () => talk,
    'huddle:list': () => [],
    'chats:activity': () => [],
  };
  service = new LinkService({
    settings: {
      getSetting: <T>(k: string, f: T) => (settings.has(k) ? (settings.get(k) as T) : f),
      setSetting: (k, v) => void settings.set(k, v),
    },
    secrets: { get: (n) => secrets.get(n) ?? null, set: (n, v) => void secrets.set(n, v) },
    call: (channel) => {
      calls.push(channel);
      return Promise.resolve({ ok: true, data: answers[channel]?.() ?? null } as Result<unknown>);
    },
    isTemp: (id) => id === SCRATCH,
    isHuddleChat: () => false,
    putAway: (id) => away.get(id) ?? null,
    log: { info: () => undefined, warn: () => undefined },
    notify: () => undefined,
    appVersion: '2.0.0',
    edition: 'public',
  });
  phone = service.devices.pair('Test phone').device.id;
});

const answer = (r: { status: number; body: unknown }) => `${r.status} ${(r.body as { code?: string }).code ?? 'ok'}`;
const post = async (path: string, body: unknown) =>
  answer(
    await service.core.handle(phone, { method: 'POST', path: `/api/v1/${path}`, json: () => Promise.resolve(body) }),
  );

describe('a file for a chat', () => {
  let read = 0;
  const upload = async (chatId: number, meanwhile = () => {}) => {
    read = 0;
    return answer(
      await service.core.handle(phone, {
        method: 'POST',
        path: '/api/v1/attachments',
        query: { chatId: String(chatId), name: 'a.txt' },
        upload: {
          mime: 'text/plain',
          declaredBytes: 2,
          read: () => {
            read++;
            meanwhile();
            return Promise.resolve(Buffer.from('hi'));
          },
        },
      }),
    );
  };

  it('goes to an open one', async () => {
    expect(await upload(OPEN)).toBe('200 ok');
    expect(calls).toEqual(['attachments:addData']);
  });

  it('is refused for a closed or hidden one before any of it is read', async () => {
    for (const [chat, why] of [
      [ARCHIVED, '409 archived'],
      [REMOVED, '409 archived'],
      [SCRATCH, '404 not_found'],
    ] as const) {
      expect(await upload(chat), String(chat)).toBe(why);
      expect(read).toBe(0);
    }
    expect(calls).toEqual([]);
  });

  it('is not kept when the chat was archived while it was on its way', async () => {
    expect(await upload(OPEN, () => away.set(OPEN, 'chat'))).toBe('409 archived');
    expect(calls).toEqual([]);
  });
});

it('a waiting message moves to an open chat only', async () => {
  expect(await post(`chats/${OPEN}/queue/1/move`, { toChatId: String(OPEN) })).toBe('200 ok');
  calls = [];
  expect(await post(`chats/${OPEN}/queue/1/move`, { toChatId: String(ARCHIVED) })).toBe('409 archived');
  expect(await post(`chats/${OPEN}/queue/1/move`, { toChatId: String(REMOVED) })).toBe('409 archived');
  expect(await post(`chats/${OPEN}/queue/1/move`, { toChatId: String(SCRATCH) })).toBe('404 not_found');
  expect(calls).toEqual([]);
});

describe('a talk', () => {
  const say = () => post('huddles/3/say', { text: 'Go on' });
  const finish = () => post('huddles/3/finish', {});

  it('goes on and ends while its chats are open', async () => {
    expect([await say(), await finish()]).toEqual(['200 ok', '200 ok']);
    expect(calls).toEqual(expect.arrayContaining(['huddle:continue', 'huddle:finish']));
  });

  for (const [what, over] of [
    ['the chat it is in is archived', { chatId: ARCHIVED }],
    ["a member's project is removed", { chatId: null, members: [OPEN, REMOVED] }],
    ['a member answers in a closed chat', { runIn: { [OPEN]: ARCHIVED } }],
  ] as const)
    it(`is closed when ${what}, over or still going`, async () => {
      for (const status of ['done', 'running']) {
        talk = { ...talk, ...over, status };
        expect([await say(), await finish()], status).toEqual(['409 archived', '409 archived']);
      }
      expect(new Set(calls)).toEqual(new Set(['huddle:get']));
    });
});

it('a file of a hidden chat is not served, nor a preview of it, before anything else is asked', async () => {
  const get = async (path: string) =>
    answer(await service.core.handle(phone, { method: 'GET', path: `/api/v1/attachments/${path}` }));
  const named = (kind: string, chat: number, file: string) =>
    `${kind}${chat}.${Buffer.from(file).toString('base64url')}`;
  for (const id of [
    named('w', SCRATCH, 'notes.txt'),
    named('c', SCRATCH, 'files/notes.txt'),
    // A name that would be refused in other words.
    named('w', SCRATCH, 'id_rsa'),
  ])
    for (const path of [id, `${id}/preview`]) expect(await get(path), path).toBe('404 not_found');
  expect(await get(named('w', ARCHIVED, 'notes.txt'))).toBe('409 archived');
  expect(calls).toEqual([]);
});
