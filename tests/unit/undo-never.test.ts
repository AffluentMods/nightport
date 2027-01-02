import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type StoreOptions, UndoStore } from '../../electron/undo/store';
import { PROBLEMS, UndoProblem } from '../../electron/undo/types';

// Nightport's own data is never copied and never written by undo, wherever the project folder is and however a path
// to it is spelled. All of it on made-up files in the temp folder.

const WIN = process.platform === 'win32';
const UNDO_KEY = Buffer.alloc(32, 7);
const MARK = 'made-up-session';

let scratch: string;
let userData: string;
let accounts: string;
let undoDir: string;
let openStores: UndoStore[];

const put = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const linkTo = (to: string, at: string) => fs.symlinkSync(to, at, WIN ? 'junction' : 'dir');
const make = (options: Partial<StoreOptions> = {}, dir = undoDir) => {
  const s = new UndoStore(dir, { key: UNDO_KEY, never: [userData], ...options });
  openStores.push(s);
  return s;
};
const close = (s: UndoStore) => {
  s.close();
  openStores = openStores.filter((x) => x !== s);
};
/** Every way in that takes a folder says the same, and leaves nothing behind. */
const refused = (s: UndoStore, folder: string) => {
  for (const way of [
    () => s.baseline(folder),
    () => s.look(folder),
    () => s.turnStart(folder, '1'),
    () => s.beside(folder, '1'),
    () => s.ready(folder),
    () => s.turns(folder),
    () => s.notKept(folder),
  ]) {
    let said: unknown;
    try {
      way();
    } catch (e) {
      said = e;
    }
    expect(said, folder).toBeInstanceOf(UndoProblem);
    expect((said as UndoProblem).message).toBe(PROBLEMS.own);
  }
  expect(s.space().folders).toEqual([]);
};
const list = (s: UndoStore) => (s as unknown as { db: DatabaseSync }).db;
const copies = (s: UndoStore) => (list(s).prepare('SELECT count(*) n FROM blobs').get() as { n: number }).n;

beforeEach(() => {
  scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'np-never-')));
  openStores = [];
  userData = path.join(scratch, 'userData');
  accounts = path.join(userData, 'claude-accounts');
  undoDir = path.join(userData, 'undo');
  put(path.join(userData, 'switchboard.db'), 'fake-sqlite-bytes');
  put(path.join(accounts, 'session-profile.json'), MARK);
  put(path.join(accounts, 'work', 'deep', 'er', 'state.json'), MARK);
});
afterEach(() => {
  for (const s of openStores)
    try {
      s.close();
    } catch {
      // Already closed.
    }
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

// From the security review of 2.0 (F3), as it was written there.
it('F3 [High]: UndoStore refuses to scan or copy files when project root is a "never" folder or inside one', () => {
  const store = make();
  let copiedInUserData = 0;
  let copiedInSubdir = 0;
  try {
    copiedInUserData = store.baseline(userData).files;
  } catch {
    copiedInUserData = 0;
  }
  try {
    copiedInSubdir = store.baseline(accounts).files;
  } catch {
    copiedInSubdir = 0;
  }
  expect.soft(copiedInUserData, 'UndoStore copied files directly inside a "never" folder').toBe(0);
  expect.soft(copiedInSubdir, 'UndoStore copied files inside a child of a "never" folder').toBe(0);
});

describe('a project that is the own data, or lies in it', () => {
  it('is refused in every way in, at any depth, and so is the store itself', () => {
    const s = make();
    for (const f of [
      userData,
      accounts,
      path.join(accounts, 'work', 'deep', 'er'),
      undoDir,
      path.join(undoDir, 'packs'),
    ])
      refused(s, f);
    expect(copies(s)).toBe(0);
  });

  it('is refused by a link to it, and by a link to something in it', () => {
    linkTo(userData, path.join(scratch, 'way-in'));
    linkTo(path.join(accounts, 'work'), path.join(scratch, 'way-deep'));
    const s = make();
    for (const f of ['way-in', 'way-in/claude-accounts', 'way-deep', 'way-deep/deep'])
      refused(s, path.join(scratch, f));
  });

  it('is refused when the folder that is named is a link, by where it leads', () => {
    const moved = path.join(scratch, 'moved-off');
    fs.renameSync(accounts, moved);
    linkTo(moved, accounts);
    const s = make({ never: [userData, accounts] });
    refused(s, moved);
    refused(s, path.join(moved, 'work'));
  });

  it('is refused when it was made, or became a link, after the store opened', () => {
    const late = path.join(userData, 'codex-accounts');
    const elsewhere = path.join(scratch, 'elsewhere');
    const s = make({ never: [late] }, path.join(scratch, 'store'));
    put(path.join(elsewhere, 'auth.txt'), MARK);
    linkTo(elsewhere, late);
    refused(s, elsewhere);
  });

  it.runIf(WIN)('is refused in any other spelling Windows takes', () => {
    const s = make();
    const script = '(New-Object -ComObject Scripting.FileSystemObject).GetFolder($env:NP_DIR).ShortPath';
    const short = execFileSync('powershell', ['-NoProfile', '-Command', script], {
      encoding: 'utf8',
      env: { ...process.env, NP_DIR: accounts },
    }).trim();
    expect(short).toContain('~');
    const spelled = [
      userData.toUpperCase(),
      accounts.replace('claude-accounts', 'CLAUDE-Accounts'),
      `${userData}.`,
      `${userData}. .`,
      `${userData} `,
      `${userData}.\\claude-accounts.`,
      `${userData}\\`,
      `${userData}\\claude-accounts\\..\\claude-accounts`,
      userData.replaceAll('\\', '/'),
      `\\\\?\\${userData}`,
      `\\\\.\\${userData}`,
      short,
    ];
    for (const f of spelled) refused(s, f);
  });

  it.runIf(WIN)('is refused over a network path to this PC', (ctx) => {
    const share = `\\\\localhost\\${userData[0]}$${userData.slice(2)}`;
    if (!fs.existsSync(share)) ctx.skip();
    const s = make();
    refused(s, share);
    refused(s, `${share}\\claude-accounts\\work`);
  });

  it('a folder in it that is none of its data has copies, and what is beside that has none', () => {
    const project = path.join(userData, 'worktrees', 'garden');
    put(path.join(project, 'a.txt'), 'a');
    const s = make({ except: [path.join(userData, 'worktrees')] });
    expect(s.baseline(project).files).toBe(1);
    expect(() => s.baseline(accounts)).toThrow(PROBLEMS.own);
  });

  it('copies of it from before go, and nothing of it is written back', () => {
    const before = make({ never: [] }, path.join(scratch, 'store'));
    expect(before.baseline(userData).files).toBe(3);
    const { turn } = before.turnStart(userData, '1');
    fs.writeFileSync(path.join(userData, 'switchboard.db'), 'newer');
    expect(before.turnEnd(turn)).toHaveLength(1);
    close(before);
    const s = make({}, path.join(scratch, 'store'));
    expect(() => s.undo(turn)).toThrow();
    expect(fs.readFileSync(path.join(userData, 'switchboard.db'), 'utf8')).toBe('newer');
    expect(() => s.turns(userData)).toThrow(PROBLEMS.own);
    expect(s.space().folders).toEqual([]);
    expect(copies(s)).toBe(0);
  });
});

describe('a project with the own data in it', () => {
  const project = () => scratch;
  const config = () => path.join(accounts, 'session-profile.json');

  it('has copies of the rest, names what it leaves out, and a change there is on no list', () => {
    put(path.join(scratch, 'a.txt'), 'a');
    const s = make();
    expect(s.baseline(project()).files).toBe(1);
    expect(s.notKept(project())).toEqual([{ file: userData, why: 'secret' }]);
    const { turn } = s.turnStart(project(), '1');
    fs.writeFileSync(config(), 'changed');
    fs.writeFileSync(path.join(scratch, 'a.txt'), 'b');
    fs.rmSync(path.join(accounts, 'work'), { recursive: true });
    expect(s.turnEnd(turn).map((c) => c.file)).toEqual([path.join(scratch, 'a.txt')]);
    expect(copies(s)).toBe(2);
  });

  it('a step that names a file there gets no copy, in any spelling or through a link, and undo leaves it', () => {
    const s = make();
    linkTo(accounts, path.join(scratch, 'way'));
    s.baseline(project());
    const { turn } = s.turnStart(project(), '1');
    const made = path.join(accounts, 'new.json');
    const ways = [
      config(),
      path.join(scratch, 'way', 'session-profile.json'),
      made,
      path.join(scratch, 'way', 'b.json'),
    ];
    if (WIN)
      ways.push(
        config().toUpperCase(),
        `${config()}.`,
        `${config()}::$DATA`,
        `${userData}.\\claude-accounts.\\session-profile.json`,
      );
    for (const f of ways) {
      const { notKept } = s.beforeStep(turn, [f]);
      expect(
        notKept.map((n) => n.why),
        f,
      ).toContain('secret');
      // Node asks Windows for the very name, so some of these spellings are written to by the plain one.
      fs.writeFileSync(f === made || f.endsWith('b.json') ? f : config(), `by the tool ${f}`);
      s.afterStep(turn, [f]);
    }
    expect(s.turnEnd(turn)).toEqual([]);
    expect(copies(s)).toBe(0);
    const now = fs.readFileSync(config(), 'utf8');
    s.undo(turn, ways);
    expect(fs.readFileSync(config(), 'utf8')).toBe(now);
    expect(fs.existsSync(made)).toBe(true);
  });

  it('no copy is promised for it, nor all of a folder that holds it', () => {
    put(path.join(scratch, 'app', 'a.txt'), 'a');
    fs.renameSync(userData, path.join(scratch, 'app', 'userData'));
    const own = path.join(scratch, 'app', 'userData');
    const s = make({ never: [own] }, path.join(scratch, 'store'));
    s.baseline(project());
    const has = (f: string) => s.kept([f])[0]!.has;
    expect(has(path.join(scratch, 'app', 'a.txt'))).toBe('all');
    expect(has(path.join(scratch, 'app'))).toBe('some');
    for (const f of [own, path.join(own, 'switchboard.db'), path.join(own, 'not-there.txt')])
      expect(has(f)).toBe('none');
  });

  it('copies of it from before go at the next look, and no undo brings them back', () => {
    put(path.join(scratch, 'a.txt'), 'a');
    const before = make({ never: [] }, path.join(scratch, 'store'));
    expect(before.baseline(project()).files).toBe(4);
    const { turn } = before.turnStart(project(), '1');
    fs.writeFileSync(config(), 'changed');
    fs.writeFileSync(path.join(scratch, 'a.txt'), 'b');
    before.turnEnd(turn);
    close(before);

    const s = make({}, path.join(scratch, 'store'));
    // Before any look: the plan already leaves it alone.
    expect(s.plan(turn).find((f) => f.file === config())).toMatchObject({ what: 'cannot', why: 'secret' });
    const u = s.undo(turn, [config()]);
    expect(u.files.filter((f) => f.done).map((f) => f.file)).toEqual([path.join(scratch, 'a.txt')]);
    expect(fs.readFileSync(config(), 'utf8')).toBe('changed');
    expect(s.changes(turn).map((c) => c.file)).toEqual([path.join(scratch, 'a.txt')]);
    s.tidy();
    expect(s.look(project()).files).toBe(1);
    expect(copies(s)).toBe(2);
  });

  it('a folder that came to lead there after the turn is not written through', () => {
    const s = make();
    put(path.join(scratch, 'sub', 'session-profile.json'), 'mine');
    s.baseline(project());
    const { turn } = s.turnStart(project(), '1');
    fs.writeFileSync(path.join(scratch, 'sub', 'session-profile.json'), 'mine, changed');
    s.turnEnd(turn);
    fs.rmSync(path.join(scratch, 'sub'), { recursive: true });
    linkTo(accounts, path.join(scratch, 'sub'));
    s.undo(turn, [path.join(scratch, 'sub', 'session-profile.json')]);
    expect(fs.readFileSync(config(), 'utf8')).toBe(MARK);
  });

  it('a folder of the project that an AI made a link to it comes back, and what is behind the link stays', () => {
    const mine = path.join(scratch, 'sub', 'session-profile.json');
    put(mine, 'mine');
    const s = make();
    s.baseline(project());
    const { turn } = s.turnStart(project(), '1');
    fs.rmSync(path.join(scratch, 'sub'), { recursive: true });
    linkTo(accounts, path.join(scratch, 'sub'));
    s.turnEnd(turn);
    s.undo(turn, [path.join(scratch, 'sub')]);
    expect(fs.readFileSync(mine, 'utf8')).toBe('mine');
    expect(fs.readFileSync(config(), 'utf8')).toBe(MARK);
  });
});
