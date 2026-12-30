// The made-up games and the parity ledger that the work on Roblox projects leans on
// (tests/qa/roblox). That folder is not part of the public source, so there these tests are skipped.
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeAll, describe, expect, it } from 'vitest';
import { openDatabase } from '../../electron/store/db';

const DIR = path.resolve(__dirname, '..', 'qa', 'roblox');
const HERE = existsSync(path.join(DIR, 'existing-game.ts'));

interface Change {
  file: string;
  seeded: string;
  now: string;
}
interface Game {
  repoDir: string;
  gameId: string;
  worktreeHash: string;
  head: string;
  checkpoint: { id: string; ref: string; commit: string };
  edited: { agent: Change; owner: Change };
  uncommitted: { staged: string; changed: string; added: string; ignored: string };
}
interface Fixtures {
  MARKER: string;
  NEVER_IMPORTED: string;
  makeExistingGame(root: string, o?: { pinned?: boolean }): Game;
  makeOddGame(root: string): { repoDir: string; gameId: string; head: string };
  makeSourceData(root: string, game: Game, odd?: { repoDir: string }): { userData: string; dbFile: string };
  fillNightport(db: DatabaseSync): void;
  fingerprint(dir: string): { files: Record<string, string>; refs: string; index: string };
  folderHash(dir: string): string;
}
interface Ledger {
  check(parts?: string[]): { none: string[]; several: string[]; idle: string[] };
  partsToCover(): string[];
  page(): string;
}
interface Lines {
  STATES: string[];
  LEDGER: { id: string; state: string; note: string; to: string; proof?: string }[];
}

const load = <T>(name: string): Promise<T> => import(/* @vite-ignore */ path.join(DIR, name)) as Promise<T>;
const temp = () => mkdtempSync(path.join(tmpdir(), 'roblox-fixture-'));
const git = (dir: string, ...args: string[]) =>
  execFileSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true }).trim();
const lf = (s: string) => s.replace(/\r\n/g, '\n');

describe.skipIf(!HERE)('a game made by the Roblox source app', () => {
  let f: Fixtures;
  let game: Game;
  beforeAll(async () => {
    f = await load<Fixtures>('existing-game.ts');
    game = f.makeExistingGame(temp());
  });
  const read = (rel: string) => readFileSync(path.join(game.repoDir, rel), 'utf8');

  it('has a marker with its id, tied to the folder it is in, and Rojo knows the marker', () => {
    const marker = JSON.parse(read(f.MARKER));
    expect(marker.attributes.GameId).toBe(game.gameId);
    expect(marker.attributes.WorktreeHash).toBe(f.folderHash(game.repoDir));
    expect(JSON.parse(read('default.project.json')).tree.ReplicatedStorage.NightportMarker.$path).toBe(f.MARKER);
  });

  it('has a card the team changed and a card the owner changed, both unlike what was seeded', () => {
    for (const c of [game.edited.agent, game.edited.owner]) {
      expect(read(c.file)).toBe(c.now);
      expect(c.now).not.toBe(c.seeded);
      expect(git(game.repoDir, 'status', '--porcelain', '--', c.file)).toBe('');
    }
    expect(game.edited.agent.file).toMatch(/^knowledge\/agent\//);
    expect(game.edited.owner.file).toMatch(/^knowledge\/human\//);
  });

  it('has a save point no branch knows, holding work that is not committed', () => {
    const { ref, commit } = game.checkpoint;
    expect(git(game.repoDir, 'rev-parse', ref)).toBe(commit);
    expect(git(game.repoDir, 'branch', '--all', '--contains', commit)).toBe('');
    expect(git(game.repoDir, 'show', `${commit}:src/shared/Config.luau`)).toContain('LampReach = 32');
    expect(git(game.repoDir, 'show', 'HEAD:src/shared/Config.luau')).toContain('LampReach = 24');
    expect(git(game.repoDir, 'rev-parse', 'HEAD')).toBe(game.head);
  });

  it('has a staged, a changed, a new and an ignored file', () => {
    const u = game.uncommitted;
    const status = execFileSync('git', ['status', '--porcelain', '--ignored', '-uall'], { cwd: game.repoDir });
    expect(String(status).trimEnd().split('\n').sort()).toEqual(
      [`M  ${u.staged}`, ` M ${u.changed}`, `?? ${u.added}`, `!! ${u.ignored}`].sort(),
    );
  });

  it('comes out the same every time when it is pinned', () => {
    const [a, b] = [f.makeExistingGame(temp(), { pinned: true }), f.makeExistingGame(temp(), { pinned: true })];
    expect(f.fingerprint(a.repoDir)).toEqual(f.fingerprint(b.repoDir));
    // The same commits on every PC. A change to the made-up game changes these two.
    expect([a.head, a.checkpoint.commit]).toEqual([PINNED.head, PINNED.checkpoint]);
  });

  it('is never made over a folder that is there', () => {
    const root = temp();
    f.makeExistingGame(root);
    expect(() => f.makeExistingGame(root)).toThrow(/Already there/);
  });

  it('shows any change to a file, a ref or the index in its fingerprint', () => {
    const g = f.makeExistingGame(temp());
    const before = f.fingerprint(g.repoDir);
    expect(f.fingerprint(g.repoDir)).toEqual(before);
    git(g.repoDir, 'update-ref', '-d', g.checkpoint.ref);
    expect(f.fingerprint(g.repoDir).refs).not.toBe(before.refs);
    git(g.repoDir, 'add', g.uncommitted.added);
    expect(f.fingerprint(g.repoDir).index).not.toBe(before.index);
    const file = path.join(g.repoDir, g.edited.owner.file);
    writeFileSync(file, readFileSync(file, 'utf8').replace(/\n/g, '\r\n'));
    expect(f.fingerprint(g.repoDir).files[g.edited.owner.file]).not.toBe(before.files[g.edited.owner.file]);
  });

  it('has an odd sister: Windows line ends in the marker and two places', () => {
    const odd = f.makeOddGame(temp());
    const text = readFileSync(path.join(odd.repoDir, f.MARKER), 'utf8');
    expect(text).toContain('\r\n');
    expect(JSON.parse(text).attributes.GameId).toBe(odd.gameId);
    // Git left the line ends alone too.
    expect(execFileSync('git', ['show', `HEAD:${f.MARKER}`], { cwd: odd.repoDir, encoding: 'utf8' })).toBe(text);
    const project = JSON.parse(readFileSync(path.join(odd.repoDir, 'default.project.json'), 'utf8'));
    expect(project.servePlaceIds).toHaveLength(2);
  });

  describe("and the source app's database", () => {
    const made = () => {
      const root = temp();
      const g = f.makeExistingGame(root);
      const odd = f.makeOddGame(root);
      return { g, odd, ...f.makeSourceData(root, g, odd) };
    };
    const rows = (db: DatabaseSync, sql: string) => db.prepare(sql).all() as Record<string, unknown>[];

    it('is whole, and its records point at the games', () => {
      const { g, odd, dbFile } = made();
      const db = new DatabaseSync(dbFile, { readOnly: true });
      expect(rows(db, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
      expect(rows(db, 'PRAGMA foreign_key_check')).toEqual([]);
      const games = JSON.parse(String(rows(db, "SELECT value FROM settings WHERE key = 'roblox.games'")[0]!.value));
      expect(games.map((x: { id: string }) => x.id)).toEqual([g.gameId, odd.gameId]);
      const points = rows(db, 'SELECT commit_sha FROM game_checkpoints ORDER BY created_at DESC');
      expect(points[0]!.commit_sha).toBe(g.checkpoint.commit);
      expect(() => git(g.repoDir, 'cat-file', '-e', String(points[1]!.commit_sha))).toThrow();
      // Search works as it does in the real one: its index is filled by the real triggers.
      expect(rows(db, "SELECT rowid FROM messages_fts WHERE messages_fts MATCH 'studs'")).toEqual([{ rowid: 2 }]);
      expect(rows(db, "SELECT value FROM settings WHERE key = 'crew.goAheadSecret'")[0]!.value).toBe(
        JSON.stringify(f.NEVER_IMPORTED),
      );
      db.close();
    });

    it('has the numbers of rows that Nightport has too, for other things', () => {
      const { dbFile } = made();
      const theirs = new DatabaseSync(dbFile, { readOnly: true });
      const ours = openDatabase(':memory:');
      f.fillNightport(ours);
      for (const [table, name] of [
        ['projects', 'name'],
        ['project_folders', 'name'],
        ['chats', 'title'],
        ['messages', 'text'],
      ]) {
        const sql = `SELECT id, ${name} AS n FROM ${table} ORDER BY id`;
        const mine = new Map(rows(ours, sql).map((r) => [r.id, r.n]));
        const both = rows(theirs, sql).filter((r) => mine.has(r.id));
        expect(both.length, table).toBeGreaterThan(0);
        for (const r of both) expect(r.n, table).not.toBe(mine.get(r.id));
      }
      theirs.close();
      ours.close();
    });

    // Why an import reads a copy: Nightport refuses this database, but not without leaving something beside it.
    it('is refused by Nightport, which leaves a backups folder beside it', () => {
      const { dbFile, userData } = made();
      const all = () => {
        const db = new DatabaseSync(dbFile, { readOnly: true });
        const got = [rows(db, 'SELECT * FROM schema_migrations'), rows(db, 'SELECT * FROM chats ORDER BY id')];
        db.close();
        return got;
      };
      const before = all();
      expect(() => openDatabase(dbFile)).toThrow(/030_orchestrator_budgets\.sql was edited/);
      expect(all()).toEqual(before);
      expect(readdirSync(userData)).toContain('backups');
    });
  });
});

describe.skipIf(!HERE)('the Roblox parity ledger', () => {
  let ledger: Ledger;
  let lines: Lines;
  beforeAll(async () => {
    ledger = await load<Ledger>('ledger.mjs');
    lines = await load<Lines>('ledger-lines.mjs');
  });

  it('has one line for every part only the source has, and no pattern that fits nothing', () => {
    expect(ledger.partsToCover().length).toBeGreaterThan(600);
    expect(ledger.check()).toMatchObject({ none: [], several: [], idle: [] });
  });

  it('notices a part nobody wrote about', () => {
    expect(ledger.check([...ledger.partsToCover(), 'ipc:roblox:somethingNew']).none).toEqual([
      'ipc:roblox:somethingNew',
    ]);
  });

  it('gives a reason for what is left out, a place for the rest, and tests that exist for what is tested', () => {
    const root = path.resolve(__dirname, '..', '..');
    for (const l of lines.LEDGER) {
      expect(lines.STATES, l.id).toContain(l.state);
      if (l.state === 'excluded') expect(l.note, l.id).not.toBe('');
      else expect(l.to, l.id).not.toBe('');
      if (l.state === 'tested') expect(l.proof, l.id).toBeTruthy();
      for (const t of l.proof?.match(/[\w-]+\.(test|spec)\.ts/g) ?? [])
        expect(existsSync(path.join(root, 'tests', t.includes('.spec.') ? 'e2e' : 'unit', t)), `${l.id}: ${t}`).toBe(
          true,
        );
    }
  });

  it('is written out as it stands', () => {
    expect(lf(readFileSync(path.join(DIR, 'LEDGER.md'), 'utf8'))).toBe(ledger.page());
  });
});

const PINNED = {
  head: 'cc88a10f8c8827d25deca08290a90c80adb554c9',
  checkpoint: 'e91297d0d5cb4266e752721f6b68f1ed74d32c5a',
};
