// The Roblox knowledge in an adopted project (electron/roblox/ipc.ts): what a look says, a yes to exactly that, and
// the notes in the Brain for as long as Roblox checks are on. The games are made up, in a temp folder; files, settings
// and the index are real. The window itself is tests/e2e/roblox-desktop.spec.ts.
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardIndex, type CardRoot } from '../../electron/cards/index';
import { HUMAN_RULES_DIR } from '../../electron/cards/model';
import {
  brainGetIndexTool,
  brainSearchTool,
  cardById,
  cardByPathId,
  cardsAt,
  listCards,
} from '../../electron/cards/queries';
import { type Channel, parseInput } from '../../electron/ipc/contract';
import { mayChangeStatus } from '../../electron/ipc/reads';
import type { Logger } from '../../electron/log';
import { DESKTOP_ONLY, PHONE_CHANNELS } from '../../electron/remote/wire';
import { ROBLOX_SETTING } from '../../electron/roblox/capabilities';
import { KNOWLEDGE_SETTING, RobloxDesktop } from '../../electron/roblox/ipc';
import { isRobloxFile } from '../../electron/roblox/checks';
import { gameFiles } from '../../electron/roblox/preflight';
import { MARKER_FILE } from '../../electron/roblox/project';
import {
  isPackPath,
  isProtectedTarget,
  KNOWLEDGE_EXAMPLES,
  seedRobloxKnowledgeVault,
} from '../../electron/roblox/vault-template';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { noteAt } from '../../src/roblox/KnowledgePanel';

vi.mock('../../src/api', () => ({ api: {}, unwrap: async (p: unknown) => p }));

const log = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as Logger;
const PACK = 163;
const CARDS = 160;
const MANIFEST = 'knowledge/agent/00-ai-manifest.md';
const marker = (id: string) =>
  `${JSON.stringify({ className: 'Configuration', attributes: { GameId: id, GameName: 'Toy Harbor' } })}\n`;

let root: string;
let db: DatabaseSync;
let store: Store;
let index: CardIndex;
let roblox: RobloxDesktop;
/** Runs when the service asks for a project's folder: something that changes while it is at work. */
let meanwhile: (() => void) | null;
/** Runs before the index writes a few notes of a slow reading. */
let writing: (() => void) | null;
/** Instead of the index bringing a project's notes up to date. */
let current: ((projectId: number) => Promise<void>) | null;

const put = (dir: string, file: string, text: string) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
/** Every file with what it holds and when it was written. */
const everything = (dir: string) =>
  readdirSync(dir, { recursive: true })
    .map(String)
    .filter((f) => statSync(path.join(dir, f)).isFile())
    .sort()
    .map((f) => [f, readFileSync(path.join(dir, f), 'utf8'), statSync(path.join(dir, f)).mtimeMs]);
/** A made-up game with notes of its owner's, and its project. */
const makeGame = (name: string, id = 'toy-harbor') => {
  const dir = path.join(root, name);
  put(
    dir,
    'default.project.json',
    JSON.stringify({
      name,
      tree: {
        $className: 'DataModel',
        ServerScriptService: { $className: 'ServerScriptService', Server: { $path: 'src' } },
        ReplicatedStorage: { $className: 'ReplicatedStorage', NightportMarker: { $path: MARKER_FILE } },
      },
    }),
  );
  put(dir, MARKER_FILE, marker(id));
  put(dir, 'src/Main.server.luau', '--!strict\nprint("The harbor is open")\n');
  put(dir, 'README.md', '# Toy Harbor\n\nA lighthouse keeper.\n');
  put(dir, 'knowledge/human/idea.md', '# Boats\n\nA secret zanzibar ferry.\n');
  put(dir, `${HUMAN_RULES_DIR}/mine.md`, '# Mine\n\nA secret zanzibar rule.\n');
  return { dir, id: store.addProject(dir, name).id };
};
const roots = (): CardRoot[] =>
  store.listProjects().map((p) => {
    const include = roblox.notesOf(p.id);
    return {
      scope: p.name.toLowerCase().replace(/ /g, '-'),
      name: p.name,
      projectId: p.id,
      dir: p.path,
      ...(include ? { include } : {}),
    };
  });
const scopeOf = (id: number) => roots().find((r) => r.projectId === id)!.scope;
const turnOn = async (projectId: number) => {
  const look = await roblox.look(projectId);
  return roblox.enable({ projectId, fingerprint: look.fingerprint });
};
const add = (projectId: number) => roblox.addKnowledge(projectId, roblox.knowledge(projectId).fingerprint);
const packCards = (projectId: number) =>
  listCards(db, { scope: scopeOf(projectId), limit: 2000 }).cards.filter((c) => isPackPath(c.path));
const paths = (projectId: number) => listCards(db, { scope: scopeOf(projectId), limit: 2000 }).cards.map((c) => c.path);
const yeses = () => store.getSetting<{ projectId: number }[]>(KNOWLEDGE_SETTING, []);

const openIndex = () =>
  new CardIndex({
    db,
    log,
    // As the window has it: a project whose folder is away isn't among them, unless nobody asks the disk.
    roots: (wanted, there = existsSync) =>
      roots().filter((r) => (!wanted || wanted(r.scope.toLowerCase())) && there(r.dir)),
    denied: () => false,
    op: () => {
      writing?.();
      return () => undefined;
    },
  });
/** Links from or to a card that isn't there, and details of one. */
const leftovers = () =>
  (
    db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM brain_card_edges WHERE source_id NOT IN (SELECT id FROM brain_cards))
              + (SELECT COUNT(*) FROM brain_card_edges WHERE target_id NOT IN (SELECT id FROM brain_cards))
              + (SELECT COUNT(*) FROM brain_card_meta WHERE card_id NOT IN (SELECT id FROM brain_cards)) AS n`,
      )
      .get() as { n: number }
  ).n;
/** Nothing of my own folders, and no Roblox note, by any way the Brain is asked. */
const expectNonePrivate = (projectId: number) => {
  expect(paths(projectId).filter((p) => isProtectedTarget(p) || isPackPath(p))).toEqual([]);
  const scope = scopeOf(projectId);
  for (const q of ['zanzibar', 'boss entrance', 'new thread']) {
    const found = brainSearchTool(db, { query: q, project: scope });
    expect(found, q).not.toMatch(/ferry|secret|CRAFT-04|G-001/);
  }
  expect(brainGetIndexTool(db, { project: scope })).not.toMatch(/\[\[(CRAFT-|G-0|[^\]]*human)/i);
  expect(leftovers()).toBe(0);
};

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'np-roblox-pack-')));
  db = openDatabase(':memory:');
  store = new Store(db);
  meanwhile = null;
  writing = null;
  current = null;
  index = openIndex();
  // As electron/ipc/handlers.ts makes it.
  roblox = new RobloxDesktop({
    getSetting: (key, fallback) => store.getSetting(key, fallback),
    setSetting: (key, value) => store.setSetting(key, value),
    folder: (id) => {
      meanwhile?.();
      return store.getProject(id).path;
    },
    game: (dir) => dir,
    changed: () => undefined,
    log: () => undefined,
    cards: (id) => ({ ...cardsAt(db, scopeOf(id), isPackPath, KNOWLEDGE_EXAMPLES), scope: scopeOf(id) }),
    indexed: (id) => index.scanSlowly([scopeOf(id)]).then(() => undefined),
    current: (id) => (current ?? ((of: number) => index.current(scopeOf(of))))(id),
  });
});
afterEach(async () => {
  index.close();
  db.close();
  await vi.waitFor(() => rmSync(root, { recursive: true, force: true }), { timeout: 8000, interval: 50 });
});

describe('the channels', () => {
  const channels: Channel[] = ['roblox:knowledge', 'roblox:addKnowledge'];

  it("are the window's alone, and only the yes may change anything", () => {
    for (const c of channels) {
      expect(DESKTOP_ONLY.has(c), c).toBe(true);
      expect(PHONE_CHANNELS.has(c), c).toBe(false);
    }
    expect(channels.map(mayChangeStatus)).toEqual([false, true]);
  });

  it('take a project and never a folder, and only a real fingerprint', () => {
    const yes = { projectId: 1, fingerprint: 'a'.repeat(64) };
    expect(parseInput('roblox:knowledge', { projectId: 1 }).success).toBe(true);
    expect(parseInput('roblox:knowledge', { projectId: 1, dir: 'C:\\somewhere' }).success).toBe(false);
    expect(parseInput('roblox:addKnowledge', yes).success).toBe(true);
    expect(parseInput('roblox:addKnowledge', { projectId: 1 }).success).toBe(false);
    expect(parseInput('roblox:addKnowledge', { ...yes, fingerprint: 'yes' }).success).toBe(false);
    expect(parseInput('roblox:addKnowledge', { ...yes, dir: 'C:\\somewhere' }).success).toBe(false);
  });
});

describe('before a yes', () => {
  it('has nothing to show while Roblox checks are off, or the game is another one', async () => {
    const { dir, id } = makeGame('Toy Harbor');
    const before = everything(dir);
    expect(() => roblox.knowledge(id)).toThrow('Turn on the Roblox checks');
    await expect(roblox.addKnowledge(id, 'a'.repeat(64))).rejects.toThrow('Turn on the Roblox checks');
    expect(() => roblox.knowledge(999)).toThrow();
    expect(everything(dir)).toEqual(before);

    await turnOn(id);
    put(dir, MARKER_FILE, marker('other-game'));
    expect(() => roblox.knowledge(id)).toThrow();
    await expect(roblox.addKnowledge(id, 'a'.repeat(64))).rejects.toThrow();
    expect(existsSync(path.join(dir, 'knowledge/agent'))).toBe(false);
    expect(yeses()).toEqual([]);
  });

  it('writes nothing when it is turned on, nor when I look and say no', async () => {
    const { dir, id } = makeGame('Toy Harbor');
    index.scan();
    const files = everything(dir);
    const cards = paths(id);
    expect(await turnOn(id)).toMatchObject({ on: true, knowledge: false });

    const look = roblox.knowledge(id);
    expect(look).toMatchObject({ added: false, kept: 0, blocked: null, cards: { count: 0, examples: [] } });
    expect(look.missing).toHaveLength(PACK);
    expect(look.missing).toContain(MANIFEST);
    expect(look.missing.every((f) => isPackPath(f) || f === 'docs/briefs/README.md')).toBe(true);
    // The same look says the same.
    expect(roblox.knowledge(id)).toEqual(look);

    // No is no call at all: the files, the settings and the Brain are as they were.
    index.scan();
    expect(everything(dir)).toEqual(files);
    expect(paths(id)).toEqual(cards.filter((p) => !isProtectedTarget(p)));
    expect(yeses()).toEqual([]);
    expect(roblox.gate(id)).toBe('shut');
  });

  it('takes an old game with its notes out of the Brain when it is turned on, until I say yes to them', async () => {
    const { dir, id } = makeGame('Toy Harbor');
    seedRobloxKnowledgeVault(dir);
    // An ordinary note that leads to one of each.
    put(dir, 'plan.md', '# Plan\n\nSee [[G-001]] and [boats](knowledge/human/idea.md).\n');
    index.scan();
    expect(packCards(id)).toHaveLength(CARDS);
    expect(brainSearchTool(db, { query: 'zanzibar', project: 'toy-harbor' })).toContain('ferry');
    const plan = listCards(db, { scope: 'toy-harbor', limit: 2000 }).cards.find((c) => c.path === 'plan.md')!.id;
    expect(cardById(db, plan)!.links).toHaveLength(2);
    const files = everything(dir);
    const ordinary = ['README.md', 'docs/briefs/README.md', 'plan.md'];

    // At once, as the window does it, before anything is read again.
    await turnOn(id);
    expect(index.leaveOut('toy-harbor')).toBe(CARDS + 2);
    expectNonePrivate(id);
    expect(paths(id).sort()).toEqual(ordinary);
    expect(cardById(db, plan)!.links).toEqual([]);

    // I look, and say no. Read again, by the app opened again, and turned off: still none.
    expect(roblox.knowledge(id)).toMatchObject({ added: false, missing: [], kept: PACK, cards: { count: 0 } });
    index.scan();
    expectNonePrivate(id);
    index.close();
    index = openIndex();
    await index.scanSlowly();
    expectNonePrivate(id);
    roblox.disable(id);
    await index.scanSlowly();
    index.rebuild();
    expectNonePrivate(id);
    expect(paths(id).sort()).toEqual(ordinary);

    // On again is no yes to the notes either.
    expect((await turnOn(id)).knowledge).toBe(false);
    index.scan();
    expectNonePrivate(id);
    expect(yeses()).toEqual([]);
    expect(await add(id)).toMatchObject({ added: true, wrote: 0, cards: { count: CARDS } });
    expect(packCards(id)).toHaveLength(CARDS);
    expect(paths(id).filter(isProtectedTarget)).toEqual([]);
    expect(cardById(db, plan)!.links.map((l) => l.id)).toEqual(['G-001']);
    expect(everything(dir)).toEqual(files);
  });

  it('a reading that began before does not bring them back', async () => {
    const { dir, id } = makeGame('Toy Harbor');
    seedRobloxKnowledgeVault(dir);
    await turnOn(id);
    const record = store.getSetting(ROBLOX_SETTING, []);
    store.setSetting(ROBLOX_SETTING, []);
    const seen: number[] = [];
    writing = () => {
      seen.push(paths(id).filter((p) => isProtectedTarget(p) || isPackPath(p)).length);
      if (seen.length > 1) return;
      // Turned on while it reads, as the window does it.
      store.setSetting(ROBLOX_SETTING, record);
      index.leaveOut('toy-harbor');
    };
    await index.scanSlowly(['toy-harbor']);
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.every((n) => n === 0)).toBe(true);
    expectNonePrivate(id);
    expect(paths(id)).toContain('README.md');
    // What was left out then doesn't hold up what I say yes to later: it is read a little at a time as ever, and not
    // all at once in the scan that ends it.
    seen.length = 0;
    writing = () => void seen.push(packCards(id).length);
    expect(await add(id)).toMatchObject({ cards: { count: CARDS } });
    expect(seen.at(-1)).toBe(CARDS);
  });

  it('lets go of them also while the folder of the project is away', async () => {
    const { dir, id } = makeGame('Toy Harbor');
    seedRobloxKnowledgeVault(dir);
    index.scan();
    await turnOn(id);
    renameSync(dir, `${dir}-away`);
    expect(index.leaveOut('toy-harbor')).toBe(CARDS + 2);
    expectNonePrivate(id);
    renameSync(`${dir}-away`, dir);
    index.scan();
    expectNonePrivate(id);
    expect(paths(id)).toContain('README.md');
  });

  it('leaves a project that never had Roblox on as it is, also beside one that has', async () => {
    const one = makeGame('Toy Harbor');
    const two = makeGame('Plain Harbor', 'plain-harbor');
    seedRobloxKnowledgeVault(two.dir);
    index.scan();
    const cards = paths(two.id);
    await turnOn(one.id);
    index.leaveOut('toy-harbor');
    index.scan();
    expect(roblox.notesOf(two.id)).toBeUndefined();
    expect(roblox.gate(two.id)).toBe('none');
    expect(index.leaveOut('plain-harbor')).toBe(0);
    expect(paths(two.id)).toEqual(cards);
    expect(cards).toContain('knowledge/human/idea.md');
    expect(packCards(two.id)).toHaveLength(CARDS);
  });
});

describe('a yes', () => {
  it('adds only what is missing, and keeps my edits', async () => {
    const { dir, id } = makeGame('Toy Harbor');
    put(dir, MANIFEST, '# My own manifest\n');
    put(dir, 'docs/briefs/README.md', '# My own briefs\n');
    const mine = everything(dir);
    await turnOn(id);
    expect(roblox.knowledge(id)).toMatchObject({ kept: 2, added: false });
    const done = await add(id);
    expect(done).toMatchObject({ added: true, wrote: PACK - 2, missing: [], kept: PACK });
    const now = new Map(everything(dir).map(([f, ...rest]) => [f, rest]));
    for (const [f, ...rest] of mine) expect(now.get(f), String(f)).toEqual(rest);
    expect(now.size).toBe(mine.length + PACK - 2);
    expect(roblox.state(id).knowledge).toBe(true);
  });

  it('counts once: the second click is refused, and a new look finds nothing missing', async () => {
    const { dir, id } = makeGame('Toy Harbor');
    await turnOn(id);
    const { fingerprint } = roblox.knowledge(id);
    const both = await Promise.allSettled([roblox.addKnowledge(id, fingerprint), roblox.addKnowledge(id, fingerprint)]);
    expect(both.map((b) => b.status)).toEqual(['fulfilled', 'rejected']);
    expect(String((both[1] as PromiseRejectedResult).reason)).toContain('changed since you looked');
    const before = everything(dir);
    expect(await add(id)).toMatchObject({ wrote: 0, added: true });
    expect(everything(dir)).toEqual(before);
    expect(yeses()).toHaveLength(1);

    // One that I deleted is missing again, and comes back only when I say so.
    rmSync(path.join(dir, MANIFEST));
    expect(roblox.knowledge(id).missing).toEqual([MANIFEST]);
    expect(await add(id)).toMatchObject({ wrote: 1 });
  });

  it('holds for what I saw: a new file, another game or off again refuse it', async () => {
    const { dir, id } = makeGame('Toy Harbor');
    await turnOn(id);
    const seen = roblox.knowledge(id).fingerprint;
    put(dir, MANIFEST, '# It came meanwhile\n');
    await expect(roblox.addKnowledge(id, seen)).rejects.toThrow('changed since you looked');
    rmSync(path.join(dir, 'knowledge/agent'), { recursive: true });

    put(dir, MARKER_FILE, marker('other-game'));
    await expect(roblox.addKnowledge(id, seen)).rejects.toThrow();
    put(dir, MARKER_FILE, marker('toy-harbor'));

    roblox.disable(id);
    await expect(roblox.addKnowledge(id, seen)).rejects.toThrow('Turn on the Roblox checks');
    expect(existsSync(path.join(dir, 'knowledge/agent'))).toBe(false);
    expect(yeses()).toEqual([]);
  });

  it('is for one project: the look at one copy adds nothing to the other', async () => {
    const one = makeGame('Toy Harbor');
    const two = makeGame('Toy Harbor Copy');
    await turnOn(one.id);
    // A copy of the game carries the same id, so it is given one of its own.
    put(two.dir, MARKER_FILE, marker('toy-harbor-copy'));
    await turnOn(two.id);
    await expect(roblox.addKnowledge(two.id, roblox.knowledge(one.id).fingerprint)).rejects.toThrow('changed since');
    expect(existsSync(path.join(two.dir, 'knowledge/agent'))).toBe(false);
  });

  it('stops when it is turned off while the notes are written, and says no yes', async () => {
    const { dir, id } = makeGame('Toy Harbor');
    await turnOn(id);
    const { fingerprint } = roblox.knowledge(id);
    meanwhile = () => {
      if (!existsSync(path.join(dir, 'knowledge/agent'))) return;
      meanwhile = null;
      roblox.disable(id);
    };
    await expect(roblox.addKnowledge(id, fingerprint)).rejects.toThrow('Turn on the Roblox checks');
    expect(yeses()).toEqual([]);
    expect(roblox.gate(id)).toBe('shut');
    // What was added until then stays on the disk, and none of it is in the Brain: not off, not on, not opened again.
    expect(existsSync(path.join(dir, 'knowledge/agent'))).toBe(true);
    index.scan();
    expectNonePrivate(id);
    await turnOn(id);
    index.close();
    index = openIndex();
    await index.scanSlowly();
    expectNonePrivate(id);
    // The next yes adds the rest.
    const { kept, missing } = roblox.knowledge(id);
    expect(kept).toBeGreaterThan(0);
    expect(kept + missing.length).toBe(PACK);
    expect(await add(id)).toMatchObject({ wrote: missing.length, cards: { count: CARDS } });
  });

  it('follows no link and replaces nothing that is in the way', async () => {
    const { dir, id } = makeGame('Toy Harbor');
    await turnOn(id);
    const seen = roblox.knowledge(id).fingerprint;
    const outside = path.join(root, 'outside');
    mkdirSync(outside);
    for (const target of [path.join(dir, 'knowledge/human'), path.join(dir, HUMAN_RULES_DIR), outside]) {
      const before = everything(target);
      symlinkSync(target, path.join(dir, 'knowledge/agent'), 'junction');
      const look = roblox.knowledge(id);
      expect(look.blocked).toContain('knowledge/agent is a link');
      expect(look.missing).toEqual([]);
      await expect(roblox.addKnowledge(id, look.fingerprint)).rejects.toThrow('is a link');
      await expect(roblox.addKnowledge(id, seen)).rejects.toThrow('is a link');
      expect(everything(target)).toEqual(before);
      rmSync(path.join(dir, 'knowledge/agent'));
    }
    put(dir, 'knowledge/agent', 'a file\n');
    expect(roblox.knowledge(id).blocked).toContain('Something else is at knowledge/agent');
    await expect(add(id)).rejects.toThrow('Something else');
    expect(readFileSync(path.join(dir, 'knowledge/agent'), 'utf8')).toBe('a file\n');
    expect(yeses()).toEqual([]);
  });

  it('never makes the game look changed to its checks', async () => {
    const { dir, id } = makeGame('Toy Harbor');
    await turnOn(id);
    const read = await gameFiles(dir);
    await add(id);
    expect(await gameFiles(dir)).toEqual(read);
    expect(
      everything(dir)
        .map(([f]) => String(f).replaceAll('\\', '/'))
        .filter((f) => isRobloxFile(f))
        .sort(),
    ).toEqual(['default.project.json', 'src/Main.server.luau']);
  });
});

describe('the Brain', () => {
  it("has the 160 cards in the project's own place, and finds them", async () => {
    const { id } = makeGame('Toy Harbor');
    await turnOn(id);
    index.scan();
    const done = await add(id);
    expect(done.cards.count).toBe(CARDS);
    expect(done.cards.scope).toBe('toy-harbor');
    expect(done.cards.examples.map((e) => e.type)).toEqual([...KNOWLEDGE_EXAMPLES]);
    for (const e of done.cards.examples) {
      const d = cardById(db, e.id)!;
      expect(d.card).toMatchObject({ title: e.title, scope: 'toy-harbor', projectId: id });
      expect(d.text.length).toBeGreaterThan(40);
      // Each leads on.
      expect(d.links.length + d.backlinks.length, e.title).toBeGreaterThan(0);
    }
    expect(packCards(id)).toHaveLength(CARDS);
    const search = (query: string) => brainSearchTool(db, { query, project: 'toy-harbor' });
    expect(search('boss entrance')).toContain('[[CRAFT-04]]');
    expect(search('new thread')).toContain('[[G-001]]');
    expect(brainGetIndexTool(db, { project: 'toy-harbor' })).toContain('By type:');
    // Every one of them is found by its own title.
    for (const c of packCards(id)) expect(cardById(db, c.id)?.card.path, c.id).toBe(c.path);
  });

  it('has none of my own folders, before the yes to the notes or after, and no file of theirs is touched', async () => {
    const { dir, id } = makeGame('Toy Harbor');
    index.scan();
    expect(paths(id)).toContain('knowledge/human/idea.md');
    const mine = () => ['knowledge/human', HUMAN_RULES_DIR].map((f) => everything(path.join(dir, f)));
    const before = mine();
    await turnOn(id);
    index.scan();
    expect(paths(id).filter(isProtectedTarget)).toEqual([]);
    await add(id);
    expect(paths(id).filter(isProtectedTarget)).toEqual([]);
    expect(brainSearchTool(db, { query: 'zanzibar', project: 'toy-harbor' })).not.toContain('ferry');
    // The rest of the project is there as ever.
    expect(paths(id)).toContain('README.md');
    expect(mine()).toEqual(before);
    roblox.disable(id);
    index.scan();
    expect(paths(id).filter(isProtectedTarget)).toEqual([]);
  });

  it('loses the notes when it is turned off, with every file left, and has them again when it is on', async () => {
    const { dir, id } = makeGame('Toy Harbor');
    await turnOn(id);
    await add(id);
    const files = everything(dir);
    expect(roblox.gate(id)).toBe('open');
    // With its place in the index as it was, nothing leaves.
    expect(index.leaveOut('toy-harbor')).toBe(0);

    expect(roblox.disable(id).knowledge).toBe(false);
    expect(roblox.gate(id)).toBe('shut');
    // docs/briefs/README.md is an ordinary note of the project's.
    expect(index.leaveOut('toy-harbor')).toBe(CARDS);
    expect(paths(id).sort()).toEqual(['README.md', 'docs/briefs/README.md']);
    expect(brainSearchTool(db, { query: 'boss entrance', project: 'toy-harbor' })).not.toContain('CRAFT-04');
    index.scan();
    expect(packCards(id)).toEqual([]);
    expect(everything(dir)).toEqual(files);

    expect((await turnOn(id)).knowledge).toBe(true);
    await index.scanSlowly(['toy-harbor']);
    expect(packCards(id)).toHaveLength(CARDS);
    expect(everything(dir)).toEqual(files);
  });

  it('asks again for another game or another folder', async () => {
    const { dir, id } = makeGame('Toy Harbor');
    await turnOn(id);
    await add(id);
    put(dir, MARKER_FILE, marker('other-game'));
    expect(roblox.gate(id)).toBe('shut');
    expect(roblox.state(id)).toMatchObject({ on: true, knowledge: false });
    expect(roblox.state(id).refused).toContain('other-game');
    expect(index.leaveOut('toy-harbor')).toBe(CARDS);
    put(dir, MARKER_FILE, marker('toy-harbor'));
    expect(roblox.gate(id)).toBe('open');

    // The game moves, and the project with it. Roblox checks say yes to the new place; the notes wait for mine.
    index.close();
    const moved = path.join(root, 'Moved');
    renameSync(dir, moved);
    db.prepare('UPDATE projects SET path = ? WHERE id = ?').run(moved, id);
    expect(roblox.gate(id)).toBe('shut');
    expect(() => roblox.knowledge(id)).toThrow();
    await turnOn(id);
    expect(roblox.state(id)).toMatchObject({ on: true, refused: null, knowledge: false });
    expect(roblox.knowledge(id)).toMatchObject({ added: false, missing: [], kept: PACK });
    // Nothing to write, and still my yes.
    expect(await add(id)).toMatchObject({ added: true, wrote: 0 });
    expect(roblox.gate(id)).toBe('open');
  });

  it('has an edited note as I wrote it', async () => {
    const { dir, id } = makeGame('Toy Harbor');
    await turnOn(id);
    await add(id);
    const g = cardById(db, 'G-001')!.card;
    appendFileSync(path.join(dir, g.path), '\nRemember the marmalade tide.\n');
    index.scan();
    expect(cardById(db, 'G-001')!.text).toContain('marmalade tide');
    expect(brainSearchTool(db, { query: 'marmalade', project: 'toy-harbor' })).toContain('G-001');
    // Looking for missing ones later doesn't put the first words back.
    expect(await add(id)).toMatchObject({ wrote: 0 });
    expect(readFileSync(path.join(dir, g.path), 'utf8')).toContain('marmalade tide');
  });

  it('keeps two copies apart, and turning one off leaves the other', async () => {
    const one = makeGame('Toy Harbor');
    const two = makeGame('Toy Harbor Copy', 'toy-harbor-copy');
    for (const { id } of [one, two]) {
      await turnOn(id);
      await add(id);
    }
    for (const { id } of [one, two]) {
      expect(packCards(id)).toHaveLength(CARDS);
      for (const e of roblox.knowledge(id).cards.examples) expect(cardById(db, e.id)!.card.projectId).toBe(id);
    }
    const crossed = db
      .prepare(
        `SELECT COUNT(*) AS n FROM brain_card_edges e JOIN brain_cards a ON a.id = e.source_id
         JOIN brain_cards b ON b.id = e.target_id WHERE a.scope <> b.scope`,
      )
      .get() as { n: number };
    expect(crossed.n).toBe(0);
    // A link by its number means the copy the note is in.
    for (const { dir } of [one, two]) put(dir, 'notes.md', '# Notes\n\nSee [[G-001]].\n');
    index.scan();
    for (const { id } of [one, two]) {
      const notes = listCards(db, { scope: scopeOf(id), limit: 2000 }).cards.find((c) => c.path === 'notes.md')!;
      expect(cardById(db, cardById(db, notes.id)!.links[0]!.id)!.card.projectId, scopeOf(id)).toBe(id);
    }
    const files = everything(one.dir);
    roblox.disable(one.id);
    index.leaveOut(scopeOf(one.id));
    expect(packCards(one.id)).toEqual([]);
    expect(everything(one.dir)).toEqual(files);
    index.scan();
    expect(packCards(two.id)).toHaveLength(CARDS);
    expect(roblox.knowledge(two.id).cards.examples).toHaveLength(KNOWLEDGE_EXAMPLES.length);
  });

  it('shows notes a click can open right after one was edited, when the copy before it went off', async () => {
    // This one's scope sorts first, and takes the numbers.
    const one = makeGame('Toy Harbor Copy', 'toy-harbor-copy');
    const two = makeGame('Toy Harbor');
    for (const { id } of [one, two]) {
      await turnOn(id);
      await add(id);
    }
    index.watch();
    await index.current();
    const g = () => roblox.knowledge(two.id).cards.examples.find((e) => e.title.startsWith('G-001'))!.id;
    const old = g();
    expect(old).toMatch(/^toy-harbor\//);
    roblox.disable(one.id);
    index.leaveOut(scopeOf(one.id));
    const file = cardById(db, old)!.card.path;
    appendFileSync(path.join(two.dir, file), '\nThe lantern is brass.\n');
    // Windows said so, and the index takes its half second before it reads it.
    await vi.waitFor(() => expect(index['dirty'].size || cardById(db, 'G-001')).toBeTruthy(), { interval: 5 });

    const now = await roblox.knowledgeNow(two.id);
    await index.current(scopeOf(two.id));
    for (const e of now.cards.examples) expect(cardById(db, e.id)?.card.projectId, e.id).toBe(two.id);
    // And a page that was open all along still gets there by what it had.
    expect(cardById(db, old)).toBeNull();
    expect(cardByPathId(db, old)!.card).toMatchObject({ id: 'G-001', projectId: two.id, path: file });
    expect(cardByPathId(db, old)!.text).toContain('The lantern is brass.');
    expect(cardByPathId(db, 'toy-harbor/knowledge/agent/none')).toBeNull();
    expect(cardByPathId(db, 'G-001')).toBeNull();
  });

  it('opens also while a long reading goes on, with what the Brain has until then', async () => {
    const { id } = makeGame('Toy Harbor');
    await turnOn(id);
    await add(id);
    current = () => new Promise(() => undefined);
    const began = performance.now();
    expect((await roblox.knowledgeNow(id)).cards.count).toBe(CARDS);
    expect(performance.now() - began).toBeLessThan(3000);
    current = () => Promise.reject(new Error('database is locked'));
    expect((await roblox.knowledgeNow(id)).cards.count).toBe(CARDS);
  });

  it('changes nothing for a project that has such notes and no yes', async () => {
    const { dir, id } = makeGame('Toy Harbor');
    seedRobloxKnowledgeVault(dir);
    index.scan();
    expect(packCards(id)).toHaveLength(CARDS);
    expect(paths(id)).toContain('knowledge/human/idea.md');
  });
});

describe("a note's link", () => {
  it('leads to a path in the project, and nowhere else', () => {
    const at = 'knowledge/agent/10-playbook/a/R-01.md';
    expect(noteAt(at, '../b/R-02.md#why')).toBe('knowledge/agent/10-playbook/b/R-02.md');
    expect(noteAt(at, './R%2003.md')).toBe('knowledge/agent/10-playbook/a/R 03.md');
    expect(noteAt(at, '/docs/x.md')).toBe('docs/x.md');
    for (const out of [
      'https://example.com/a.md',
      '//host/a.md',
      'file:///C:/a.md',
      '../../../../../a.md',
      '#top',
      '%E0%A4%A',
    ])
      expect(noteAt(at, out), out).toBeNull();
  });
});
