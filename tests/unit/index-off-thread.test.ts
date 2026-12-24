import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CardIndex, type CardIndexOpts, type CardRoot } from '../../electron/cards/index';
import { eachSlowly } from '../../electron/list-dir';
import { readGuard } from '../../electron/providers/read-guard';
import { openDatabase } from '../../electron/store/db';
import { VaultIndexer } from '../../electron/vault/indexer';
import { rulePath } from '../../electron/vault/rules';
import { searchVault } from '../../electron/vault/search';
import { FolderWatch } from '../../electron/watch-folder';

// The indexes run on the thread that answers my typing: when a file changes they may ask nothing of the
// disk there, and lock the database only when there is something to write.

const disk = vi.hoisted(() => ({
  /** What was asked of the disk on this thread. */
  asked: [] as string[],
  /** Runs once, right after a file was read off this thread. */
  afterRead: null as ((file: string) => void) | null,
}));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  const counted = (name: 'existsSync' | 'lstatSync' | 'readdirSync' | 'readFileSync' | 'statSync') => {
    const real = fs[name] as (...a: unknown[]) => unknown;
    return (...a: unknown[]) => {
      disk.asked.push(`${name} ${String(a[0])}`);
      return real(...a);
    };
  };
  return {
    ...fs,
    existsSync: counted('existsSync'),
    lstatSync: counted('lstatSync'),
    readdirSync: counted('readdirSync'),
    readFileSync: counted('readFileSync'),
    statSync: counted('statSync'),
  };
});
vi.mock('node:fs/promises', async (original) => {
  const fsp = await original<typeof import('node:fs/promises')>();
  return {
    ...fsp,
    readFile: async (...a: Parameters<typeof fsp.readFile>) => {
      const text = await fsp.readFile(...a);
      const then = disk.afterRead;
      disk.afterRead = null;
      then?.(String(a[0]));
      return text;
    },
  };
});

const log = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
let root: string;
let db: DatabaseSync;
const write = (rel: string, text: string) => {
  const abs = path.join(root, ...rel.split('/'));
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, text);
};

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'sb-off-thread-'));
  db = openDatabase(':memory:');
});
afterEach(() => {
  vi.restoreAllMocks();
  disk.afterRead = null;
  db.close();
  rmSync(root, { recursive: true, force: true });
});

describe('the vault index', () => {
  let indexer: VaultIndexer;
  let pending: Map<string, boolean>;
  const inner = () => indexer as unknown as { pending: Map<string, boolean>; missed: boolean; wholeAt: number };
  const found = (query: string) =>
    searchVault(db, { query, limit: 100 })
      .map((h) => h.path)
      .sort();
  /** Names these to it, and gives what it did on this thread. */
  const flushed = async (named: Record<string, boolean>) => {
    for (const [rel, came] of Object.entries(named)) inner().pending.set(rel, came);
    const exec = vi.spyOn(db, 'exec');
    disk.asked = [];
    await indexer.flush();
    const did = { asked: disk.asked, locked: exec.mock.calls.filter(([sql]) => sql === 'BEGIN IMMEDIATE').length };
    exec.mockRestore();
    return did;
  };

  beforeEach(() => {
    indexer = new VaultIndexer({ root, db, log });
    pending = inner().pending;
  });
  afterEach(() => indexer.close());

  it('asks nothing of the disk on this thread for what changed, came or went', async () => {
    write('library/a.md', 'numbat one');
    write('library/old/b.md', 'numbat two');
    write('library/gone.md', 'numbat three');
    indexer.scan();
    write('library/a.md', 'numbat, and a wombat');
    write('library/new/deep/c.md', 'numbat four');
    write('library/new/d.md', 'numbat five');
    renameSync(path.join(root, 'library', 'old'), path.join(root, 'library', 'moved'));
    rmSync(path.join(root, 'library', 'gone.md'));
    const did = await flushed({
      'library/a.md': false,
      'library/new': true,
      'library/old': true,
      'library/moved': true,
      'library/gone.md': true,
      'library/picture.png': true,
    });
    expect(did.asked).toEqual([]);
    expect(found('wombat')).toEqual(['library/a.md']);
    expect(found('numbat')).toEqual([
      'library/a.md',
      'library/moved/b.md',
      'library/new/d.md',
      'library/new/deep/c.md',
    ]);

    // Many at once, and all of the vault.
    for (let i = 0; i < 40; i++) write(`library/many/n${i}.md`, 'bilby');
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`library/many/n${i}.md`, true]));
    expect((await flushed(many)).asked).toEqual([]);
    expect(found('bilby')).toHaveLength(40);
    rmSync(path.join(root, 'library', 'many'), { recursive: true });
    write('library/late.md', 'bilby');
    Object.assign(inner(), { missed: true, wholeAt: -Infinity });
    expect((await flushed({})).asked).toEqual([]);
    expect(found('bilby')).toEqual(['library/late.md']);
  });

  it('locks the database only when there is something to write', async () => {
    write('library/a.md', 'numbat');
    indexer.scan();
    write('projects/demo.md', '---\nswitchboard: index\n---\nmade by Nightport');
    write('library/not-there.txt', 'x');
    const same = { 'library/a.md': false, 'projects/demo.md': true, 'library/never.md': true };
    expect((await flushed(same)).locked).toBe(0);
    // The whole vault gone through, with nothing new in it.
    Object.assign(inner(), { missed: true, wholeAt: -Infinity });
    expect((await flushed({})).locked).toBe(0);
    write('library/a.md', 'wombat now');
    expect((await flushed(same)).locked).toBe(1);
    expect(found('wombat')).toEqual(['library/a.md']);
    // One that became a generated note leaves the index.
    write('library/a.md', '---\nswitchboard: index\n---\nwombat');
    expect((await flushed(same)).locked).toBe(1);
    expect(found('wombat')).toEqual([]);
  });

  it('keeps what Nightport indexed itself while an older text was on its way', async () => {
    write('library/a.md', 'numbat');
    write('library/b.md', 'numbat');
    indexer.scan();
    write('library/a.md', 'the older wombat');
    disk.afterRead = () => {
      write('library/a.md', 'the newer and longer bilby');
      indexer.indexFile('library/a.md');
    };
    await flushed({ 'library/a.md': false });
    expect([found('wombat'), found('bilby')]).toEqual([[], ['library/a.md']]);
    // The same when it is gone by then.
    write('library/b.md', 'another wombat');
    disk.afterRead = () => {
      rmSync(path.join(root, 'library', 'b.md'));
      indexer.indexFile('library/b.md');
    };
    await flushed({ 'library/b.md': false });
    expect(found('wombat')).toEqual([]);
  });

  it('reads a note that changed while it was read once more, when that is named', async () => {
    write('library/a.md', 'numbat');
    disk.afterRead = () => {
      write('library/a.md', 'a bilby came after');
      inner().pending.set('library/a.md', false);
    };
    await flushed({ 'library/a.md': true });
    expect(found('numbat')).toEqual(['library/a.md']);
    await indexer.flush();
    expect([found('numbat'), found('bilby')]).toEqual([[], ['library/a.md']]);
  });

  it('writes nothing any more when Nightport closes while a note is read', async () => {
    write('library/a.md', 'numbat');
    disk.afterRead = () => indexer.close();
    const prepared = vi.spyOn(db, 'prepare');
    const did = await flushed({ 'library/a.md': true });
    expect(did.locked).toBe(0);
    expect(prepared.mock.calls.map(([sql]) => sql.slice(0, 6))).toEqual(['SELECT']);
  });

  it('is not woken by what it never takes in', () => {
    let say: (event: string, rel: string) => void = () => undefined;
    vi.spyOn(FolderWatch.prototype, 'look').mockImplementation(function (this: unknown) {
      say = (this as { o: { seen: typeof say } }).o.seen;
    });
    indexer.watch();
    const chat = 'chats/2026-12-01 Fix login (3)';
    for (const rel of [
      '_status.json',
      '_status.json.123.tmp',
      'library/half.md.tmp',
      `${chat}/2026-12-01 Fix login (3).md`,
      `chats/Skylark/2026-12-01 Fix login (3)/2026-12-01 Fix login (3).md`,
      '.obsidian/workspace.json',
    ])
      for (const event of ['rename', 'change']) say(event, rel);
    expect([...pending.keys()]).toEqual([]);
    // A folder may end like a file, as the vault's own claude.ai does.
    for (const rel of ['claude.ai', `${chat}/notes.md`, 'library/_status.json', 'library/pictures.old'])
      say('rename', rel);
    expect([...pending.keys()]).toEqual([
      'claude.ai',
      `${chat}/notes.md`,
      'library/_status.json',
      'library/pictures.old',
    ]);
  });
});

describe('the card index', () => {
  let game: string;
  let roots: CardRoot[];
  let index: CardIndex;
  type Inner = {
    touch(scope: string, rel: string): void;
    flushNamed(): Promise<void>;
    lookFor(...a: unknown[]): Promise<unknown>;
    indexFile(...a: unknown[]): unknown;
    whole: Set<string>;
    walking: Map<string, Set<string>>;
    looking: unknown;
  };
  const inner = () => index as unknown as Inner;
  const paths = () =>
    (db.prepare('SELECT path FROM brain_cards ORDER BY path').all() as { path: string }[]).map((r) => r.path);
  const summary = (rel: string) =>
    (db.prepare('SELECT summary AS s FROM brain_cards WHERE path = ?').get(rel) as { s: string } | undefined)?.s;
  const make = (over: Partial<CardIndexOpts> = {}) =>
    new CardIndex({ db, log, roots: () => roots, denied: () => false, ...over });
  /** Names these as the watcher does, and gives what reading them asked of the disk on this thread. */
  const named = async (...rels: string[]) => {
    for (const rel of rels) inner().touch('game', rel);
    disk.asked = [];
    await inner().flushNamed();
    return disk.asked;
  };

  beforeEach(() => {
    game = path.join(root, 'game');
    write('game/docs/a.md', '# A\n\nnumbat');
    write('game/docs/b.md', '# B\n\nnumbat');
    write('game/old/c.md', '# C\n\nnumbat');
    roots = [{ scope: 'game', name: 'Game', projectId: null, dir: game }];
    index = make();
    index.scan();
  });
  afterEach(() => index.close());

  it('asks nothing of the disk on this thread for notes that changed, came or went', async () => {
    write('game/docs/a.md', '# A\n\nwombat now');
    rmSync(path.join(game, 'docs', 'b.md'));
    renameSync(path.join(game, 'old'), path.join(game, 'moved'));
    write('game/moved/deep/d.md', '# D\n\nSee [[a]].');
    expect(await named('docs/a.md', 'docs/b.md', 'old', 'moved', 'docs/never.md')).toEqual([]);
    expect(paths()).toEqual(['docs/a.md', 'moved/c.md', 'moved/deep/d.md']);
    expect(summary('docs/a.md')).toBe('wombat now');
    expect(db.prepare('SELECT target_id FROM brain_card_edges').all()).toEqual([{ target_id: 'game/docs/a' }]);
  });

  it.runIf(process.platform === 'win32')('takes over a new name that differs only in its capitals', async () => {
    renameSync(path.join(game, 'docs', 'a.md'), path.join(game, 'docs', 'A.md'));
    renameSync(path.join(game, 'old'), path.join(game, 'Old'));
    // The watcher names what it was called and what it is called now, and both open it.
    await named('docs/a.md', 'docs/A.md', 'old', 'Old');
    expect(paths()).toEqual(['docs/A.md', 'docs/b.md', 'Old/c.md']);
    renameSync(path.join(game, 'docs', 'b.md'), path.join(game, 'docs', 'B.md'));
    write('game/docs/B.md', '# B\n\nwith a new text');
    for (const rel of ['docs/b.md', 'docs/B.md']) inner().touch('game', rel);
    await index.current();
    expect(paths()).toEqual(['docs/A.md', 'docs/B.md', 'Old/c.md']);
    expect(summary('docs/B.md')).toBe('with a new text');
  });

  it('reads later what it could not write down when somebody asked for the cards', async () => {
    write('game/docs/a.md', '# A\n\nwombat now');
    inner().touch('game', 'docs/a.md');
    const { exec } = db;
    const locked = vi.spyOn(db, 'exec').mockImplementation((sql) => {
      if (sql === 'BEGIN IMMEDIATE') throw new Error('database is locked');
      exec.call(db, sql);
    });
    const soon = vi.spyOn(index as unknown as { readSoon(): void }, 'readSoon').mockReturnValue();
    await index.current();
    expect(locked).toHaveBeenCalled();
    expect([...inner().whole]).toEqual(['game']);
    expect(soon).toHaveBeenCalled();
    expect(summary('docs/a.md')).toBe('numbat');
    locked.mockRestore();
    soon.mockRestore();
    await index.scanSlowly(['game']);
    expect(summary('docs/a.md')).toBe('wombat now');
  });

  it('reads a whole project without asking on this thread again for what it saw', async () => {
    for (let i = 0; i < 40; i++) write(`game/many/n${i}.md`, `# N${i}\n\nbilby`);
    write('game/docs/a.md', '# A\n\nwombat now');
    disk.asked = [];
    await index.scanSlowly(['game']);
    expect(disk.asked).toEqual([]);
    expect(paths()).toHaveLength(43);
    expect(summary('docs/a.md')).toBe('wombat now');
    // One that is named and changes after it was seen is looked at again.
    write('game/docs/a.md', '# A\n\nan older bilby');
    disk.afterRead = () => {
      write('game/docs/a.md', '# A\n\na newer and longer wombat');
      rmSync(path.join(game, 'docs', 'b.md'));
      index.scan(new Map([['game', new Set(['docs/a.md', 'docs/b.md'])]]));
    };
    const scan = index.scan.bind(index);
    const before: unknown[] = [];
    index.scan = (...a) => {
      before.push(summary('docs/a.md'));
      return scan(...a);
    };
    await index.scanSlowly(['game']);
    // Not for a moment the older one: the last of these is the scan at the end.
    expect(before.at(-1)).toBe('a newer and longer wombat');
    expect(summary('docs/a.md')).toBe('a newer and longer wombat');
    expect(paths()).toHaveLength(42);
    // Named meanwhile and not read by anybody yet: the scan at the end looks for itself.
    write('game/docs/a.md', '# A\n\nbilby');
    disk.afterRead = () => {
      rmSync(path.join(game, 'many'), { recursive: true });
      inner().walking.get('game')!.add('Many');
    };
    await index.scanSlowly(['game']);
    expect(paths()).toEqual(['docs/a.md', 'old/c.md']);
  });

  it('keeps a card the app made itself while its name was looked up in vain', async () => {
    const lookFor = inner().lookFor.bind(index);
    inner().lookFor = async (...a) => {
      const found = await lookFor(...a);
      write('game/docs/made.md', '# Made here');
      index.scan(new Map([['game', new Set(['docs/made.md'])]]));
      return found;
    };
    const dropped = vi.spyOn(db, 'prepare');
    await named('docs/made.md');
    expect(paths()).toContain('docs/made.md');
    expect(dropped.mock.calls.filter(([sql]) => sql.startsWith('DELETE FROM brain_cards'))).toEqual([]);
  });

  it('gives what a watcher named to whoever cannot wait, and nothing older comes after it', async () => {
    write('game/docs/new.md', '# New\n\nbilby');
    write('game/docs/a.md', '# A\n\nbilby');
    disk.afterRead = () => {
      rmSync(path.join(game, 'docs', 'new.md'));
      write('game/docs/a.md', '# A\n\na newer and longer wombat');
      index.flush();
      expect(paths()).toEqual(['docs/a.md', 'docs/b.md', 'old/c.md']);
      expect(summary('docs/a.md')).toBe('a newer and longer wombat');
    };
    await named('docs/new.md', 'docs/a.md');
    expect(disk.afterRead).toBeNull();
    expect(paths()).toEqual(['docs/a.md', 'docs/b.md', 'old/c.md']);
    expect(summary('docs/a.md')).toBe('a newer and longer wombat');
    // The same when only one of them was read some other way.
    write('game/docs/a.md', '# A\n\nnumbat');
    write('game/docs/b.md', '# B\n\nnumbat again');
    disk.afterRead = () => {
      write('game/docs/a.md', '# A\n\nsaved in the app');
      index.scan(new Map([['game', new Set(['docs/a.md'])]]));
    };
    await named('docs/a.md', 'docs/b.md');
    expect([summary('docs/a.md'), summary('docs/b.md')]).toEqual(['saved in the app', 'numbat again']);
  });

  it('keeps every note when the project folder goes while what was named is looked up', async () => {
    const lookFor = inner().lookFor.bind(index);
    inner().lookFor = async (...a) => {
      renameSync(game, `${game}-away`);
      return lookFor(...a);
    };
    await named('docs/a.md', 'old');
    renameSync(`${game}-away`, game);
    expect(paths()).toEqual(['docs/a.md', 'docs/b.md', 'old/c.md']);
    // To be read whole, after a rest.
    expect([...inner().whole]).toEqual(['game']);
    expect(inner().looking).toBeNull();
  });

  it('asks only about the project a note was named in, and makes the rules once for all of its notes', async () => {
    index.close();
    const [asked, made]: [string[], string[]] = [[], []];
    const all: CardRoot[] = [
      ...roots,
      { scope: 'other', name: 'Other', projectId: null, dir: path.join(root, 'other') },
    ];
    index = make({
      roots: (wanted, there) =>
        all.filter((r) => {
          if (wanted && !wanted(r.scope)) return false;
          if (!there) asked.push(r.scope);
          return r.scope === 'game';
        }),
      guard: () => {
        made.push('rules');
        const denied = (abs: string) => abs.endsWith('secret.md');
        return { denied, deniedLater: async (abs) => denied(abs) };
      },
      denied: () => {
        throw new Error('not asked for one file at a time');
      },
    });
    for (let i = 0; i < 10; i++) write(`game/docs/n${i}.md`, '# N');
    write('game/docs/secret.md', '# Secret');
    index.scan(new Map([['game', new Set(['docs'])]]));
    expect([asked, made]).toEqual([['game'], ['rules']]);
    expect(paths()).toHaveLength(13);
    for (let i = 0; i < 10; i++) write(`game/docs/n${i}.md`, '# N, and more');
    made.length = asked.length = 0;
    await named('docs');
    expect([asked, made]).toEqual([[], ['rules']]);
    expect(paths()).toHaveLength(13);
  });

  it('takes no text of a file the rules keep by the time it was read', async () => {
    index.close();
    let kept = false;
    index = make({ guard: () => ({ denied: () => kept, deniedLater: async () => kept }) });
    write('game/docs/a.md', '# A\n\nsomething else now');
    disk.afterRead = () => (kept = true);
    await named('docs/a.md');
    expect(disk.afterRead).toBeNull();
    // Nor does the text it had stay: models search it.
    expect(paths()).toEqual(['docs/b.md', 'old/c.md']);
  });

  it('gives up the notes a new read rule keeps, at once, and takes in what one lets go', async () => {
    index.close();
    let rules = ['Read(**/old/**)'];
    let scans = 0;
    index = make({ guard: () => readGuard(rules, null), onChange: () => (scans += 1) });
    // From before: a rule added while an older version ran left it in.
    expect(paths()).toContain('old/c.md');
    await index.scanSlowly();
    expect(paths()).toEqual(['docs/a.md', 'docs/b.md']);
    rules = ['Read(**/docs/a.md)'];
    scans = 0;
    const read = index.rulesChanged();
    expect(paths()).toEqual(['docs/b.md']);
    expect(scans).toBe(1);
    await read;
    expect(paths()).toEqual(['docs/b.md', 'old/c.md']);
    // The one that is named, whichever way it is looked at, on this thread or off it.
    await named('docs');
    index.scan(new Map([['game', new Set(['docs/a.md'])]]));
    expect(paths()).toEqual(['docs/b.md', 'old/c.md']);
    // No date but the note's own is ever shown.
    expect(db.prepare('SELECT MIN(mtime_ms) > 1e12 AS ok FROM brain_cards').get()).toEqual({ ok: 1 });
  });

  it('gives up the notes of a folder that was hidden, a few at a time, and has them back when it is shown', async () => {
    let hidden = 'none/';
    roots[0]!.include = (rel) => !rel.startsWith(hidden);
    for (let i = 0; i < 40; i++) write(`game/docs/more/n${i}.md`, '# N');
    index.scan();
    expect(paths()).toHaveLength(43);
    hidden = 'docs/';
    const read = index.rulesChanged();
    const left = [paths().length];
    while (left.at(-1)! > 1) {
      await new Promise((turn) => setImmediate(turn));
      left.push(paths().length);
    }
    // The window had its turns meanwhile.
    expect(new Set(left).size).toBeGreaterThan(2);
    await read;
    expect(paths()).toEqual(['old/c.md']);
    hidden = 'none/';
    await index.rulesChanged();
    expect(paths()).toHaveLength(43);
  });

  it('asks where every note really is once the rules changed', async () => {
    const real = path.join(root, 'elsewhere');
    renameSync(game, real);
    symlinkSync(real, game, 'junction');
    index.close();
    let rules: string[] = [];
    index = make({ guard: () => readGuard(rules, null) });
    index.scan();
    expect(paths()).toHaveLength(3);
    rules = [`Read(${rulePath(path.join(real, 'docs'))}/**)`];
    await index.rulesChanged();
    expect(paths()).toEqual(['old/c.md']);
  });

  it('is not woken by paths no setting would ever let in', () => {
    let say: (event: string, rel: string) => void = () => undefined;
    vi.spyOn(FolderWatch.prototype, 'look').mockImplementation(function (this: unknown) {
      say = (this as { o: { seen: typeof say } }).o.seen;
    });
    const within = (rel: string) => /^(knowledge|\d\d-[^/]*)\//i.test(rel);
    let hidden = 'knowledge/private/';
    roots[0]!.within = within;
    roots[0]!.include = (rel) => within(rel) && !rel.startsWith(hidden);
    index.watch();
    const dirty = (index as unknown as { dirty: Map<string, Set<string>> }).dirty;
    for (const rel of ['chats/2026-12-01 Talk (4)/notes.md', 'chats/New', 'memory/rules.md', 'Home.md'])
      for (const event of ['rename', 'change']) say(event, rel);
    expect(dirty.size).toBe(0);
    // A folder that is left out now may be let in later: its watch still tells of it.
    for (const rel of ['knowledge', 'Knowledge/x.md', 'knowledge/private/y.md', '10-Notes']) say('rename', rel);
    expect([...dirty.get('game')!]).toEqual(['knowledge', 'Knowledge/x.md', 'knowledge/private/y.md', '10-Notes']);
    // One that can't be a note of this root is not looked for on the disk either.
    hidden = 'knowledge/';
    disk.asked = [];
    index.scan(new Map([['game', new Set(['knowledge/x.md'])]]));
    expect(disk.asked).toEqual([]);
  });

  it('looks for the folders of all projects no more than once when somebody just did', () => {
    const id = { ino: 1n, born: 1n };
    const look = vi.spyOn(FolderWatch.prototype, 'look').mockReturnValue();
    roots.push({ scope: 'away', name: 'Away', projectId: null, dir: path.join(root, 'away') });
    index.close();
    index = make({
      watched: (there) => roots.map((r) => ({ ...r, missing: !(there ?? (() => true))(r.dir) })),
    });
    disk.asked = [];
    index.watch(
      new Map([
        [game, id],
        [path.join(root, 'away'), null],
      ]),
    );
    expect(look.mock.calls).toEqual([[true, id], [false]]);
    expect(disk.asked).toEqual([]);
  });
});

describe('asking the disk for many things', () => {
  it('has some on their way at once, and gives the answers in order', async () => {
    let [now, most] = [0, 0];
    const got = await eachSlowly(
      Array.from({ length: 50 }, (_, i) => i),
      async (n) => {
        most = Math.max(most, ++now);
        await new Promise((r) => setTimeout(r, n % 3));
        now -= 1;
        return n * 2;
      },
    );
    expect(got).toEqual(Array.from({ length: 50 }, (_, i) => i * 2));
    expect(most).toBe(8);
    expect(await eachSlowly([], async () => 1)).toEqual([]);
  });

  it('asks for nothing more once one failed', async () => {
    const asked: number[] = [];
    await expect(
      eachSlowly([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], async (n) => {
        asked.push(n);
        await new Promise((r) => setImmediate(r));
        if (n === 2) throw new Error('gone');
        await new Promise((r) => setTimeout(r, 5));
      }),
    ).rejects.toThrow('gone');
    await new Promise((r) => setTimeout(r, 30));
    expect(asked).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
});
