import { buildApplyPayload, initialChatAssignments, initialSelectedIds } from '../../src/gameStudio/model';
import { WORKSPACE_IDS } from '../../electron/shared/workspace';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_BUILDERS, TeamStore } from '../../electron/chat/teams';
import { detectGame } from '../../electron/games/detect';
import { GameStudio, type StudioCatalog, type StudioDeps } from '../../electron/games/studio';
import { STUDIO_PACKS } from '../../electron/games/studio-packs';
import { suggestRoles, type Evidence } from '../../electron/games/studio-suggest';
import {
  STUDIO_MODE_INFO,
  STUDIO_MODES,
  STUDIO_RELEASES,
  STUDIO_ROLE_IDS,
  STUDIO_ROLES,
  STUDIO_VERSION,
  type StudioApplied,
  type StudioChoices,
  type StudioPreview,
  type StudioRoleId,
} from '../../electron/shared/game-studio';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';

// A game's studio on made-up projects: the preview touches nothing, only what is ticked is done, doing it twice does
// nothing twice, and the way back never takes along what came later.

let base: string;
let dir: string;
let db: DatabaseSync;
let store: Store;
let teams: TeamStore;
let projectId: number;
let auto: Set<number>;
let busy: number[];
let told: { chatId: number; text: string }[];
let failSeat: string | null;
let open: number[];
/** What a new builder had when work could go to it. */
let joins: { teamId: number; chatIds: number[]; jobs: (string | undefined)[]; knows: number[] }[];
let catalog: StudioCatalog;
let studio: GameStudio;
let deps: StudioDeps;

const put = (rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  writeFileSync(path.join(dir, rel), text);
};
const read = (rel: string) => readFileSync(path.join(dir, rel), 'utf8');
const say = (chatId: number, text: string, author = 'affluent') =>
  void db
    .prepare("INSERT INTO messages (chat_id, author, kind, text) VALUES (?, ?, 'text', ?)")
    .run(chatId, author, text);

/** Every file of the project with its text, and every row of the database: for "nothing changed". */
function everything(): string {
  const files: string[] = [];
  const walk = (at: string) => {
    for (const f of readdirSync(at).sort()) {
      const abs = path.join(at, f);
      if (statSync(abs).isDirectory()) {
        files.push(`${abs}/`);
        walk(abs);
      } else files.push(`${abs}\n${readFileSync(abs, 'utf8')}`);
    }
  };
  walk(dir);
  const tables = (
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%fts%' ORDER BY name").all() as {
      name: string;
    }[]
  ).map((t) => `${t.name}: ${JSON.stringify(db.prepare(`SELECT * FROM "${t.name}"`).all())}`);
  return [...files, ...tables, JSON.stringify([...auto])].join('\n');
}

const pack = (id: string, version: number, body: string, more: object = {}) => ({
  ...STUDIO_PACKS.find((p) => p.id === id)!,
  version,
  body,
  news: `Version ${version} of it.`,
  ...more,
});
const withPacks = (...packs: StudioCatalog['packs'][number][]): StudioCatalog => ({
  ...catalog,
  packs: STUDIO_PACKS.map((p) => packs.find((x) => x.id === p.id) ?? p),
});
/** Nightport after an update: the same database, and newer things in the app. */
const updated = (next: StudioCatalog) => {
  catalog = next;
  studio = new GameStudio({ ...deps, catalog });
};

const SEAT = { provider: 'claude' as const };
const all = (p: StudioPreview) => p.changes.filter((c) => c.selected);
const apply = (p: StudioPreview, choices: StudioChoices = {}, changes = all(p), requestId = randomUUID()) =>
  studio.apply({
    projectId,
    requestId,
    mode: p.mode,
    ...choices,
    changes: changes.map(({ id, stamp }) => ({ id, stamp })),
  });
const setUp = async (choices: StudioChoices = {}): Promise<StudioApplied> =>
  apply(await studio.preview(projectId, choices), choices);
const ids = (p: StudioPreview) => p.changes.map((c) => c.id);
const results = (o: { outcomes: { id: string; result: string }[] }) =>
  Object.fromEntries(o.outcomes.map((x) => [x.id, x.result]));

beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), 'np-studio-'));
  dir = path.join(base, 'Moor');
  put('Moor.uproject', JSON.stringify({ EngineAssociation: '5.6', Modules: [], TargetPlatforms: ['Android'] }));
  put('README.md', '# Moor\n\nA walk across a moor.\n');
  put('Docs/Combat Design.md', '# How fights work\n\nHeavy hits.\n');
  put('Content/Maps/Moor.umap', 'binary');
  db = openDatabase(path.join(base, 'test.db'));
  store = new Store(db);
  teams = new TeamStore(db);
  projectId = store.addProject(dir, 'Moor').id;
  auto = new Set();
  busy = [];
  told = [];
  failSeat = null;
  open = [];
  joins = [];
  catalog = { version: STUDIO_VERSION, releases: STUDIO_RELEASES, roles: STUDIO_ROLES, packs: STUDIO_PACKS };
  deps = {
    db,
    store,
    game: detectGame,
    installed: () => Promise.resolve(true),
    auto: (id) => auto.has(id),
    setAuto: (id, on) => void (on ? auto.add(id) : auto.delete(id)),
    working: () => busy,
    leaveOut: () => false,
    notAProject: () => false,
    setRole: (id, role) => void store.setChatTeamRole(id, role),
    tellChat: (chatId, text) => void told.push({ chatId, text }),
    makeChat: (id, title, seat, teamRole) => {
      if (failSeat) return Promise.reject(new Error(failSeat));
      return Promise.resolve(store.createChat(id, title, seat.provider, { teamRole }));
    },
    builds: (p) => p === 'claude' || p === 'codex' || p === 'gemini',
    maxBuilders: 8,
    teams: {
      list: () => teams.all(),
      make: (id, leadChatId, builders) => {
        const t = teams.create({
          projectId: id,
          folderId: null,
          leadChatId,
          builders: builders.map((b) => b.chatId),
          ideas: true,
          planFirst: true,
        });
        for (const b of builders) teams.setJob(t.id, b.chatId, b.name, b.about);
        return t.id;
      },
      add: (id, b) => {
        teams.addBuilder(id, b.chatId);
        teams.setJob(id, b.chatId, b.name, b.about);
      },
      joined: (teamId, chatIds) =>
        void joins.push({
          teamId,
          chatIds,
          jobs: chatIds.map((c) => studio.jobOf(c)?.role.id),
          knows: chatIds.map((c) => studio.knowledgeFor(c).length),
        }),
      remove: (id, chatId) => teams.removeBuilder(id, chatId),
      end: (id) => teams.end(id),
    },
    archiveChat: (id) => store.archiveChat(id),
    inUse: (id) => open.includes(id),
    denied: () => false,
    changed: () => undefined,
    log: () => undefined,
  };
  studio = new GameStudio({ ...deps, catalog });
});
afterEach(() => {
  db.close();
  rmSync(base, { recursive: true, force: true });
});

describe('the jobs and modes', () => {
  it('fit where they go: names, words and versions', () => {
    expect(STUDIO_ROLES.map((r) => r.id)).toEqual([...STUDIO_ROLE_IDS]);
    for (const r of STUDIO_ROLES) {
      expect(r.name.length).toBeLessThanOrEqual(34);
      expect(r.brief.length, r.id).toBeLessThanOrEqual(600);
      expect(r.version).toBeGreaterThan(0);
    }
    // The ones that saved teams have already.
    for (const id of ['gameplay', 'world', 'reviewer', 'playtester']) expect(STUDIO_ROLE_IDS).toContain(id);
    for (const m of STUDIO_MODES) expect(STUDIO_MODE_INFO[m].roles).toContain('studio-lead');
    expect(STUDIO_RELEASES.at(-1)!.version).toBe(STUDIO_VERSION);
  });

  it('keeps a place for every part of the knowledge, each with a version of its own', () => {
    const packIds = STUDIO_PACKS.map((p) => p.id);
    expect(new Set(packIds).size).toBe(packIds.length);
    for (const id of ['universal', 'engine:unreal', 'engine:unity', 'engine:godot', 'engine:roblox', 'role:world'])
      expect(packIds).toContain(id);
    for (const p of STUDIO_PACKS) expect(p.version > 0).toBe(p.body.length > 0);
  });
});

describe('which job fits a chat', () => {
  const one = (more: Partial<Evidence>): Evidence => ({
    chatId: 1,
    title: 'New chat',
    called: [],
    leads: false,
    tasks: [],
    asked: [],
    ...more,
  });
  const jobs = (...e: Partial<Evidence>[]) =>
    suggestRoles(
      e.map((x, i) => one({ chatId: i + 1, ...x })),
      new Set(),
    );

  it('goes by its role, its title, its tasks and what it was asked, and says which', () => {
    const got = jobs(
      { leads: true },
      { called: ['Animation reviewer'] },
      { title: 'Moor level design' },
      { asked: ['fix the sound', 'the music is too loud', 'footsteps are late', 'more ambience', 'audio', 'mix', 'x'] },
    );
    expect(got.get(1)).toMatchObject({ roleId: 'studio-lead', sure: 'high' });
    expect(got.get(2)).toMatchObject({ roleId: 'reviewer', sure: 'high' });
    expect(got.get(3)).toMatchObject({ roleId: 'world', sure: 'medium' });
    expect(got.get(4)).toMatchObject({ roleId: 'audio', sure: 'medium' });
    expect(got.get(4)!.reason).toContain('6 of the last 7');
  });

  it('only guesses when two fit the same job, and says nothing without a reason', () => {
    const got = jobs({ called: ['World builder'] }, { title: 'Levels' }, { asked: ['hello', 'thanks'] });
    expect(got.get(1)!.sure).toBe('high');
    expect(got.get(2)).toMatchObject({ roleId: 'world', sure: 'low' });
    expect(got.has(3)).toBe(false);
  });

  it('prefers dominant touched folders (AI/* combat -> gameplay) over incidental audio mentions and stays cautious on weak/split edits', () => {
    const got = jobs(
      // Chat mostly editing AI/* combat files despite incidental audio mentions and one audio hook edit.
      {
        title: 'Enemy work',
        files: [
          'Source/Moor/AI/EnemyCombat.cpp',
          'Source/Moor/AI/EnemyCombat.cpp',
          'Source/Moor/AI/BossController.cpp',
          'Source/Moor/AI/BTTask_Attack.cpp',
          'Source/Moor/Audio/HitSfx.cpp',
          'HANDOFF.md',
        ],
        asked: [
          'hook up the hit sound effect',
          'check footstep audio timing',
          'the sound cue is a little loud',
          'tighten patrol state transition',
        ],
      },
      // Chat with a single incidental file edit and no other evidence -> cautious (no guess).
      {
        title: 'Quick check',
        files: ['Source/Moor/Audio/HitSfx.cpp', 'README.md'],
        asked: ['thanks'],
      },
      // Chat split evenly across unrelated folders -> cautious low confidence.
      {
        title: 'Misc fixes',
        files: [
          'Source/Moor/AI/Patrol.cpp',
          'Source/Moor/AI/Guard.cpp',
          'Source/Moor/UI/Hud.cpp',
          'Source/Moor/UI/Menu.cpp',
          'Source/Moor/Audio/Click.cpp',
          'Source/Moor/Audio/Hum.cpp',
        ],
        asked: ['clean up a few things'],
      },
      // Explicit role name still wins over folder edits.
      {
        title: 'General helper',
        called: ['World builder'],
        files: ['Source/Moor/AI/EnemyCombat.cpp', 'Source/Moor/AI/BossController.cpp'],
      },
    );

    expect(got.get(1)).toMatchObject({ roleId: 'gameplay', sure: 'medium' });
    expect(got.get(1)!.reason).toContain('Source/Moor/AI');
    expect(got.has(2)).toBe(false);
    expect(got.get(3)?.sure).toBe('low');
    expect(got.get(4)).toMatchObject({ roleId: 'world', sure: 'high' });

    // Repeating edits on one single file cannot outweigh multiple distinct files in another folder,
    // and LLM/RAG paths under ai/ map to model rather than gameplay.
    const capped = jobs(
      {
        title: 'Combat pass',
        files: [
          ...Array.from({ length: 12 }, () => 'Source/Moor/Audio/HitSfx.cpp'),
          'Source/Moor/AI/EnemyCombat.cpp',
          'Source/Moor/AI/BossController.cpp',
          'Source/Moor/AI/BTTask_Attack.cpp',
        ],
      },
      {
        title: 'Retrieval pipeline',
        files: ['src/ai/llm/prompts.ts', 'src/ai/rag/embeddings.ts', 'src/ai/evals/score.ts'],
      },
    );
    expect(capped.get(1)).toMatchObject({ roleId: 'gameplay', sure: 'medium' });
    expect(capped.get(2)).toMatchObject({ roleId: 'model', sure: 'medium' });
  });

  it('reads bounded local folder evidence from tool_events and team_tasks in preview while respecting explicit assignments', async () => {
    const combatChat = store.createChat(projectId, 'Sentry work', 'claude');
    const taskOnlyChat = store.createChat(projectId, 'Fog pass', 'gemini');
    const explicitChat = store.createChat(projectId, 'Sound lead', 'codex');

    const recordTool = (chatId: number, tool: string, input: object, decision = 'auto', ok: number | null = 1) =>
      void db
        .prepare('INSERT INTO tool_events (chat_id, provider, tool, input, decision, ok) VALUES (?, ?, ?, ?, ?, ?)')
        .run(chatId, 'claude', tool, JSON.stringify(input), decision, ok);

    recordTool(combatChat.id, 'Patch', { changes: ['old format', null] });
    // Real edits inside project folder (AI/*) plus one incidental audio edit and an outside Desktop path.
    recordTool(combatChat.id, 'Edit', { file_path: path.join(dir, 'Source', 'Moor', 'AI', 'EnemyCombat.cpp') });
    recordTool(combatChat.id, 'Write', { file_path: path.join(dir, 'Source', 'Moor', 'AI', 'BossBehavior.cpp') });
    recordTool(combatChat.id, 'Patch', {
      changes: [
        { path: path.join(dir, 'Source', 'Moor', 'AI', 'BTTask_Strike.cpp'), kind: 'update' },
        { path: path.join(dir, 'Source', 'Moor', 'Audio', 'HitSfx.cpp'), kind: 'update' },
        { path: path.join(dir, 'Source', 'Moor', 'Audio', 'Deleted.cpp'), kind: 'delete' },
        { path: path.join(os.tmpdir(), 'Desktop', 'outside.ts'), kind: 'update' },
      ],
    });
    // Denied tool call should never count as touched evidence.
    recordTool(
      combatChat.id,
      'Write',
      { file_path: path.join(dir, 'Source', 'Moor', 'Audio', 'Denied.cpp') },
      'denied',
    );
    recordTool(
      combatChat.id,
      'Write',
      { file_path: path.join(dir, 'Source', 'Moor', 'Audio', 'Denied2.cpp') },
      'denied',
    );
    say(combatChat.id, 'trigger the hit sound on attack');
    say(combatChat.id, 'adjust audio volume on footsteps');
    say(combatChat.id, 'add ambient audio fade');

    // Task file lists in team_tasks also contribute bounded relative folder evidence.
    const team = teams.create({
      projectId,
      folderId: null,
      leadChatId: explicitChat.id,
      builders: [taskOnlyChat.id],
      ideas: false,
    });
    teams.addTask(team.id, {
      title: 'Update fog pass',
      brief: 'Refine density and falloff.',
      files: ['Content/VFX/Explosion.hlsl', 'Content/VFX/Fog.hlsl', 'Content/VFX/Sparks.hlsl'],
      after: [],
      to: taskOnlyChat.id,
    });

    // Explicit assignment already saved in game_studio_members must stay respected and not be overridden.
    recordTool(explicitChat.id, 'Edit', { file_path: path.join(dir, 'Source', 'Moor', 'AI', 'One.cpp') });
    recordTool(explicitChat.id, 'Edit', { file_path: path.join(dir, 'Source', 'Moor', 'AI', 'Two.cpp') });
    const first = await studio.preview(projectId, {
      assignments: [{ chatId: explicitChat.id, roleId: 'audio' }],
    });
    await apply(
      first,
      { assignments: [{ chatId: explicitChat.id, roleId: 'audio' }] },
      first.changes.filter((c) => c.id === `assign:${explicitChat.id}`),
    );

    const p = await studio.preview(projectId);
    const combatEntry = p.chats.find((c) => c.chatId === combatChat.id)!;
    const taskEntry = p.chats.find((c) => c.chatId === taskOnlyChat.id)!;
    const explicitEntry = p.chats.find((c) => c.chatId === explicitChat.id)!;
    expect(combatEntry.suggestion).toMatchObject({ roleId: 'gameplay', sure: 'medium' });
    expect(combatEntry.suggestion!.reason).toContain('Source/Moor/AI');
    expect(taskEntry.suggestion).toMatchObject({ roleId: 'vfx', sure: 'medium' });
    expect(taskEntry.suggestion!.reason).toContain('Content/VFX');
    expect(explicitEntry.roleId).toBe('audio');
    expect(explicitEntry.suggestion).toBeNull();
  });
});

describe('the preview', () => {
  it('changes nothing at all, in the project or in Nightport', async () => {
    const chat = store.createChat(projectId, 'Moor levels', 'claude');
    say(chat.id, 'build the first level');
    const before = everything();
    await studio.preview(projectId);
    await studio.preview(projectId, { mode: 'studio_pro', create: [{ roleId: 'audio', seat: SEAT }] });
    studio.status(projectId);
    await studio.statuses();
    studio.history(projectId);
    expect(everything()).toBe(before);
  });

  it('says what is there, what would change, and what stays', async () => {
    const levels = store.createChat(projectId, 'Moor levels', 'claude');
    busy = [levels.id];
    const p = await studio.preview(projectId);
    expect(p.kind).toBe('setup');
    expect(p.status).toMatchObject({ state: 'ready', engine: 'unreal', engineVersion: '5.6', version: null });
    expect(p).toMatchObject({ chatCount: 1, activeCount: 1, mode: 'studio' });
    expect(p.chats[0]).toMatchObject({ suggestion: { roleId: 'world' }, working: true, ownRole: null });
    expect(ids(p)).toEqual(
      expect.arrayContaining(['engine', 'docs:vision', 'import', `assign:${levels.id}`, 'create:gameplay', 'testing']),
    );
    expect(ids(p)).not.toContain('create:world');
    const files = p.changes.flatMap((c) => c.files);
    expect(files).toContain('docs/game/vision.md');
    expect(files.every((f) => f.startsWith('docs/game/') && !existsSync(path.join(dir, f)))).toBe(true);
    expect(p.keeps.join(' ')).toContain('everything said');
    // A new chat needs an AI chosen for it first, so it isn't ticked.
    expect(p.changes.find((c) => c.id === 'create:gameplay')).toMatchObject({ needsSeat: true, selected: false });
  });

  it('is honest about what cannot be done', async () => {
    const plain = store.addProject(mkdtempSync(path.join(base, 'plain-')), 'Plain').id;
    const p = await studio.preview(plain, { workspaces: ['game'] });
    expect(p.status.state).toBe('none');
    expect(p.changes.find((c) => c.id === 'testing')).toMatchObject({ supported: false, selected: false });
    expect(p.warnings.join(' ')).toContain('No Unreal');
    const forced = await studio.apply({
      projectId: plain,
      workspaces: ['game'],
      requestId: randomUUID(),
      changes: p.changes.filter((c) => c.id === 'testing').map(({ id, stamp }) => ({ id, stamp })),
    });
    expect(forced).toMatchObject({ runId: null, outcomes: [{ id: 'testing', result: 'skipped' }] });
    expect(auto.size).toBe(0);
  });
});

describe('setting it up', () => {
  it('does only what is ticked', async () => {
    const chat = store.createChat(projectId, 'Moor levels', 'claude');
    const p = await studio.preview(projectId);
    const done = await apply(
      p,
      {},
      p.changes.filter((c) => c.id === 'docs:vision'),
    );
    expect(results(done)).toEqual({ 'docs:vision': 'done' });
    expect(readdirSync(path.join(dir, 'docs', 'game'))).toEqual(['vision.md']);
    expect(store.getChat(chat.id).teamRoleName).toBeNull();
    expect(auto.size).toBe(0);
    expect(teams.all()).toEqual([]);
    expect(store.listChats(projectId)).toHaveLength(1);
    expect(studio.status(projectId)).toMatchObject({ state: 'current', version: STUDIO_VERSION, mode: 'studio' });
  });

  it('gives chats their jobs, makes the missing ones and one team, and keeps every message', async () => {
    const lead = store.createChat(projectId, 'Moor game plan', 'claude');
    const levels = store.createChat(projectId, 'Moor levels', 'codex');
    say(levels.id, 'build the first level');
    const create = (['gameplay', 'reviewer', 'playtester'] as const).map((roleId) => ({ roleId, seat: SEAT }));
    const done = await setUp({ create });
    expect(done.outcomes.filter((o) => o.result !== 'done')).toEqual([]);
    expect(done.made).toHaveLength(3);
    expect(done.status.members).toHaveLength(5);
    expect(store.getChat(levels.id)).toMatchObject({
      title: 'Moor levels',
      provider: 'codex',
      teamRoleName: 'World builder',
    });
    expect(db.prepare('SELECT text FROM messages WHERE chat_id = ?').all(levels.id)).toEqual([
      { text: 'build the first level' },
    ]);
    const [team] = teams.all();
    expect(team).toMatchObject({ leadChatId: lead.id, paused: 'plan', tasks: [] });
    expect(team!.builders).toHaveLength(4);
    expect(told.filter((t) => t.chatId === lead.id).map((t) => t.text)).toEqual([
      expect.stringContaining('Setup report'),
    ]);
    expect(team!.jobs[levels.id]!.name).toBe('World builder');
    expect(auto.has(projectId)).toBe(true);
    expect(studio.jobOf(levels.id)).toMatchObject({ mode: 'studio', role: { id: 'world' } });
    expect(studio.note(levels.id)).toContain('docs/game');
    // It was going: it hears of its job, and that the job allows nothing.
    expect(told.find((t) => t.chatId === levels.id)!.text).toMatch(/no new permissions[\s\S]*World builder/);
  });

  it('writes drafts from what is in the project, and links to the notes that are there without changing them', async () => {
    const readme = read('README.md');
    await setUp();
    expect(read('docs/game/architecture.md')).toMatch(/draft[\s\S]*Unreal Engine 5\.6[\s\S]*Android/);
    expect(read('docs/game/mechanics.md')).toContain('How fights work');
    expect(read('docs/game/sources.md')).toMatch(/README\.md[\s\S]*Combat%20Design|Combat%20Design[\s\S]*README\.md/);
    expect(read('README.md')).toBe(readme);
  });

  it('never replaces a file or a role of mine', async () => {
    put('docs/game/vision.md', 'Mine.');
    const own = store.createChat(projectId, 'Levels', 'claude', {
      teamRole: { name: 'Moor keeper', instruction: 'Only touch the moor. Ask me about bogs.' },
    });
    const p = await studio.preview(projectId, { assignments: [{ chatId: own.id, roleId: 'world' }] });
    expect(ids(p)).not.toContain('docs:vision');
    expect(p.chats[0]!.ownRole).toBe('Moor keeper');
    const done = await apply(p, { assignments: [{ chatId: own.id, roleId: 'world' }] });
    expect(results(done)[`assign:${own.id}`]).toBe('done');
    expect(read('docs/game/vision.md')).toBe('Mine.');
    expect(store.getChat(own.id)).toMatchObject({
      teamRoleName: 'Moor keeper',
      teamRolePrompt: 'Only touch the moor. Ask me about bogs.',
    });
    expect(studio.jobOf(own.id)!.role.id).toBe('world');
    expect(told.at(-1)!.text).toContain('The role you have already stays');
    await studio.rollback(projectId, done.runId!, false);
    expect(store.getChat(own.id).teamRoleName).toBe('Moor keeper');
    expect(read('docs/game/vision.md')).toBe('Mine.');
  });

  it('adds to a team that is going, and leaves its tasks and people alone', async () => {
    const [lead, b1] = ['Lead of it', 'Fights'].map((t) => store.createChat(projectId, t, 'claude').id) as [
      number,
      number,
    ];
    const free = store.createChat(projectId, 'Moor levels', 'claude').id;
    const team = teams.create({ projectId, folderId: null, leadChatId: lead, builders: [b1], ideas: false });
    teams.addTask(team.id, { title: 'Swing the axe', brief: 'It.', files: [], after: [], to: b1 });
    const before = teams.get(team.id);
    const done = await setUp();
    expect(results(done).team).toBe('done');
    const after = teams.get(team.id);
    expect(after.tasks).toEqual(before.tasks);
    expect(after).toMatchObject({ leadChatId: lead, builders: [b1, free], ideas: false, paused: null });
    await studio.rollback(projectId, done.runId!, false);
    expect(teams.get(team.id)).toEqual(before);
  });

  it('lets work go to a new builder only once it has its job and knowledge', async () => {
    const lead = store.createChat(projectId, 'Lead of it', 'claude').id;
    const b1 = store.createChat(projectId, 'Fights', 'claude').id;
    const free = store.createChat(projectId, 'Moor levels', 'claude').id;
    const team = teams.create({ projectId, folderId: null, leadChatId: lead, builders: [b1], ideas: false });
    teams.addTask(team.id, { title: 'Dig the bog', brief: 'It.', files: [], after: [], to: null });
    const p = await studio.preview(projectId);
    expect(p.changes.find((c) => c.id === 'team')!.detail).toContain('as soon as the setup is done');
    const done = await apply(p);
    expect(joins).toMatchObject([{ teamId: team.id, chatIds: [free], jobs: ['world'] }]);
    expect(joins[0]!.knows[0]).toBeGreaterThan(1);
    // Asked again, it is the same answer and nobody joins twice.
    await studio.apply({ projectId, requestId: done.runId!, changes: [] });
    expect(joins).toHaveLength(1);
  });

  it('can seat three previously assigned specialists on an existing eight-builder team', async () => {
    studio = new GameStudio({ ...deps, catalog, maxBuilders: MAX_BUILDERS });
    const chat = (title: string) => store.createChat(projectId, title, 'claude').id;
    const leadChatId = chat('Lead');
    const builders = Array.from({ length: 8 }, (_, i) => chat(`Hand ${i}`));
    const team = teams.create({ projectId, folderId: null, leadChatId, builders, ideas: false, planFirst: true });
    const assignments = (['animator', 'ui-ux', 'vfx'] as const).map((roleId) => ({ chatId: chat(roleId), roleId }));
    const first = await studio.preview(projectId, { assignments });
    await apply(
      first,
      { assignments },
      all(first).filter((c) => c.id.startsWith('assign:')),
    );
    expect(teams.get(team.id).builders).toHaveLength(8);
    expect(studio.note(leadChatId)).toContain('Team builders at briefing: ' + builders.join(', ') + '.');
    const next = await studio.preview(projectId);
    expect(next.changes.find((c) => c.id === 'team')?.to).toBe('11 builders');
    const done = await apply(
      next,
      {},
      all(next).filter((c) => c.id === 'team'),
    );
    expect(results(done).team).toBe('done');
    expect(teams.get(team.id).builders.sort()).toEqual([...builders, ...assignments.map((a) => a.chatId)].sort());
    expect(teams.get(team.id).paused).toBe('plan');
  });

  it('offers a team no more than it has room for', async () => {
    const chat = (title: string) => store.createChat(projectId, title, 'claude').id;
    const lead = chat('Lead of it');
    const builders = Array.from({ length: 7 }, (_, i) => chat(`Hand ${i}`));
    const team = teams.create({ projectId, folderId: null, leadChatId: lead, builders, ideas: false });
    chat('Moor levels');
    chat('Moor sound and music');
    const offer = (await studio.preview(projectId)).changes.find((c) => c.id === 'team')!;
    expect(offer).toMatchObject({ label: '1 chat joins your team', from: '7 builders', to: '8 builders' });
    expect(offer.detail).toContain("1 chat can't join");
    teams.addBuilder(team.id, chat('Hand 8'));
    expect(ids(await studio.preview(projectId))).not.toContain('team');
  });

  it('skips a stale knowledge selection for a specialist removed after preview', async () => {
    const p = await studio.preview(projectId, { create: [{ roleId: 'gameplay', seat: SEAT }] });
    const stale = all(p).filter((c) => c.id === 'knowledge:role:gameplay');
    expect(stale).toHaveLength(1);
    const done = await apply(p, {}, stale);
    expect(results(done)).toEqual({ 'knowledge:role:gameplay': 'skipped' });
    expect(studio.knowledgeText(projectId, 'role:gameplay')).toBeNull();
  });

  it('a new chat I untick after all leaves the rest of the team in place', async () => {
    const seat = (roleId: StudioRoleId) => ({ roleId, seat: SEAT });
    store.createChat(projectId, 'Moor levels', 'claude');
    const p = await studio.preview(projectId, { create: [seat('studio-lead'), seat('gameplay')] });
    const done = await apply(
      p,
      { create: [seat('studio-lead')] },
      all(p).filter((c) => c.id !== 'create:gameplay' && c.id !== 'knowledge:role:gameplay'),
    );
    expect(done.outcomes.filter((o) => o.result !== 'done')).toEqual([]);
    expect(teams.all()[0]!.builders).toHaveLength(1);
  });

  it('done twice it does nothing twice', async () => {
    store.createChat(projectId, 'Moor levels', 'claude');
    const choices = { create: [{ roleId: 'studio-lead' as const, seat: SEAT }] };
    const p = await studio.preview(projectId, choices);
    const requestId = randomUUID();
    // Two presses of the button, a third one later, and a second setup from the same old preview.
    const [a, b] = await Promise.all([apply(p, choices, all(p), requestId), apply(p, choices, all(p), requestId)]);
    const c = await apply(p, choices, all(p), requestId);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
    const before = everything();
    const again = await apply(p, choices);
    expect(again.runId).toBeNull();
    expect(again.outcomes.every((o) => o.result === 'skipped')).toBe(true);
    expect(everything()).toBe(before);
    expect(store.listChats(projectId)).toHaveLength(2);
    expect(studio.history(projectId)).toHaveLength(1);
    // Nothing is left to do but the chats nobody chose an AI for.
    const left = await studio.preview(projectId);
    expect(left.changes.filter((x) => x.selected)).toEqual([]);
  });

  it('two setups of one project never run at once', async () => {
    const p = await studio.preview(projectId);
    const first = apply(p);
    await expect(apply(p)).rejects.toThrow('being set up right now');
    await first;
  });

  it('leaves out what changed since I looked, and does the rest', async () => {
    const chat = store.createChat(projectId, 'Moor levels', 'claude');
    const p = await studio.preview(projectId);
    store.setChatTeamRole(chat.id, { name: 'Mine', instruction: 'My words.' });
    put('docs/game/world.md', 'Written meanwhile.');
    const done = await apply(p);
    expect(results(done)).toMatchObject({
      [`assign:${chat.id}`]: 'skipped',
      'docs:world': 'skipped',
      'docs:vision': 'done',
    });
    expect(store.getChat(chat.id).teamRoleName).toBe('Mine');
    expect(read('docs/game/world.md')).toBe('Written meanwhile.');
  });

  it('one that fails is said to have failed, and does not stop the others', async () => {
    failSeat = 'no such account';
    const done = await setUp({ create: [{ roleId: 'studio-lead', seat: SEAT }] });
    expect(results(done)).toMatchObject({ 'create:studio-lead': 'failed', 'docs:vision': 'done', testing: 'done' });
    expect(done.outcomes.find((o) => o.result === 'failed')!.note).not.toContain('no such account');
    expect(done.made).toEqual([]);
    failSeat = null;
    const next = await setUp({ create: [{ roleId: 'studio-lead', seat: SEAT }] });
    expect(results(next)['create:studio-lead']).toBe('done');
  });

  it('refuses a chat of another project, a project without its folder, and a run of another project', async () => {
    const other = store.addProject(mkdtempSync(path.join(base, 'other-')), 'Other').id;
    const theirs = store.createChat(other, 'Theirs', 'claude').id;
    await expect(studio.preview(projectId, { assignments: [{ chatId: theirs, roleId: 'world' }] })).rejects.toThrow(
      'no longer in this project',
    );
    const done = await setUp();
    await expect(studio.rollback(other, done.runId!, false)).rejects.toThrow('not in the list');
    await expect(
      studio.apply({ projectId: other, requestId: done.runId!, changes: [{ id: 'engine', stamp: '0'.repeat(16) }] }),
    ).rejects.toThrow('another project');
    rmSync(dir, { recursive: true });
    await expect(studio.preview(projectId)).rejects.toThrow("isn't there right now");
  });

  it('does not write through a link that leads out of the project', async () => {
    const outside = path.join(base, 'outside');
    mkdirSync(outside);
    const { symlinkSync } = await import('node:fs');
    symlinkSync(outside, path.join(dir, 'docs-link'), 'junction');
    // Docs is there already (Windows: the same folder as docs); put the link where the notes would go.
    mkdirSync(path.join(dir, 'docs'), { recursive: true });
    symlinkSync(outside, path.join(dir, 'docs', 'game'), 'junction');
    const done = await setUp();
    expect(results(done)['docs:vision']).toBe('failed');
    expect(readdirSync(outside)).toEqual([]);
  });
});

describe('the way back', () => {
  it('puts everything back as it was when nothing came after', async () => {
    const chat = store.createChat(projectId, 'Moor levels', 'claude');
    store.setSetting('projectProfiles', { 999: 'web' });
    const files = () => readdirSync(dir, { recursive: true }).map(String).sort();
    const before = files();
    const done = await setUp({ create: [{ roleId: 'studio-lead', seat: SEAT }] });
    expect(done.status.lastRunId).toBe(done.runId);
    const dry = await studio.rollback(projectId, done.runId!, true);
    expect(dry.outcomes.every((o) => o.result === 'done')).toBe(true);
    expect(files()).not.toEqual(before);
    const back = await studio.rollback(projectId, done.runId!, false);
    // What it said it would do is what it did.
    expect(back.outcomes).toEqual(dry.outcomes);
    expect(files()).toEqual(before);
    expect(store.listChats(projectId).map((c) => c.id)).toEqual([chat.id]);
    expect(store.getChat(chat.id)).toMatchObject({ teamRoleName: null, teamRolePrompt: null });
    expect(store.getSetting('projectProfiles', {})).toEqual({ 999: 'web' });
    expect(auto.size).toBe(0);
    expect(teams.all()).toEqual([]);
    expect(back.status).toMatchObject({ state: 'ready', version: null, members: [], lastRunId: null });
    await expect(studio.rollback(projectId, done.runId!, false)).rejects.toThrow('taken back already');
  });

  it('keeps what came later: notes written in, chats used, work on the list, words changed', async () => {
    const levels = store.createChat(projectId, 'Moor levels', 'claude').id;
    const choices = {
      create: (['studio-lead', 'gameplay', 'audio'] as StudioRoleId[]).map((roleId) => ({ roleId, seat: SEAT })),
    };
    const done = await setUp(choices);
    const members = Object.fromEntries(done.status.members.map((m) => [m.roleId, m.chatId]));
    put('docs/game/vision.md', `${read('docs/game/vision.md')}\nA quiet game about fog.\n`);
    put('docs/game/mine.md', 'My own note.');
    say(members.gameplay!, 'make the jump softer');
    store.setChatTeamRole(levels, { name: 'World builder', instruction: 'Bogs first.' });
    teams.addTask(teams.all()[0]!.id, { title: 'Bog', brief: 'Build it.', files: [], after: [], to: levels });

    const back = await studio.rollback(projectId, done.runId!, false);
    expect(results(back)).toMatchObject({
      'docs:vision': 'skipped',
      'docs:world': 'done',
      team: 'skipped',
      'create:gameplay': 'skipped',
      testing: 'done',
    });
    expect(read('docs/game/vision.md')).toContain('A quiet game about fog.');
    expect(read('docs/game/mine.md')).toBe('My own note.');
    expect(existsSync(path.join(dir, 'docs/game/world.md'))).toBe(false);
    expect(store.getChat(levels).teamRolePrompt).toBe('Bogs first.');
    expect(teams.all()[0]!.tasks).toHaveLength(1);
    // The team stays, so the chats on it do: also one that has nothing in it yet.
    expect(store.listChats(projectId)).toHaveLength(4);
    expect(db.prepare('SELECT COUNT(*) AS n FROM messages').get()).toEqual({ n: 1 });
    expect(back.status.lastRunId).toBeNull();
  });

  it('a chat it made stays once I wrote in it, and goes to the archive when nobody did', async () => {
    const create = (['studio-lead', 'audio'] as const).map((roleId) => ({ roleId, seat: SEAT }));
    const done = await setUp({ mode: 'quick', create });
    expect(teams.all()).toEqual([]);
    const audio = done.status.members.find((m) => m.roleId === 'audio')!.chatId;
    say(audio, 'the wind is too loud');
    const back = await studio.rollback(projectId, done.runId!, false);
    expect(results(back)).toMatchObject({ 'create:audio': 'skipped', 'create:studio-lead': 'done' });
    expect(store.listChats(projectId).map((c) => c.id)).toEqual([audio]);
    // It is in use, so it keeps its job and the project its studio.
    expect(studio.jobOf(audio)!.role.id).toBe('audio');
    expect(db.prepare('SELECT COUNT(*) AS n FROM chats WHERE archived_at IS NOT NULL').get()).toEqual({ n: 1 });
  });

  it('a chat with a terminal or an unsent line of mine stays', async () => {
    const create = (['studio-lead', 'audio'] as const).map((roleId) => ({ roleId, seat: SEAT }));
    const done = await setUp({ mode: 'quick', create });
    const audio = done.status.members.find((m) => m.roleId === 'audio')!.chatId;
    open = [audio];
    const back = await studio.rollback(projectId, done.runId!, false);
    expect(results(back)).toMatchObject({ 'create:audio': 'skipped', 'create:studio-lead': 'done' });
  });

  it('a team stays while its lead is at work on the plan, and one nobody wrote to goes', async () => {
    const lead = store.createChat(projectId, 'Moor game plan', 'claude').id;
    store.createChat(projectId, 'Moor levels', 'claude');
    say(lead, 'what is this game about?');
    const done = await setUp();
    say(lead, 'Your place on the team.', 'app');
    busy = [lead];
    const dry = async () => results(await studio.rollback(projectId, done.runId!, true)).team;
    expect(await dry()).toBe('skipped');
    busy = [];
    expect(await dry()).toBe('done');
    say(lead, 'plan the first level');
    expect(await dry()).toBe('skipped');
  });

  it('tells a lead that lost its job here so, along with the report', async () => {
    const [lead, builder] = ['Moor game plan', 'Hand'].map((x) => store.createChat(projectId, x, 'claude').id);
    teams.create({ projectId, folderId: null, leadChatId: lead!, builders: [builder!], ideas: false });
    const done = await setUp({ assignments: [{ chatId: lead!, roleId: 'studio-lead' }] });
    expect(studio.jobOf(lead!)?.role.id).toBe('studio-lead');
    told = [];
    await studio.rollback(projectId, done.runId!, false);
    const last = told.filter((x) => x.chatId === lead).at(-1)!.text;
    expect(last).toContain('Your job here is over.');
    expect(last).toContain('Rollback report.');
  });

  it('with every run taken back, in any order, the project is not set up any more', async () => {
    const first = await setUp({ mode: 'quick' });
    const next = await setUp({ mode: 'studio_pro' });
    expect(next.runId).not.toBeNull();
    await studio.rollback(projectId, first.runId!, false);
    expect(studio.status(projectId).version).toBe(STUDIO_VERSION);
    const back = await studio.rollback(projectId, next.runId!, false);
    expect(back.status).toMatchObject({ state: 'ready', version: null, lastRunId: null });
  });

  it('a run in which nothing worked does not hold back the way back of the one before', async () => {
    const first = await setUp({ mode: 'quick' });
    failSeat = 'signed out';
    const p = await studio.preview(projectId, { create: [{ roleId: 'audio', seat: SEAT }] });
    const next = await apply(
      p,
      { create: [{ roleId: 'audio', seat: SEAT }] },
      p.changes.filter((c) => c.id === 'create:audio'),
    );
    expect(results(next)).toEqual({ 'create:audio': 'failed' });
    const back = await studio.rollback(projectId, first.runId!, false);
    expect(back.status).toMatchObject({ version: null });
  });

  it('a file whose line ends Git changed counts as the same', async () => {
    const done = await setUp();
    put('docs/game/vision.md', read('docs/game/vision.md').replaceAll('\n', '\r\n'));
    const back = await studio.rollback(projectId, done.runId!, false);
    expect(results(back)['docs:vision']).toBe('done');
  });

  it('an older run is taken back without what a newer one did', async () => {
    const chat = store.createChat(projectId, 'Moor levels', 'claude').id;
    const first = await setUp();
    const next = await setUp({ assignments: [{ chatId: chat, roleId: 'animator' }] });
    expect(results(next)[`assign:${chat}`]).toBe('done');
    const back = await studio.rollback(projectId, first.runId!, false);
    expect(results(back)[`assign:${chat}`]).toBe('skipped');
    expect(studio.jobOf(chat)!.role.id).toBe('animator');
    expect(back.status.version).toBe(STUDIO_VERSION);
    // And the newer one goes back to the job the first gave it.
    await studio.rollback(projectId, next.runId!, false);
    expect(studio.jobOf(chat)?.role.id).toBe('world');
  });

  it('a run that was cut off halfway can be taken back, and set up again', async () => {
    const p = await studio.preview(projectId);
    let n = 0;
    // Nightport is closed at the third change: nothing after it is written down, not even that it failed.
    const cut = new GameStudio({
      ...deps,
      catalog,
      setAuto: () => {
        n += 1;
        db.exec('PRAGMA query_only = ON');
        throw new Error('closed');
      },
    });
    const requestId = randomUUID();
    await expect(
      cut.apply({
        projectId,
        requestId,
        changes: p.changes
          .filter((c) => ['engine', 'docs:vision', 'testing'].includes(c.id))
          .map(({ id, stamp }) => ({ id, stamp })),
      }),
    ).rejects.toThrow();
    db.exec('PRAGMA query_only = OFF');
    expect(n).toBe(1);
    const after = new GameStudio({ ...deps, catalog });
    expect(after.history(projectId)).toMatchObject([{ id: requestId, state: 'cut', canRollBack: true }]);
    expect(after.status(projectId)).toMatchObject({ state: 'ready', lastRunId: requestId });
    const back = await after.rollback(projectId, requestId, false);
    expect(results(back)).toEqual({ testing: 'skipped', 'docs:vision': 'done', engine: 'done' });
    expect(existsSync(path.join(dir, 'docs/game'))).toBe(false);
    expect(results(await setUp())['docs:vision']).toBe('done');
  });
});

describe('bringing it up to date', () => {
  it('supplies only approved project, engine and job guidance at session start', async () => {
    const chat = store.createChat(projectId, 'Moor levels', 'claude').id;
    expect(studio.note(chat)).toBe('');
    const p = await studio.preview(projectId);
    await apply(
      p,
      {},
      all(p).filter((c) => c.id !== 'knowledge:role:world'),
    );
    expect(studio.knowledgeFor(chat).map((k) => k.id)).toEqual(['universal', 'engine:unreal']);
    const note = studio.note(chat);
    expect(note).toContain('Data Validation');
    expect(note).not.toContain('3.6 m trial gap');
    await setUp();
    expect(studio.note(chat)).toContain('3.6 m trial gap');
    expect(studio.note(chat)).not.toContain('ProjectVersion.txt');
    for (const pack of STUDIO_PACKS) {
      expect(pack.version).toBeGreaterThan(0);
      expect(pack.body.length).toBeLessThan(500);
      expect(pack.body.length).toBeGreaterThan(100);
    }
  });

  it('briefs an existing team lead on specialist-only updates without reassigning or starting chats', async () => {
    updated(withPacks(pack('role:world', 1, 'Old levels.')));
    const lead = store.createChat(projectId, 'Existing manager', 'claude').id;
    const world = store.createChat(projectId, 'Moor levels', 'codex').id;
    const idle = store.createChat(projectId, 'Unassigned', 'claude').id;
    teams.create({ projectId, folderId: null, leadChatId: lead, builders: [world], ideas: false });
    const choices = { assignments: [{ chatId: world, roleId: 'world' as const }] };
    const setup = await studio.preview(projectId, choices);
    await apply(
      setup,
      choices,
      all(setup).filter((c) => c.id !== 'assign:' + lead && c.id !== 'assign:' + idle),
    );
    expect(studio.jobOf(lead)).toBeNull();
    expect(studio.note(lead)).toContain('Workspace lead review');
    expect(studio.note(lead)).toContain('message_chat');
    expect(studio.note(idle)).toBe('');
    updated(withPacks(pack('role:world', 2, 'New levels.')));
    told = [];
    const preview = await studio.preview(projectId);
    expect(told).toHaveLength(0);
    const result = await apply(
      preview,
      {},
      all(preview).filter((c) => c.id === 'knowledge:role:world'),
    );
    const summaries = () => told.filter((t) => t.chatId === lead).map((t) => t.text);
    expect(summaries()).toHaveLength(1);
    expect(summaries()[0]).toContain('Upgrade report');
    expect(summaries()[0]).toContain('role:world v2');
    expect(summaries()[0]).not.toContain('New levels.');
    expect(told.some((t) => t.chatId === idle)).toBe(false);
    told = [];
    await studio.rollback(projectId, result.runId!, true);
    expect(told).toHaveLength(0);
    await studio.rollback(projectId, result.runId!, false);
    expect(summaries()[0]).toContain('Rollback report');
    expect(summaries()[0]).toContain('role:world v1');
  });

  it("tells a game's lead what work has to show from now on, and says who the lead is", async () => {
    const lead = store.createChat(projectId, 'Existing manager', 'claude').id;
    const world = store.createChat(projectId, 'Moor levels', 'codex').id;
    teams.create({ projectId, folderId: null, leadChatId: lead, builders: [world], ideas: false });
    const choices = { assignments: [{ chatId: world, roleId: 'world' as const }] };
    const setup = await studio.preview(projectId, choices);
    const done = await apply(
      setup,
      choices,
      all(setup).filter((c) => c.id !== 'assign:' + lead),
    );
    expect(done.lead).toEqual({ chatId: lead, title: 'Existing manager' });
    const brief = told.filter((t) => t.chatId === lead).at(-1)!.text;
    expect(brief).toContain('game_proof');
    expect(brief).toContain('team_work, proof');
    // What was on the list before asks for nothing yet.
    expect(brief).toContain('team_work, change');
    expect(studio.note(world)).not.toContain('game_proof');
  });

  it('the chat I picked to lead comes first: it is offered that job, briefed and named', async () => {
    const lead = store.createChat(projectId, 'Existing manager', 'claude').id;
    const world = store.createChat(projectId, 'Moor levels', 'codex').id;
    const mine = store.createChat(projectId, 'Overview', 'gemini').id;
    teams.create({ projectId, folderId: null, leadChatId: lead, builders: [world], ideas: false });
    let picked: number | null = mine;
    deps = { ...deps, pickedLead: () => picked };
    updated(catalog);
    const seen = (await studio.preview(projectId)).chats.find((c) => c.chatId === mine);
    expect(seen?.suggestion).toMatchObject({ roleId: 'studio-lead', sure: 'high', reason: 'You picked it to lead.' });
    const choices = { assignments: [{ chatId: world, roleId: 'world' as const }] };
    const setup = await studio.preview(projectId, choices);
    const ticked = all(setup).filter((c) => !c.id.startsWith('assign:') || c.id === `assign:${world}`);
    expect((await apply(setup, choices, ticked)).lead).toEqual({ chatId: mine, title: 'Overview' });
    expect(studio.note(mine)).toContain('Workspace lead review');
    // The team's own lead is briefed as before.
    expect(studio.note(lead)).toContain('Workspace lead review');
    // A pick that is gone, or of another project, says nothing.
    picked = 9999;
    expect(studio.note(mine)).toBe('');
  });

  it('says nothing of proof to the lead of a project that is no game, and names no lead where there is none', async () => {
    rmSync(path.join(dir, 'Moor.uproject'));
    put('package.json', JSON.stringify({ name: 'moor', dependencies: { react: '19.0.0' } }));
    const choices: StudioChoices = { workspaces: ['web'] };
    expect((await setUp(choices)).lead).toBeNull();
    const lead = store.createChat(projectId, 'Existing manager', 'claude').id;
    teams.create({
      projectId,
      folderId: null,
      leadChatId: lead,
      builders: [store.createChat(projectId, 'Pages', 'codex').id],
      ideas: false,
    });
    expect(studio.note(lead)).toContain('Workspace lead review');
    expect(studio.note(lead)).not.toContain('game_proof');
  });

  it('better knowledge for one job comes by itself, and nothing else moves', async () => {
    updated(withPacks(pack('role:world', 1, 'Old levels.'), pack('universal', 1, 'All games.')));
    const chat = store.createChat(projectId, 'Moor levels', 'claude').id;
    await setUp();
    expect(studio.knowledgeFor(chat).map((k) => k.id)).toEqual(['universal', 'engine:unreal', 'role:world']);
    expect(studio.knowledgeText(projectId, 'role:world')).toBe('Old levels.');
    expect(studio.status(projectId).state).toBe('current');

    updated(
      withPacks(
        pack('role:world', 2, 'New levels.'),
        pack('universal', 1, 'All games.'),
        pack('role:audio', 5, 'Mix.'),
      ),
    );
    const s = studio.status(projectId);
    // The sound knowledge is news to nobody here: no chat has that job.
    expect(s).toMatchObject({ state: 'upgrade', news: ['World builder: Version 2 of it.'] });
    // Until I say yes the project stays on what it has.
    expect(studio.knowledgeText(projectId, 'role:world')).toBe('Old levels.');
    const p = await studio.preview(projectId);
    expect(p.kind).toBe('upgrade');
    expect(all(p).map((c) => c.id)).toEqual(['knowledge:role:world']);
    const other = store.createChat(projectId, 'Notes', 'claude').id;
    told = [];
    const done = await apply(p);
    expect(studio.knowledgeText(projectId, 'role:world')).toBe('New levels.');
    expect(studio.note(chat)).toContain('New levels.');
    // Its session began with the old text: it hears the new one, and nobody else hears anything.
    expect(told.map((t) => t.chatId)).toEqual([chat]);
    expect(told[0]!.text).toContain('New levels.');
    expect(told[0]!.text).not.toContain('Old levels.');
    told = [];
    await studio.rollback(projectId, done.runId!, true);
    expect(told).toEqual([]);
    expect(done.status.state).toBe('current');
    await studio.rollback(projectId, done.runId!, false);
    expect(studio.knowledgeText(projectId, 'role:world')).toBe('Old levels.');
    expect(studio.note(chat)).toContain('Old levels.');
    expect(studio.note(chat)).not.toContain('New levels.');
    expect(told.map((t) => t.chatId)).toEqual([chat]);
    expect(told[0]!.text).toContain('Old levels.');
    expect(studio.jobOf(other)).toBeNull();
    expect(studio.jobOf(chat)!.role.id).toBe('world');
    expect(studio.status(projectId).state).toBe('upgrade');
  });

  it('a newer setup gives better words only to the chats that still have the ones they were given', async () => {
    const [levels, fights] = ['Moor levels', 'Moor combat'].map((t) => store.createChat(projectId, t, 'claude').id) as [
      number,
      number,
    ];
    await setUp();
    store.setChatTeamRole(fights, { name: 'Gameplay engineer', instruction: 'Slow, heavy fights only.' });
    put('docs/game/decisions.md', 'No guns. Decided in May.');
    updated({
      ...catalog,
      version: STUDIO_VERSION + 1,
      releases: [...STUDIO_RELEASES, { version: STUDIO_VERSION + 1, news: ['Clearer jobs.'] }],
      roles: STUDIO_ROLES.map((r) => ({ ...r, version: r.version + 1, brief: `${r.brief.slice(0, 500)} Newer.` })),
    });
    expect(studio.status(projectId)).toMatchObject({ state: 'upgrade', news: ['Clearer jobs.'] });
    const p = await studio.preview(projectId);
    expect(p.changes.find((c) => c.id === `brief:${levels}`)).toMatchObject({ supported: true, selected: true });
    expect(p.changes.find((c) => c.id === `brief:${fights}`)).toMatchObject({ supported: false, selected: false });
    const done = await apply(p);
    expect(store.getChat(levels).teamRolePrompt).toMatch(/Newer\.$/);
    expect(store.getChat(fights).teamRolePrompt).toBe('Slow, heavy fights only.');
    expect(read('docs/game/decisions.md')).toBe('No guns. Decided in May.');
    expect(done.status).toMatchObject({ state: 'current', version: STUDIO_VERSION + 1 });
    const back = await studio.rollback(projectId, done.runId!, false);
    expect(store.getChat(levels).teamRolePrompt).toBe(STUDIO_ROLES.find((r) => r.id === 'world')!.brief);
    expect(back.status).toMatchObject({ state: 'upgrade', version: STUDIO_VERSION });
  });

  it('words I change while it is at work stay mine', async () => {
    const chat = store.createChat(projectId, 'Moor levels', 'claude').id;
    await setUp();
    updated({ ...catalog, version: 2, roles: STUDIO_ROLES.map((r) => ({ ...r, version: 2, brief: 'Newer.' })) });
    const slow = new GameStudio({
      ...deps,
      catalog,
      makeChat: (id, title, seat, teamRole) => {
        store.setChatTeamRole(chat, { name: 'World builder', instruction: 'Bogs first.' });
        return deps.makeChat(id, title, seat, teamRole);
      },
    });
    const create = [{ roleId: 'studio-lead' as const, seat: SEAT }];
    const p = await slow.preview(projectId, { create });
    const done = await slow.apply({
      projectId,
      requestId: randomUUID(),
      create,
      changes: all(p).map(({ id, stamp }) => ({ id, stamp })),
    });
    expect(results(done)).toMatchObject({ 'create:studio-lead': 'done', [`brief:${chat}`]: 'skipped' });
    expect(store.getChat(chat).teamRolePrompt).toBe('Bogs first.');
  });

  it('put off, it says nothing until something newer still', async () => {
    updated(withPacks(pack('universal', 1, 'One.')));
    await setUp();
    updated(withPacks(pack('universal', 2, 'Two.')));
    expect(studio.later(projectId).state).toBe('current');
    // It can still be had.
    expect(ids(await studio.preview(projectId))).toContain('knowledge:universal');
    updated(withPacks(pack('universal', 3, 'Three.')));
    expect(studio.status(projectId).state).toBe('upgrade');
  });

  it('another mode is a change like any other, and goes back', async () => {
    await setUp({ mode: 'studio' });
    const p = await studio.preview(projectId, { mode: 'studio_pro' });
    expect(p.changes.find((c) => c.id === 'mode')).toMatchObject({ from: 'Studio', to: 'Studio Pro' });
    expect(ids(p)).toContain('create:performance');
    const done = await apply(p);
    expect(done.status.mode).toBe('studio_pro');
    expect((await studio.rollback(projectId, done.runId!, false)).status.mode).toBe('studio');
  });

  it('a chat I archive or delete loses its job, and the project goes on', async () => {
    const chat = store.createChat(projectId, 'Moor levels', 'claude').id;
    const done = await setUp();
    store.archiveChat(chat);
    expect(studio.status(projectId).members).toEqual([]);
    expect(studio.note(chat)).toBe('');
    store.deleteChatForever(chat);
    const back = await studio.rollback(projectId, done.runId!, false);
    expect(results(back)[`assign:${chat}`]).toBe('skipped');
    expect(ids(await studio.preview(projectId))).toContain('create:world');
  });
});

describe('development workspaces', () => {
  it('detects a mixed app without running scripts and restores its saved stack after an upgrade', async () => {
    put(
      'package.json',
      JSON.stringify({ dependencies: { electron: '1', express: '1' }, scripts: { build: 'never run' } }),
    );
    put('phone/pubspec.yaml', 'dependencies:\n  flutter: any');
    const choices: StudioChoices = { workspaces: ['desktop', 'mobile', 'backend'] };
    const c = store.createChat(projectId, 'Android UI', 'claude');
    const p = await studio.preview(projectId, choices);
    expect(p.detected?.map((d) => d.id)).toEqual(expect.arrayContaining(['desktop', 'mobile', 'backend']));
    expect(p.chats[0]?.suggestion?.roleId).toBe('mobile');
    expect(p.changes.find((c) => c.kind === 'docs')).toMatchObject({
      files: ['docs/workspace/overview.md'],
      selected: false,
    });
    expect(p.changes.some((c) => ['engine', 'testing', 'import'].includes(c.kind))).toBe(false);
    const first = await apply(p, choices);
    expect(first.status.workspaces).toEqual(choices.workspaces);
    expect(studio.note(c.id)).toContain('200% text');
    expect(studio.note(c.id)).not.toContain('Data Validation');
    expect(existsSync(path.join(dir, 'docs/game'))).toBe(false);
    expect((await studio.preview(projectId)).workspaces).toEqual(choices.workspaces);
    const upgraded = await setUp({ workspaces: ['mobile', 'web'] });
    expect(upgraded.status.workspaces).toEqual(['mobile', 'web']);
    await studio.rollback(projectId, upgraded.runId!, true);
    expect(studio.status(projectId).workspaces).toEqual(['mobile', 'web']);
    await studio.rollback(projectId, upgraded.runId!, false);
    expect(studio.status(projectId).workspaces).toEqual(choices.workspaces);
  });
  it('offers a custom workflow for an empty directory, with reversible setup and no game files', async () => {
    const folder = mkdtempSync(path.join(base, 'empty-'));
    const id = store.addProject(folder, 'Empty').id;
    const p = await studio.preview(id);
    expect(p.workspaces).toEqual(['custom']);
    const step = p.changes.find((c) => c.id === 'workspaces')!;
    const done = await studio.apply({
      projectId: id,
      requestId: randomUUID(),
      changes: [{ id: step.id, stamp: step.stamp }],
    });
    expect(done.status.workspaces).toEqual(['custom']);
    expect(studio.history(id)[0]?.canRollBack).toBe(true);
    await studio.rollback(id, done.runId!, false);
    expect(studio.status(id).workspaces).toEqual([]);
  });
});

describe('workspace detection and safeguards', () => {
  it('combines mobile game and VR targets and ignores malformed metadata', async () => {
    put('package.json', '{');
    put('phone/pubspec.yaml', 'dependencies:\n  flutter: any');
    put('Packages/manifest.json', JSON.stringify({ dependencies: { 'com.unity.xr.openxr': '1.0' } }));
    const p = await studio.preview(projectId);
    expect(p.workspaces).toEqual(['mobile', 'game', 'mobile-game', 'vr']);
    expect(p.roles.filter((r) => r.wanted).map((r) => r.roleId)).toEqual(
      expect.arrayContaining(['xr', 'mobile-game', 'mobile']),
    );
  });
  it('preserves an edited software checklist on rollback and never creates game notes', async () => {
    const choices: StudioChoices = { workspaces: ['desktop', 'backend'] };
    const p = await studio.preview(projectId, choices);
    const done = await apply(
      p,
      choices,
      p.changes.filter((c) => ['workspaces', 'docs:overview'].includes(c.id)),
    );
    expect(read('docs/workspace/overview.md')).toContain('Migration rehearsal');
    put('docs/workspace/overview.md', 'User decisions');
    const back = await studio.rollback(projectId, done.runId!, false);
    expect(results(back)['docs:overview']).toBe('skipped');
    expect(read('docs/workspace/overview.md')).toBe('User decisions');
    expect(existsSync(path.join(dir, 'docs/game'))).toBe(false);
  });
  it('rejects a changed stack after preview and keeps the saved setup', async () => {
    await setUp({ workspaces: ['web'] });
    const before = await studio.preview(projectId, { workspaces: ['data'] });
    await expect(apply(before, { workspaces: ['mobile'] })).rejects.toThrow(/workspace change/);
    expect(studio.status(projectId).workspaces).toEqual(['web']);
  });
});

describe('renderer to database workspace contract', () => {
  it.each(WORKSPACE_IDS)('applies %s once, previews undo and restores an unconfigured project', async (id) => {
    const choices: StudioChoices = { workspaces: [id] };
    const chat = store.createChat(projectId, 'Project lead', 'claude');
    const p = await studio.preview(projectId, choices);
    const payload = buildApplyPayload(p, randomUUID(), initialSelectedIds(p, {}), initialChatAssignments(p), {});
    const done = await studio.apply(payload);
    expect(done.outcomes.filter((o) => o.result !== 'done')).toEqual([]);
    expect(done.status.workspaces).toEqual([id]);
    expect((await studio.apply(payload)).runId).toBe(done.runId);
    expect(studio.note(chat.id)).toContain('Workspace checks');
    const dry = await studio.rollback(projectId, done.runId!, true);
    expect(dry.status.workspaces).toEqual([id]);
    const back = await studio.rollback(projectId, done.runId!, false);
    expect(back.status.workspaces).toEqual([]);
    expect(store.getChat(chat.id).title).toBe('Project lead');
  });
  it('keeps an older game studio and offers an upgrade without silently converting it', async () => {
    db.prepare("INSERT INTO game_studios(project_id,mode,version,seen) VALUES (?, 'quick',1,'{}')").run(projectId);
    const p = await studio.preview(projectId);
    expect(p.status).toMatchObject({ state: 'upgrade', mode: 'quick', version: 1, workspaces: ['game'] });
    expect(studio.status(projectId).version).toBe(1);
  });
});
