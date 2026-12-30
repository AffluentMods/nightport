// The skills for Roblox games: there for a chat only while Roblox support is on for its project and the game is still
// the one I said yes to. The games are made up, git is real, and nothing here is Studio.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectGame } from '../../electron/games/detect';
import { createMemoryService } from '../../electron/memory/service';
import { type ServerState, handle } from '../../electron/memory/stdio-server';
import { memoryEditTool } from '../../electron/memory/tools';
import { ROBLOX_SETTING } from '../../electron/roblox/capabilities';
import { KNOWLEDGE_SETTING, RobloxDesktop } from '../../electron/roblox/ipc';
import { MARKER_FILE, readIdentity } from '../../electron/roblox/project';
import {
  SKILL_MODES_KEY,
  SkillGuide,
  allSkills,
  asModes,
  listTokens,
  pluginExtras,
  robloxOnly,
  skillFor,
  skillText,
  skillsNote,
} from '../../electron/skills/guide';
import { hasRobloxSkills, robloxSkillProjects } from '../../electron/skills/project';
import { ROBLOX_LIMITS, ROBLOX_SKILLS } from '../../electron/skills/roblox';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { syncSkillsPlugin } from '../../electron/vault/skills';

// Only to see whether the game is looked at.
vi.mock('../../electron/roblox/project', async (original) => {
  const m = await original<typeof import('../../electron/roblox/project')>();
  return { ...m, readIdentity: vi.fn(m.readIdentity) };
});
vi.mock('../../electron/games/detect', async (original) => {
  const m = await original<typeof import('../../electron/games/detect')>();
  return { ...m, detectGame: vi.fn(m.detectGame) };
});

const NAMES = ROBLOX_SKILLS.map((s) => s.name);
const ASK = 'Please validate remote calls for the shop';

let tmp: string;
let vault: string;
let game: string;
let db: DatabaseSync;
let store: Store;
let roblox: RobloxDesktop;
let projectId: number;
let chatId: number;
let elsewhere: number;
let otherChat: number;

const write = (dir: string, file: string, text: string) => {
  const full = path.join(dir, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text);
};
const marker = (id: string) => `${JSON.stringify({ className: 'Configuration', attributes: { GameId: id } })}\n`;
const makeGame = (dir: string, id: string | null) => {
  write(
    dir,
    'default.project.json',
    JSON.stringify({
      name: 'Toy Harbor',
      tree: {
        $className: 'DataModel',
        ReplicatedStorage: {
          $className: 'ReplicatedStorage',
          ...(id === null ? {} : { NightportMarker: { $path: MARKER_FILE } }),
        },
      },
    }),
  );
  if (id !== null) write(dir, MARKER_FILE, marker(id));
};
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: game, stdio: 'pipe' });
const everything = (dir: string) =>
  readdirSync(dir, { recursive: true })
    .map(String)
    .filter((f) => !/^\.git([\\/]|$)/.test(f) && statSync(path.join(dir, f)).isFile())
    .sort()
    .map((f) => [f, readFileSync(path.join(dir, f), 'utf8'), statSync(path.join(dir, f)).mtimeMs]);
/** One of mine in the skills folder, as I put it there. */
const mine = (name: string, body = 'Mine: check the harbor.') =>
  write(vault, `skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: How I do it\n---\n\n${body}\n`);
const modes = () => asModes(store.getSetting<unknown>(SKILL_MODES_KEY, {}));

const turnOn = async (id = projectId) =>
  roblox.enable({ projectId: id, fingerprint: (await roblox.look(id)).fingerprint });

/** What the app gives each chat: the wiring of main.ts. */
const listOf = (id: number) => allSkills(vault, modes(), [], hasRobloxSkills(db, { projectId: 0, chatId: id }));
const guide = () =>
  new SkillGuide(listOf, (id) => {
    const chat = store.getChat(id);
    return detectGame(chat.worktreePath ?? store.getProject(chat.projectId).path)?.engine ?? null;
  });
type Args = { query?: string; name?: string };
const inApp = (id: number, args: Args) =>
  createMemoryService({ db, dbFile: ':memory:', script: 'none', dataDir: tmp, vaultRoot: vault }).skills(
    { projectId: store.getChat(id).projectId, chatId: id },
    args,
  );
const server = async (id: number, args: Args, project = store.getChat(id).projectId) => {
  const state: ServerState = {
    scope: { projectId: project, chatId: id },
    source: 'codex',
    read: db,
    write: () => db,
    vault,
  };
  const r = (await handle(state, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'skills', arguments: args },
  })) as { result: { content: { text: string }[] } };
  return r.result.content[0]!.text;
};

/** Every way a chat could come by one of them. */
async function finds(id: number): Promise<{ all: number; none: boolean }> {
  const told = [
    ...(['claude', 'codex', 'ollama'] as const).flatMap((p) => [
      guide().withMessage(id, p, ASK),
      guide()
        .withMessage(id, p, '/roblox-safe-remotes the shop')
        .replace(/^\/roblox-safe-remotes/, ''),
    ]),
    ...(await Promise.all(
      [inApp, server].flatMap((ask) => [
        ask(id, {}),
        ask(id, { query: 'roblox remote event server authority' }),
        Promise.resolve(ask(id, { name: 'roblox-safe-remotes' })).then((t) =>
          t.replace('There is no skill called roblox-safe-remotes.', ''),
        ),
      ]),
    )),
  ];
  const has = (t: string) => t.includes('roblox-') || t.includes('typeof()');
  return { all: told.filter(has).length, none: !told.some(has) };
}
const ALL = 12;

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'np-roblox-skills-'));
  vault = path.join(tmp, 'Nightport');
  mkdirSync(vault);
  game = path.join(tmp, 'Toy Harbor');
  makeGame(game, 'toy-harbor');
  write(game, 'src/Main.server.luau', 'print("open")\n');
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'start');
  const plain = path.join(tmp, 'Bakery');
  write(plain, 'index.html', '<h1>Bread</h1>\n');
  db = openDatabase(path.join(tmp, 'db.sqlite'));
  store = new Store(db);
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
  projectId = store.addProject(game, 'Toy Harbor').id;
  chatId = store.createChat(projectId, 'Shop', 'codex').id;
  elsewhere = store.addProject(plain, 'Bakery').id;
  otherChat = store.createChat(elsewhere, 'Site', 'codex').id;
  vi.mocked(readIdentity).mockClear();
  vi.mocked(detectGame).mockClear();
});
afterEach(() => {
  db.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe('the skills for Roblox games', () => {
  it('are found by every way there is in a project it is on for, and by none anywhere else', async () => {
    expect(await finds(chatId)).toEqual({ all: 0, none: true });
    await turnOn();
    expect(await finds(chatId)).toEqual({ all: ALL, none: false });
    expect(await finds(otherChat)).toEqual({ all: 0, none: true });
    const list = inApp(chatId, {});
    for (const name of NAMES) {
      expect(list).toContain(`- ${name}: `);
      expect(await server(chatId, { name })).toContain(ROBLOX_SKILLS.find((s) => s.name === name)!.steps);
    }
    expect(guide().withMessage(chatId, 'codex', ASK)).toContain(
      'Read it with the skills tool (name: roblox-safe-remotes)',
    );
    // A Roblox game it was never turned on for.
    const second = path.join(tmp, 'Second');
    makeGame(second, 'second-harbor');
    const chat = store.createChat(store.addProject(second, 'Second').id, 'New', 'claude').id;
    expect(await finds(chat)).toEqual({ all: 0, none: true });
  });

  it('are gone from a chat that already had them the moment it is off, and back when it is on', async () => {
    await turnOn();
    const g = guide();
    expect(g.withMessage(chatId, 'codex', ASK)).toContain('roblox-safe-remotes');
    roblox.disable(projectId);
    expect(g.withMessage(chatId, 'codex', 'What about the profilestore save data?')).not.toContain('roblox-');
    expect(await finds(chatId)).toEqual({ all: 0, none: true });
    await turnOn();
    expect(g.withMessage(chatId, 'codex', 'What about the profilestore save data?')).toContain('roblox-player-data');
  });

  it('are gone while another game, or none that can be read, is in the folder', async () => {
    await turnOn();
    write(game, MARKER_FILE, marker('other-harbor'));
    expect(await finds(chatId)).toEqual({ all: 0, none: true });
    write(game, MARKER_FILE, 'not json');
    expect(await finds(chatId)).toEqual({ all: 0, none: true });
    rmSync(path.join(game, MARKER_FILE));
    expect(await finds(chatId)).toEqual({ all: 0, none: true });
    write(game, MARKER_FILE, marker('toy-harbor'));
    expect(await finds(chatId)).toEqual({ all: ALL, none: false });
    // The project points to another folder, also one with the same marker.
    const moved = path.join(tmp, 'Moved');
    makeGame(moved, 'toy-harbor');
    db.prepare('UPDATE projects SET path = ? WHERE id = ?').run(moved, projectId);
    expect(await finds(chatId)).toEqual({ all: 0, none: true });
    db.prepare('UPDATE projects SET path = ? WHERE id = ?').run(path.join(tmp, 'Gone'), projectId);
    expect(await finds(chatId)).toEqual({ all: 0, none: true });
  });

  it('are gone when the folder holds a game of another engine', async () => {
    await turnOn();
    write(game, 'project.godot', '[application]\nconfig/name="Toy"\n');
    expect(await finds(chatId)).toEqual({ all: 0, none: true });
  });

  it("follow a chat's own copy and the project it is in now", async () => {
    await turnOn();
    const copy = path.join(tmp, 'copy');
    git('worktree', 'add', '-q', '-b', 'side', copy);
    const at = (dir: string | null) => db.prepare('UPDATE chats SET worktree_path = ? WHERE id = ?').run(dir, chatId);
    at(copy);
    expect(await finds(chatId)).toEqual({ all: ALL, none: false });
    write(copy, MARKER_FILE, marker('other-harbor'));
    expect(await finds(chatId)).toEqual({ all: 0, none: true });
    at(null);
    // Its session was started for the game's project; the chat has moved since.
    db.prepare('UPDATE chats SET project_id = ? WHERE id = ?').run(elsewhere, chatId);
    expect(await finds(chatId)).toEqual({ all: 0, none: true });
    expect(await server(chatId, { query: 'remote event' }, projectId)).not.toContain('roblox-');
    expect(hasRobloxSkills(db, { projectId, chatId: 9999 })).toBe(false);
  });

  it('a list Nightport cannot read means no', async () => {
    await turnOn();
    store.setSetting(ROBLOX_SETTING, { from: 'a newer Nightport' });
    expect(await finds(chatId)).toEqual({ all: 0, none: true });
    expect(robloxSkillProjects(db)).toEqual([]);
    db.prepare('UPDATE settings SET value = ? WHERE key = ?').run('not json', ROBLOX_SETTING);
    expect(hasRobloxSkills(db, { projectId, chatId })).toBe(false);
    expect(robloxSkillProjects(db)).toEqual([]);
  });

  it('look at no file of a project it is off for, and write none anywhere', async () => {
    vi.mocked(detectGame).mockClear();
    expect(hasRobloxSkills(db, { projectId, chatId })).toBe(false);
    expect(hasRobloxSkills(db, { projectId: elsewhere, chatId: otherChat })).toBe(false);
    expect(robloxSkillProjects(db)).toEqual([]);
    expect(vi.mocked(readIdentity)).not.toHaveBeenCalled();
    expect(vi.mocked(detectGame)).not.toHaveBeenCalled();
    write(game, 'knowledge/human/idea.md', 'A zanzibar ferry.\n');
    await turnOn();
    const before = everything(tmp).filter(([f]) => !String(f).startsWith('db.sqlite'));
    await finds(chatId);
    inApp(chatId, { query: 'zanzibar' });
    expect(everything(tmp).filter(([f]) => !String(f).startsWith('db.sqlite'))).toEqual(before);
    // The knowledge is a yes of its own.
    expect(store.getSetting(KNOWLEDGE_SETTING, null)).toBeNull();
    expect(roblox.state(projectId).knowledge).toBe(false);
  });

  it('say that Nightport reaches no Studio itself, and make no knowledge folder', async () => {
    await turnOn();
    expect(ROBLOX_LIMITS).toContain('no connection to Roblox Studio of its own');
    for (const s of listOf(chatId).filter((x) => NAMES.includes(x.name))) {
      expect(skillText(s).startsWith(ROBLOX_LIMITS), s.name).toBe(true);
      expect(skillText(s)).not.toMatch(/[\u2013\u2014]/);
    }
    expect(guide().withMessage(chatId, 'ollama', ASK)).toContain(ROBLOX_LIMITS);
    const slice = ROBLOX_SKILLS.find((s) => s.name === 'roblox-playable-slice')!;
    expect(slice.steps).toContain('knowledge/agent/ if the project has that folder');
  });
});

describe('what every chat is told from its start', () => {
  it('is word for word the same with Roblox support on, also when I ask for them always', async () => {
    const start = () => ({
      note: skillsNote(allSkills(vault, modes())),
      plugin: pluginExtras(vault, modes()),
      tokens: listTokens(allSkills(vault, modes())),
    });
    const before = start();
    await turnOn();
    expect(start()).toEqual(before);
    store.setSetting(SKILL_MODES_KEY, Object.fromEntries(NAMES.map((n) => [n, 'always'])));
    expect(start()).toEqual(before);
    expect(skillsNote(listOf(chatId))).not.toContain('roblox-');
    expect(listOf(chatId).filter((s) => robloxOnly(s) && s.mode === 'fits')).toHaveLength(12);
  });

  it('leaves the general skills as they were, and those still win when they fit better', async () => {
    const before = listOf(chatId);
    await turnOn();
    expect(listOf(chatId).filter((s) => !NAMES.includes(s.name))).toEqual(before);
    const said = (text: string, id = chatId) => guide().fit(id, 'codex', text)?.skill ?? null;
    expect(said('there is a bug, please fix the bug')).toBe(said('there is a bug, please fix the bug', otherChat));
    // Both a general skill for games and Roblox's own answer to this one: here Roblox's is meant.
    expect(said('the game feel is off')).toBe('roblox-game-feel');
    roblox.disable(projectId);
    expect(said('the game feel is off')).toBe('game-feel');
  });
});

describe('my own choices', () => {
  it('one I switched off is not found, only read when I name it', async () => {
    await turnOn();
    store.setSetting(SKILL_MODES_KEY, { 'roblox-safe-remotes': 'off' });
    expect(guide().withMessage(chatId, 'codex', ASK)).toBe(ASK);
    expect(inApp(chatId, { query: 'remote event' })).not.toContain('- roblox-safe-remotes');
    expect(await server(chatId, { name: 'roblox-safe-remotes' })).toContain('switched roblox-safe-remotes off');
    expect(guide().withMessage(chatId, 'codex', '/roblox-safe-remotes the shop')).toContain('typeof()');
    expect(guide().withMessage(otherChat, 'codex', '/roblox-safe-remotes the shop')).toBe(
      '/roblox-safe-remotes the shop',
    );
  });

  it('one of mine by the same name takes its place, and was in every chat already', async () => {
    mine('roblox-safe-remotes');
    const everywhere = listOf(otherChat).find((s) => s.name === 'roblox-safe-remotes');
    expect(everywhere).toMatchObject({ source: 'yours', mode: 'always' });
    await turnOn();
    expect(listOf(otherChat).find((s) => s.name === 'roblox-safe-remotes')).toEqual(everywhere);
    expect(listOf(chatId).filter((s) => s.name === 'roblox-safe-remotes')).toHaveLength(1);
    expect(inApp(chatId, { name: 'roblox-safe-remotes' })).toContain('Mine: check the harbor.');
    // In the game it answers to the same words as the one it replaces.
    expect(guide().withMessage(chatId, 'codex', ASK)).toContain('roblox-safe-remotes');
    expect(guide().withMessage(otherChat, 'codex', ASK)).toBe(ASK);
  });

  it('a copy made with "Change it" stays with Roblox projects, and out of the folder Claude loads', async () => {
    await turnOn();
    // As skills:makeMine does it: how it is used is kept.
    mine('roblox-safe-remotes');
    store.setSetting(SKILL_MODES_KEY, { 'roblox-safe-remotes': 'fits' });
    expect(inApp(chatId, { name: 'roblox-safe-remotes' })).toContain('Mine: check the harbor.');
    expect(await finds(otherChat)).toEqual({ all: 0, none: true });
    const plugin = path.join(tmp, 'plugin');
    syncSkillsPlugin(vault, plugin, pluginExtras(vault, modes()));
    expect(readdirSync(path.join(plugin, 'skills')).filter((n) => n.startsWith('roblox-'))).toEqual([]);
    // I say it is for every chat: then it is.
    store.setSetting(SKILL_MODES_KEY, { 'roblox-safe-remotes': 'always' });
    expect(inApp(otherChat, { name: 'roblox-safe-remotes' })).toContain('Mine: check the harbor.');
  });

  it("a chat can't put its own text in the place of one", () => {
    const save = () =>
      memoryEditTool(vault, 'save_skill', { name: 'roblox-player-data', description: 'x', instructions: 'y' });
    expect(save()).toContain('Not saved');
    mine('roblox-player-data');
    expect(save()).toContain('Saved the skill');
  });
});

describe('the Skills page', () => {
  it('shows them once a project has them, and Try a request finds them then', async () => {
    const page = () => allSkills(vault, modes(), [], robloxSkillProjects(db).length > 0);
    expect(page().some(robloxOnly)).toBe(false);
    expect(skillFor(page(), 'the datastore has data loss').name).toBeNull();
    await turnOn();
    expect(robloxSkillProjects(db)).toEqual([projectId]);
    expect(page().filter(robloxOnly)).toHaveLength(12);
    expect(skillFor(page(), 'the datastore has data loss').name).toBe('roblox-player-data');
    roblox.disable(projectId);
    expect(page().some(robloxOnly)).toBe(false);
  });
});
