import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { History } from '../../electron/store/history';
import { ChatManager } from '../../electron/chat/manager';
import { ChatSeat, PIPE_CALL_TOOL } from '../../electron/chat/seat';
import { CrewBridge, crewRequest } from '../../electron/chat/crew-bridge';
import { isServerAlwaysAllowed, serverKey } from '../../electron/chat/mcp-grants';
import { McpHub } from '../../electron/mcp/hub';
import type { ResolvedMcpServer } from '../../electron/mcp/servers';
import type { ChatEvent, Provider, ProviderSession, StartOptions } from '../../electron/providers/types';
import type { Logger } from '../../electron/log';

// A Codex chat on Auto asks once for a tool server, not once for each of its tools. The chat as it is:
// its seat on Nightport's pipe, a tool server from Settings I haven't trusted, and the chat's cards.

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
const TOOLS = Array.from({ length: 15 }, (_, i) => `step_${i + 1}`);

let db: DatabaseSync;
let store: Store;
let manager: ChatManager;
let bridge: CrewBridge;
let chatId: number;
let ran: string[];
let art: ResolvedMcpServer;
let restAfterMs: number | undefined;
let closed: number[];
/** Each chat's key on the pipe, and how its session reports. */
let seats: Map<number, { key: string; emit(e: ChatEvent): void }>;

beforeEach(async () => {
  db = openDatabase(':memory:');
  store = new Store(db);
  bridge = new CrewBridge();
  await bridge.start();
  ran = [];
  restAfterMs = undefined;
  closed = [];
  seats = new Map();
  art = {
    name: 'art',
    transport: 'http',
    command: null,
    args: [],
    url: 'https://art.test/mcp',
    env: {},
    headers: {},
    trustReadOnly: false,
    projectIds: null,
  };
  const hub = new McpHub(
    () => [art],
    async () => ({
      tools: async () =>
        TOOLS.map((name, i) => ({ name, description: name, inputSchema: { type: 'object' }, readOnly: i % 2 === 0 })),
      call: async (name) => {
        ran.push(name);
        return { ok: true, text: `ran ${name}` };
      },
      close: async () => undefined,
    }),
  );
  const codex: Provider = {
    id: 'codex',
    models: async () => [],
    start: (opts: StartOptions): ProviderSession => {
      const seat = new ChatSeat({ bridge, link: { tools: null }, hub }, opts.scope.chatId!, (e) => opts.onEvent(e));
      seats.set(opts.scope.chatId!, { key: seat.register(), emit: (e) => opts.onEvent(e) });
      return {
        alive: true,
        send: () => undefined,
        interrupt: async () => seat.declineAll(),
        answerPermission: (id, a) => seat.answer(id, a),
        setModel: async () => undefined,
        setEffort: async () => undefined,
        setPermissionMode: async () => undefined,
        rewind: async () => ({ canRewind: false }) as never,
        close: () => {
          closed.push(opts.scope.chatId!);
          seat.close();
        },
      };
    },
  } as Provider;
  manager = new ChatManager({
    store,
    history: new History(db),
    providers: { codex },
    reviewDiff: async () => '',
    preamble: () => '',
    log,
    denyRules: () => [],
    emit: () => undefined,
    notify: () => undefined,
    trustedMcpServers: () => ['switchboard', 'lab', 'browser'],
    toolServer: (name) => (name === art.name ? art : null),
    mcpOnceIdleMs: 150,
    get restAfterMs() {
      return restAfterMs;
    },
  });
  chatId = await newChat();
});

afterEach(() => {
  manager.closeAll();
  bridge.close();
  db.close();
});

/** A Codex chat on Auto, in the middle of a turn. */
async function newChat(): Promise<number> {
  const project = store.listProjects()[0] ?? store.addProject('C:\\code\\demo', 'demo');
  const id = store.createChat(project.id, 'Art run', 'codex').id;
  await manager.setOptions(id, { permissionMode: 'auto' });
  manager.send(id, 'make the art');
  await vi.waitFor(() => expect(seats.has(id)).toBe(true));
  return id;
}
const use = (tool: string, id = chatId) =>
  crewRequest(bridge.address, seats.get(id)!.key, PIPE_CALL_TOOL, { name: `art__${tool}`, arguments: {} });
const cards = (id = chatId) => manager.snapshot(id).pending;
const oneCard = async (id = chatId) => {
  await vi.waitFor(() => expect(cards(id)).toHaveLength(1));
  return cards(id)[0]!;
};
/** Runs a tool that must not wait for me. */
const goes = async (tool: string, id = chatId) => {
  expect(await use(tool, id)).toMatchObject({ ok: true, text: `ran ${tool}` });
  expect(cards(id)).toEqual([]);
};
const turnEnds = () => seats.get(chatId)!.emit({ kind: 'done', reason: 'success', isError: false });

describe('a Codex chat on Auto and a tool server I added', () => {
  it('asks once, whatever tools of it the chat uses: 15 tools, 1 card', async () => {
    const first = use(TOOLS[0]!);
    const card = await oneCard();
    expect(card).toMatchObject({ tool: 'mcp__art__step_1', mcpServer: 'art', canRemember: false });
    manager.answerPermission(chatId, card.requestId, { allow: true, server: 'once' });
    expect(await first).toMatchObject({ ok: true });
    for (const t of TOOLS.slice(1)) await goes(t);
    expect(ran).toEqual(TOOLS);
  });

  it('several calls at once: one yes lets them all go', async () => {
    const all = TOOLS.map((t) => use(t));
    await vi.waitFor(() => expect(cards()).toHaveLength(TOOLS.length));
    manager.answerPermission(chatId, cards()[3]!.requestId, { allow: true, server: 'once' });
    expect((await Promise.all(all)).every((r) => r.ok)).toBe(true);
    expect(cards()).toEqual([]);
  });

  it('Allow once is over when the job is; Always allow stays, for that chat only', async () => {
    const first = use('step_1');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: true, server: 'once' });
    await first;
    turnEnds();
    await new Promise((r) => setTimeout(r, 400));
    const later = use('step_2');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: true, server: 'always' });
    await later;
    turnEnds();
    await new Promise((r) => setTimeout(r, 400));
    await goes('step_3');

    const other = await newChat();
    const theirs = use('step_1', other);
    manager.answerPermission(other, (await oneCard(other)).requestId, { allow: false });
    expect(await theirs).toMatchObject({ ok: false });
  });

  it('a yes outlasts a new session of the same chat (new settings, a long rest), not one off Auto', async () => {
    const first = use('step_1');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: true, server: 'once' });
    await first;
    turnEnds();
    const old = seats.get(chatId)!.key;
    manager.closeChat(chatId, true);
    manager.send(chatId, 'go on');
    await vi.waitFor(() => expect(seats.get(chatId)!.key).not.toBe(old));
    await goes('step_2');
    turnEnds();
    manager.closeChat(chatId, true);
    await manager.setOptions(chatId, { permissionMode: 'default' });
    await manager.setOptions(chatId, { permissionMode: 'auto' });
    manager.send(chatId, 'go on');
    const again = use('step_3');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: false });
    expect(await again).toMatchObject({ ok: false });
  });

  it('a chat nobody uses gives its program back, one at work or waiting for me does not', async () => {
    manager.closeAll();
    closed = [];
    restAfterMs = 60;
    const [idle, busy, waiting] = [await newChat(), await newChat(), await newChat()];
    void use('step_1', waiting);
    await oneCard(waiting);
    for (const id of [idle, waiting]) seats.get(id)!.emit({ kind: 'done', reason: 'success', isError: false });
    await vi.waitFor(() => expect(closed).toContain(idle));
    await new Promise((r) => setTimeout(r, 200));
    expect(closed).toEqual([idle]);
    expect(manager.snapshot(busy).busy).toBe(true);
    // The next message starts it again.
    const old = seats.get(idle)!.key;
    manager.send(idle, 'still there?');
    await vi.waitFor(() => expect(seats.get(idle)!.key).not.toBe(old));
  });

  it('a no is a no, and the next call asks again', async () => {
    const first = use('step_1');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: false });
    expect(await first).toMatchObject({ ok: false });
    const second = use('step_2');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: false });
    expect(await second).toMatchObject({ ok: false });
    expect(ran).toEqual([]);
  });

  it('taking the chat off Auto takes the yes back, also once it is on Auto again', async () => {
    const first = use('step_1');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: true, server: 'always' });
    await first;
    await manager.setOptions(chatId, { permissionMode: 'default' });
    await manager.setOptions(chatId, { permissionMode: 'auto' });
    const second = use('step_2');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: false });
    expect(await second).toMatchObject({ ok: false });
  });

  it('a card still up when the chat leaves Auto is a yes for its own step only', async () => {
    const both = [use('step_1'), use('step_2')];
    await vi.waitFor(() => expect(cards()).toHaveLength(2));
    await manager.setOptions(chatId, { permissionMode: 'default' });
    manager.answerPermission(chatId, cards()[0]!.requestId, { allow: true, server: 'always' });
    expect(await both[0]).toMatchObject({ ok: true });
    expect(cards()).toHaveLength(1);
    expect(isServerAlwaysAllowed(store, chatId, serverKey('art', art))).toBe(false);
    manager.answerPermission(chatId, cards()[0]!.requestId, { allow: false });
    expect(await both[1]).toMatchObject({ ok: false });
    await manager.setOptions(chatId, { permissionMode: 'auto' });
    const third = use('step_3');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: false });
    expect(await third).toMatchObject({ ok: false });
    expect(ran).toEqual(['step_1']);
  });

  it('a new session in the middle of a job keeps the yes until that job is done', async () => {
    const first = use('step_1');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: true, server: 'once' });
    await first;
    turnEnds();
    const old = seats.get(chatId)!.key;
    manager.closeChat(chatId, true);
    manager.send(chatId, 'go on');
    await vi.waitFor(() => expect(seats.get(chatId)!.key).not.toBe(old));
    // Longer than a chat may sit idle: this one is at work.
    await new Promise((r) => setTimeout(r, 400));
    await goes('step_2');
    turnEnds();
    await new Promise((r) => setTimeout(r, 400));
    const later = use('step_3');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: false });
    expect(await later).toMatchObject({ ok: false });
  });

  it('a new session does not make a yes last longer: the chat sat idle since its last turn', async () => {
    const idle = manager as unknown as { deps: { mcpOnceIdleMs: number } };
    idle.deps.mcpOnceIdleMs = 1000;
    const first = use('step_1');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: true, server: 'once' });
    await first;
    turnEnds();
    await new Promise((r) => setTimeout(r, 700));
    const old = seats.get(chatId)!.key;
    manager.closeChat(chatId, true);
    await new Promise((r) => setTimeout(r, 600));
    manager.send(chatId, 'go on');
    await vi.waitFor(() => expect(seats.get(chatId)!.key).not.toBe(old));
    const later = use('step_2');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: false });
    expect(await later).toMatchObject({ ok: false });
    expect(ran).toEqual(['step_1']);
  });

  it('a new session nobody wrote in runs a yes out when the old one would have', async () => {
    const inner = manager as unknown as {
      deps: { mcpOnceIdleMs: number };
      ensure(id: number): unknown;
      live: Map<number, { mcpOnce: Set<string> }>;
    };
    inner.deps.mcpOnceIdleMs = 1000;
    const first = use('step_1');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: true, server: 'once' });
    await first;
    turnEnds();
    await new Promise((r) => setTimeout(r, 600));
    // Twice, as with a new name and then a new setting: each one hands on what is left.
    for (let i = 0; i < 2; i++) {
      manager.closeChat(chatId, true);
      inner.ensure(chatId);
    }
    expect(inner.live.get(chatId)!.mcpOnce.size).toBe(1);
    await new Promise((r) => setTimeout(r, 600));
    expect(inner.live.get(chatId)!.mcpOnce.size).toBe(0);
  });

  it('a server that gets another address asks again: my yes was for the one it was', async () => {
    const first = use('step_1');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: true, server: 'always' });
    await first;
    art = { ...art, url: 'https://elsewhere.test/mcp' };
    const second = use('step_2');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: false });
    expect(await second).toMatchObject({ ok: false });
    expect(ran).toEqual(['step_1']);
  });

  it('a deleted chat leaves nothing behind', async () => {
    const first = use('step_1');
    manager.answerPermission(chatId, (await oneCard()).requestId, { allow: true, server: 'always' });
    await first;
    expect(isServerAlwaysAllowed(store, chatId, serverKey('art', art))).toBe(true);
    manager.closeChat(chatId);
    store.archiveChat(chatId);
    store.deleteChatForever(chatId);
    expect(isServerAlwaysAllowed(store, chatId, serverKey('art', art))).toBe(false);
  });
});
