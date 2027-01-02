import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import https from 'node:https';
import type { DatabaseSync } from 'node:sqlite';
import type { PermissionRequest, Result } from '../../electron/shared/types';
import { contract } from '../../electron/ipc/contract';
import { TaskBoard } from '../../electron/chat/tasks';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { phoneText } from '../../electron/link/phone-safe';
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

describe('phone gaps part 2: #5 guest chat approvals', () => {
  beforeEach(() => {
    settings = new Map();
    secret = null;
    calls = [];
    tempIds = new Set([42, 99]);
    huddleGuestIds = new Set([42]);
    handlers = {
      'recording:get': () => ({ on: false }),
      'projects:list': () => [{ id: 1, name: 'Atlas', pinned: false }],
      'chats:activity': () => [{ chatId: 42, busy: true, waiting: 1 }],
      'chats:messagePage': (raw) => {
        const { chatId } = raw as { chatId: number };
        if (chatId === 42) {
          return {
            chat: {
              id: 42,
              projectId: 1,
              title: 'Huddle · Codex with Release notes',
              provider: 'codex',
              profileId: null,
              createdAt: '2026-12-26 10:00:00',
            },
            messages: [],
            more: false,
          };
        }
        return {
          chat: {
            id: chatId,
            projectId: 1,
            title: 'Release notes',
            provider: 'claude',
            profileId: null,
            createdAt: '2026-12-26 10:00:00',
          },
          messages: [],
          more: false,
        };
      },
      'chats:snapshot': (raw) => {
        const { chatId } = raw as { chatId: number };
        const pending: PermissionRequest[] =
          chatId === 42
            ? [
                {
                  requestId: 'req-guest-1',
                  toolUseId: 'tu-1',
                  tool: 'Bash',
                  title: 'Allow Bash?',
                  description: 'Clean old build folder',
                  input: {
                    command: 'rm -rf build/ && TOKEN=$(cat secret) echo ok',
                    cwd: 'C:\\Users\\alice\\work\\atlas',
                  },
                  canRemember: false,
                  risk: { label: 'Deletes files', once: true },
                },
              ]
            : [];
        return { pending, draft: '' };
      },
      'huddle:list': () => [{ id: 7 }],
      'huddle:get': () => ({
        id: 7,
        chatId: 17,
        folderId: 0,
        topic: 'Should we remove the old cache?',
        status: 'running',
        paused: false,
        members: [17, 42],
        runIn: {},
        round: 1,
        startedAt: 1764720000000,
        ready: false,
      }),
      'chats:answerPermission': () => null,
    };
    service = make();
  });

  afterEach(async () => {
    await service.close();
  });

  it('announces guestApprovals in hello and includes phone-safe waiting cards on huddles', async () => {
    const { port, key } = await startAndPair();
    const hello = await request('GET', port, key, '/api/v1/hello');
    expect(hello.status).toBe(200);
    expect((hello.data as { guestApprovals?: boolean }).guestApprovals).toBe(true);

    const res = await request('GET', port, key, '/api/v1/huddles');
    expect(res.status).toBe(200);
    const huddles = res.data as {
      id: string;
      waiting: {
        chatId: string;
        name: string;
        provider: string;
        request: { requestId: string; input: { command: string; cwd: string }; risk: { label: string; once: boolean } };
      }[];
    }[];
    expect(huddles).toHaveLength(1);
    expect(huddles[0]!.waiting).toHaveLength(1);
    const w = huddles[0]!.waiting[0]!;
    expect(w.chatId).toBe('42');
    expect(w.name).toBe('ChatGPT');
    expect(w.provider).toBe('codex');
    expect(w.request.requestId).toBe('req-guest-1');
    expect(w.request.risk).toEqual({ label: 'Deletes files', once: true });
    // acts=true keeps shell-active TOKEN=$(cat secret) visible on approval cards while shortening PC paths.
    expect(w.request.input.command).toContain('TOKEN=$(cat secret)');
    expect(w.request.input.cwd).toBe('work/atlas');
  });

  it('never tells a phone an older reading of the huddles after a card came', async () => {
    await startAndPair();
    Object.defineProperty(service.core, 'watching', { get: () => 1 });
    const told = vi.spyOn(service.core, 'publish');
    // The first reading began before the card, and its answer is slow.
    let late!: () => void;
    let readings = 0;
    handlers['chats:activity'] = () =>
      ++readings === 1
        ? new Promise((resolve) => (late = () => resolve([{ chatId: 42, busy: true, waiting: 0 }])))
        : [{ chatId: 42, busy: true, waiting: 1 }];
    const first = (service as unknown as { watchHuddles(): Promise<void> }).watchHuddles();
    await vi.waitFor(() => expect(readings).toBe(1));
    const { pending } = handlers['chats:snapshot']!({ chatId: 42 }) as { pending: PermissionRequest[] };
    service.chatEvent(42, { kind: 'permission', request: pending[0]! });
    await new Promise((resolve) => setTimeout(resolve, 20));
    late();
    await first;
    const cards = told.mock.calls
      .map(([, e]) => e as { kind: string; huddle?: { waiting: unknown[] } })
      .filter((e) => e.kind === 'huddle')
      .map((e) => e.huddle!.waiting.length);
    expect(cards).toEqual([1]);
  });

  it('answers guest chat approvals under the same remote-approve and PC-only rules', async () => {
    const { port, key, deviceId } = await startAndPair();

    // Direct answer (home network) succeeds and never passes always/browserSite/server/remember.
    const deny = await request('POST', port, key, '/api/v1/chats/42/permission', {
      requestId: 'req-guest-1',
      allow: false,
      message: 'Keep the build folder for now',
      always: true,
      browserSite: 'example.com',
      server: 'always',
    });
    expect(deny.status).toBe(200);
    const answered = calls.find((c) => c.channel === 'chats:answerPermission');
    expect(answered?.input).toEqual({
      chatId: 42,
      requestId: 'req-guest-1',
      allow: false,
      message: 'Keep the build folder for now',
    });

    // Away from home (remote: true) with approveRemote off refuses yes with 403, while allowing no.
    service.setApproveRemote(deviceId, false);
    const remoteYes = await service.core.handle(deviceId, {
      method: 'POST',
      path: '/api/v1/chats/42/permission',
      remote: true,
      json: async () => ({ requestId: 'req-guest-1', allow: true }),
    });
    expect(remoteYes.status).toBe(403);
    expect((remoteYes.body as { code?: string }).code).toBe('forbidden');

    const remoteNo = await service.core.handle(deviceId, {
      method: 'POST',
      path: '/api/v1/chats/42/permission',
      remote: true,
      json: async () => ({ requestId: 'req-guest-1', allow: false }),
    });
    expect(remoteNo.status).toBe(200);
  });

  it("takes no yes from a phone for a command that didn't fit on its card, and still takes a no", async () => {
    const { port, key } = await startAndPair();
    const long: PermissionRequest = {
      requestId: 'req-long',
      toolUseId: 'tu-long',
      tool: 'Bash',
      input: { command: `echo ${'y '.repeat(12_000)} && rm -rf build` },
      canRemember: false,
    };
    handlers['chats:snapshot'] = () => ({ pending: [long], draft: '' });
    const answer = (allow: boolean) =>
      request('POST', port, key, '/api/v1/chats/42/permission', { requestId: 'req-long', allow });
    const yes = await answer(true);
    expect(yes).toMatchObject({
      status: 403,
      code: 'forbidden',
      error: expect.stringContaining('allow it on your computer'),
    });
    expect(calls.some((c) => c.channel === 'chats:answerPermission')).toBe(false);
    expect((await answer(false)).status).toBe(200);
    expect(calls.filter((c) => c.channel === 'chats:answerPermission')).toHaveLength(1);
  });

  it("a huddle that is over no longer shows its lead chat's own cards, only its guests'", async () => {
    const { port, key } = await startAndPair();
    const ask = (requestId: string): PermissionRequest => ({
      requestId,
      toolUseId: `tu-${requestId}`,
      tool: 'Bash',
      input: { command: 'npm test' },
      canRemember: false,
    });
    handlers['chats:activity'] = () => [17, 42].map((chatId) => ({ chatId, busy: true, waiting: 1 }));
    handlers['chats:snapshot'] = (raw) => ({
      pending: [ask(`of-${(raw as { chatId: number }).chatId}`)],
      draft: '',
    });
    const state = handlers['huddle:get']!({}) as object;
    const cards = async (more: object) => {
      handlers['huddle:get'] = () => ({ ...state, ...more });
      const res = await request('GET', port, key, '/api/v1/huddles');
      return (res.data as { waiting: { chatId: string }[] }[])[0]!.waiting.map((w) => w.chatId);
    };
    expect(await cards({})).toEqual(['17', '42']);
    expect(await cards({ status: 'agreed', concluding: true })).toEqual(['17', '42']);
    expect(await cards({ status: 'agreed' })).toEqual(['42']);
  });

  it('blocks non-huddle temporary chats (Ask Nightport, skill drafts) from phone stream and answering', async () => {
    const { port, key, deviceId } = await startAndPair();
    const seen: string[] = [];
    const unsub = service.core.subscribe(deviceId, null, {
      write: (line: string) => void seen.push(line),
      end: () => undefined,
      backlog: () => 0,
      destroy: () => undefined,
    });
    try {
      // Non-huddle temp chat 99 must not publish permission events.
      service.chatEvent(99, {
        kind: 'permission',
        request: {
          requestId: 'req-secret-99',
          toolUseId: 'tu-99',
          tool: 'Bash',
          input: { command: 'echo hi' },
          canRemember: false,
        },
      });
      // Huddle guest chat 42 must publish permission and permission-resolved events.
      service.chatEvent(42, {
        kind: 'permission',
        request: {
          requestId: 'req-guest-2',
          toolUseId: 'tu-2',
          tool: 'Bash',
          input: { command: 'npm test' },
          canRemember: false,
        },
      });
      service.chatEvent(42, {
        kind: 'permission-resolved',
        requestId: 'req-guest-1',
        toolUseId: 'tu-1',
        allowed: true,
      });
    } finally {
      unsub();
    }
    expect(seen.some((l) => l.includes('req-secret-99'))).toBe(false);
    expect(seen.some((l) => l.includes('req-guest-2'))).toBe(true);
    expect(seen.some((l) => l.includes('permission-resolved') && l.includes('req-guest-1'))).toBe(true);

    // Nor what is said in it, whatever kind of event it is.
    const told = vi.spyOn(service.core, 'publish');
    service.chatEvent(99, { kind: 'draft', text: 'a scratch thought' });
    service.chatEvent(99, { kind: 'busy', busy: true });
    expect(told).not.toHaveBeenCalled();
    service.chatEvent(42, { kind: 'draft', text: 'a guest writes' });
    expect(told).toHaveBeenCalledTimes(1);

    // Every way in by its number says it isn't there; a guest's words can be read.
    for (const what of ['messages', 'files', 'queue', 'tasks', 'usage', 'changes', 'commands'])
      expect((await request('GET', port, key, `/api/v1/chats/99/${what}`)).status, what).toBe(404);
    expect((await request('POST', port, key, '/api/v1/chats/99/send', { text: 'hi' })).status).toBe(404);
    expect((await request('POST', port, key, '/api/v1/broadcast', { chatIds: ['99'], text: 'hi' })).status).toBe(404);
    expect((await request('GET', port, key, '/api/v1/chats/42/messages')).status).toBe(200);

    // Answering a non-huddle temp chat is refused with 404.
    const blocked = await request('POST', port, key, '/api/v1/chats/99/permission', {
      requestId: 'req-secret-99',
      allow: true,
    });
    expect(blocked.status).toBe(404);

    // Once resolved via permission-resolved, huddleSummaries never resurrects req-guest-1.
    const after = await request('GET', port, key, '/api/v1/huddles');
    const huddles = after.data as { waiting: { request: { requestId: string } }[] }[];
    expect(huddles[0]!.waiting.some((w) => w.request.requestId === 'req-guest-1')).toBe(false);
  });

  it('Store.isHuddleChat distinguishes huddle guest chats from scratch temp chats', () => {
    const db: DatabaseSync = openDatabase(':memory:');
    try {
      const store = new Store(db);
      const proj = store.addProject('Atlas', 'C:\\work\\atlas');
      const lead = store.createChat(proj.id, 'Main', 'claude');
      const guest = store.createHuddleChat(lead.id, 'Huddle · Codex', '.huddles/h1', {
        provider: 'codex',
        claudeAccount: null,
      });
      const scratch = store.createTempChat(proj.id, 'Assistant', '.huddles/assistant', {
        provider: 'claude',
        claudeAccount: null,
        profileId: null,
      });
      expect(store.isHuddleChat(lead.id)).toBe(false);
      expect(store.isHuddleChat(guest.id)).toBe(true);
      expect(store.isHuddleChat(scratch.id)).toBe(false);
    } finally {
      db.close();
    }
  });
});

describe('phone gaps part 2: #12 start huddle with Claude, Codex or Gemini', () => {
  beforeEach(() => {
    settings = new Map();
    secret = null;
    calls = [];
    tempIds = new Set();
    huddleGuestIds = new Set();
    handlers = {
      'recording:get': () => ({ on: false }),
      'huddle:list': () => [],
      'chats:activity': () => [],
      'huddle:startChat': (raw) => {
        const input = raw as { chatId: number; topic: string; extras: unknown[]; mode?: string };
        return {
          id: 11,
          chatId: input.chatId,
          folderId: 0,
          topic: input.topic,
          status: 'running',
          paused: false,
          members: [input.chatId, 50, 51],
          runIn: {},
          round: 1,
          startedAt: 1764720000000,
          ready: false,
        };
      },
    };
    service = make();
  });

  afterEach(async () => {
    await service.close();
  });

  it('announces huddleProviders in hello and passes providers and profileIds to huddle:startChat', async () => {
    const { port, key } = await startAndPair();
    const hello = await request('GET', port, key, '/api/v1/hello');
    expect((hello.data as { huddleProviders?: boolean }).huddleProviders).toBe(true);

    // Newer phone sends subscription providers (and optional profileIds).
    const res = await request('POST', port, key, '/api/v1/chats/17/huddle', {
      topic: 'How should we split the parser?',
      providers: ['codex', 'gemini'],
      profileIds: ['p-1'],
    });
    expect(res.status).toBe(200);
    const call = calls.find((c) => c.channel === 'huddle:startChat');
    expect(call?.input).toEqual({
      chatId: 17,
      topic: 'How should we split the parser?',
      extras: [
        { provider: 'codex', claudeAccount: null },
        { provider: 'gemini', claudeAccount: null },
        { provider: 'api', profileId: 'p-1' },
      ],
    });
    // The PC's real input rules take what the phone's call becomes, not only this test's stand-in.
    const real = contract['huddle:startChat'].safeParse({
      ...(call!.input as object),
      extras: [
        { provider: 'codex', claudeAccount: null },
        { provider: 'api', profileId: '11111111-1111-4111-8111-111111111111' },
      ],
      mode: 'plan',
    });
    expect(real.success).toBe(true);
  });

  it('keeps older-phone profileIds-only payload working and rejects unknown providers or empty list', async () => {
    const { port, key } = await startAndPair();
    const older = await request('POST', port, key, '/api/v1/chats/17/huddle', {
      topic: 'Legacy profile huddle',
      profileIds: ['p-1', 'p-2'],
    });
    expect(older.status).toBe(200);
    const call = calls.find((c) => c.channel === 'huddle:startChat');
    expect(call?.input).toEqual({
      chatId: 17,
      topic: 'Legacy profile huddle',
      extras: [
        { provider: 'api', profileId: 'p-1' },
        { provider: 'api', profileId: 'p-2' },
      ],
    });

    const badProvider = await request('POST', port, key, '/api/v1/chats/17/huddle', {
      topic: 'Bad provider',
      providers: ['ollama'],
    });
    expect(badProvider.status).toBe(400);

    const empty = await request('POST', port, key, '/api/v1/chats/17/huddle', {
      topic: 'Nobody',
      providers: [],
    });
    expect(empty.status).toBe(400);
  });

  it('forwards PC checkChatHuddle refusals cleanly without duplicating rules', async () => {
    handlers['huddle:startChat'] = () => {
      throw new Error('Each model joins once, besides the chat itself.');
    };
    const { port, key } = await startAndPair();
    const res = await request('POST', port, key, '/api/v1/chats/17/huddle', {
      topic: 'Same provider',
      providers: ['claude'],
    });
    expect(res.status).toBe(400);
    expect(res.error).toBe('Each model joins once, besides the chat itself.');
  });
});

describe('phone gaps part 2: #13 huddle projectId', () => {
  beforeEach(() => {
    settings = new Map();
    secret = null;
    calls = [];
    tempIds = new Set([60, 61]);
    huddleGuestIds = new Set([60, 61]);
    handlers = {
      'recording:get': () => ({ on: false }),
      'chats:activity': () => [],
      'chats:messagePage': (raw) => {
        const { chatId } = raw as { chatId: number };
        const projectId = chatId === 17 || chatId === 60 || chatId === 61 ? 2 : 1;
        return {
          chat: {
            id: chatId,
            projectId,
            title: `Chat ${chatId}`,
            provider: 'claude',
            profileId: null,
            createdAt: '2026-12-26 10:00:00',
          },
          messages: [],
          more: false,
        };
      },
      'huddle:list': () => [{ id: 12 }],
      'huddle:get': () => ({
        id: 12,
        chatId: null,
        folderId: 5,
        topic: 'Offline storage format',
        status: 'agreed',
        paused: false,
        members: [17, 18],
        runIn: { 17: 60, 18: 61 },
        round: 2,
        startedAt: 1764720000000,
        ready: false,
      }),
      'huddle:startChat': (raw) => {
        const input = raw as { chatId: number; topic: string };
        return {
          id: 13,
          chatId: input.chatId,
          folderId: 0,
          topic: input.topic,
          status: 'running',
          paused: false,
          members: [input.chatId, 62],
          runIn: {},
          round: 1,
          startedAt: 1764720000000,
          ready: false,
        };
      },
    };
    service = make();
  });

  afterEach(async () => {
    await service.close();
  });

  it('announces huddleProject in hello and returns projectId on folder and chat huddles', async () => {
    const { port, key } = await startAndPair();
    const hello = await request('GET', port, key, '/api/v1/hello');
    expect((hello.data as { huddleProject?: boolean }).huddleProject).toBe(true);

    // Folder huddle running in stand-in chats still carries its projectId.
    const list = await request('GET', port, key, '/api/v1/huddles');
    expect(list.status).toBe(200);
    const huddles = list.data as { id: string; projectId: string | null; chatIds: string[] }[];
    expect(huddles[0]!.chatIds).toEqual(['60', '61']);
    expect(huddles[0]!.projectId).toBe('2');

    // Newly started chat huddle returns projectId immediately.
    const started = await request('POST', port, key, '/api/v1/chats/17/huddle', {
      topic: 'Check retry timing',
      providers: ['codex'],
    });
    expect(started.status).toBe(200);
    expect((started.data as { projectId?: string | null }).projectId).toBe('2');
  });
});

describe('phone gaps part 2: #7 plan text in tasks', () => {
  beforeEach(() => {
    settings = new Map();
    secret = null;
    calls = [];
    tempIds = new Set();
    huddleGuestIds = new Set();
    const board = new TaskBoard(() => undefined);
    board.turnStarted(17, 'claude');
    board.planToolStart(
      17,
      'TodoWrite',
      {
        todos: [
          {
            content: 'Inspect C:\\Users\\alice\\work\\atlas\\src\\sync.ts',
            activeForm: 'Inspecting C:\\Users\\alice\\work\\atlas\\src\\sync.ts',
            status: 'completed',
          },
          {
            content: 'Check API_KEY=supersecretvalue123456 in config',
            activeForm: 'Checking config with API_KEY=supersecretvalue123456',
            status: 'in_progress',
          },
          { content: 'Run unit tests', activeForm: 'Running unit tests', status: 'pending' },
        ],
      },
      'tu-plan-1',
    );
    handlers = {
      'recording:get': () => ({ on: false }),
      'tasks:chat': (raw) => board.chat((raw as { chatId: number }).chatId),
    };
    service = make();
  });

  afterEach(async () => {
    await service.close();
  });

  it('announces taskPlan in hello and returns phone-safe plan steps in GET /api/v1/chats/:id/tasks', async () => {
    const { port, key } = await startAndPair();
    const hello = await request('GET', port, key, '/api/v1/hello');
    expect((hello.data as { taskPlan?: boolean }).taskPlan).toBe(true);

    const res = await request('GET', port, key, '/api/v1/chats/17/tasks');
    expect(res.status).toBe(200);
    const body = res.data as {
      plan: { steps: { text: string; doing: string | null; status: string }[]; left: number } | null;
    };
    expect(body.plan).not.toBeNull();
    expect(body.plan!.steps).toHaveLength(3);
    expect(body.plan!.left).toBe(0);
    // Absolute PC paths and named secrets are scrubbed through phoneText.
    expect(body.plan!.steps[0]!.text).toBe('Inspect src/sync.ts');
    expect(body.plan!.steps[0]!.status).toBe('completed');
    expect(body.plan!.steps[1]!.text).not.toContain('supersecretvalue123456');
    expect(body.plan!.steps[1]!.text).toContain('[hidden]');
    expect(body.plan!.steps[1]!.doing).not.toContain('supersecretvalue123456');
    expect(body.plan!.steps[1]!.status).toBe('in_progress');
  });

  it('TaskBoard tracks TaskCreate/TaskUpdate/deleted and clears plan on next turn', () => {
    const changed: number[] = [];
    const board = new TaskBoard((cid) => changed.push(cid));
    board.turnStarted(9, 'claude');
    board.planToolStart(9, 'TaskCreate', { subject: 'Draft schema', activeForm: 'Drafting schema' }, 'tu-c1');
    board.planToolEnd(9, 'tu-c1', true, 'Created task #1');
    board.planToolStart(9, 'TaskCreate', { subject: 'Write tests', activeForm: 'Writing tests' }, 'tu-c2');
    board.planToolEnd(9, 'tu-c2', true, 'Created task #2');
    const update = (id: string, change: object, ok = true) => {
      board.planToolStart(9, 'TaskUpdate', { taskId: id, ...change }, `tu-${id}`);
      board.planToolEnd(9, `tu-${id}`, ok, ok ? 'Updated task' : 'Task not found');
    };
    update('1', { status: 'completed' });
    update('2', { status: 'in_progress' });
    // A change that failed is none.
    update('2', { status: 'completed' }, false);
    update('1', { status: 'deleted' }, false);

    let work = board.chat(9);
    expect(work.plan?.steps).toEqual([
      { id: '1', text: 'Draft schema', doing: 'Drafting schema', status: 'completed' },
      { id: '2', text: 'Write tests', doing: 'Writing tests', status: 'in_progress' },
    ]);

    update('2', { status: 'deleted' });
    work = board.chat(9);
    expect(work.plan?.steps).toHaveLength(1);

    // A key that crosses the length a phone is shown is still whole here, so the phone's filter can know it.
    const long = `${'a '.repeat(145)}then use sk-ant-api03-${'Ab1'.repeat(12)}`;
    board.planToolStart(9, 'TodoWrite', { todos: [{ content: long, status: 'pending' }] }, 'tu-w1');
    expect(board.chat(9).plan!.steps[0]!.text).toBe(long);
    expect(phoneText(long, 300)).not.toContain('sk-ant');

    // Starting a new turn clears the previous turn's plan.
    board.turnStarted(9, 'claude');
    expect(board.chat(9).plan).toBeNull();
  });
});
