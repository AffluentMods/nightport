// Every chat can find the built-in development knowledge and read from it, whoever answers: the real
// chat manager and the real providers, with the model's end of each made up here. No network, no
// signed-in program and no GPU. The games and projects are made up too.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import type { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatManager } from '../../electron/chat/manager';
import { detectGame } from '../../electron/games/detect';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import {
  KNOWLEDGE_TOOL,
  KNOWLEDGE_TOOL_DEF,
  knowledgeAccess,
  knowledgeAside,
  knowledgeForChat,
  knowledgeHint,
  knowledgeTool,
} from '../../electron/knowledge/chat';
import type { Logger } from '../../electron/log';
import { createMemoryService, type MemoryService } from '../../electron/memory/service';
import { handle, type ServerState } from '../../electron/memory/stdio-server';
import { ApiProvider, type ApiTarget } from '../../electron/providers/api-chat';
import { ClaudeApiProvider, ollamaInstead } from '../../electron/providers/claude-api';
import { saysNoTools } from '../../electron/providers/no-tools';
import { OllamaProvider } from '../../electron/providers/ollama';
import { type Tier2ToolDeps, tier2ToolsFor } from '../../electron/providers/tier2';
import type { Provider } from '../../electron/providers/types';
import { isEditorProvider } from '../../electron/editors';
import { type SessionHas, startText, toolNote } from '../../electron/projects-note';
import type { PipeAccess } from '../../electron/chat/seat';
import { PIPE_CREW_TOOLS } from '../../electron/chat/crew';
import { MARKER_FILE } from '../../electron/roblox/project';
import { RobloxDesktop } from '../../electron/roblox/ipc';
import type { ProviderId } from '../../electron/shared/types';
import { AntigravityProvider } from '../../electron/subscriptions/antigravity';
import { ClaudeSession, MEMORY_TOOLS } from '../../electron/subscriptions/claude';
import { CodexProvider } from '../../electron/subscriptions/codex';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import { knowledgeNote } from '../../electron/vault/knowledge';

const codex = vi.hoisted(() => ({ inputs: [] as string[], resumed: [] as string[], configs: [] as unknown[] }));
vi.mock('@openai/codex-sdk', () => {
  const thread = (id: string) => ({
    runStreamed: async (input: string) => {
      codex.inputs.push(input);
      return {
        events: (async function* () {
          yield { type: 'thread.started', thread_id: id };
          yield { type: 'item.completed', item: { id: 'i', type: 'agent_message', text: 'ok' } };
          yield { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } };
        })(),
      };
    },
  });
  return {
    Codex: class {
      constructor(options: unknown) {
        codex.configs.push(options);
      }
      startThread = () => thread('th-1');
      resumeThread = (id: string) => {
        codex.resumed.push(id);
        return thread(id);
      };
    },
  };
});

const AGY = path.resolve(__dirname, '..', 'fixtures', 'agy', 'agy.mjs');
// The public source is without that stand-in.
const hasAgy = existsSync(AGY);
const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
vi.setConfig({ testTimeout: 60_000 });

const QUESTION = 'How should I handle duplicate subscription billing events?';
const ANSWER = 'saas/billing/subscription-events';
const HINT = 'Nightport has built-in development knowledge.';

let tmp: string;
let db: DatabaseSync;
let store: Store;
let history: History;
let memory: MemoryService;
let shop: number;
let game: number;
let roblox: RobloxDesktop;
let manager: ChatManager | null;

const write = (dir: string, file: string, text: string) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
const choose = (projectId: number, workspaces: unknown) =>
  db
    .prepare(
      `INSERT INTO game_studios (project_id, mode, version, seen, workspaces) VALUES (?, 'quick', 1, '[]', ?)
       ON CONFLICT (project_id) DO UPDATE SET workspaces = excluded.workspaces`,
    )
    .run(projectId, JSON.stringify(workspaces));
const turnOn = async () => roblox.enable({ projectId: game, fingerprint: (await roblox.look(game)).fingerprint });

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'np-knowledge-'));
  const shopDir = path.join(tmp, 'Bakery');
  write(shopDir, 'index.html', '<h1>Bread</h1>');
  const gameDir = path.join(tmp, 'Toy Harbor');
  write(
    gameDir,
    'default.project.json',
    JSON.stringify({
      name: 'Toy Harbor',
      tree: {
        $className: 'DataModel',
        ReplicatedStorage: { $className: 'ReplicatedStorage', NightportMarker: { $path: MARKER_FILE } },
      },
    }),
  );
  write(gameDir, MARKER_FILE, JSON.stringify({ className: 'Configuration', attributes: { GameId: 'toy-harbor' } }));
  const dbFile = path.join(tmp, 'db.sqlite');
  db = openDatabase(dbFile);
  store = new Store(db);
  history = new History(db);
  shop = store.addProject(shopDir, 'Bakery').id;
  game = store.addProject(gameDir, 'Toy Harbor').id;
  // This file stands in for the built server: only that it is there matters.
  memory = createMemoryService({ db, dbFile, script: __filename, dataDir: tmp });
  roblox = new RobloxDesktop({
    getSetting: (key, fallback) => store.getSetting(key, fallback),
    setSetting: (key, value) => store.setSetting(key, value),
    folder: (id) => store.getProject(id).path,
    game: (dir) => detectGame(dir)?.dir ?? dir,
    changed: () => undefined,
    log: () => undefined,
    cards: () => ({ count: 0, scope: null, examples: [] }),
    indexed: async () => undefined,
  });
  manager = null;
  codex.inputs.length = codex.resumed.length = codex.configs.length = 0;
});
afterEach(async () => {
  manager?.closeAll();
  vi.unstubAllGlobals();
  delete process.env.FAKE_AGY_LOG;
  db.close();
  // Let the fake Gemini process finish releasing its working directory on Windows.
  await rm(tmp, { recursive: true, force: true, maxRetries: 10 });
});

/** What the app tells this model of the tools its session got, with a knowledge base in the vault (main.ts). */
const tierOf = (id: ProviderId) => (id === 'ollama' || id === 'claude-api' ? 1 : undefined);
function noteFor(id: ProviderId, has: SessionHas): string {
  const vault = path.join(tmp, 'vault');
  write(vault, 'knowledge/START HERE.md', '---\nsummary: Baking\n---\n# Start here');
  return toolNote(id, tierOf(id), (how) => knowledgeNote(vault, how), has);
}
/** The rest of its start text, as the app puts it together. */
const startFor = (id: ProviderId, projectId: number) =>
  startText({
    memory: 'About me: short answers.',
    projects: store.listProjects(),
    currentId: projectId,
    provider: id,
    editor: isEditorProvider(id),
    tier: tierOf(id),
  });

/** The app's wiring (main.ts) with one provider. */
function app(
  id: ProviderId,
  provider: Provider,
  more: { target?: ApiTarget; tier2?: Tier2ToolDeps; notes?: boolean } = {},
) {
  manager = new ChatManager({
    store,
    history,
    providers: { [id]: provider },
    reviewDiff: async () => '',
    preamble: (projectId, provider) => startFor(provider, projectId),
    toolNote: noteFor,
    knowledge: (scope, unheard) => memory.sessionKnowledge(scope, unheard),
    ...(more.target ? { apiTarget: () => more.target! } : {}),
    ...(more.tier2 ? { tier2Tools: () => more.tier2 } : {}),
    // The other notes that send a chat to a tool: my skills, and what other chats' messages mean.
    ...(more.notes
      ? {
          skills: () => ({ plugin: null, note: 'Read a skill first with the skills tool.', folder: tmp }),
          goAheadCode: () => 'AAAA-2222',
        }
      : {}),
    log,
    denyRules: () => [],
    emit: () => undefined,
    notify: () => undefined,
  });
  return manager;
}
async function say(chatId: number, text: string) {
  manager!.send(chatId, text);
  await vi.waitFor(() => expect(manager!.isBusy(chatId)).toBe(false), { timeout: 30_000, interval: 10 });
}

/** What a model does with the tool: asks, takes the first id of the answer, and reads it. */
const firstId = (text: string) => /^- ([a-z-]+\/[a-z0-9-]+\/[a-z0-9-]+) \|/m.exec(text)?.[1] ?? 'none';
const count = (text: string, part: string) => text.split(part).length - 1;

const stdio = (state: Partial<ServerState> = {}) => {
  const s: ServerState = { scope: { projectId: shop }, source: 'codex', read: db, write: () => db, ...state };
  const ask = (method: string, params?: object) =>
    handle(s, { jsonrpc: '2.0', id: 1, method, params } as never) as {
      result: { content: { text: string }[]; tools: { name: string; description: string }[] };
    };
  return {
    tools: () => ask('tools/list').result.tools,
    names: () => ask('tools/list').result.tools.map((t) => t.name),
    call: (args: object) => ask('tools/call', { name: KNOWLEDGE_TOOL, arguments: args }).result.content[0]!.text,
    run: (name: string, args: object) => ask('tools/call', { name, arguments: args }).result.content[0]!.text,
  };
};

describe('what a chat may see', () => {
  it('goes by the workspaces I chose, else by what the files say', () => {
    expect(knowledgeAccess(db, { projectId: shop })).toEqual({ allowRoblox: false, workspaces: ['web'] });
    choose(shop, ['saas', 'backend', 'nonsense']);
    expect(knowledgeAccess(db, { projectId: shop }).workspaces).toEqual(['saas', 'backend']);
    // The chat's project as it is now, not the one its session began in.
    const chat = store.createChat(shop, 'Moved', 'codex').id;
    expect(knowledgeAccess(db, { projectId: game, chatId: chat }).workspaces).toEqual(['saas', 'backend']);
    expect(knowledgeAccess(db, null)).toEqual({});
    expect(knowledgeAccess(db, { projectId: 999 })).toEqual({ allowRoblox: false, workspaces: [] });
    db.prepare('UPDATE game_studios SET workspaces = ?').run('not json');
    expect(knowledgeAccess(db, { projectId: shop }).allowRoblox).toBe(false);
  });

  it('has Roblox only while it is on for that project, also when I chose it as the workspace', async () => {
    choose(game, ['roblox', 'game']);
    const scope = { projectId: game };
    const off = knowledgeAccess(db, scope);
    expect(off).toEqual({ allowRoblox: false, workspaces: ['game'] });
    expect(knowledgeHint(off).toLowerCase()).not.toContain('roblox');
    await turnOn();
    expect(knowledgeAccess(db, scope)).toEqual({ allowRoblox: true, workspaces: ['game', 'roblox'] });
    expect(knowledgeHint(knowledgeAccess(db, scope))).toContain('Roblox');
    expect(knowledgeAccess(db, { projectId: shop }).allowRoblox).toBe(false);
    roblox.disable(game);
    expect(knowledgeAccess(db, scope)).toEqual(off);
  });
});

describe('the tool', () => {
  const ask = (args: Record<string, unknown>) => knowledgeTool({ workspaces: ['web'] }, args);

  it('accepts workspace labels from the project hint for topics and searches', () => {
    expect(knowledgeHint({ workspaces: ['game'] })).toContain('Games');
    for (const [label, id] of [
      ['Games', 'game'],
      ['games', 'game'],
      ['Mobile games', 'mobile-game'],
      ['Desktop software', 'desktop'],
    ]) {
      expect(ask({ workspace: label })).toBe(ask({ workspace: id }));
      expect(ask({ workspace: label, query: 'performance' })).toBe(ask({ workspace: id, query: 'performance' }));
    }
    expect(ask({ workspace: 'unknown' })).toContain('There is no workspace');
    expect(ask({ workspace: 'Roblox' })).toContain('There is no workspace');
  });

  it('maps, lists, searches and reads, and takes the empty fields models fill in', () => {
    expect(ask({})).toContain('- web (Websites, this project)');
    expect(ask({ query: '', ids: [], workspace: '', topic: '' })).toBe(ask({}));
    expect(ask({ workspace: 'saas' })).toContain('billing (1)');
    expect(ask({ workspace: 'saas', topic: 'billing' })).toContain(ANSWER);
    const found = ask({ query: QUESTION });
    expect(firstId(found)).toBe(ANSWER);
    const read = ask({ ids: [ANSWER] });
    expect(read).toContain(bundledKnowledge().entries.get(ANSWER)!.body);
    expect(read).toMatch(/Sources:\n- https:\/\//);
    // One id as a text, and ids with a query beside them.
    expect(ask({ ids: ANSWER, query: 'x' })).toBe(read);
    expect(ask({ topic: 'billing' })).toContain('Name the workspace');
    for (const odd of [{ query: 5 }, { ids: {} }, { ids: [null, 3] }, { offset: 'x' }]) expect(ask(odd)).toBe(ask({}));
  });

  it('gives one entry once however often it is asked for, and four at most', () => {
    expect(count(ask({ ids: [ANSWER, ANSWER, ` ${ANSWER} `] }), `id: ${ANSWER}`)).toBe(1);
    const six = [...bundledKnowledge().entries.keys()].filter((id) => !id.startsWith('roblox/')).slice(0, 6);
    const read = ask({ ids: six });
    expect(count(read, '\nid: ')).toBe(4);
    expect(count(read, '4 at most')).toBe(2);
  });

  it('says how to fill a gap without giving anything private away, and only then', () => {
    const gap = ask({ query: 'quantum llamas' });
    expect(gap).toContain('No entry covers this');
    expect(gap).toContain('no names, paths, code or notes from this chat');
    expect(ask({ query: QUESTION })).not.toContain('general words');
  });
});

describe('the cost of knowing', () => {
  it('is one short hint and one tool, and no entry', () => {
    const hint = knowledgeHint({ workspaces: ['web', 'backend'], allowRoblox: true });
    expect(hint).toContain('This project is: Websites, Backend.');
    expect(hint).toContain('saas');
    const tool = JSON.stringify(KNOWLEDGE_TOOL_DEF);
    console.log(
      `hint ${hint.length} characters, tool ${tool.length}: about ${Math.round((hint.length + tool.length) / 4)} tokens`,
    );
    expect(hint.length).toBeLessThan(800);
    expect(tool.length).toBeLessThan(1000);
    for (const e of bundledKnowledge().entries.values()) {
      expect(hint).not.toContain(e.title);
      expect(hint).not.toContain(e.id);
    }
    expect(hint + tool).not.toMatch(/[\u2013\u2014]/);
  });
});

describe('from the hint to an entry, by every way there is', () => {
  it('Claude: in its start text and its tools, with no card', async () => {
    const tools = new Map<string, (a: Record<string, unknown>) => Promise<{ content: { text: string }[] }>>();
    let started: Record<string, unknown> = {};
    const sdk = {
      query: ({ options }: { options: Record<string, unknown> }) => {
        started = options;
        return Object.assign((async function* () {})(), { supportedModels: async () => [], close: () => undefined });
      },
      tool: (name: string, _d: string, _s: unknown, run: never) => (tools.set(name, run), { name }),
      createSdkMcpServer: (s: unknown) => s,
    };
    // A new chat and one that goes on: Claude is given its start text both times.
    for (const resume of [null, 'old-session']) {
      const session = new ClaudeSession(
        {
          cwd: tmp,
          permissionMode: 'default',
          denyRules: [],
          readOnly: false,
          resume,
          scope: { projectId: shop, chatId: 1 },
          preamble: 'About me: short answers.',
          knowledge: memory.sessionKnowledge({ projectId: shop }, false),
          onEvent: () => undefined,
        },
        { log, appVersion: '0', memory, loadSdk: async () => sdk as never },
        () => undefined,
      );
      await vi.waitFor(() => expect(started.resume).toBe(resume ?? undefined));
      await vi.waitFor(() => expect(started.systemPrompt).toBeDefined());
      expect(count((started.systemPrompt as { append: string }).append, HINT)).toBe(1);
      session.close();
    }
    expect(started.allowedTools).toContain(`mcp__switchboard__${KNOWLEDGE_TOOL}`);
    expect(MEMORY_TOOLS).toContain(`mcp__switchboard__${KNOWLEDGE_TOOL}`);
    const run = tools.get(KNOWLEDGE_TOOL)!;
    const found = (await run({ query: QUESTION })).content[0]!.text;
    expect((await run({ ids: [firstId(found)] })).content[0]!.text).toContain(`id: ${ANSWER}`);
  });

  it('the stdio server of Codex, Gemini and the Claude desktop app', () => {
    for (const state of [{}, { scope: null, source: 'claude-desktop', vault: tmp }]) {
      const s = stdio(state);
      expect(s.tools().filter((t) => t.name === KNOWLEDGE_TOOL)).toHaveLength(1);
      expect(s.call({ ids: [firstId(s.call({ query: QUESTION }))] })).toContain(`id: ${ANSWER}`);
    }
  });

  it('Codex: with the first message of a new chat, once', async () => {
    const m = app('codex', new CodexProvider(memory, 'codex'));
    const chat = store.createChat(shop, 'New', 'codex').id;
    await say(chat, 'first');
    await say(chat, 'second');
    expect(count(codex.inputs[0]!, HINT)).toBe(1);
    expect(codex.inputs[1]).toBe('second');
    expect(JSON.stringify(codex.configs[0])).toContain('"--project"');
    // Nightport opened again: the conversation goes on and has heard it.
    m.closeAll();
    app('codex', new CodexProvider(memory, 'codex'));
    await say(chat, 'third');
    expect(codex.resumed).toEqual(['th-1']);
    expect(codex.inputs[2]).toBe('third');
  });

  it('Codex: a chat from before the hint is told once, and not my other notes again', async () => {
    const chat = store.createChat(shop, 'Old', 'codex').id;
    history.setProviderSession(chat, 'codex', 'th-old');
    for (let i = 0; i < 2; i++) {
      manager?.closeAll();
      app('codex', new CodexProvider(memory, 'codex'));
      await say(chat, `message ${i}`);
    }
    expect(codex.resumed).toEqual(['th-old', 'th-old']);
    expect(codex.inputs[0]!.startsWith(HINT)).toBe(true);
    expect(codex.inputs[0]).not.toContain('About me');
    expect(codex.inputs[1]).toBe('message 1');
  });

  it('Codex with no tool server: the entry comes with the message instead, once', async () => {
    const none = createMemoryService({ db, dbFile: 'x', script: path.join(tmp, 'gone.cjs'), dataDir: tmp });
    app('codex', new CodexProvider(none, 'codex'));
    const chat = store.createChat(shop, 'No Node', 'codex').id;
    await say(chat, QUESTION);
    await say(chat, QUESTION);
    expect(codex.inputs[0]).not.toContain(HINT);
    expect(codex.inputs[0]).toContain(`id: ${ANSWER}`);
    expect(codex.inputs[0]!.endsWith(QUESTION)).toBe(true);
    expect(codex.inputs[1]).not.toContain(`id: ${ANSWER}`);
  });

  it.skipIf(!hasAgy)('Gemini: with the first message, once, and once in a chat from before', async () => {
    process.env.FAKE_AGY_LOG = path.join(tmp, 'agy.jsonl');
    const agy = () =>
      new AntigravityProvider({
        agy: () => ({ command: process.execPath, prefix: [AGY] }),
        home: path.join(tmp, 'agy'),
        memory,
      } as never);
    app('gemini', agy());
    const chat = store.createChat(shop, 'New', 'gemini').id;
    await say(chat, 'first');
    await say(chat, 'second');
    // As a chat from before looks: its conversation is there, and nobody noted that it was told.
    manager!.closeAll();
    store.setSetting('knowledgeTold', []);
    app('gemini', agy());
    await say(chat, 'third');
    await say(chat, 'fourth');
    const prompts = readFileSync(process.env.FAKE_AGY_LOG, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { prompt?: string })
      .flatMap((l) => (typeof l.prompt === 'string' ? [l.prompt] : []));
    expect(prompts.map((p) => count(p, HINT))).toEqual([1, 0, 1, 0]);
    expect(prompts[1]).toBe('second');
    expect(prompts[2]).not.toContain('About me');
  });
});

// --- Models whose tools Nightport runs itself --------------------------------------------------

interface Sent {
  messages: { role: string; content: string }[];
  tools?: { function: { name: string } }[];
}
const lastOf = (s: Sent) => s.messages.at(-1)!.content;

/** Ollama's end: a model that uses the tool, or one that takes none. */
function ollama(takesTools: boolean, name = 'm') {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/api/tags')) return new Response(JSON.stringify({ models: [{ name }] }));
    if (!String(url).endsWith('/api/chat')) return new Response('{}', { status: 404 });
    const body = JSON.parse(String(init!.body)) as Sent;
    sent.push(body);
    if (body.tools && !takesTools) return new Response('{"error":"m does not support tools"}', { status: 400 });
    const said = body.messages.filter((m) => m.role === 'tool').length;
    const args = said === 0 ? { query: QUESTION } : said === 1 ? { ids: [firstId(lastOf(body))] } : null;
    const message =
      body.tools && args
        ? { content: '', tool_calls: [{ function: { name: KNOWLEDGE_TOOL, arguments: args } }] }
        : { content: 'Done.' };
    return new Response(`${JSON.stringify({ message, done: true, prompt_eval_count: 1, eval_count: 1 })}\n`);
  });
  return sent;
}
const TIER2: Tier2ToolDeps = { searchHistory: () => 'none', searchVault: () => 'none' };

/** What OpenRouter says for a model without tools. */
const NO_ENDPOINTS = JSON.stringify({
  error: { message: 'No endpoints found that support tool use. To learn more, visit the docs.', code: 404 },
});

/** An OpenAI-shaped server's end, the same two ways. */
function openAi(takesTools: boolean, status = 404, refusal: string = NO_ENDPOINTS) {
  const sent: Sent[] = [];
  const reply = (delta: object) =>
    new Response(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`, { status: 200 });
  const impl = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init!.body)) as Sent;
    sent.push(body);
    if (body.tools && !takesTools) return new Response(refusal, { status });
    const said = body.messages.filter((m) => m.role === 'tool').length;
    const args = said === 0 ? { query: QUESTION } : said === 1 ? { ids: [firstId(lastOf(body))] } : null;
    if (!body.tools || !args) return reply({ content: 'Done.' });
    const call = { name: KNOWLEDGE_TOOL, arguments: JSON.stringify(args) };
    return reply({ tool_calls: [{ index: 0, id: `c${said}`, function: call }] });
  }) as typeof fetch;
  return { sent, provider: new ApiProvider(impl) };
}
const TARGET: ApiTarget = {
  kind: 'openai-compatible',
  baseUrl: 'https://models.example.com/v1',
  key: 'k',
  model: 'm',
  effort: null,
  label: 'Test',
};

describe('local and API models', () => {
  it('Ollama: finds and reads with the tool', async () => {
    const sent = ollama(true);
    app('ollama', new OllamaProvider(), { tier2: TIER2 });
    const chat = store.createChat(shop, 'Local', 'ollama').id;
    await say(chat, QUESTION);
    expect(count(sent[0]!.messages[0]!.content, HINT)).toBe(1);
    expect(sent[0]!.tools!.filter((t) => t.function.name === KNOWLEDGE_TOOL)).toHaveLength(1);
    expect(lastOf(sent.at(-1)!)).toContain(`id: ${ANSWER}`);
    expect(sent[0]!.messages.at(-1)!.content).toBe(QUESTION);
  });

  it('Ollama without tools: the entry comes with the message, once, and no tool is named', async () => {
    const sent = ollama(false);
    app('ollama', new OllamaProvider(), { tier2: TIER2 });
    const chat = store.createChat(shop, 'Local', 'ollama').id;
    await say(chat, QUESTION);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.messages[0]!.content).not.toContain(KNOWLEDGE_TOOL);
    expect(lastOf(sent[1]!)).toContain(`id: ${ANSWER}`);
    expect(lastOf(sent[1]!).endsWith(QUESTION)).toBe(true);
    await say(chat, `${QUESTION} Again.`);
    expect(count(JSON.stringify(sent.at(-1)), `id: ${ANSWER}`)).toBe(1);
    // My message is kept as I wrote it.
    expect(history.list(chat).filter((i) => i.type === 'message' && i.author === 'affluent')[0]).toMatchObject({
      text: QUESTION,
    });
  });

  it('an API model: finds and reads with no project access, and sees no file tool', async () => {
    const { sent, provider } = openAi(true);
    app('api', provider, { target: TARGET });
    const chat = store.createChat(shop, 'Api', 'api').id;
    await say(chat, QUESTION);
    expect(sent[0]!.tools!.map((t) => t.function.name)).toEqual([KNOWLEDGE_TOOL]);
    expect(count(sent[0]!.messages[0]!.content, HINT)).toBe(1);
    expect(sent).toHaveLength(3);
    expect(lastOf(sent[2]!)).toContain(`id: ${ANSWER}`);
  });

  it.each([400, 404, 422, 501])('an API model whose server refuses tools (%i) still answers', async (status) => {
    const { sent, provider } = openAi(false, status);
    app('api', provider, { target: TARGET });
    const chat = store.createChat(shop, 'Api', 'api').id;
    await say(chat, QUESTION);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.tools).toBeUndefined();
    expect(sent[1]!.messages[0]!.content).not.toContain(KNOWLEDGE_TOOL);
    expect(lastOf(sent[1]!)).toContain(`id: ${ANSWER}`);
    expect(JSON.stringify(history.list(chat))).toContain('Done.');
    // It isn't asked with tools again, and the entry isn't sent a second time.
    await say(chat, `${QUESTION} Again.`);
    expect(sent).toHaveLength(3);
    expect(count(JSON.stringify(sent[2]), `id: ${ANSWER}`)).toBe(1);
  });

  it('a refused API message is answered once, whole, and OpenRouter is understood through the provider it names', async () => {
    const raw = JSON.stringify({ error: { message: '`tool calling` is not supported with this model', type: 'x' } });
    const refusal = JSON.stringify({
      error: { message: 'Provider returned error', code: 400, metadata: { raw, provider_name: 'Example' } },
    });
    const { sent, provider } = openAi(false, 400, refusal);
    app('api', provider, { target: TARGET });
    const chat = store.createChat(shop, 'Api', 'api').id;
    await say(chat, QUESTION);
    expect(sent).toHaveLength(2);
    const stored = history.list(chat).filter((i) => i.type === 'message');
    expect(stored.map((i) => ('text' in i ? i.text : ''))).toEqual([QUESTION, 'Done.']);
    expect(JSON.stringify(history.list(chat))).not.toMatch(/Provider returned|not supported with/);
  });

  it.each([
    [400, 'Test answered with error 400'],
    [404, "Test doesn't know that model or address"],
    [422, 'Test answered with error 422'],
    [500, 'Test answered with error 500'],
    [501, 'Test answered with error 501'],
  ])(
    'an API error that is not about tools (%i) is one request, is shown, and leaves the tools on',
    async (status, says) => {
      // The server sends my own words back too: they are not its reason.
      const refusal = JSON.stringify({
        error: { message: 'Invalid value for temperature', code: status },
        input: 'my model does not support tools',
      });
      let broken = true;
      const good = openAi(true);
      let asked = 0;
      const provider = new ApiProvider((async (url: string, init?: RequestInit) => {
        asked++;
        if (broken) return new Response(refusal, { status });
        return (good.provider as unknown as { fetchImpl: typeof fetch }).fetchImpl(url, init);
      }) as typeof fetch);
      app('api', provider, { target: TARGET });
      const chat = store.createChat(shop, 'Api', 'api').id;
      await say(chat, QUESTION);
      expect(asked).toBe(1);
      expect(JSON.stringify(history.list(chat))).toContain(says);
      broken = false;
      await say(chat, QUESTION);
      expect(good.sent[0]!.tools!.map((t) => t.function.name)).toEqual([KNOWLEDGE_TOOL]);
      expect(count(good.sent[0]!.messages[0]!.content, HINT)).toBe(1);
      expect(JSON.stringify(good.sent[0]!.messages)).not.toContain(`id: ${ANSWER}`);
    },
  );
});

describe('whether a refusal means no tools', () => {
  const err = (message: string) => JSON.stringify({ error: { message } });

  it.each([
    [404, NO_ENDPOINTS],
    [400, '{"error":"registry.example/library/gemma:2b does not support tools"}'],
    [400, err('registry.example/library/gemma:2b does not support tools')],
    [400, err("Unsupported parameter: 'tools' is not supported with this model.")],
    [400, err('tools is not supported with this model')],
    [400, '{"error":{"message":"No.","param":"tools","code":"unsupported_parameter"}}'],
    [400, '[{"error":{"code":400,"message":"Function calling is not enabled for models/example-3b-it"}}]'],
    [400, err('`tool calling` is not supported with this model')],
    [400, err('example-reasoner does not support Function Calling')],
    [400, err("example does not support parameters: ['tools'], for model=example")],
    [400, err("This model doesn't support tool use.")],
    [400, err('Unrecognized request argument supplied: tools')],
    [400, err('"auto" tool choice requires --enable-auto-tool-choice and --tool-call-parser to be set')],
    [500, err('tools param requires --jinja flag')],
    [422, '{"detail":[{"type":"extra_forbidden","loc":["body","tools"],"msg":"Extra inputs are not permitted"}]}'],
    [501, 'Tool calling is not supported by this server'],
  ])('yes: %i %s', (status, body) => expect(saysNoTools(status, body)).toBe(true));

  it.each([
    [400, ''],
    [400, 'no'],
    [404, err('The model `tools-1` does not exist')],
    [404, err('No endpoints found for example/model.')],
    [400, err("Invalid schema for function 'dev_knowledge': 'additionalProperties' is not supported")],
    [400, err('tools[0].function.strict is not supported')],
    [400, err('tools.0.name is not supported')],
    [400, err('This model does not support parallel tool calls')],
    [400, err('Parallel tool calls are not supported with this model')],
    [400, err("This model does not support tool_choice 'required'")],
    [400, err('This model does not support tool choice')],
    [400, err('Tools are not supported when response_format is set')],
    [400, err('This model does not support tools with response_format json_schema')],
    [400, err('This model does not support images. Remove them or the tools.')],
    [400, err('This model supports at most 128 tools')],
    [400, err('Tool calls must be followed by tool messages')],
    [422, '{"detail":[{"type":"string_type","loc":["body","tools",0,"name"],"msg":"Input should be a string"}]}'],
    [422, '{"detail":[{"type":"missing","loc":["body","x"],"msg":"Field required","input":"does not support tools"}]}'],
    [400, '{"input":"does not support tools","error":{"mess'],
    [401, NO_ENDPOINTS],
    [429, NO_ENDPOINTS],
  ])('no: %i %s', (status, body) => expect(saysNoTools(status, body)).toBe(false));
});

describe('Ollama answering in the place of Claude through the API', () => {
  /** The real provider and the app's own way to Ollama; Claude's end fails as told, or answers. */
  const claude = (create: () => Promise<never>, key: string | null = 'k') =>
    new ClaudeApiProvider({
      log,
      key: () => key,
      client: () => ({ create: create as never }),
      fallback: ollamaInstead(new OllamaProvider()),
    });
  const down = () => Promise.reject(Object.assign(new Error('down'), { status: 500 }));
  const users = (s: Sent) => s.messages.filter((m) => m.role === 'user').map((m) => m.content);

  it.each([
    ['no key', null],
    ['an outage', 'k'],
  ])('without tools (%s): the one entry instead of the hint, once, and my words kept as they are', async (_n, key) => {
    const sent = ollama(false);
    app('claude-api', claude(down, key), { tier2: TIER2 });
    const chat = store.createChat(shop, 'Api', 'claude-api').id;
    await say(chat, QUESTION);
    // Asked with the tools and the hint, refused, asked again without either.
    expect(sent).toHaveLength(2);
    expect(count(sent[0]!.messages[0]!.content, HINT)).toBe(1);
    expect(users(sent[0]!)).toEqual([QUESTION]);
    expect(sent[1]!.tools).toBeUndefined();
    expect(sent[1]!.messages[0]!.content).not.toContain(HINT);
    expect(sent[1]!.messages[0]!.content).not.toContain(KNOWLEDGE_TOOL);
    expect(sent[1]!.messages[0]!.content).toContain('About me: short answers.');
    expect(sent[1]!.messages).toHaveLength(2);
    const [mine] = users(sent[1]!);
    expect(count(mine!, '<nightport_knowledge>')).toBe(1);
    expect(mine).toContain(`id: ${ANSWER}`);
    expect(mine!.endsWith(QUESTION)).toBe(true);
    expect(mine!.length).toBeLessThan(2100 + QUESTION.length);
    // Again: no second copy, it still has the first, and the conversation is whole and in order.
    await say(chat, `${QUESTION} Again.`);
    expect(sent).toHaveLength(3);
    expect(sent[2]!.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(count(JSON.stringify(sent[2]), `id: ${ANSWER}`)).toBe(1);
    expect(users(sent[2]!)[1]).toBe(`${QUESTION} Again.`);
    const stored = history.list(chat).filter((i) => i.type === 'message');
    expect(stored.map((i) => ('text' in i ? i.text : ''))).toEqual([QUESTION, 'Done.', `${QUESTION} Again.`, 'Done.']);
  });

  it('with tools: finds and reads with the tool, with the hint and no entry put in', async () => {
    const sent = ollama(true);
    app('claude-api', claude(down), { tier2: TIER2 });
    const chat = store.createChat(shop, 'Api', 'claude-api').id;
    await say(chat, QUESTION);
    expect(sent).toHaveLength(3);
    for (const s of sent) {
      expect(count(s.messages[0]!.content, HINT)).toBe(1);
      expect(users(s)).toEqual([QUESTION]);
    }
    expect(lastOf(sent[2]!)).toContain(`id: ${ANSWER}`);
  });

  it('another local model, with tools, gets the hint and my words without the entry', async () => {
    ollama(false);
    app('claude-api', claude(down), { tier2: TIER2 });
    const chat = store.createChat(shop, 'Api', 'claude-api').id;
    await say(chat, QUESTION);
    const sent = ollama(true, 'n');
    await say(chat, 'And now?');
    expect(sent[0]!.tools).toBeDefined();
    expect(count(sent[0]!.messages[0]!.content, HINT)).toBe(1);
    expect(users(sent[0]!)).toEqual([QUESTION, 'And now?']);
  });

  it('with tools, but none left for this reply: the entry, and no hint', async () => {
    const sent = ollama(true);
    let step = 0;
    const uses = (async () => {
      if (++step > 5) return down();
      return {
        id: 'x',
        model: 'claude-sonnet-5-5',
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: `t${step}`, name: KNOWLEDGE_TOOL, input: {} }],
        usage: { input_tokens: 1, output_tokens: 1 },
      };
    }) as () => Promise<never>;
    app('claude-api', claude(uses), { tier2: TIER2 });
    const chat = store.createChat(shop, 'Api', 'claude-api').id;
    await say(chat, QUESTION);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.tools).toBeUndefined();
    expect(sent[0]!.messages[0]!.content).not.toContain(HINT);
    expect(users(sent[0]!)[0]).toContain(`id: ${ANSWER}`);
  });

  it('Claude, back again, reads my words without the entry', async () => {
    ollama(false);
    let up = false;
    const got: { system: unknown; messages: unknown }[] = [];
    const create = (async (p: { system: unknown; messages: unknown }) => {
      if (!up) throw Object.assign(new Error('odd'), { status: 418 });
      got.push(JSON.parse(JSON.stringify(p)));
      return {
        id: 'x',
        model: 'claude-sonnet-5-5',
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Back.' }],
        usage: { input_tokens: 1, output_tokens: 1 },
      };
    }) as never;
    app('claude-api', claude(create), { tier2: TIER2 });
    const chat = store.createChat(shop, 'Api', 'claude-api').id;
    await say(chat, QUESTION);
    up = true;
    await say(chat, 'And now?');
    expect(got).toHaveLength(1);
    expect(JSON.stringify(got[0]!.messages)).toContain(QUESTION);
    expect(JSON.stringify(got[0]!.messages)).not.toContain('nightport_knowledge');
    expect(count(JSON.stringify(got[0]!.system), HINT)).toBe(1);
  });

  it('Roblox comes only while it is on, also in what was asked before', async () => {
    const sent = ollama(false);
    choose(game, ['roblox']);
    app('claude-api', claude(down, null), { tier2: TIER2 });
    const chat = store.createChat(game, 'Harbor', 'claude-api').id;
    const ask = 'Roblox frame spike review of a slow server frame';
    const has = () => JSON.stringify(sent.at(-1)).includes('id: roblox/');
    await say(chat, ask);
    expect(has()).toBe(false);
    await turnOn();
    await say(chat, ask);
    expect(has()).toBe(true);
    expect(count(JSON.stringify(sent.at(-1)), 'id: roblox/')).toBe(1);
    roblox.disable(game);
    await say(chat, 'and then?');
    expect(has()).toBe(false);
  });
});

describe('an entry put in front of a message', () => {
  it('comes only when the message is plainly about it', () => {
    const got = (text: string) => knowledgeAside({ workspaces: ['web'] }, text)?.id ?? null;
    expect(got(QUESTION)).toBe(ANSWER);
    for (const text of [
      'hello',
      'thanks, that works now',
      'what is the capital of France?',
      'write a poem about my cat and the sea',
      'can you summarize this chat for me',
      'rename the function on line 12 and run it again',
      'my name is Sam and I have a meeting tomorrow at noon',
      '',
    ])
      expect(got(text), text).toBeNull();
  });
});

describe('Roblox knowledge', () => {
  const ID = 'roblox/performance/frame-spike-review';
  const PROBES: Record<string, unknown>[] = [
    {},
    { query: 'Roblox frame spike microprofiler' },
    { workspace: 'roblox' },
    { workspace: 'roblox', query: 'frame' },
    { ids: [ID] },
  ];

  it('is on no way in without the opt-in, on all with it, and off again in open chats', async () => {
    choose(game, ['roblox']);
    const chat = store.createChat(game, 'Harbor', 'codex').id;
    const scope = { projectId: game, chatId: chat };
    const session = memory.sessionKnowledge(scope, false);
    const ways: Record<string, (args: Record<string, unknown>) => string> = {
      direct: (a) => knowledgeForChat(db, scope, a),
      service: (a) => memory.knowledge(scope, a),
      session: (a) => session.call(a),
      stdio: (a) => stdio({ scope }).call(a),
      aside: () => session.aside('Roblox frame spike review of a slow server frame', new Set())?.text ?? '',
    };
    const leaks = () =>
      Object.entries(ways)
        .filter(([, way]) => PROBES.some((p) => /(?:- |id: )roblox\b/.test(way(p))))
        .map(([name]) => name);
    expect(leaks()).toEqual([]);
    await turnOn();
    expect(leaks()).toEqual(['direct', 'service', 'session', 'stdio', 'aside']);
    // Another project's chat and the desktop app never have it.
    const other = stdio({ scope: { projectId: shop } });
    const desktop = stdio({ scope: null, vault: tmp });
    for (const p of PROBES) {
      expect(other.call(p)).not.toMatch(/(?:- |id: )roblox\b/);
      expect(desktop.call(p)).not.toMatch(/(?:- |id: )roblox\b/);
    }
    roblox.disable(game);
    expect(leaks()).toEqual([]);
  });
});

describe('what is mine', () => {
  it('never comes out of it: notes, chats, names and folders', () => {
    db.prepare("INSERT INTO notes (project_id, text, source, status) VALUES (?, 'zanzibar rule', 'x', 'approved')").run(
      shop,
    );
    const chat = store.createChat(shop, 'zanzibar chat', 'codex').id;
    history.addMessage({ chatId: chat, author: 'affluent', kind: 'text', text: 'zanzibar billing events' });
    const all = [
      knowledgeHint(knowledgeAccess(db, { projectId: shop })),
      ...[{}, { workspace: 'web' }, { query: 'billing events' }, { ids: [ANSWER] }].map((a) =>
        knowledgeForChat(db, { projectId: shop, chatId: chat }, a),
      ),
    ].join('\n');
    expect(all).not.toMatch(/zanzibar|Bakery/i);
    expect(all).not.toContain(tmp);
  });
});

describe('what a chat is told of its tools', () => {
  /** Every tool name there is, to find the ones a text sends a model to. */
  const everyTool = () => [
    ...new Set([...MEMORY_TOOLS.map((t) => t.split('__').at(-1)!), ...stdio().names(), ...PIPE_CREW_TOOLS]),
  ];
  const namedIn = (text: string) => everyTool().filter((name) => new RegExp(`\\b${name}\\b`).test(text));
  const strays = (text: string, has: readonly string[]) => namedIn(text).filter((name) => !has.includes(name));
  /** The rule for tool servers, which holds with or without the tools. */
  const MCP_RULE = 'never run claude mcp add or login in a shell';
  const CHATS = [
    'list_chats',
    'message_chat',
    'usage',
    'remind_me',
    'rename_chat',
    'submit_for_review',
    'ask_assistant',
  ];
  /** The app's pipe, as far as a session needs it to have the other chats. */
  const pipe = {
    bridge: { address: 'pipe', register: () => 'key', unregister: () => undefined, forget: () => undefined },
    link: {},
  } as unknown as PipeAccess;
  const noNode = () => createMemoryService({ db, dbFile: 'x', script: path.join(tmp, 'gone.cjs'), dataDir: tmp });
  const folder = () => ({ name: 'Bakers', dir: path.join(tmp, 'list'), note: 'README.md', shared: null }) as never;
  const BRAIN = ['brain_get_index', 'brain_read_cards', 'brain_search'];
  const seedNote = () =>
    db
      .prepare(
        "INSERT INTO vault_files (path, kind, title, chat_id, url, mtime_ms, size, text) VALUES (?, 'library', ?, NULL, NULL, 1, 9, ?)",
      )
      .run('library/sourdough.md', 'Sourdough', 'Feed the sourdough starter daily.');

  /** My other projects by name, with no folder and no word that it may read them. */
  const namesOnly = (text: string) => {
    expect(text).toContain("the user's other projects, by name: Toy Harbor.");
    expect(text).not.toContain(tmp);
    expect(text).not.toMatch(/you may read it|You can change files/);
  };

  it('Claude: only tools it has, and nothing of them when they are not there', async () => {
    for (const withTools of [true, false]) {
      const has: string[] = [];
      let started: Record<string, unknown> = {};
      const sdk = {
        query: ({ options }: { options: Record<string, unknown> }) => {
          started = options;
          return Object.assign((async function* () {})(), { supportedModels: async () => [], close: () => undefined });
        },
        tool: (name: string) => (has.push(name), { name }),
        createSdkMcpServer: (x: unknown) => x,
      };
      const session = new ClaudeSession(
        {
          cwd: tmp,
          permissionMode: 'default',
          denyRules: [],
          readOnly: false,
          resume: null,
          scope: { projectId: shop, chatId: 1 },
          preamble: startFor('claude', shop),
          toolNote: (has) => noteFor('claude', has),
          listFolder: folder(),
          goAheadCode: 'AAAA-2222',
          onEvent: () => undefined,
        },
        {
          log,
          appVersion: '0',
          memory: withTools ? memory : undefined,
          crew: {} as never,
          loadSdk: async () => sdk as never,
        },
        () => undefined,
      );
      await vi.waitFor(() => expect(started.systemPrompt).toBeDefined());
      const told = (started.systemPrompt as { append: string }).append;
      session.close();
      expect(strays(told, has)).toEqual([]);
      expect(told).toContain('You can change files and run commands in this project.');
      expect(told).toContain(MCP_RULE);
      expect(told).toContain(`- Toy Harbor: ${path.join(tmp, 'Toy Harbor')}`);
      if (withTools)
        expect(namedIn(told)).toEqual(expect.arrayContaining([...BRAIN, ...CHATS, 'read_note', 'graph_map']));
      else expect(namedIn(told)).toEqual([]);
      // No local model was given to it here, so none is offered.
      expect(told).not.toContain('ask_local');
    }
  });

  it('Codex: the other chats with the pipe and the server, and no tool of either without them', async () => {
    const told: string[] = [];
    for (const [m, way] of [
      [memory, pipe],
      [memory, undefined],
      [noNode(), pipe],
    ] as const) {
      app('codex', new CodexProvider(m, 'codex', way), { notes: true });
      await say(store.createChat(shop, 'New', 'codex').id, 'hello');
      manager!.closeAll();
      told.push(codex.inputs.at(-1)!);
    }
    for (const text of told) {
      expect(text).toContain('You can change files and run commands in this project.');
      expect(text).toContain(`- Toy Harbor: ${path.join(tmp, 'Toy Harbor')}`);
      expect(text).toContain(MCP_RULE);
    }
    const [full, noPipe, noServer] = told as [string, string, string];
    expect(namedIn(full)).toEqual(
      expect.arrayContaining([...BRAIN, ...CHATS, 'ask_local', 'message_queue', 'read_note', 'graph_map', 'skills']),
    );
    expect(strays(noPipe, stdio({ askLocal: true, vault: tmp }).names())).toEqual([]);
    expect(namedIn(noPipe)).toEqual(expect.arrayContaining([...BRAIN, 'ask_local', 'read_note', 'skills']));
    expect(namedIn(noServer)).toEqual([]);
  });

  it.skipIf(!hasAgy)('Gemini: the same three ways', async () => {
    const told: string[] = [];
    for (const [at, [m, way]] of (
      [
        [memory, pipe],
        [memory, undefined],
        [noNode(), pipe],
      ] as const
    ).entries()) {
      process.env.FAKE_AGY_LOG = path.join(tmp, `agy-${at}.jsonl`);
      const home = path.join(tmp, `agy-${at}`);
      const agy = () => ({ command: process.execPath, prefix: [AGY] });
      app('gemini', new AntigravityProvider({ agy, home, memory: m, pipe: way } as never), { notes: true });
      await say(store.createChat(shop, 'New', 'gemini').id, 'hello');
      manager!.closeAll();
      told.push(readFileSync(process.env.FAKE_AGY_LOG, 'utf8'));
    }
    for (const text of told) {
      expect(text).toContain('You can change files and run commands in this project.');
      expect(text).toContain('- Toy Harbor: ');
      expect(text).toContain(MCP_RULE);
    }
    const [full, noPipe, noServer] = told as [string, string, string];
    expect(namedIn(full)).toEqual(
      expect.arrayContaining([...BRAIN, ...CHATS, 'ask_local', 'message_queue', 'read_note', 'graph_map', 'skills']),
    );
    expect(strays(noPipe, stdio({ askLocal: true, vault: tmp }).names())).toEqual([]);
    expect(namedIn(noServer)).toEqual([]);
  });

  it('local models: search_vault and project_brief, never read_note, the graph or the Brain', async () => {
    const tier2: Tier2ToolDeps = { ...TIER2, brief: async () => 'none' };
    const sent = ollama(true);
    app('ollama', new OllamaProvider(), { tier2 });
    await say(store.createChat(shop, 'Local', 'ollama').id, QUESTION);
    const told = sent[0]!.messages[0]!.content;
    expect(
      strays(
        told,
        sent[0]!.tools!.map((t) => t.function.name),
      ),
    ).toEqual([]);
    expect(namedIn(told).sort()).toEqual(['dev_knowledge', 'project_brief', 'search_vault']);
    namesOnly(told);
    manager!.closeAll();
    // One that takes no tools is told of none.
    const without = ollama(false);
    app('ollama', new OllamaProvider(), { tier2 });
    await say(store.createChat(shop, 'Local', 'ollama').id, QUESTION);
    expect(namedIn(without.at(-1)!.messages[0]!.content)).toEqual([]);
    namesOnly(without.at(-1)!.messages[0]!.content);
  });

  it('a model profile: only what it has, which is no vault, graph or Brain', async () => {
    const { sent, provider } = openAi(true);
    app('api', provider, { target: TARGET });
    await say(store.createChat(shop, 'Api', 'api').id, QUESTION);
    expect(namedIn(sent[0]!.messages[0]!.content)).toEqual([KNOWLEDGE_TOOL]);
    expect(noteFor('api', { tools: true, chats: true, askLocal: true })).toBe('');
    namesOnly(sent[0]!.messages[0]!.content);
    manager!.closeAll();
    const without = openAi(false);
    app('api', without.provider, { target: TARGET });
    await say(store.createChat(shop, 'Api', 'api').id, QUESTION);
    expect(namedIn(without.sent.at(-1)!.messages[0]!.content)).toEqual([]);
    namesOnly(without.sent.at(-1)!.messages[0]!.content);
  });

  it('an answer sends a local model only to tools it has', async () => {
    seedNote();
    const has = tier2ToolsFor({ ...TIER2, brief: async () => '' }).map((t) => t.name);
    const chat = store.createChat(shop, 'Rye', 'claude').id;
    history.addMessage({ chatId: chat, author: 'affluent', kind: 'text', text: 'Bake a rye loaf' });
    const vault = memory.searchVault({ query: 'sourdough' }, { readNote: false });
    const brief = await memory.brief({ project: 'Bakery' });
    expect(vault).toContain('Sourdough');
    expect(brief).toContain('Rye');
    expect([...strays(vault, has), ...strays(brief, has)]).toEqual([]);
    // The others are still told how to go on.
    expect(memory.searchVault({ query: 'sourdough' })).toContain('read_note');
    expect(await memory.graph('project_brief', { project: 'Bakery' })).toContain('graph_node');
  });

  it("an answer from the desktop app's server names no chat tools, which it has not", () => {
    seedNote();
    const chat = store.createChat(shop, 'Rye', 'claude').id;
    history.addMessage({ chatId: chat, author: 'affluent', kind: 'text', text: 'Bake a rye loaf' });
    const calls: [string, object][] = [
      ['search_vault', { query: 'sourdough' }],
      ['search_vault', { query: 'nowhere' }],
      ['read_note', { path: 'chats/Bakery/2026-12-01 Rye/transcript.md' }],
      ['graph_node', { id: `c:${chat}` }],
      ['project_brief', { project: 'Bakery' }],
    ];
    const desktop = stdio({ scope: null, source: 'claude-desktop', vault: tmp });
    for (const [name, args] of calls) expect(strays(desktop.run(name, args), desktop.names()), name).toEqual([]);
    const inChat = stdio();
    expect(inChat.run('graph_node', { id: `c:${chat}` })).toContain('get_chat');
    for (const [name, args] of calls) expect(strays(inChat.run(name, args), inChat.names()), name).toEqual([]);
  });
});
