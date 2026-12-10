// The Brain's card index: brain_cards, brain_card_edges and brain_cards_fts kept in step with the
// Markdown files on disk. The files are the only source of truth: this index is derived from them
// and can be thrown away and rebuilt at any time (rebuild()). It covers the vault's shared notes
// (scope "playbooks") and every registered project's own Markdown (one scope per project).
// Nothing under a dot folder, a dependency or build folder, a link, or a path the read rules deny
// is ever read. Text is redacted before it is stored, like every message. No Electron imports.
import { type FSWatcher, lstatSync, readFileSync, readdirSync, watch } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type { Logger } from '../log';
import { redactText } from '../store/redact';
import { isMarkdownRel } from '../vault/layout';
import { PLAYBOOKS, hashOf, parseCard } from './model';

const MAX_FILES_PER_ROOT = 3000;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_DEPTH = 8;
const DEBOUNCE_MS = 500;
/** Folders that hold dependencies, builds and caches: never a place for notes. */
const SKIP_DIRS = new Set([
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
}

export interface CardIndexOpts {
  db: DatabaseSync;
  log: Logger;
  /** The roots to index right now: the vault's playbooks, then one per project. */
  roots(): CardRoot[];
  /** Whether no model may read this file (the app's read rules). */
  denied(abs: string): boolean;
  /** Called after a scan changed something. */
  onChange?(): void;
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
}

const noExt = (rel: string) => rel.replace(/\.(md|markdown)$/i, '');

export class CardIndex {
  private watchers: FSWatcher[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dirty = new Set<string>();

  constructor(private o: CardIndexOpts) {}

  private walk(root: CardRoot, dir: string, rel: string, depth: number, out: string[]): void {
    if (depth > MAX_DEPTH || out.length >= MAX_FILES_PER_ROOT) return;
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (out.length >= MAX_FILES_PER_ROOT) return;
      if (name.startsWith('.') || name.endsWith('.tmp')) continue;
      const childRel = rel ? `${rel}/${name}` : name;
      const abs = path.join(dir, name);
      let st;
      try {
        st = lstatSync(abs);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) continue; // a link could lead out of the root
      if (st.isDirectory()) {
        if (SKIP_DIRS.has(name)) continue;
        if (root.include && !root.include(`${childRel}/`)) continue;
        this.walk(root, abs, childRel, depth + 1, out);
      } else if (isMarkdownRel(name) && (!root.include || root.include(childRel))) out.push(childRel);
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
    return ownId;
  }

  private indexFile(root: CardRoot, rel: string, existing: Row | undefined): 'added' | 'changed' | null {
    const abs = path.join(root.dir, ...rel.split('/'));
    const st = lstatSync(abs);
    if (!st.isFile() || st.size > MAX_FILE_BYTES) return null;
    const mtime = Math.round(st.mtimeMs);
    if (existing && existing.mtime_ms === mtime && existing.size === st.size) return null;
    if (this.o.denied(abs)) return null;
    const raw = readFileSync(abs, 'utf8');
    const hash = hashOf(raw);
    const db = this.o.db;
    if (existing && existing.content_hash === hash) {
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
      if (existing.id.toLowerCase() !== id.toLowerCase())
        db.prepare('DELETE FROM brain_card_edges WHERE source_id = ?').run(existing.id);
    } else {
      db.prepare(
        `INSERT INTO brain_cards (id, project_id, title, type, domain, status, last_verified, review_cycle_days, cover,
           summary, content_hash, mtime_ms, size, text, scope, path)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(...values, root.scope, rel);
    }
    db.prepare('DELETE FROM brain_card_edges WHERE source_id = ?').run(id);
    const add = db.prepare(
      "INSERT OR IGNORE INTO brain_card_edges (source_id, target, target_id, edge_type) VALUES (?, ?, NULL, 'wikilink')",
    );
    for (const target of card.links.slice(0, 200)) add.run(id, target);
    return existing ? 'changed' : 'added';
  }

  /** Points every link at the card it names: by id, then by path or file name, its own scope first. */
  private resolveLinks(): void {
    const db = this.o.db;
    const cards = db.prepare('SELECT id, scope, path FROM brain_cards').all() as {
      id: string;
      scope: string;
      path: string;
    }[];
    const byId = new Map(cards.map((c) => [c.id.toLowerCase(), c]));
    const byName = new Map<string, typeof cards>();
    for (const c of cards)
      for (const key of [noExt(c.path).toLowerCase(), path.posix.basename(noExt(c.path)).toLowerCase()])
        byName.set(key, [...(byName.get(key) ?? []), c]);
    const edges = db.prepare('SELECT source_id, target FROM brain_card_edges').all() as {
      source_id: string;
      target: string;
    }[];
    const set = db.prepare(
      'UPDATE brain_card_edges SET target_id = ?, edge_type = ? WHERE source_id = ? AND target = ?',
    );
    for (const e of edges) {
      const from = byId.get(e.source_id.toLowerCase());
      if (!from) continue;
      const t = e.target.toLowerCase();
      const named = byName.get(t) ?? [];
      const hit =
        byId.get(t) ??
        named.find((c) => c.scope.toLowerCase() === from.scope.toLowerCase()) ??
        named.find((c) => c.scope.toLowerCase() === PLAYBOOKS) ??
        (named.length === 1 ? named[0] : undefined);
      // A link from one project into another is a bridge; into the shared playbooks it is not.
      const bridge =
        hit && hit.scope.toLowerCase() !== from.scope.toLowerCase() && hit.scope.toLowerCase() !== PLAYBOOKS;
      set.run(hit && hit.id !== from.id ? hit.id : null, bridge ? 'bridge' : 'wikilink', e.source_id, e.target);
    }
  }

  private scanRoot(root: CardRoot, count: ScanCount): void {
    const files: string[] = [];
    this.walk(root, root.dir, '', 0, files);
    const db = this.o.db;
    const rows = db
      .prepare('SELECT rowid, id, path, mtime_ms, size, content_hash FROM brain_cards WHERE scope = ?')
      .all(root.scope) as unknown as Row[];
    const have = new Map(rows.map((r) => [r.path.toLowerCase(), r]));
    for (const rel of files) {
      try {
        const r = this.indexFile(root, rel, have.get(rel.toLowerCase()));
        if (r === 'added') count.added += 1;
        else if (r === 'changed') count.changed += 1;
      } catch (e) {
        this.o.log.warn('card_index_failed', { scope: root.scope, error: e instanceof Error ? e.message : String(e) });
      }
    }
    const seen = new Set(files.map((f) => f.toLowerCase()));
    for (const r of rows)
      if (!seen.has(r.path.toLowerCase())) {
        db.prepare('DELETE FROM brain_card_edges WHERE source_id = ?').run(r.id);
        db.prepare('DELETE FROM brain_cards WHERE rowid = ?').run(r.rowid);
        count.removed += 1;
      }
  }

  /** Brings the whole index in step with the disk (or only the scopes given). */
  scan(only?: ReadonlySet<string>): ScanCount {
    const count: ScanCount = { added: 0, changed: 0, removed: 0, total: 0 };
    const roots = this.o.roots();
    const db = this.o.db;
    db.exec('BEGIN');
    try {
      for (const root of roots) if (!only || only.has(root.scope.toLowerCase())) this.scanRoot(root, count);
      if (!only) {
        // A scope whose project is gone: its cards go too.
        const live = new Set(roots.map((r) => r.scope.toLowerCase()));
        const scopes = db.prepare('SELECT DISTINCT scope FROM brain_cards').all() as { scope: string }[];
        for (const s of scopes)
          if (!live.has(s.scope.toLowerCase())) {
            const gone = db.prepare('SELECT id FROM brain_cards WHERE scope = ?').all(s.scope) as { id: string }[];
            for (const g of gone) db.prepare('DELETE FROM brain_card_edges WHERE source_id = ?').run(g.id);
            count.removed += gone.length;
            db.prepare('DELETE FROM brain_cards WHERE scope = ?').run(s.scope);
          }
      }
      if (count.added || count.changed || count.removed) this.resolveLinks();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    count.total = (db.prepare('SELECT COUNT(*) AS n FROM brain_cards').get() as { n: number }).n;
    if (count.added || count.changed || count.removed) {
      this.o.log.info('card_index_scanned', { ...count });
      this.o.onChange?.();
    }
    return count;
  }

  /** Throws the index away and builds it again from the files. */
  rebuild(): ScanCount {
    this.o.db.exec('DELETE FROM brain_card_edges; DELETE FROM brain_cards;');
    return this.scan();
  }

  /** Watches every root; a change re-scans that scope after a short quiet spell. */
  watch(): void {
    this.unwatch();
    for (const root of this.o.roots()) {
      try {
        const w = watch(root.dir, { recursive: true }, (_event, name) => {
          const rel = name ? String(name).split(path.sep).join('/') : '';
          if (rel && (rel.split('/').some((s) => s.startsWith('.') || SKIP_DIRS.has(s)) || rel.endsWith('.tmp')))
            return;
          if (rel && !isMarkdownRel(rel) && /\.[A-Za-z0-9]{1,8}$/.test(rel)) return; // another kind of file
          this.dirty.add(root.scope.toLowerCase());
          if (this.timer) clearTimeout(this.timer);
          this.timer = setTimeout(() => this.flush(), DEBOUNCE_MS);
        });
        w.on('error', (e) => this.o.log.warn('card_watch_error', { scope: root.scope, error: String(e) }));
        this.watchers.push(w);
      } catch (e) {
        this.o.log.warn('card_watch_failed', { scope: root.scope, error: e instanceof Error ? e.message : String(e) });
      }
    }
  }

  /** Re-scans the scopes the watcher saw change, now. */
  flush(): ScanCount | null {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.dirty.size) return null;
    const only = new Set(this.dirty);
    this.dirty.clear();
    try {
      return this.scan(only);
    } catch (e) {
      this.o.log.warn('card_index_failed', { error: e instanceof Error ? e.message : String(e) });
      return null;
    }
  }

  private unwatch(): void {
    for (const w of this.watchers) w.close();
    this.watchers = [];
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.unwatch();
  }
}
