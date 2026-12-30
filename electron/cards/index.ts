// The Brain's card index: brain_cards, brain_card_edges and brain_cards_fts kept in step with the
// Markdown files on disk. The files are the only source of truth: this index is derived from them
// and can be thrown away and rebuilt at any time (rebuild()). It covers the vault's shared notes
// (scope "playbooks") and every registered project's own Markdown (one scope per project).
// Nothing under a dot folder, a dependency or build folder, a link, or a path the read rules deny
// is ever read. Text is redacted before it is stored, like every message. No Electron imports.
import { type Stats, existsSync, lstatSync, readFileSync } from 'node:fs';
import { lstat, readFile, stat } from 'node:fs/promises';
import type { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { type Listed, eachSlowly, isMissing, listDir, listDirSlowly } from '../list-dir';
import type { Logger } from '../log';
import type { ReadGuard } from '../providers/read-guard';
import { redactText } from '../store/redact';
import { inTransaction } from '../store/transaction';
import { isMarkdownRel } from '../vault/layout';
import { folderOf, resolveRelativePath } from '../vault/links';
import { type FolderId, FolderWatch } from '../watch-folder';
import type { Watch } from '../watches';
import { PLAYBOOKS, hashOf, isCardLinkTarget, parseCard } from './model';

/** Derived card index version: bump whenever card metadata or link extraction changes. */
export const CARD_META_VERSION = 3;

const META_TABLE_SQL = `CREATE TABLE IF NOT EXISTS brain_card_meta (
  card_id      TEXT PRIMARY KEY COLLATE NOCASE,
  description  TEXT NOT NULL DEFAULT '',
  when_to_use  TEXT NOT NULL DEFAULT '',
  evidence     TEXT NOT NULL DEFAULT '',
  meta_version INTEGER NOT NULL DEFAULT 0,
  own_id       TEXT NOT NULL DEFAULT ''
)`;

const MAX_FILES_PER_ROOT = 3000;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_DEPTH = 8;
const DEBOUNCE_MS = 500;
/** More changed paths than this at once (a branch switch, a big copy): the whole scope is read instead. */
const MAX_DIRTY = 200;
/**
 * How long a scope is left alone after it was read whole. When a build writes a lot at once Windows says
 * only that something changed, over and over, and each time the whole project has to be read.
 */
const WHOLE_REST_MS = 60_000;
/** How long the index works at a stretch before the window gets its turn. */
const SLICE_MS = 12;
/** How many notes are read before what they say is written: their texts are held until then. */
const TOGETHER = 16;
/** How long until a scope is tried again whose folder is missing and was there a moment ago. */
const AWAY_REST_MS = 10_000;
/** Folders that hold dependencies, builds and caches: never a place for notes. */
export const SKIP_DIRS: ReadonlySet<string> = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'target',
  'vendor',
  'bin',
  'obj',
  'coverage',
  '__pycache__',
  'venv',
  'Pods',
  'DerivedData',
  'Library',
  'Temp',
  'Intermediate',
  'Saved',
  'Binaries',
]);

export interface CardRoot {
  /** The scope's slug: a project's, or PLAYBOOKS. */
  scope: string;
  /** The name people see. */
  name: string;
  projectId: number | null;
  /** The folder on disk. */
  dir: string;
  /** Limits a root to some of its paths (the vault: its playbook folders). Relative, forward slashes. */
  include?(rel: string): boolean;
  /** Whether a path can ever be included, whatever the settings say later: any other is nothing to its watch. */
  within?(rel: string): boolean;
}

export interface CardIndexOpts {
  db: DatabaseSync;
  log: Logger;
  /**
   * The roots to index right now: the vault's playbooks, then one per project. With `wanted` only those scopes
   * (in lower case), and the disk is asked for no other folder. `there` says which folders exist when whoever
   * asks knows that already.
   */
  roots(wanted?: (scope: string) => boolean, there?: (dir: string) => boolean): CardRoot[];
  /** The roots to watch, when there are more: those whose folder is missing now too, in case it comes back. */
  watched?(there?: (dir: string) => boolean): (CardRoot & { missing?: boolean })[];
  /** Whether no model may read this file (the app's read rules). */
  denied(abs: string): boolean;
  /** Those rules as they are now, to be asked about many files: making them reads the settings. */
  guard?(): Pick<ReadGuard, 'denied' | 'deniedLater'>;
  /** What watches the folders: this thread when left out (watches.ts). */
  watch?: Watch;
  /** Called after a scan changed something. */
  onChange?(): void;
  /** Names its work to the freeze recorder (perf-monitor.ts); the answer ends it. */
  op?(name: string): () => void;
}

export interface ScanCount {
  added: number;
  changed: number;
  removed: number;
  total: number;
}

interface Row {
  rowid: number;
  id: string;
  path: string;
  mtime_ms: number;
  size: number;
  content_hash: string;
  meta_version: number;
}

/** What was seen at a note's place off this thread, and what the index had of it then. */
interface Look {
  row: Row | undefined;
  st: Stats;
  /** The read rules keep it. */
  denied?: boolean;
  /** Its text, when the index has another one. */
  raw?: string;
}

/** A scope's notes as a slow walk found them, and the paths read some other way while it went. */
interface Found {
  files: string[];
  meanwhile: ReadonlySet<string>;
  /** Those that were looked at after the walk. */
  seen?: ReadonlyMap<string, Look>;
}

const canRead = (st: Stats) => st.isFile() && st.size <= MAX_FILE_BYTES;
/** Whether a cached row was indexed with the current derived metadata and link schema. */
const isCurrentMeta = (row: Row | undefined): boolean => row !== undefined && row.meta_version === CARD_META_VERSION;
/** Whether the index has a note as it is on the disk, at the current derived metadata version. */
const isSame = (row: Row | undefined, st: Stats) =>
  isCurrentMeta(row) && row!.mtime_ms === Math.round(st.mtimeMs) && row!.size === st.size;
const WENT_AWAY = 'the folder went away while it was read';

/** Somebody waiting until these scopes were read. */
interface Waiter {
  scopes: readonly string[];
  done(): void;
}

const noExt = (rel: string) => rel.replace(/\.(md|markdown)$/i, '');
/** How many folders down from its root a folder is. */
const depthOf = (rel: string) => (rel ? rel.split('/').length : 0);
/** Whether a path is in a folder no walk goes into. */
const isSkipped = (rel: string) => rel.split('/').some((s) => s.startsWith('.') || SKIP_DIRS.has(s));
const isFolder = (dir: string): Promise<boolean> =>
  stat(dir).then(
    (st) => st.isDirectory(),
    () => false,
  );
/** What is at a path in a project's folder, asked off this thread: null when that is neither, or nothing. */
async function kindAt(dir: string, rel: string): Promise<'file' | 'folder' | null> {
  const ask = () =>
    lstat(path.join(dir, rel)).then(
      (st) => (st.isFile() ? 'file' : st.isDirectory() ? 'folder' : null),
      (e: unknown) => (isMissing(e) ? undefined : null),
    );
  const kind = await ask();
  if (kind !== undefined) return kind;
  // With the folder aside for a moment everything in it seems gone, and it may be back by now.
  if (!(await isFolder(dir))) throw new Error(WENT_AWAY);
  return (await ask()) ?? null;
}
/** The scope in a watch's key, which is the scope and the folder. */
const scopeIn = (key: string) => key.slice(0, key.indexOf('|')).toLowerCase();

export class CardIndex {
  /** By scope and folder. */
  private watchers = new Map<string, FolderWatch>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** What the watcher saw change, by scope: the paths it named. */
  private dirty = new Map<string, Set<string>>();
  /** The scopes to read whole: Windows said only that something changed there, or too much did. */
  private whole = new Set<string>();
  /** The scopes somebody waits for, to be read whole at once: each with a mark of when it was asked for. */
  private asked = new Map<string, symbol>();
  private waiting: Waiter[] = [];
  /** The slow walks under way, by scope, each with the paths read some other way since it began. */
  private walking = new Map<string, Set<string>>();
  /** The whole reads under way: one at a time. */
  private reading: Promise<void> | null = null;
  /** The one being read whole now, with the mark whoever asks for it meanwhile gets. */
  private underway: { scope: string; mark: symbol } | null = null;
  /** When each scope was last read whole. */
  private readAt = new Map<string, number>();
  /** Scopes not to be read whole before this time, whenever that was done last. */
  private notBefore = new Map<string, number>();
  /** The scopes whose folder their watch found missing. */
  private away = new Set<string>();
  /** When what belongs to projects that are gone could not be taken out of the index: that is still to be done. */
  private untidy: number | null = null;
  /** What was read ahead (readAhead) and no scan has counted yet. */
  private ahead = { added: 0, changed: 0 };
  /** Whether every link was pointed at its card since the start. */
  private linked = false;
  /** What the scan under way named and didn't find. */
  private lost: string[] = [];
  /** The rules the scan under way asks, made when it first needs them. */
  private guard: Pick<ReadGuard, 'denied' | 'deniedLater'> | null = null;
  /** What the watchers named and is being looked at off this thread (readNamed). */
  private looking: Map<string, Set<string>> | null = null;
  private named: Promise<void> = Promise.resolve();
  /** How many scans there were: one in between makes what was seen before it worth nothing. */
  private scans = 0;
  /** The scopes that have another folder than when their last reading began. */
  private replaced = new Set<string>();
  /**
   * What a scope takes since its root left something out (leaveOut), until it is next read whole. A reading that
   * began before goes by its old root, and must not bring back what left.
   */
  private leftOut = new Map<string, NonNullable<CardRoot['include']>>();
  /** Set while a scope read not long ago waits its turn to be read whole again. */
  private later: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(private o: CardIndexOpts) {}

  /** Whether a walk goes into this folder, or takes this file. A link is neither: it could lead out of the root. */
  private takes(root: CardRoot, rel: string, { name, kind }: Listed): boolean {
    if (name.startsWith('.') || name.endsWith('.tmp')) return false;
    if (kind === 'dir') return !SKIP_DIRS.has(name) && (!root.include || root.include(`${rel}/`));
    return kind === 'file' && isMarkdownRel(name) && (!root.include || root.include(rel));
  }

  private walk(root: CardRoot, dir: string, rel: string, depth: number, out: string[]): void {
    if (depth > MAX_DEPTH || out.length >= MAX_FILES_PER_ROOT) return;
    for (const e of listDir(dir, () => this.lost.push(dir))) {
      if (out.length >= MAX_FILES_PER_ROOT) return;
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (!this.takes(root, childRel, e)) continue;
      if (e.kind === 'dir') this.walk(root, path.join(dir, e.name), childRel, depth + 1, out);
      else out.push(childRel);
    }
  }

  /**
   * The same walk from one folder in it, each read off this thread: a project of thousands of them takes seconds.
   * `missing` gets those that weren't there when their turn came.
   */
  private async walkSlowly(root: CardRoot, rel: string, out: string[], missing: string[]): Promise<void> {
    if (depthOf(rel) > MAX_DEPTH || out.length >= MAX_FILES_PER_ROOT || this.closed) return;
    for (const e of await listDirSlowly(path.join(root.dir, rel), () => missing.push(rel))) {
      if (out.length >= MAX_FILES_PER_ROOT) return;
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (!this.takes(root, childRel, e)) continue;
      if (e.kind === 'dir') await this.walkSlowly(root, childRel, out, missing);
      else out.push(childRel);
    }
  }

  /**
   * The id for this card: its own `id` property, else scope/path. When two files claim one id, the
   * one that sorts first (scope, then path) keeps it and the other goes by its path, so the answer
   * is the same however the files were found (a rebuild gives the same ids).
   */
  private idFor(scope: string, rel: string, ownId: string | null): string {
    const byPath = `${scope}/${noExt(rel)}`;
    if (!ownId) return byPath;
    const db = this.o.db;
    const taken = db.prepare('SELECT rowid, id, scope, path FROM brain_cards WHERE id = ?').get(ownId) as
      | { rowid: number; id: string; scope: string; path: string }
      | undefined;
    if (!taken) return ownId;
    const key = (s: string, p: string) => `${s.toLowerCase()}|${p.toLowerCase()}`;
    if (key(taken.scope, taken.path) === key(scope, rel)) return ownId;
    if (key(scope, rel) > key(taken.scope, taken.path)) return byPath;
    // This file sorts first: it takes the id, and the other one goes by its path.
    const other = `${taken.scope}/${noExt(taken.path)}`;
    db.prepare('UPDATE brain_cards SET id = ? WHERE rowid = ?').run(other, taken.rowid);
    db.prepare('UPDATE OR REPLACE brain_card_edges SET source_id = ? WHERE source_id = ?').run(other, taken.id);
    if (this.hasMetaTable())
      db.prepare('UPDATE OR REPLACE brain_card_meta SET card_id = ? WHERE card_id = ?').run(other, taken.id);
    return ownId;
  }

  private hasMetaTable(): boolean {
    return Boolean(
      this.o.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'brain_card_meta'").get(),
    );
  }

  private hasMeta(column: 'meta_version' | 'own_id'): boolean {
    if (!this.hasMetaTable()) return false;
    const cols = this.o.db.prepare('PRAGMA table_info(brain_card_meta)').all() as { name: string }[];
    return cols.some((c) => c.name === column);
  }

  private hasMetaVersion(): boolean {
    return this.hasMeta('meta_version');
  }

  private ensureMetaTable(): void {
    if (!this.hasMetaTable()) {
      this.o.db.exec(META_TABLE_SQL);
      return;
    }
    if (!this.hasMetaVersion())
      this.o.db.exec('ALTER TABLE brain_card_meta ADD COLUMN meta_version INTEGER NOT NULL DEFAULT 0');
    if (!this.hasMeta('own_id'))
      this.o.db.exec("ALTER TABLE brain_card_meta ADD COLUMN own_id TEXT NOT NULL DEFAULT ''");
  }

  private scopeRows(scope: string): Row[] {
    if (this.hasMetaVersion()) {
      return this.o.db
        .prepare(
          `SELECT c.rowid, c.id, c.path, c.mtime_ms, c.size, c.content_hash,
                  COALESCE(m.meta_version, 0) AS meta_version
           FROM brain_cards c
           LEFT JOIN brain_card_meta m ON m.card_id = c.id
           WHERE c.scope = ?`,
        )
        .all(scope) as unknown as Row[];
    }
    return this.o.db
      .prepare(
        'SELECT rowid, id, path, mtime_ms, size, content_hash, 0 AS meta_version FROM brain_cards WHERE scope = ?',
      )
      .all(scope) as unknown as Row[];
  }

  private rowAt(scope: string, rel: string): Row | undefined {
    if (this.hasMetaVersion()) {
      return this.o.db
        .prepare(
          `SELECT c.rowid, c.id, c.path, c.mtime_ms, c.size, c.content_hash,
                  COALESCE(m.meta_version, 0) AS meta_version
           FROM brain_cards c
           LEFT JOIN brain_card_meta m ON m.card_id = c.id
           WHERE c.scope = ? AND c.path = ?`,
        )
        .get(scope, rel) as Row | undefined;
    }
    return this.o.db
      .prepare(
        'SELECT rowid, id, path, mtime_ms, size, content_hash, 0 AS meta_version FROM brain_cards WHERE scope = ? AND path = ?',
      )
      .get(scope, rel) as Row | undefined;
  }

  /**
   * My read rules changed, or the folders hidden from models. What they keep by its name leaves the index first;
   * then every note is read and asked about again, behind the window: one of them may lie behind a link, and what
   * is let in now has to come in.
   */
  async rulesChanged(): Promise<void> {
    if (this.closed) return;
    const db = this.o.db;
    const rules = this.rules();
    const roots = new Map(this.o.roots(undefined, () => true).map((r) => [r.scope.toLowerCase(), r]));
    const rows = db.prepare('SELECT rowid, id, scope, path FROM brain_cards').all() as {
      rowid: number;
      id: string;
      scope: string;
      path: string;
    }[];
    const kept = rows.filter((r) => {
      const root = roots.get(r.scope.toLowerCase());
      if (!root) return false;
      if (root.include && !root.include(r.path)) return true;
      return rules.denied(path.join(root.dir, ...r.path.split('/')), { real: true });
    });
    // What is being looked at just now was asked by the rules as they were.
    this.scans += 1;
    this.guard = null;
    const noEdges = db.prepare('DELETE FROM brain_card_edges WHERE source_id = ?');
    const noMeta = this.hasMetaTable() ? db.prepare('DELETE FROM brain_card_meta WHERE card_id = ?') : null;
    const noCard = db.prepare('DELETE FROM brain_cards WHERE rowid = ? AND id = ?');
    // A few at a time, here and below: the search index is written anew for each.
    for (let i = 0; i < kept.length && !this.closed; i += TOGETHER) {
      if (i) await new Promise<void>((turn) => setImmediate(turn));
      inTransaction(db, () => {
        for (const r of kept.slice(i, i + TOGETHER)) {
          noEdges.run(r.id);
          noMeta?.run(r.id);
          noCard.run(r.rowid, r.id);
        }
      });
    }
    if (this.closed) return;
    if (kept.length) {
      inTransaction(db, () => this.resolveLinks());
      this.o.onChange?.();
    }
    // With another size each counts as changed. After the reading under way, which asked the old rules.
    await this.alone(async () => {
      const all = (db.prepare('SELECT rowid FROM brain_cards').all() as { rowid: number }[]).map((r) => r.rowid);
      const mark = db.prepare('UPDATE brain_cards SET size = size + 1 WHERE rowid IN (SELECT value FROM json_each(?))');
      for (let i = 0; i < all.length && !this.closed; i += TOGETHER) {
        mark.run(JSON.stringify(all.slice(i, i + TOGETHER)));
        await new Promise<void>((turn) => setImmediate(turn));
      }
    });
    await this.scanSlowly();
  }

  private rules(): Pick<ReadGuard, 'denied' | 'deniedLater'> {
    const denied = (abs: string) => this.o.denied(abs);
    return this.o.guard?.() ?? { denied, deniedLater: async (abs) => denied(abs) };
  }

  /** Looks at a note's place off this thread; null when that can't be told, and it is asked for again later. */
  private async lookAt(
    root: CardRoot,
    rel: string,
    row: Row | undefined,
    rules: Pick<ReadGuard, 'denied' | 'deniedLater'>,
  ): Promise<Look | null> {
    const abs = path.join(root.dir, ...rel.split('/'));
    try {
      const st = await lstat(abs);
      if (!canRead(st)) return { row, st };
      // Its name costs no look at the disk; the rest was asked when it was read, or the rules changed (rulesChanged).
      if (isSame(row, st)) return rules.denied(abs, { real: true }) ? { row, st, denied: true } : { row, st };
      if (await rules.deniedLater(abs)) return { row, st, denied: true };
      const raw = await readFile(abs, 'utf8');
      // Once more: another file may have taken its place between the two.
      return (await rules.deniedLater(abs)) ? { row, st, denied: true } : { row, st, raw };
    } catch {
      return null;
    }
  }

  /** Brings one note in step. With what was seen of it just before (lookAt) the disk isn't asked again. */
  private indexFile(
    root: CardRoot,
    rel: string,
    existing: Row | undefined,
    look?: Look,
  ): 'added' | 'changed' | 'denied' | null {
    const abs = path.join(root.dir, ...rel.split('/'));
    const st = look?.st ?? lstatSync(abs);
    if (!canRead(st)) return null;
    // Renamed only in its capitals: where those count, the old name opens nothing any more.
    if (existing && existing.path !== rel) {
      this.o.db.prepare('UPDATE OR IGNORE brain_cards SET path = ? WHERE rowid = ?').run(rel, existing.rowid);
      // Windows names the old one and the new one, and finds the note under both: the last one named is right.
      existing.path = rel;
    }
    const mtime = Math.round(st.mtimeMs);
    const same = isSame(existing, st);
    // Whoever looked at it off this thread asked the rules too (lookAt).
    const asked = look && (look.denied || look.raw !== undefined || same);
    if (asked ? look.denied : (this.guard ??= this.rules()).denied(abs, { real: same })) return 'denied';
    if (same) return null;
    const raw = look?.raw ?? readFileSync(abs, 'utf8');
    const hash = hashOf(raw);
    const db = this.o.db;
    if (existing && isCurrentMeta(existing) && existing.content_hash === hash) {
      db.prepare('UPDATE brain_cards SET mtime_ms = ?, size = ? WHERE rowid = ?').run(mtime, st.size, existing.rowid);
      return null;
    }
    const card = parseCard(raw, path.posix.basename(noExt(rel)));
    const red = (s: string) => redactText(s).value;
    const id = this.idFor(root.scope, rel, card.ownId);
    const values = [
      id,
      root.projectId,
      red(card.title),
      card.type,
      card.domain,
      card.status,
      card.lastVerified,
      card.reviewCycleDays,
      card.cover,
      red(card.summary),
      hash,
      mtime,
      st.size,
      red(card.body),
    ];
    if (existing) {
      db.prepare(
        `UPDATE brain_cards SET id = ?, project_id = ?, title = ?, type = ?, domain = ?, status = ?, last_verified = ?,
           review_cycle_days = ?, cover = ?, summary = ?, content_hash = ?, mtime_ms = ?, size = ?, text = ?
         WHERE rowid = ?`,
      ).run(...values, existing.rowid);
      if (existing.id.toLowerCase() !== id.toLowerCase()) {
        db.prepare('DELETE FROM brain_card_edges WHERE source_id = ?').run(existing.id);
        if (this.hasMetaTable()) db.prepare('DELETE FROM brain_card_meta WHERE card_id = ?').run(existing.id);
      }
    } else {
      db.prepare(
        `INSERT INTO brain_cards (id, project_id, title, type, domain, status, last_verified, review_cycle_days, cover,
           summary, content_hash, mtime_ms, size, text, scope, path)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(...values, root.scope, rel);
    }
    this.ensureMetaTable();
    db.prepare(
      `INSERT INTO brain_card_meta (card_id, description, when_to_use, evidence, meta_version, own_id)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(card_id) DO UPDATE SET
         description = excluded.description,
         when_to_use = excluded.when_to_use,
         evidence = excluded.evidence,
         meta_version = excluded.meta_version,
         own_id = excluded.own_id`,
    ).run(id, red(card.description), red(card.whenToUse), card.evidence, CARD_META_VERSION, card.ownId ?? '');
    db.prepare('DELETE FROM brain_card_edges WHERE source_id = ?').run(id);
    const add = db.prepare(
      'INSERT OR IGNORE INTO brain_card_edges (source_id, target, target_id, edge_type) VALUES (?, ?, NULL, ?)',
    );
    for (const link of card.linkEdges.slice(0, 200)) add.run(id, link.target, link.kind);
    return existing ? 'changed' : 'added';
  }

  /**
   * Points every link at the card it names.
   * Relative Markdown links resolve strictly inside the source card's own scope (folder-relative
   * first, then root-relative), never escaping scope boundaries. Wikilinks resolve by id (the source's own
   * scope first, also where another scope's card has that id: two copies of one game stay apart), then
   * folder-relative / scope path or basename (preferring same folder), then shared playbooks,
   * and unambiguous cross-project links as bridges.
   */
  private resolveLinks(): void {
    const db = this.o.db;
    this.ensureMetaTable();
    const cards = db
      .prepare(
        `SELECT c.id, c.scope, c.path, COALESCE(m.own_id, '') AS own_id
         FROM brain_cards c LEFT JOIN brain_card_meta m ON m.card_id = c.id`,
      )
      .all() as { id: string; scope: string; path: string; own_id: string }[];
    type CardRef = (typeof cards)[number];
    const byId = new Map(cards.map((c) => [c.id.toLowerCase(), c]));
    const byScopeId = new Map<string, Map<string, CardRef>>();
    const byScopePath = new Map<string, Map<string, CardRef>>();
    const byName = new Map<string, CardRef[]>();
    for (const c of cards) {
      const scope = c.scope.toLowerCase();
      const relNoExt = noExt(c.path).toLowerCase();
      let scopeIds = byScopeId.get(scope);
      if (!scopeIds) byScopeId.set(scope, (scopeIds = new Map()));
      scopeIds.set(c.id.toLowerCase(), c);
      let scopePaths = byScopePath.get(scope);
      if (!scopePaths) byScopePath.set(scope, (scopePaths = new Map()));
      scopePaths.set(relNoExt, c);
      for (const key of [relNoExt, path.posix.basename(relNoExt)]) byName.set(key, [...(byName.get(key) ?? []), c]);
    }
    // What a card calls itself, where a card elsewhere got that id: by path, as idFor() settles it.
    for (const c of [...cards].sort((a, b) => (a.path.toLowerCase() < b.path.toLowerCase() ? -1 : 1))) {
      const own = c.own_id.toLowerCase();
      const scopeIds = byScopeId.get(c.scope.toLowerCase())!;
      if (own && !scopeIds.has(own)) scopeIds.set(own, c);
    }
    const pickBest = (list: readonly CardRef[], hereDir: string): CardRef | undefined => {
      if (!list.length) return undefined;
      if (list.length === 1) return list[0];
      return [...list].sort(
        (a, b) =>
          Number(folderOf(b.path).toLowerCase() === hereDir) - Number(folderOf(a.path).toLowerCase() === hereDir) ||
          a.path.length - b.path.length ||
          (a.path < b.path ? -1 : 1),
      )[0];
    };
    const edges = db.prepare('SELECT source_id, target, target_id, edge_type FROM brain_card_edges').all() as {
      source_id: string;
      target: string;
      target_id: string | null;
      edge_type: string;
    }[];
    const set = db.prepare(
      'UPDATE brain_card_edges SET target_id = ?, edge_type = ? WHERE source_id = ? AND target = ?',
    );
    for (const e of edges) {
      const from = byId.get(e.source_id.toLowerCase());
      if (!from) continue;
      const fromScope = from.scope.toLowerCase();
      const fromDir = folderOf(from.path).toLowerCase();
      const scopePaths = byScopePath.get(fromScope);
      const scopeIds = byScopeId.get(fromScope);
      const raw = e.target.trim().replace(/\\/g, '/');
      const bare = raw.replace(/\.(md|markdown)$/i, '');
      const lowerBare = bare.toLowerCase();
      const isExplicitRel = /^\.\.?(?:\/|$)/.test(bare);
      let hit: CardRef | undefined;

      if (e.edge_type === 'markdown') {
        if (isCardLinkTarget(raw)) {
          if (isExplicitRel) {
            const rel = resolveRelativePath(from.path, bare);
            hit = rel ? scopePaths?.get(rel.toLowerCase()) : undefined;
          } else if (bare.startsWith('/')) {
            const norm = path.posix.normalize(bare.replace(/^\/+/, ''));
            hit = !norm.startsWith('..') && norm !== '.' ? scopePaths?.get(norm.toLowerCase()) : undefined;
          } else {
            const rel = resolveRelativePath(from.path, bare);
            const norm = path.posix.normalize(bare);
            hit =
              (rel ? scopePaths?.get(rel.toLowerCase()) : undefined) ??
              (!norm.startsWith('..') && norm !== '.' ? scopePaths?.get(norm.toLowerCase()) : undefined) ??
              (!bare.includes('/') && !/\.(md|markdown)$/i.test(raw) ? scopeIds?.get(lowerBare) : undefined);
          }
        }
        const to = hit && hit.id !== from.id ? hit.id : null;
        if (to !== e.target_id || e.edge_type !== 'markdown') set.run(to, 'markdown', e.source_id, e.target);
        continue;
      }

      if (isExplicitRel) {
        const rel = resolveRelativePath(from.path, bare);
        hit = rel ? scopePaths?.get(rel.toLowerCase()) : undefined;
      } else {
        const named = byName.get(lowerBare) ?? [];
        const rel = resolveRelativePath(from.path, bare);
        const norm = path.posix.normalize(bare.replace(/^\/+/, ''));
        hit =
          scopeIds?.get(lowerBare) ??
          byId.get(lowerBare) ??
          (rel ? scopePaths?.get(rel.toLowerCase()) : undefined) ??
          (!norm.startsWith('..') && norm !== '.' ? scopePaths?.get(norm.toLowerCase()) : undefined) ??
          pickBest(
            named.filter((c) => c.scope.toLowerCase() === fromScope),
            fromDir,
          ) ??
          pickBest(
            named.filter((c) => c.scope.toLowerCase() === PLAYBOOKS),
            '',
          ) ??
          (named.length === 1 ? named[0] : undefined);
      }
      // A link from one project into another is a bridge; into the shared playbooks it is not.
      const bridge = hit && hit.scope.toLowerCase() !== fromScope && hit.scope.toLowerCase() !== PLAYBOOKS;
      const to = hit && hit.id !== from.id ? hit.id : null;
      const type = bridge ? 'bridge' : 'wikilink';
      // Most links point where they did: writing only the ones that moved keeps this short.
      if (to !== e.target_id || type !== e.edge_type) set.run(to, type, e.source_id, e.target);
    }
  }

  /** One scope's cards, brought in step with the disk; with `only`, just those files and folders. */
  private scanRoot(root: CardRoot, count: ScanCount, only?: ReadonlySet<string> | null, walked?: Found): void {
    const files: string[] = [];
    const db = this.o.db;
    this.lost = [];
    if (only) for (const rel of only) this.walking.get(root.scope.toLowerCase())?.add(rel);
    let rows = this.scopeRows(root.scope);
    if (only) {
      const found = new Set<string>();
      if (!walked) for (const rel of only) for (const f of this.under(root, rel)) found.add(f);
      files.push(...found);
      const touched = [...only].map((r) => r.toLowerCase());
      rows = rows.filter((r) => {
        const p = r.path.toLowerCase();
        return touched.some((t) => p === t || p.startsWith(`${t}/`));
      });
    } else if (!walked) this.walk(root, root.dir, '', 0, files);
    if (walked) {
      // What was read since the walk began is newer than what the walk saw there.
      // Without what the root left out meanwhile.
      const found = new Set(root.include ? walked.files.filter((f) => this.isNote(root, f)) : walked.files);
      for (const rel of walked.meanwhile) for (const f of this.under(root, rel)) found.add(f);
      files.push(...found);
    }
    const seen = new Set<string>();
    const have = new Map(rows.map((r) => [r.path.toLowerCase(), r]));
    const drop = (r: Row) => {
      db.prepare('DELETE FROM brain_card_edges WHERE source_id = ?').run(r.id);
      if (this.hasMetaTable()) db.prepare('DELETE FROM brain_card_meta WHERE card_id = ?').run(r.id);
      db.prepare('DELETE FROM brain_cards WHERE rowid = ?').run(r.rowid);
      count.removed += 1;
    };
    // Two of one note, left by a version that told capitals outside A to Z apart.
    for (const r of rows) if (have.get(r.path.toLowerCase()) !== r) drop(r);
    const changed = new Set([...(walked?.meanwhile ?? [])].map((r) => r.toLowerCase()));
    /** What was seen of it, unless it changed since or the index has another one of it now. */
    const seenOf = (rel: string, row: Row | undefined): Look | undefined => {
      const look = walked?.seen?.get(rel);
      if (!look || changed.has('')) return undefined;
      for (let at = rel.toLowerCase(); at; at = at.slice(0, Math.max(0, at.lastIndexOf('/'))))
        if (changed.has(at)) return undefined;
      return look.denied || !canRead(look.st) || isSame(row, look.st) ? look : undefined;
    };
    for (const rel of files) {
      try {
        const row = have.get(rel.toLowerCase());
        const r = this.indexFile(root, rel, row, seenOf(rel, row));
        // Not among those seen: what my rules keep leaves the index too.
        if (r === 'denied') continue;
        if (r === 'added') count.added += 1;
        else if (r === 'changed') count.changed += 1;
      } catch (e) {
        // Deleted since the folder was listed.
        if (isMissing(e)) {
          this.lost.push(path.join(root.dir, rel));
          continue;
        }
        this.o.log.warn('card_index_failed', {
          scope: root.scope,
          error: e instanceof Error ? e.message : String(e),
        });
      }
      seen.add(rel.toLowerCase());
    }
    // Deleted, or the project's folder was aside just then: that says nothing about what is in it.
    if (this.lost.length && (!existsSync(root.dir) || this.lost.some((abs) => existsSync(abs))))
      throw new Error(WENT_AWAY);
    for (const [name, r] of have) if (!seen.has(name)) drop(r);
  }

  private isNote(root: CardRoot, rel: string): boolean {
    return isMarkdownRel(rel) && (!root.include || root.include(rel));
  }

  /** Whether a path can be a note of this root, or a folder with some. */
  private mayHold(root: CardRoot, rel: string): boolean {
    return !root.include || root.include(rel) || root.include(`${rel}/`);
  }

  /** The cards at a path the watcher named: the file itself, everything in a folder, or none (it's gone). */
  private under(root: CardRoot, rel: string): string[] {
    const out: string[] = [];
    if (!rel) {
      this.walk(root, root.dir, '', 0, out);
      return out;
    }
    if (isSkipped(rel) || !this.mayHold(root, rel)) return [];
    const abs = path.join(root.dir, rel);
    let st;
    try {
      st = lstatSync(abs);
    } catch (e) {
      if (isMissing(e)) this.lost.push(abs);
      return [];
    }
    if (st.isFile()) return this.isNote(root, rel) ? [rel] : [];
    if (!st.isDirectory() || (root.include && !root.include(`${rel}/`))) return [];
    this.walk(root, abs, rel, depthOf(rel), out);
    return out;
  }

  /** One scope read whole: its folders off this thread, then its cards brought in step in one go. */
  private async reread(scope: string): Promise<'read' | 'failed' | 'none'> {
    const walked = { files: [] as string[], meanwhile: new Set<string>(), seen: new Map<string, Look>() };
    const rootNow = () => this.o.roots((s) => s === scope).find((r) => r.scope.toLowerCase() === scope);
    try {
      await this.untilWatched(scope);
      const root = rootNow();
      if (!root) return 'none';
      // This root is newer than whatever was left out before.
      this.leftOut.delete(scope);
      this.walking.set(scope, walked.meanwhile);
      let folders = [''];
      // The project's folder can be aside for a moment while it is walked: what wasn't there then is looked for
      // once more after the rest was read, and what still isn't by the scan itself.
      for (let look = 0; look < 2 && folders.length; look++) {
        const from = walked.files.length;
        const missing: string[] = [];
        for (const rel of folders) await this.walkSlowly(root, rel, walked.files, missing);
        await this.readAhead(root, walked.files, from, walked.seen);
        folders = missing;
      }
      for (const rel of folders) walked.meanwhile.add(rel);
      if (this.closed || !rootNow()) return 'none';
      const done = this.o.op?.('background:cards');
      try {
        this.scan(new Map([[scope, null]]), new Map([[scope, walked]]));
      } finally {
        done?.();
      }
      return 'read';
    } catch (e) {
      this.o.log.warn('card_index_failed', { scope, error: e instanceof Error ? e.message : String(e) });
      return 'failed';
    } finally {
      this.walking.delete(scope);
    }
  }

  /**
   * Reads what is new or changed among these notes, a few at a time and each time one commit: thousands of them
   * in one go held the window for more than a second. The scan after it finds them done, and does the rest.
   * They are read off this thread, before the database is locked; `seen` gets what was seen of each, for that
   * scan. Stops when `still` says that nobody wants it any more.
   */
  private async readAhead(
    root: CardRoot,
    files: readonly string[],
    from: number,
    seen?: Map<string, Look>,
    still = () => true,
  ): Promise<void> {
    if (from >= files.length) return;
    const db = this.o.db;
    const scope = root.scope.toLowerCase();
    const goesOn = () => !this.closed && !this.away.has(scope) && !this.replaced.has(scope) && still();
    if (!goesOn()) return;
    // As the scan does it: SQLite only knows the capitals from A to Z, and would make a second card of the others.
    const spelled = new Map(
      (db.prepare('SELECT path FROM brain_cards WHERE scope = ?').all(root.scope) as { path: string }[]).map((r) => [
        r.path.toLowerCase(),
        r.path,
      ]),
    );
    const rowOf = (rel: string) => this.rowAt(root.scope, spelled.get(rel.toLowerCase()) ?? rel);
    for (let i = from; i < files.length; i += TOGETHER) {
      const some = files.slice(i, i + TOGETHER);
      const rows = some.map(rowOf);
      const rules = this.rules();
      const looks = await eachSlowly(some, (rel, k) => this.lookAt(root, rel, rows[k], rules));
      if (!goesOn()) return;
      const todo: string[] = [];
      const looked = new Map<string, Look>();
      for (const [k, rel] of some.entries()) {
        const look = looks[k];
        // Gone again, or not readable: the scan sees that too, and says so.
        if (!look) continue;
        seen?.set(rel, { row: look.row, st: look.st, ...(look.denied ? { denied: true } : {}) });
        looked.set(rel, look);
        if (look.raw !== undefined || (look.row && look.row.path !== rel)) todo.push(rel);
      }
      for (let k = 0; k < todo.length; ) {
        await new Promise<void>((turn) => setImmediate(turn));
        if (!goesOn()) return;
        const done = this.o.op?.('background:cards');
        const ends = performance.now() + SLICE_MS;
        const include = this.leftOut.get(scope);
        this.guard = rules;
        db.exec('BEGIN IMMEDIATE');
        try {
          do {
            const rel = todo[k++]!;
            if (include && !include(rel)) continue;
            const look = looked.get(rel)!;
            try {
              const row = rowOf(rel);
              // Read by somebody else meanwhile: what was seen may be older than that.
              const same =
                row?.rowid === look.row?.rowid &&
                row?.content_hash === look.row?.content_hash &&
                row?.meta_version === look.row?.meta_version;
              const read = this.indexFile(
                root,
                rel,
                row,
                same && row?.mtime_ms === look.row?.mtime_ms ? look : undefined,
              );
              if (read === 'added' || read === 'changed') this.ahead[read] += 1;
            } catch {
              // The scan says so.
            }
          } while (k < todo.length && performance.now() < ends);
          db.exec('COMMIT');
        } catch (e) {
          db.exec('ROLLBACK');
          throw e;
        } finally {
          done?.();
        }
      }
    }
  }

  /** Runs the whole reads one at a time. */
  private async alone<T>(work: () => Promise<T>): Promise<T> {
    while (this.reading) await this.reading;
    const run = work();
    this.reading = run.then(
      () => undefined,
      () => undefined,
    );
    void this.reading.then(() => {
      this.reading = null;
    });
    return run;
  }

  /** The scope to read next: what the last one to ask waits for, then what is marked and has had its rest. */
  private next(): string | undefined {
    for (const w of [...this.waiting].reverse()) {
      const scope = w.scopes.find((s) => this.asked.has(s));
      if (scope !== undefined) return scope;
    }
    return [...this.whole].find((s) => performance.now() >= this.due(s));
  }

  /** When a marked scope has had its rest. */
  private due(scope: string): number {
    return Math.max((this.readAt.get(scope) ?? -Infinity) + WHOLE_REST_MS, this.notBefore.get(scope) ?? -Infinity);
  }

  /** Whether it waits because the database could not be written to: one more try would hold the window again. */
  private held(scope: string): boolean {
    return this.untidy !== null && this.whole.has(scope) && performance.now() < this.due(scope);
  }

  /** Whether its folder is missing without its watch knowing: only a moment ago, or for a moment. */
  private justMissing(scope: string): boolean {
    return !this.away.has(scope) && [...this.watchers.keys()].some((key) => scopeIn(key) === scope);
  }

  /** Reads the scopes asked for or marked, one after another; a marked one read not long ago waits for later. */
  private async readWhole(): Promise<void> {
    await this.alone(async () => {
      if (this.untidy !== null && performance.now() >= this.untidy + WHOLE_REST_MS && !this.closed && !this.tidy())
        for (const s of this.whole) this.notBefore.set(s, performance.now() + WHOLE_REST_MS);
      for (let scope = this.next(); scope !== undefined && !this.closed; scope = this.next()) {
        const mark = this.asked.get(scope) ?? Symbol(scope);
        this.underway = { scope, mark };
        this.whole.delete(scope);
        this.notBefore.delete(scope);
        this.replaced.delete(scope);
        const how = await this.reread(scope);
        this.underway = null;
        // Another folder took its place meanwhile: what was read is the old one's.
        if (this.replaced.has(scope)) continue;
        if (how !== 'none') this.readAt.set(scope, performance.now());
        // Once more after its rest: what changed since it was last read is in nobody's list any more.
        if (how === 'failed') this.whole.add(scope);
        // Its folder is not there for a moment: what changed in it is not known until it was read.
        if (how === 'none' && this.justMissing(scope)) {
          this.whole.add(scope);
          this.notBefore.set(scope, performance.now() + AWAY_REST_MS);
        }
        // Asked for once more while it was read: read again.
        if (this.asked.get(scope) === mark) this.asked.delete(scope);
        this.answer();
      }
    });
    if ((!this.whole.size && this.untidy === null) || this.later || this.closed) return;
    const due = Math.min((this.untidy ?? Infinity) + WHOLE_REST_MS, ...[...this.whole].map((s) => this.due(s)));
    this.later = setTimeout(
      () => {
        this.later = null;
        this.flushSlowly();
      },
      Math.max(DEBOUNCE_MS, due - performance.now()),
    );
  }

  /** Lets go whoever's scopes were all read. */
  private answer(): void {
    const ready = this.waiting.filter((w) => this.closed || !w.scopes.some((s) => this.asked.has(s)));
    this.waiting = this.waiting.filter((w) => !ready.includes(w));
    for (const w of ready) w.done();
  }

  /** Answers once none of these scopes is asked for any more, whatever else is still to be read. */
  private async untilRead(scopes: readonly string[]): Promise<void> {
    if (this.closed || !scopes.some((s) => this.asked.has(s))) return;
    const read = new Promise<void>((done) => this.waiting.push({ scopes, done }));
    this.readSoon();
    await read;
  }

  private readSoon(): void {
    void this.readWhole().catch((e: unknown) =>
      this.o.log.warn('card_index_failed', { error: e instanceof Error ? e.message : String(e) }),
    );
  }

  /**
   * What belongs to a project that is gone goes, and these scopes are read whole (all of them by default),
   * without holding up the window.
   */
  async scanSlowly(scopes: readonly string[] = this.o.roots().map((r) => r.scope)): Promise<void> {
    if (this.closed) return;
    const wanted = scopes.map((s) => s.toLowerCase());
    if (!this.tidy()) {
      // The database is held or full. Every try waits for it on this thread, so not one for each scope.
      for (const s of wanted) {
        this.whole.add(s);
        this.notBefore.set(s, performance.now() + WHOLE_REST_MS);
      }
      this.readSoon();
      return;
    }
    for (const s of wanted) this.asked.set(s, Symbol(s));
    await this.untilRead(wanted);
  }

  /** What belongs to a project that is gone goes. False when that can't be written down now: then it is tried later. */
  private tidy(): boolean {
    try {
      this.scan(new Map());
      this.untidy = null;
      return true;
    } catch (e) {
      this.o.log.warn('card_index_failed', { error: e instanceof Error ? e.message : String(e) });
      this.untidy = performance.now();
      return false;
    }
  }

  /**
   * Notes the watcher named are in the index when this answers (more than MAX_DIRTY at once are read with
   * their whole scope, in the background). With `scope`, that one was read whole at least once since the
   * start. Without, only a scope the index knows nothing of is waited for: for any other there is what the
   * last run knew, and its first reading goes on behind the answer.
   */
  async current(scope?: string, there?: (dir: string) => boolean): Promise<void> {
    await Promise.all(this.watchesOf(scope?.toLowerCase()).map((w) => w.told()));
    const named = this.flushNamed();
    const known = this.o.db.prepare('SELECT 1 FROM brain_cards WHERE scope = ? LIMIT 1');
    const wanted = this.o
      .roots(scope === undefined ? undefined : (s) => s === scope.toLowerCase(), there)
      .filter((r) =>
        scope === undefined ? known.get(r.scope) === undefined : r.scope.toLowerCase() === scope.toLowerCase(),
      )
      .map((r) => r.scope.toLowerCase())
      .filter((s) => this.asked.has(s) || (!this.readAt.has(s) && !this.held(s)));
    // One being read right now is not read twice: its end is the answer.
    for (const s of wanted)
      if (!this.asked.has(s)) this.asked.set(s, this.underway?.scope === s ? this.underway.mark : Symbol(s));
    // Said before anything else is started: what somebody waits for goes first.
    const read = this.untilRead(wanted);
    if (this.whole.size) this.readSoon();
    await read;
    await named;
    // What was named could not be read or written down just then: it is read later.
    if (!this.closed && this.whole.size) this.readSoon();
  }

  /**
   * The scopes that were not read whole yet since the start, or since their folder is another one. Without the
   * one being read just now: its end is that.
   */
  unread(there?: (dir: string) => boolean): string[] {
    return this.o
      .roots(undefined, there)
      .map((r) => r.scope)
      .filter((scope) => {
        const s = scope.toLowerCase();
        return !this.readAt.has(s) && (this.underway?.scope !== s || this.replaced.has(s));
      });
  }

  /**
   * Brings the whole index in step with the disk (or only the scopes given, or paths in them), at once.
   * `walked` gives what a slow walk already found; a scope without it is walked here, which holds up the window.
   * `afresh` throws the index away first. `roots` are the roots now, for whoever just asked for them.
   */
  scan(
    only?: ReadonlyMap<string, ReadonlySet<string> | null>,
    walked?: ReadonlyMap<string, Found>,
    afresh = false,
    roots = this.o.roots(only?.size ? (s) => only.has(s) : undefined),
  ): ScanCount {
    const count: ScanCount = { ...this.ahead, removed: 0, total: 0 };
    const db = this.o.db;
    this.scans += 1;
    this.guard = null;
    // The write lock at once: the chats' own memory server may write in between, and a transaction that began
    // by reading can't wait for it. That failed at once with "database is locked", and what was seen was lost.
    db.exec('BEGIN IMMEDIATE');
    try {
      if (afresh) {
        db.exec('DELETE FROM brain_card_edges; DELETE FROM brain_cards;');
        if (this.hasMetaTable()) db.exec('DELETE FROM brain_card_meta;');
      }
      for (const root of roots) {
        const scope = root.scope.toLowerCase();
        if (!only || only.has(scope)) this.scanRoot(root, count, only?.get(scope), walked?.get(scope));
      }
      const live = new Set(roots.map((r) => r.scope.toLowerCase()));
      if (!only?.size) {
        // A scope whose project is gone: its cards go too.
        for (const s of this.readAt.keys()) if (!live.has(s)) this.readAt.delete(s);
        const scopes = db.prepare('SELECT DISTINCT scope FROM brain_cards').all() as { scope: string }[];
        for (const s of scopes) {
          if (live.has(s.scope.toLowerCase())) continue;
          count.removed += this.dropScope(s.scope);
          // Or its folder is not there for a moment only: then it is read once it is back.
          if (this.justMissing(s.scope.toLowerCase())) this.whole.add(s.scope.toLowerCase());
        }
      }
      // Its folder is not there for a moment: what was named in it is read with all of it, once it is back.
      else for (const s of only.keys()) if (!live.has(s) && this.justMissing(s)) this.whole.add(s);
      // The first time in any case: notes read ahead just before the last end may have links that point nowhere yet.
      if (!this.linked || count.added || count.changed || count.removed) this.resolveLinks();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    this.linked = true;
    count.total = (db.prepare('SELECT COUNT(*) AS n FROM brain_cards').get() as { n: number }).n;
    this.ahead = { added: 0, changed: 0 };
    if (count.added || count.changed || count.removed) {
      this.o.log.info('card_index_scanned', { ...count });
      this.o.onChange?.();
    }
    return count;
  }

  /** Takes a scope's cards out of the index, inside a transaction of the caller's. */
  private dropScope(scope: string): number {
    const db = this.o.db;
    db.prepare('DELETE FROM brain_card_edges WHERE source_id IN (SELECT id FROM brain_cards WHERE scope = ?)').run(
      scope,
    );
    if (this.hasMetaTable())
      db.prepare('DELETE FROM brain_card_meta WHERE card_id IN (SELECT id FROM brain_cards WHERE scope = ?)').run(
        scope,
      );
    return Number(db.prepare('DELETE FROM brain_cards WHERE scope = ?').run(scope).changes);
  }

  /**
   * What a scope's root doesn't include any more leaves the index at once: whoever asked for that doesn't wait for
   * the whole scope to be read. The disk isn't asked, and no file is touched.
   */
  leaveOut(scope: string): number {
    const name = scope.toLowerCase();
    // Its folder may be away just now: that is no reason to keep them.
    const root = this.o
      .roots(
        (s) => s === name,
        () => true,
      )
      .find((r) => r.scope.toLowerCase() === name);
    const include = root?.include;
    if (!root || !include || this.closed) return 0;
    this.leftOut.set(name, include);
    const out = new Set(
      this.scopeRows(root.scope)
        .map((r) => r.path)
        .filter((p) => !include(p)),
    );
    return out.size ? this.scan(new Map([[root.scope.toLowerCase(), out]]), undefined, false, [root]).removed : 0;
  }

  /**
   * A watch found its folder missing: its cards go until it is back. The disk isn't asked again here, because a
   * drive that is away takes seconds to say so.
   */
  private gone(root: CardRoot): void {
    const scope = root.scope.toLowerCase();
    this.away.add(scope);
    this.readAt.delete(scope);
    this.whole.delete(scope);
    this.dirty.delete(scope);
    this.looking?.delete(scope);
    const db = this.o.db;
    try {
      if (!db.prepare('SELECT 1 FROM brain_cards WHERE scope = ? LIMIT 1').get(root.scope)) return;
      db.exec('BEGIN IMMEDIATE');
      let removed;
      try {
        removed = this.dropScope(root.scope);
        this.resolveLinks();
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      this.o.log.info('card_folder_gone', { scope: root.scope, removed });
      this.o.onChange?.();
    } catch (e) {
      this.o.log.warn('card_index_failed', { scope: root.scope, error: e instanceof Error ? e.message : String(e) });
      this.untidy = performance.now();
      this.readSoon();
    }
  }

  /** Throws the index away and builds it again from the files. */
  async rebuild(): Promise<ScanCount> {
    return this.alone(async () => {
      const walked = new Map<string, Found>();
      try {
        await this.untilWatched();
        for (const root of this.o.roots()) {
          const files: string[] = [];
          const meanwhile = new Set<string>();
          walked.set(root.scope.toLowerCase(), { files, meanwhile });
          this.walking.set(root.scope.toLowerCase(), meanwhile);
          const missing: string[] = [];
          await this.walkSlowly(root, '', files, missing);
          for (const rel of missing) meanwhile.add(rel);
        }
        if (this.closed) return { added: 0, changed: 0, removed: 0, total: 0 };
        return this.scan(undefined, walked, true);
      } finally {
        this.walking.clear();
      }
    });
  }

  /**
   * Watches every root; after a short quiet spell, what changed is read again: that file, or that
   * folder when it was made, moved or renamed. Never the whole project: a build or a game engine
   * writing into one all day would have it walked over and over. Only when Windows says no more than that
   * something changed is the project read whole, in the background and not too often. Called again whenever
   * the projects may have changed, or a project's folder may be another one now: a watcher that is still
   * right stays, because one that closes takes along what it has seen and not said yet. `folders` says which
   * folder is in each place, when that was asked just before.
   */
  watch(folders?: ReadonlyMap<string, FolderId | null>): void {
    if (this.closed) return;
    const there = folders && ((dir: string) => (folders.has(dir) ? folders.get(dir) !== null : existsSync(dir)));
    const all: (CardRoot & { missing?: boolean })[] = this.o.watched?.(there) ?? this.o.roots(undefined, there);
    const roots = new Map(all.map((r) => [`${r.scope}|${r.dir}`, r]));
    for (const [key, w] of this.watchers) {
      if (roots.has(key)) continue;
      w.close();
      this.watchers.delete(key);
      this.away.delete(scopeIn(key));
      this.afresh(scopeIn(key));
    }
    for (const [key, root] of roots) {
      const w = this.watchers.get(key) ?? this.watcherOf(root);
      this.watchers.set(key, w);
      const id = folders?.get(root.dir);
      if (id) w.look(true, id);
      else w.look(!root.missing);
    }
  }

  /** Until this scope (or every one) is watched: what changes in it while it is read is heard of then. */
  private async untilWatched(scope?: string): Promise<void> {
    await Promise.all(this.watchesOf(scope).map((w) => w.opened()));
  }

  private watchesOf(scope?: string): FolderWatch[] {
    return [...this.watchers].filter(([key]) => scope === undefined || scopeIn(key) === scope).map(([, w]) => w);
  }

  /** This scope has another folder now, or one nobody watched for a while: as if it was never read. */
  private afresh(scope: string): void {
    this.readAt.delete(scope);
    this.notBefore.delete(scope);
    this.replaced.add(scope);
  }

  private watcherOf(root: CardRoot): FolderWatch {
    const scope = root.scope.toLowerCase();
    return new FolderWatch({
      dir: root.dir,
      recursive: true,
      ...(this.o.watch ? { watch: this.o.watch } : {}),
      worth: { never: [...SKIP_DIRS] },
      seen: (event, rel) => {
        if (rel && (isSkipped(rel) || rel.endsWith('.tmp'))) return;
        if (rel && root.within && !root.within(rel) && !root.within(`${rel}/`)) return;
        if (rel && !isMarkdownRel(rel)) {
          // Another kind of file; or a folder something changed in, which has its own event.
          if (event !== 'rename' || /\.[A-Za-z0-9]{1,8}$/.test(rel)) return;
        }
        this.touch(scope, rel);
        this.flushSoon();
      },
      back: () => {
        this.away.delete(scope);
        this.afresh(scope);
        this.whole.add(scope);
        this.flushSoon();
      },
      gone: () => this.gone(root),
      failed: (e) =>
        this.o.log.warn('card_watch_failed', { scope: root.scope, error: e instanceof Error ? e.message : String(e) }),
    });
  }

  private flushSoon(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flushSlowly(), DEBOUNCE_MS);
  }

  private touch(scope: string, rel: string): void {
    const paths = this.dirty.get(scope) ?? new Set<string>();
    if (rel) paths.add(rel);
    if (rel && paths.size <= MAX_DIRTY) this.dirty.set(scope, paths);
    else {
      this.whole.add(scope);
      if (rel) this.dirty.delete(scope);
    }
  }

  /** Reads again what the watcher saw change: the files it named now, a whole project in the background. */
  flush(): void {
    this.flushPaths();
    if (this.whole.size || this.untidy !== null) this.readSoon();
  }

  /** The same without holding up the window for the disk. */
  private flushSlowly(): void {
    void this.flushNamed().then(() => {
      if (!this.closed && (this.whole.size || this.untidy !== null)) this.readSoon();
    });
  }

  /** Reads what the watchers named so far, after what they named before. */
  private flushNamed(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.named = this.named.then(() => this.readNamed());
    return this.named;
  }

  private async readNamed(): Promise<void> {
    if (!this.dirty.size || this.closed) return;
    const named = (this.looking = this.dirty);
    this.dirty = new Map();
    const scans = this.scans;
    /** Whether nobody took the batch along, and nothing was read some other way since. */
    const still = () => this.looking === named && this.scans === scans;
    // Which folders are there is asked off this thread too.
    const rootsNow = () =>
      this.o
        .roots(
          (s) => named.has(s),
          () => true,
        )
        .filter((r) => named.has(r.scope.toLowerCase()));
    const key = (r: CardRoot) => `${r.scope}|${r.dir}`;
    try {
      const found = new Map<string, Found>();
      const looked = new Set<string>();
      for (const root of rootsNow()) {
        const scope = root.scope.toLowerCase();
        const only = named.get(scope);
        if (!only || !still()) continue;
        // A whole reading under way looks at these again at its end.
        for (const rel of only) this.walking.get(scope)?.add(rel);
        if (!(await isFolder(root.dir))) continue;
        found.set(scope, await this.lookFor(root, only, still));
        looked.add(key(root));
      }
      // Closed, or taken along by somebody who couldn't wait. Or its folder is gone, and its notes with it.
      if (this.closed || this.looking !== named || !named.size) return;
      const roots = rootsNow();
      const good = still() && roots.every((r) => looked.has(key(r)));
      this.looking = null;
      if (good) this.scanNamed(named, found, roots);
      else this.scanNamed(named);
    } catch (e) {
      if (this.closed || this.looking !== named) return;
      this.looking = null;
      this.missedNamed(named, e);
    }
  }

  /** The notes at the paths a watcher named, found and read off this thread as a whole reading does it. */
  private async lookFor(root: CardRoot, only: ReadonlySet<string>, still: () => boolean): Promise<Found> {
    const files = new Set<string>();
    const missing: string[] = [];
    const names = [...only].filter((rel) => !isSkipped(rel) && this.mayHold(root, rel));
    const kinds = await eachSlowly(names, (rel) => kindAt(root.dir, rel));
    for (const [i, rel] of names.entries()) {
      if (kinds[i] === 'file' && this.isNote(root, rel)) files.add(rel);
      if (kinds[i] !== 'folder' || (root.include && !root.include(`${rel}/`)) || !still()) continue;
      const inIt: string[] = [];
      await this.walkSlowly(root, rel, inIt, missing);
      for (const f of inIt) files.add(f);
    }
    const seen = new Map<string, Look>();
    await this.readAhead(root, [...files], 0, seen, still);
    return { files: [...files], meanwhile: new Set(missing), seen };
  }

  /** What the watchers named and nobody has read yet, read at once on this thread. */
  private flushPaths(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const [scope, paths] of this.looking ?? []) {
      const later = this.dirty.get(scope);
      this.dirty.set(scope, new Set([...paths, ...(later ?? [])]));
    }
    this.looking = null;
    if (!this.dirty.size || this.closed) return;
    const named = this.dirty;
    this.dirty = new Map();
    this.scanNamed(named);
  }

  private scanNamed(
    named: ReadonlyMap<string, ReadonlySet<string>>,
    found?: Map<string, Found>,
    roots?: CardRoot[],
  ): void {
    const done = this.o.op?.('background:cards');
    try {
      if (found) this.scan(named, found, false, roots);
      else this.scan(named);
    } catch (e) {
      this.missedNamed(named, e);
    } finally {
      done?.();
    }
  }

  /** What the watchers named is in nobody's list any more: these are read whole, after a rest. */
  private missedNamed(named: ReadonlyMap<string, unknown>, e: unknown): void {
    this.o.log.warn('card_index_failed', { error: e instanceof Error ? e.message : String(e) });
    for (const s of named.keys()) {
      this.whole.add(s);
      if (this.readAt.has(s)) this.readAt.set(s, performance.now());
    }
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.later) clearTimeout(this.later);
    this.timer = this.later = null;
    for (const w of this.watchers.values()) w.close();
    this.watchers.clear();
    this.answer();
  }
}
