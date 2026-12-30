// What a chat that already has a place on a team, a job in a workspace or the lead is told as its session starts:
// the real chat manager, notes and providers, with the model's end of each made up here. Its place outlives the
// tools: Node can be gone, the app's pipe too, or the chat moves to a model that gets none. No network, no signed-in
// program and no GPU. The game is made up too.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PIPE_CREW_TOOLS } from '../../electron/chat/crew';
import { ChatManager } from '../../electron/chat/manager';
import { ledNote, leadNote, LeadWord, type Standing } from '../../electron/chat/project-lead';
import { NO_CHATS } from '../../electron/chat/roles';
import type { PipeAccess } from '../../electron/chat/seat';
import { TEAM_TOOL } from '../../electron/chat/team-tool';
import { COMMIT_WORDS, teamNote } from '../../electron/chat/team-words';
import { TeamStore } from '../../electron/chat/teams';
import { detectGame } from '../../electron/games/detect';
import { GAME_PROOF_TOOL } from '../../electron/games/proof-tool';
import { GameStudio } from '../../electron/games/studio';
import { STUDIO_PACKS } from '../../electron/games/studio-packs';
import { GAME_RUN_TOOL, GAME_STATE_TOOL } from '../../electron/games/tools';
import type { Logger } from '../../electron/log';
import { createMemoryService, type MemoryService } from '../../electron/memory/service';
import { ApiProvider } from '../../electron/providers/api-chat';
import { ClaudeApiProvider, ollamaInstead } from '../../electron/providers/claude-api';
import { OLLAMA_SYSTEM, OllamaProvider } from '../../electron/providers/ollama';
import { TRUST_RULES, type Tier2ToolDeps } from '../../electron/providers/tier2';
import type { Provider } from '../../electron/providers/types';
import { STUDIO_RELEASES, STUDIO_ROLES, STUDIO_VERSION } from '../../electron/shared/game-studio';
import type { ProviderId } from '../../electron/shared/types';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import { AntigravityProvider } from '../../electron/subscriptions/antigravity';
import { ClaudeSession, MEMORY_TOOLS } from '../../electron/subscriptions/claude';
import { CodexProvider } from '../../electron/subscriptions/codex';

const codex = vi.hoisted(() => ({ inputs: [] as string[] }));
vi.mock('@openai/codex-sdk', () => ({
  Codex: class {
    startThread = () => ({
      runStreamed: async (input: string) => {
        codex.inputs.push(input);
        return {
          events: (async function* () {
            yield { type: 'thread.started', thread_id: 'th-1' };
            yield { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } };
          })(),
        };
      },
    });
  },
}));

const AGY = path.resolve(__dirname, '..', 'fixtures', 'agy', 'agy.mjs');
const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
vi.setConfig({ testTimeout: 60_000 });

const TOOLS = [
  ...new Set([
    ...MEMORY_TOOLS.map((t) => t.split('__').at(-1)!),
    ...PIPE_CREW_TOOLS,
    TEAM_TOOL,
    GAME_PROOF_TOOL,
    GAME_RUN_TOOL,
    GAME_STATE_TOOL,
  ]),
];
/** What the team's tool is asked to do; nothing else calls it that. */
const ACTIONS = ['hand_out', 'send_back'];
const namedIn = (text: string) => [...TOOLS, ...ACTIONS].filter((name) => new RegExp(`\\b${name}\\b`).test(text));

const LEAD_ROLE = 'Keep the moor whole. Never move the bridge without asking me.';
const LEVELS_ROLE = 'Build the bog first. Touch nothing under Content/Audio.';

let tmp: string;
let db: DatabaseSync;
let store: Store;
let teams: TeamStore;
let studio: GameStudio;
let memory: MemoryService;
let noNode: MemoryService;
let project: number;
let manager: ChatManager | null;
/** The studio's lead, who leads the team and the project too, a member of both, and a chat beside the team. */
let lead: number;
let levels: number;
let beside: number;
let told: { chatId: number; text: string }[];
/** Whether a chat that is going can reach the others, as the app would find it. */
let reaches: boolean;

const pipe = {
  bridge: { address: 'pipe', register: () => 'key', unregister: () => undefined, forget: () => undefined },
  link: {},
} as unknown as PipeAccess;

const standing = (chatId: number): Standing =>
  chatId === lead ? { leads: true } : chatId === beside ? { leads: false, lead: store.getChat(lead) } : null;
const leadWord = () =>
  new LeadWord(
    store,
    standing,
    (chatId, chats) =>
      chatId === lead
        ? leadNote('Moor', store.getChat(lead), [store.getChat(beside)], chats)
        : ledNote(store.getChat(lead), store.getChat(chatId), chats),
    () => reaches,
  );

beforeEach(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'np-team-start-'));
  const dir = path.join(tmp, 'Moor');
  mkdirSync(path.join(dir, 'Content', 'Maps'), { recursive: true });
  writeFileSync(path.join(dir, 'Moor.uproject'), JSON.stringify({ EngineAssociation: '5.6', Modules: [] }));
  writeFileSync(path.join(dir, 'Content', 'Maps', 'Moor.umap'), 'binary');
  const dbFile = path.join(tmp, 'db.sqlite');
  db = openDatabase(dbFile);
  store = new Store(db);
  teams = new TeamStore(db);
  project = store.addProject(dir, 'Moor').id;
  // This file stands in for the built server: only that it is there matters.
  memory = createMemoryService({ db, dbFile, script: __filename, dataDir: tmp });
  noNode = createMemoryService({ db, dbFile, script: path.join(tmp, 'gone.cjs'), dataDir: tmp });
  told = [];
  reaches = true;
  manager = null;
  codex.inputs.length = 0;
  lead = store.createChat(project, 'Moor lead', 'claude').id;
  levels = store.createChat(project, 'Moor levels', 'claude').id;
  beside = store.createChat(project, 'Moor sounds', 'claude').id;
  const team = teams.create({ projectId: project, folderId: null, leadChatId: lead, builders: [levels], ideas: true });
  teams.setJob(team.id, levels, 'World builder', 'The maps.');
  teams.addTask(team.id, { title: 'Dig the bog', brief: 'It.', files: ['Content/Maps'], after: [], to: levels });
  studio = new GameStudio({
    db,
    store,
    game: detectGame,
    installed: () => Promise.resolve(true),
    auto: () => false,
    setAuto: () => undefined,
    working: () => [],
    leaveOut: () => false,
    notAProject: () => false,
    setRole: (id, role) => void store.setChatTeamRole(id, role),
    tellChat: (chatId, text) => void told.push({ chatId, text }),
    reaches: () => reaches,
    makeChat: () => Promise.reject(new Error('not here')),
    builds: () => true,
    maxBuilders: 8,
    teams: {
      list: () => teams.all(),
      make: () => 0,
      add: () => undefined,
      joined: () => undefined,
      remove: () => undefined,
      end: () => undefined,
    },
    archiveChat: () => undefined,
    inUse: () => false,
    denied: () => false,
    changed: () => undefined,
    log: () => undefined,
    catalog: { version: STUDIO_VERSION, releases: STUDIO_RELEASES, roles: STUDIO_ROLES, packs: STUDIO_PACKS },
  });
  await setUp();
  // The roles as I wrote them, whatever the setup put there.
  store.setChatTeamRole(lead, { name: 'Moor keeper', instruction: LEAD_ROLE });
  store.setChatTeamRole(levels, { name: 'Bog builder', instruction: LEVELS_ROLE });
});
afterEach(async () => {
  manager?.closeAll();
  vi.unstubAllGlobals();
  delete process.env.FAKE_AGY_LOG;
  db.close();
  // Let the fake Gemini process finish releasing its working directory on Windows.
  await rm(tmp, { recursive: true, force: true, maxRetries: 10 });
});

async function setUp() {
  const choices = {
    assignments: [
      { chatId: lead, roleId: 'studio-lead' as const },
      { chatId: levels, roleId: 'world' as const },
    ],
  };
  const p = await studio.preview(project, choices);
  const changes = p.changes.filter((c) => c.selected && c.id !== `assign:${beside}`);
  await studio.apply({
    projectId: project,
    requestId: randomUUID(),
    mode: p.mode,
    ...choices,
    changes: changes.map(({ id, stamp }) => ({ id, stamp })),
  });
}

/** The app's wiring of these notes (main.ts, ipc/handlers.ts) with one provider. */
function app(id: ProviderId, provider: Provider, tier2?: Tier2ToolDeps) {
  const word = leadWord();
  manager = new ChatManager({
    store,
    history: new History(db),
    providers: { [id]: provider },
    reviewDiff: async () => '',
    preamble: () => '',
    teamNote: (chatId, chats) => {
      const team = teams.of(chatId);
      return team ? teamNote(team, { id: chatId }, (c) => store.getChat(c), true, chats) : '';
    },
    studioNote: (chatId, chats) => studio.note(chatId, chats),
    leadNote: (chatId, start) => word.begin(chatId, start),
    apiTarget: () => ({
      kind: 'openai-compatible',
      baseUrl: 'https://models.example.com/v1',
      key: 'k',
      model: 'm',
      effort: null,
      label: 'Test',
    }),
    ...(tier2 ? { tier2Tools: () => tier2 } : {}),
    log,
    denyRules: () => [],
    emit: () => undefined,
    notify: () => undefined,
  });
  return manager;
}
const answered = (chatId: number) =>
  vi.waitFor(() => expect(manager!.isBusy(chatId)).toBe(false), { timeout: 30_000, interval: 10 });

type Way = 'working tools' | 'no seat' | 'no server';
const WAYS: Way[] = ['working tools', 'no seat', 'no server'];
let runs = 0;

/** All that reaches the model as a session of [chatId] starts on [id]. */
async function start(id: ProviderId, chatId: number, way: Way = 'working tools'): Promise<string> {
  db.prepare('UPDATE chats SET provider = ? WHERE id = ?').run(id, chatId);
  // A conversation of its own each time: one that goes on is not sent these notes again.
  db.prepare('DELETE FROM provider_sessions WHERE chat_id = ?').run(chatId);
  const m = way === 'no server' ? noNode : memory;
  const p = way === 'no seat' ? undefined : pipe;
  if (id === 'claude') {
    let append = '';
    const sdk = {
      query: ({ options }: { options: { systemPrompt: { append: string } } }) => {
        append = options.systemPrompt.append;
        return Object.assign((async function* () {})(), { supportedModels: async () => [], close: () => undefined });
      },
      tool: (name: string) => ({ name }),
      createSdkMcpServer: (x: unknown) => x,
    };
    const deps = {
      log,
      appVersion: '0',
      memory: way === 'no server' ? undefined : memory,
      crew: way === 'no seat' ? undefined : ({} as never),
      loadSdk: async () => sdk as never,
    };
    app(id, { id, start: (o: never) => new ClaudeSession(o, deps, () => undefined) } as never).send(chatId, 'hello');
    await vi.waitFor(() => expect(append).not.toBe(''));
    manager!.closeAll();
    return append;
  }
  if (id === 'codex') app(id, new CodexProvider(m, 'codex', p));
  if (id === 'gemini') {
    process.env.FAKE_AGY_LOG = path.join(tmp, `agy-${++runs}.jsonl`);
    const agy = () => ({ command: process.execPath, prefix: [AGY] });
    app(id, new AntigravityProvider({ agy, home: path.join(tmp, `agy-${runs}`), memory: m, pipe: p } as never));
  }
  let sent = '';
  const system = (init?: RequestInit) => {
    sent = (JSON.parse(String(init!.body)) as { messages: { content: string }[] }).messages[0]!.content;
  };
  if (id === 'ollama') {
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (!String(url).endsWith('/api/chat')) return new Response(JSON.stringify({ models: [{ name: 'm' }] }));
      system(init);
      return new Response(`${JSON.stringify({ message: { content: 'Done.' }, done: true })}\n`);
    });
    app(id, new OllamaProvider());
  }
  if (id === 'api')
    app(
      id,
      new ApiProvider((async (_url: string, init?: RequestInit) => {
        system(init);
        return new Response('data: {"choices":[{"delta":{"content":"Done."}}]}\n\ndata: [DONE]\n\n');
      }) as typeof fetch),
    );
  manager!.send(chatId, 'hello');
  await answered(chatId);
  manager!.closeAll();
  if (id === 'codex') return codex.inputs.at(-1)!;
  if (id !== 'gemini') return sent;
  // As it went over the wire, with the line breaks of the text back.
  return readFileSync(process.env.FAKE_AGY_LOG!, 'utf8').replaceAll('\\n', '\n').replaceAll('\\"', '"');
}

/** The place itself: it is told the same, whatever the session can do. */
const leadKeeps = (text: string) => {
  for (const part of [
    'Your role on this team: Moor keeper.',
    LEAD_ROLE,
    'it grants no extra permissions or approvals',
    'You lead a team the user set up on this folder.',
    `chat ${levels} "Moor levels"`,
    'World builder',
    'The work as you start here: 1 waiting',
    'tasks one chat can finish and check by itself',
    'Leading grants nothing',
    'git checkout, switch, stash, reset or clean',
    COMMIT_WORDS,
    'your job in it is: Studio lead',
    'Workspace lead review: ',
    `${levels}=world`,
    `Team builders at briefing: ${levels}.`,
    'Game work says beforehand what it has to show',
    'This briefing grants no permission to run checks, change files or send messages.',
    'You are the lead chat of the project "Moor"',
    `chat ${beside} "Moor sounds"`,
  ])
    expect(text).toContain(part);
};
const memberKeeps = (text: string) => {
  for (const part of [
    'Your role on this team: Bog builder.',
    LEVELS_ROLE,
    'it grants no extra permissions or approvals',
    'You build on a team the user set up on this folder.',
    `Chat ${lead} "Moor lead"`,
    'You have a standing job on the team: "World builder"',
    "The lead can't allow what the user's rules keep for them",
    'It goes to the lead by itself',
    COMMIT_WORDS,
    'your job in it is: World',
    // Its job's own guide, in the version the project uses.
    STUDIO_PACKS.find((p) => p.id === 'role:world')!.body,
  ])
    expect(text).toContain(part);
};

describe('a chat with a place on a team, as its session starts', () => {
  for (const id of ['claude', 'codex', 'gemini'] as const)
    for (const way of WAYS) {
      const has = way === 'working tools';
      it(`${id}, ${way}: the lead`, async () => {
        const text = await start(id, lead, way);
        leadKeeps(text);
        expect(text.split(NO_CHATS)).toHaveLength(has ? 1 : 2);
        if (!has) return expect(namedIn(text)).toEqual([]);
        for (const name of [TEAM_TOOL, GAME_PROOF_TOOL, 'message_chat', 'list_chats', 'start_huddle', 'hand_out'])
          expect(namedIn(text)).toContain(name);
      });
      it(`${id}, ${way}: a member`, async () => {
        const text = await start(id, levels, way);
        memberKeeps(text);
        expect(text.split(NO_CHATS)).toHaveLength(has ? 1 : 2);
        expect(namedIn(text).sort()).toEqual(has ? ['message_chat', TEAM_TOOL].sort() : []);
      });
    }

  it('local models and model profiles have none of those tools: the same place, and that it is alone', async () => {
    for (const id of ['ollama', 'api'] as const) {
      const text = await start(id, lead);
      leadKeeps(text);
      expect(text).toContain(NO_CHATS);
      expect(namedIn(text)).toEqual([]);
      const member = await start(id, levels);
      memberKeeps(member);
      expect(member).toContain(NO_CHATS);
      expect(namedIn(member)).toEqual([]);
    }
  });

  it('a chat the lead hears from, and one with no place at all', async () => {
    expect(await start('codex', beside)).toContain("Message it only about what can't wait.");
    const alone = await start('codex', beside, 'no server');
    expect(alone).toContain(`Chat ${lead} "Moor lead" (Claude) leads this project`);
    expect(alone).not.toContain('Message it');
    expect(alone).toContain(NO_CHATS);
    const other = store.addProject(tmp, 'Bakery').id;
    expect(await start('codex', store.createChat(other, 'Bread', 'codex').id, 'no server')).not.toContain(NO_CHATS);
  });

  describe('Claude (API)', () => {
    const TIER2: Tier2ToolDeps = { searchHistory: () => 'none', searchVault: () => 'none' };
    /** Every system text one question sends: to the API, or to the local model that answers in its place. */
    async function systems(chatId: number, by: 'the API' | 'Ollama' | 'Ollama without tools'): Promise<string[]> {
      db.prepare("UPDATE chats SET provider = 'claude-api' WHERE id = ?").run(chatId);
      const sent: string[] = [];
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        if (!String(url).endsWith('/api/chat')) return new Response(JSON.stringify({ models: [{ name: 'm' }] }));
        const body = JSON.parse(String(init!.body)) as { tools?: unknown; messages: { content: string }[] };
        sent.push(body.messages.map((m) => m.content).join('\n\n'));
        if (body.tools && by === 'Ollama without tools')
          return new Response('{"error":"m does not support tools"}', { status: 400 });
        return new Response(`${JSON.stringify({ message: { content: 'Done.' }, done: true })}\n`);
      });
      const create = async (p: { system: { text: string }[] }) => {
        sent.push(p.system.map((s) => s.text).join('\n\n'));
        return {
          id: 'x',
          model: 'm',
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: 'Done.' }],
          usage: { input_tokens: 1, output_tokens: 1 },
        };
      };
      const provider = new ClaudeApiProvider({
        log,
        key: () => (by === 'the API' ? 'k' : null),
        client: () => ({ create: create as never }),
        fallback: ollamaInstead(new OllamaProvider()),
      });
      app('claude-api', provider, TIER2).send(chatId, 'hello');
      await answered(chatId);
      manager!.closeAll();
      return sent;
    }
    const times = (text: string, part: string) => text.split(part).length - 1;

    for (const [by, requests] of [
      ['the API', 1],
      ['Ollama', 1],
      // Asked with the tools, refused, and asked again.
      ['Ollama without tools', 2],
    ] as const) {
      it(`${by}: the lead and a member keep their place, once, and are sent to no other chat`, async () => {
        for (const [chatId, keeps, role] of [
          [lead, leadKeeps, LEAD_ROLE],
          [levels, memberKeeps, LEVELS_ROLE],
        ] as const) {
          const sent = await systems(chatId, by);
          expect(sent).toHaveLength(requests);
          for (const text of sent) {
            keeps(text);
            expect(times(text, role)).toBe(1);
            expect(times(text, NO_CHATS)).toBe(1);
            expect(times(text, 'your job in it is: ')).toBe(1);
            expect(namedIn(text)).toEqual([]);
          }
        }
      });

      it(`${by}: a chat with no place is told what it always was`, async () => {
        const other = store.addProject(tmp, 'Bakery').id;
        const sent = await systems(store.createChat(other, 'Bread', 'claude-api').id, by);
        const was = by === 'the API' ? TRUST_RULES : `${OLLAMA_SYSTEM}\n\n${TRUST_RULES}\n\nhello`;
        expect(sent).toEqual(Array.from({ length: requests }, () => was));
      });
    }
  });

  it('my own words stay as I wrote them, also where they name a tool', async () => {
    store.setChatTeamRole(levels, { name: 'Bog builder', instruction: 'Use message_chat only for the bog.' });
    const text = await start('codex', levels, 'no server');
    expect(text).toContain('Use message_chat only for the bog.');
    expect(namedIn(text)).toEqual(['message_chat']);
    expect(text).toContain(NO_CHATS);
  });
});

describe('the notes by themselves', () => {
  it('a lead without the tools is sent to none, whatever the team is', () => {
    const chat = (id: number) => store.getChat(id);
    for (const ideas of [true, false])
      for (const paused of ['plan', 'me', null] as const)
        for (const game of [true, false]) {
          const team = { ...teams.of(lead)!, ideas, paused };
          const text = teamNote(team, { id: lead }, chat, game, false);
          expect(namedIn(text)).toEqual([]);
          expect(text).not.toMatch(/\bundefined\b|[\u2013\u2014]| {2}/);
          expect(text.includes('wants to see the plan first')).toBe(paused === 'plan');
          expect(text.includes('Only a person can say whether it is fun')).toBe(game);
        }
  });

  it('a chat that is going hears it the same way', async () => {
    reaches = false;
    expect(leadWord().take(lead)).toContain(NO_CHATS);
    expect(namedIn(leadWord().take(beside))).toEqual([]);
    db.prepare('DELETE FROM game_studio_members').run();
    told = [];
    await setUp();
    const alone = told.filter((t) => t.chatId === lead).at(-1)!.text;
    expect(alone).toContain('Workspace lead review');
    expect(alone).toContain(NO_CHATS);
    expect(namedIn(alone)).toEqual([]);
    reaches = true;
    db.prepare('DELETE FROM game_studio_members').run();
    await setUp();
    const full = told.filter((t) => t.chatId === lead).at(-1)!.text;
    expect(full).not.toContain(NO_CHATS);
    expect(namedIn(full)).toContain('message_chat');
  });
});
