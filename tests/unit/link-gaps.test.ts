import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import https from 'node:https';
import type { DatabaseSync } from 'node:sqlite';
import { ChatManager } from '../../electron/chat/manager';
import type { Logger } from '../../electron/log';
import { FakeProvider } from '../../electron/providers/fake';
import type { Result } from '../../electron/shared/types';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { MessageQueue } from '../../electron/store/queue';
import { Store } from '../../electron/store/repo';
import { isPhoneSecretPath, phoneDiff, phoneLabel } from '../../electron/link/phone-safe';
import { LinkService } from '../../electron/link/service';

let settings: Map<string, unknown>;
let secret: string | null;
let calls: { channel: string; input: unknown }[];
let handlers: Record<string, (input: unknown) => unknown>;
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
    log: { info: () => undefined, warn: () => undefined },
    notify: () => undefined,
    appVersion: '1.3.1',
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
  return { port: st.port, key: (paired.data as { deviceKey: string }).deviceKey };
}

describe('phone-safe diff and secret path guards', () => {
  it('flags secret files and key paths while keeping ordinary files and .env.example', () => {
    expect(isPhoneSecretPath('.env')).toBe(true);
    expect(isPhoneSecretPath('apps/web/.env.production')).toBe(true);
    expect(isPhoneSecretPath('.env.local')).toBe(true);
    expect(isPhoneSecretPath('android/key.properties')).toBe(true);
    expect(isPhoneSecretPath('android/app/google-services.json')).toBe(true);
    expect(isPhoneSecretPath('certs/server.key')).toBe(true);
    expect(isPhoneSecretPath('certs/cert.pem')).toBe(true);
    expect(isPhoneSecretPath('.ssh/id_rsa')).toBe(true);
    expect(isPhoneSecretPath('.git/config')).toBe(true);
    expect(isPhoneSecretPath('config/service-account-prod.json')).toBe(true);

    expect(isPhoneSecretPath('.env.example')).toBe(false);
    expect(isPhoneSecretPath('src/secrets/redactor.ts')).toBe(false);
    expect(isPhoneSecretPath('lib/sync.dart')).toBe(false);
    expect(isPhoneSecretPath('README.md')).toBe(false);
  });

  it('scrubs absolute paths and keys in diffs and truncates long diffs', () => {
    const raw = [
      '@@ -1,2 +1,3 @@',
      '+const dir = "C:\\Users\\alice\\work\\repo\\file.ts";',
      '+const tok = "sk-ant-api03-12345678901234567890";',
      ...Array.from({ length: 60 }, (_, i) => `+line ${i}`),
    ].join('\n');
    const cleaned = phoneDiff(raw, 'C:\\Users\\alice', 500, 10);
    expect(cleaned.truncated).toBe(true);
    expect(cleaned.lineCount).toBe(63);
    expect(cleaned.text).not.toContain('alice');
    expect(cleaned.text).not.toContain('sk-ant-api03');
    expect(cleaned.text).toContain('[hidden]');
    expect(cleaned.text).toContain('repo/file.ts');
  });

  it('marks per-line truncation and never exceeds maxChars when appending ellipsis', () => {
    const longLine = `+${'a'.repeat(1500)}`;
    const one = phoneDiff(longLine, undefined, 48_000, 500);
    // Cut, but nothing in it was changed.
    expect(one).toMatchObject({ truncated: true, cleaned: false });
    expect(one.text).toHaveLength(1000);
    expect(one.text.endsWith('…')).toBe(true);

    const capped = phoneDiff(`+${'b'.repeat(200)}\n+${'c'.repeat(200)}`, undefined, 250, 500);
    expect(capped.truncated).toBe(true);
    expect(capped.text.length).toBeLessThanOrEqual(250);
  });

  it('strips emails and paths in phoneLabel before truncating', () => {
    expect(phoneLabel('alice@example.com', 60, undefined, 'Account')).toBe('Account');
    expect(phoneLabel('Work (bob@example.com)', 60, undefined, 'Account')).toBe('Work');
    expect(phoneLabel('C:\\Users\\alice\\work', 60, 'C:\\Users\\alice', 'Account')).toBe('work');
    // Email crossing the max boundary must be removed completely, never truncated into a partial address.
    const partial = phoneLabel('Notes for alice.smith@company.example', 20, undefined, 'Account');
    expect(partial).toBe('Notes for');
    expect(partial).not.toContain('alice');
  });
});

describe('MessageQueue.reorder and ChatManager.reorderQueued', () => {
  let db: DatabaseSync;
  let store: Store;
  let history: History;
  let queue: MessageQueue;
  let manager: ChatManager;
  let chatId: number;
  const emitted: unknown[] = [];

  beforeEach(() => {
    emitted.length = 0;
    db = openDatabase(':memory:');
    store = new Store(db);
    history = new History(db);
    queue = new MessageQueue(db);
    const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
    manager = new ChatManager({
      store,
      history,
      queue,
      providers: { claude: new FakeProvider('claude') },
      reviewDiff: async () => '',
      preamble: () => '',
      log,
      denyRules: () => [],
      emit: (_id, e) => emitted.push(e),
      notify: () => undefined,
    });
    chatId = store.createChat(store.addProject('C:\\code\\demo', 'demo').id, 'Test chat', 'claude').id;
  });

  afterEach(() => {
    manager.closeAll();
    db.close();
  });

  it('reorders queued items in SQLite, ignores unknown ids, and emits a queue event', () => {
    const a = queue.add(chatId, 'first');
    queue.add(chatId, 'second');
    const c = queue.add(chatId, 'third');
    const next = manager.reorderQueued(chatId, [c.id, 999999, a.id]);
    expect(next.map((q) => q.text)).toEqual(['third', 'first', 'second']);
    expect(queue.list(chatId).map((q) => q.text)).toEqual(['third', 'first', 'second']);
    expect(emitted.at(-1)).toMatchObject({ kind: 'queue' });
  });
});

describe('Desktop link phone gaps (#3, #6, #9, #10, #14)', () => {
  let queueItems: {
    id: number;
    chatId: number;
    text: string;
    attachmentIds: number[];
    fromChat: null;
    priority: 'normal';
    topic: null;
    createdAt: string;
  }[];
  let pinnedIds: Set<number>;

  beforeEach(() => {
    settings = new Map();
    secret = null;
    calls = [];
    pinnedIds = new Set([1]);
    queueItems = [
      {
        id: 10,
        chatId: 7,
        text: 'First queued',
        attachmentIds: [],
        fromChat: null,
        priority: 'normal',
        topic: null,
        createdAt: '2026-12-26 10:00:00',
      },
      {
        id: 11,
        chatId: 7,
        text: 'Second queued',
        attachmentIds: [],
        fromChat: null,
        priority: 'normal',
        topic: null,
        createdAt: '2026-12-26 10:01:00',
      },
    ];
    handlers = {
      'projects:list': () => [
        { id: 1, name: 'Atlas', path: 'C:/work/atlas', pinned: pinnedIds.has(1) },
        { id: 2, name: 'Lantern', path: 'C:/work/lantern', pinned: pinnedIds.has(2) },
      ],
      'projects:setPinned': (i) => {
        const { id, pinned } = i as { id: number; pinned: boolean };
        if (pinned) pinnedIds.add(id);
        else pinnedIds.delete(id);
        return { id, name: id === 1 ? 'Atlas' : 'Lantern', pinned };
      },
      'chats:queueList': () => queueItems,
      'chats:queueReorder': (i) => {
        const { ids } = i as { chatId: number; ids: number[] };
        const byId = new Map(queueItems.map((q) => [q.id, q]));
        const next = ids.map((id) => byId.get(id)).filter((q): q is (typeof queueItems)[number] => Boolean(q));
        for (const q of queueItems) if (!ids.includes(q.id)) next.push(q);
        queueItems = next;
        return queueItems;
      },
      'git:phoneChanges': () => ({
        branch: 'nightport/sync-7',
        base: 'main',
        ahead: 1,
        behind: 0,
        isWorktree: true,
        files: [
          { path: 'lib/sync.dart', name: 'sync.dart', kind: 'changed', added: 14, removed: 3, origPath: null },
          { path: 'lib/new.dart', name: 'new.dart', kind: 'new', added: 40, removed: 0, origPath: null },
          // Belt-and-suspenders: even if a handler leaked .env or a rename from .env, LinkService strips it too.
          { path: '.env.local', name: '.env.local', kind: 'changed', added: 1, removed: 0, origPath: null },
          { path: 'public.txt', name: 'public.txt', kind: 'renamed', added: 0, removed: 0, origPath: '.env' },
        ],
        total: 4,
        hiddenCount: 1,
      }),
      'git:phoneDiff': (i) => {
        const { path } = i as { path: string };
        return {
          path,
          diff: '@@ -1 +1,2 @@\n-old\n+new C:\\Users\\bob\\proj\\lib\\sync.dart sk-test-12345678901234567890',
          binary: false,
          tooLarge: false,
          untracked: false,
        };
      },
      'skills:list': () => ({
        vault: [],
        claude: null,
        listTokens: 320,
        cards: [
          {
            name: 'plan-first',
            title: 'Plan first',
            group: 'Plan',
            description: 'Long description',
            does: 'Write a short plan in C:\\Users\\bob\\notes for bob@example.com before coding',
            when: '',
            mode: 'always',
            source: 'nightport',
            folder: 'C:\\Users\\bob\\Nightport\\skills\\plan-first',
            asks: [],
            uses: 5,
            lastUsedAt: null,
            lastChatId: null,
          },
          {
            name: 'disabled-one',
            title: 'Off skill',
            group: 'Build',
            description: 'Hidden',
            does: 'Should not be sent',
            when: '',
            mode: 'off',
            source: 'nightport',
            folder: null,
            asks: [],
            uses: 0,
            lastUsedAt: null,
            lastChatId: null,
          },
          {
            name: '../bad skill',
            title: 'Bad',
            group: 'Build',
            description: 'Invalid name',
            does: 'Dropped by SKILL_ID validation',
            when: '',
            mode: 'fits',
            source: 'yours',
            folder: null,
            asks: [],
            uses: 0,
            lastUsedAt: null,
            lastChatId: null,
          },
        ],
      }),
      'accounts:list': () => [
        {
          id: 'default',
          provider: 'claude',
          name: 'Personal',
          builtIn: true,
          forNewChats: true,
          isHelper: false,
          folder: 'C:\\Users\\bob\\.claude',
        },
        {
          id: 'work',
          provider: 'claude',
          name: 'bob@example.com',
          builtIn: false,
          forNewChats: false,
          isHelper: false,
          folder: 'C:\\Users\\bob\\work\\.claude',
        },
        {
          id: 'default',
          provider: 'codex',
          name: 'Default',
          builtIn: true,
          forNewChats: true,
          isHelper: false,
          folder: 'C:\\Users\\bob\\.codex',
        },
      ],
      'providers:limits': (i) => {
        const { provider, accountId } = i as { provider: string; accountId: string | null };
        if (provider === 'claude' && accountId === null) {
          return {
            available: true,
            plan: 'max',
            windows: [{ id: 'five_hour', label: 'Session', usedPercent: 34, resetsAt: '2026-12-26T23:00:00Z' }],
            note: null,
            checkedAt: 1766700000000,
          };
        }
        if (provider === 'claude' && accountId === 'work') {
          return {
            available: true,
            plan: 'pro',
            windows: [{ id: 'seven_day', label: 'Weekly', usedPercent: 72, resetsAt: '2026-12-30T06:00:00Z' }],
            note: null,
            checkedAt: 1766700000000,
          };
        }
        if (provider === 'codex') {
          return {
            available: true,
            plan: 'plus',
            windows: [{ id: 'five_hour', label: '5h', usedPercent: 12, resetsAt: '2026-12-26T22:00:00Z' }],
            note: null,
            checkedAt: 1766700000000,
          };
        }
        return null;
      },
    };
    service = make();
  });

  afterEach(() => service.close());

  it('announces all five capabilities in hello', async () => {
    const { port, key } = await startAndPair();
    const res = await request('GET', port, key, '/api/v1/hello');
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({
      projectPinned: true,
      changes: true,
      queueReorder: true,
      skills: true,
      accountUsage: true,
    });
  });

  it('sends pinned on projects and toggles pinning via POST /api/v1/projects/:id/pin', async () => {
    const { port, key } = await startAndPair();
    const list1 = await request('GET', port, key, '/api/v1/projects');
    expect(list1.data).toEqual([
      { id: '1', name: 'Atlas', pinned: true, leadChatId: null },
      { id: '2', name: 'Lantern', pinned: false, leadChatId: null },
    ]);
    const pin = await request('POST', port, key, '/api/v1/projects/2/pin', { pinned: true });
    expect(pin.ok).toBe(true);
    expect(pin.data).toEqual({ id: '2', name: 'Lantern', pinned: true });
    const bad = await request('POST', port, key, '/api/v1/projects/2/pin', { pinned: 'yes' });
    expect(bad.status).toBe(400);
  });

  it('serves read-only changes, filters secrets, refuses .env diffs, and scrubs paths/keys', async () => {
    const { port, key } = await startAndPair();
    const changes = await request('GET', port, key, '/api/v1/chats/7/changes');
    expect(changes.ok).toBe(true);
    const data = changes.data as { branch: string; files: { path: string; kind: string }[]; hiddenCount: number };
    expect(data.branch).toBe('nightport/sync-7');
    expect(data.files.map((f) => [f.path, f.kind])).toEqual([
      ['lib/sync.dart', 'changed'],
      ['lib/new.dart', 'new'],
    ]);
    // 1 from handler + 2 stripped by LinkService belt-and-suspenders check (.env.local + rename from .env)
    expect(data.hiddenCount).toBe(3);
    expect(changes.data).toMatchObject({ total: 2, truncated: false });

    // Nothing said about filters where none were off. Their names are the project's: few, short and cleaned.
    expect(changes.data).not.toHaveProperty('filtersOff');
    const plain = handlers['git:phoneChanges']!;
    const names = ['lfs', 'key sk-test-12345678901234567890', 'x'.repeat(90), 'd', 'e', 'f'];
    handlers['git:phoneChanges'] = (i) => ({ ...(plain(i) as object), filtersOff: names });
    const { filtersOff } = (await request('GET', port, key, '/api/v1/chats/7/changes')).data as {
      filtersOff: string[];
    };
    expect(filtersOff).toHaveLength(5);
    expect(filtersOff[0]).toBe('lfs');
    expect(filtersOff[1]).not.toContain('sk-test-');
    expect(filtersOff[2]!.length).toBeLessThanOrEqual(41);

    // Secret file diff must be refused with 403 without even invoking git:phoneDiff.
    calls.length = 0;
    const secretDiff = await request('GET', port, key, '/api/v1/chats/7/changes/diff?path=.env');
    expect(secretDiff.status).toBe(403);
    expect(secretDiff.code).toBe('forbidden');
    expect(calls.some((c) => c.channel === 'git:phoneDiff')).toBe(false);

    // Traversal must be refused with 400.
    const traversal = await request('GET', port, key, '/api/v1/chats/7/changes/diff?path=..%2Fsecret.txt');
    expect(traversal.status).toBe(400);

    // Valid diff is scrubbed of home paths and API keys.
    const okDiff = await request('GET', port, key, '/api/v1/chats/7/changes/diff?path=lib%2Fsync.dart');
    expect(okDiff.ok).toBe(true);
    const diffData = okDiff.data as { path: string; diff: string; truncated: boolean };
    expect(diffData.path).toBe('lib/sync.dart');
    expect(diffData.diff).not.toContain('bob');
    expect(diffData.diff).not.toContain('sk-test-');
    expect(diffData.diff).toContain('[hidden]');
    expect(okDiff.data).toMatchObject({ cleaned: true });
  });

  it('reorders queued messages and rejects invalid or duplicate ids', async () => {
    const { port, key } = await startAndPair();
    const reordered = await request('POST', port, key, '/api/v1/chats/7/queue/reorder', { ids: ['11', '10'] });
    expect(reordered.ok).toBe(true);
    expect((reordered.data as { id: string }[]).map((q) => q.id)).toEqual(['11', '10']);

    const many = Array.from({ length: 45 }, (_, i) => String(100 + i));
    const okMany = await request('POST', port, key, '/api/v1/chats/7/queue/reorder', { ids: many });
    expect(okMany.ok).toBe(true);

    const dup = await request('POST', port, key, '/api/v1/chats/7/queue/reorder', { ids: ['11', '11'] });
    expect(dup.status).toBe(400);
    const empty = await request('POST', port, key, '/api/v1/chats/7/queue/reorder', { ids: [] });
    expect(empty.status).toBe(400);
  });

  it('lists active skills with phone-safe text and no disk paths', async () => {
    const { port, key } = await startAndPair();
    const res = await request('GET', port, key, '/api/v1/skills');
    expect(res.ok).toBe(true);
    const list = res.data as Record<string, unknown>[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'plan-first', title: 'Plan first', group: 'Plan', mode: 'always', uses: 5 });
    expect(JSON.stringify(list)).not.toContain('bob');
    expect(JSON.stringify(list)).not.toContain('bob@example.com');
    expect(list[0]).not.toHaveProperty('folder');
  });

  it('lists per-account plan usage without exposing folders or emails and passes refresh', async () => {
    const { port, key } = await startAndPair();
    const res = await request('GET', port, key, '/api/v1/usage/accounts?refresh=1');
    expect(res.ok).toBe(true);
    const body = res.data as { accounts: { provider: string; name: string; plan: string; windows: unknown[] }[] };
    expect(body.accounts).toHaveLength(3);
    expect(body.accounts.map((a) => [a.provider, a.name, a.plan])).toEqual([
      ['claude', 'Personal', 'Max'],
      ['claude', 'Account', 'Pro'],
      ['codex', '', 'Plus'],
    ]);
    expect(JSON.stringify(body)).not.toContain('C:\\Users');
    expect(JSON.stringify(body)).not.toContain('bob@example.com');
    expect(
      calls.some((c) => c.channel === 'providers:limits' && (c.input as { refresh?: boolean }).refresh === true),
    ).toBe(true);
  });
});
