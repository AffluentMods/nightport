// Keeps the vault index (vault_files, vault_fts) in step with the Markdown files on disk: a full
// scan at startup, then a file watcher. Generated transcripts and index notes are left out (their
// messages are searchable already), and so is anything under a dot folder (.obsidian, .trash).
// Text is redacted before it is stored, like every message.
import { type FSWatcher, lstatSync, readFileSync, readdirSync, watch } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type { NoteKind } from '../shared/types';
import type { Logger } from '../log';
import { redactText } from '../store/redact';
import { absOf, classify, isHiddenRel, isMarkdownRel, isTranscriptRel } from './layout';
import { firstHeading, parseFrontMatter, prop, stripComments } from './markdown';

const MAX_FILES = 20_000;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_TEXT = 1_000_000;
const DEBOUNCE_MS = 400;

/** Properties that mark a note as generated from the database, so not worth indexing. */
const SKIPPED = new Set(['transcript', 'index']);

export interface IndexChange {
  path: string;
  kind: NoteKind;
  chatId: number | null;
  title: string;
  /** First time this path is in the index. */
  added: boolean;
  /** The note's `saved` property, for research. */
  saved: string | null;
}

interface Row {
  id: number;
  mtime_ms: number;
  size: number;
}

export class VaultIndexer {
  private watcher: FSWatcher | null = null;
  private pending = new Set<string>();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly o: {
      root: string;
      db: DatabaseSync;
      log: Logger;
      /** Called after notes were added or changed (not for removals). */
      onChange?(changes: IndexChange[]): void;
      /** Every path the watcher saw change, there or gone (the City's index follows these). */
      onPaths?(rels: string[]): void;
    },
  ) {}

  private existing(rel: string): Row | undefined {
    return this.o.db.prepare('SELECT id, mtime_ms, size FROM vault_files WHERE path = ?').get(rel) as Row | undefined;
  }

  /** Indexes one file if it changed. Returns what changed, or null. */
  indexFile(rel: string, force = false): IndexChange | null {
    if (isHiddenRel(rel) || !isMarkdownRel(rel) || isTranscriptRel(rel)) return null;
    const abs = absOf(this.o.root, rel);
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      this.remove(rel);
      return null;
    }
    if (!st.isFile() || st.size > MAX_FILE_BYTES) {
      this.remove(rel);
      return null;
    }
    const row = this.existing(rel);
    if (!force && row && row.mtime_ms === Math.trunc(st.mtimeMs) && row.size === st.size) return null;
    let raw: string;
    try {
      raw = readFileSync(abs, 'utf8');
    } catch {
      return null;
    }
    const parsed = parseFrontMatter(raw);
    if (SKIPPED.has(prop(parsed.props, 'switchboard') ?? '')) {
      this.remove(rel);
      return null;
    }
    const where = classify(rel);
    const linked = Number(prop(parsed.props, 'chat_id'));
    const chatId = where.chatId ?? (Number.isInteger(linked) && linked > 0 ? linked : null);
    const url = prop(parsed.props, 'url');
    const title = (
      prop(parsed.props, 'title') ??
      firstHeading(parsed.body) ??
      path.posix.basename(rel).replace(/\.(md|markdown)$/i, '')
    ).slice(0, 300);
    const text = redactText(stripComments(parsed.body).slice(0, MAX_TEXT)).value;
    this.o.db
      .prepare(
        `INSERT INTO vault_files (path, kind, title, chat_id, url, mtime_ms, size, text) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (path) DO UPDATE SET path = excluded.path, kind = excluded.kind, title = excluded.title,
           chat_id = excluded.chat_id, url = excluded.url, mtime_ms = excluded.mtime_ms, size = excluded.size, text = excluded.text`,
      )
      .run(
        rel,
        where.kind,
        title,
        chatId,
        url?.startsWith('https://claude.ai/') ? url : null,
        Math.trunc(st.mtimeMs),
        st.size,
        text,
      );
    return { path: rel, kind: where.kind, chatId, title, added: !row, saved: prop(parsed.props, 'saved') };
  }

  remove(rel: string): void {
    this.o.db.prepare('DELETE FROM vault_files WHERE path = ?').run(rel);
  }

  /** Removes a path and everything under it (a deleted or renamed folder). */
  private removeUnder(rel: string): void {
    const like = `${rel.replace(/[\\%_]/g, (c) => `\\${c}`)}/%`;
    this.o.db.prepare("DELETE FROM vault_files WHERE path = ? OR path LIKE ? ESCAPE '\\'").run(rel, like);
  }

  private walk(dir: string, rel: string, out: string[]): void {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (out.length >= MAX_FILES || name.startsWith('.')) continue;
      const childRel = rel ? `${rel}/${name}` : name;
      const abs = path.join(dir, name);
      let st;
      try {
        st = lstatSync(abs);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) continue; // a link could lead out of the vault
      if (st.isDirectory()) this.walk(abs, childRel, out);
      else if (isMarkdownRel(name) && !isTranscriptRel(childRel)) out.push(childRel);
    }
  }

  /** Brings the index in step with the disk under `sub` (the whole vault by default). */
  scan(sub = '', notify = true): IndexChange[] {
    const files: string[] = [];
    this.walk(sub ? absOf(this.o.root, sub) : this.o.root, sub, files);
    const changes: IndexChange[] = [];
    for (const rel of files) {
      try {
        const c = this.indexFile(rel);
        if (c) changes.push(c);
      } catch (e) {
        this.o.log.warn('vault_index_failed', { path: rel, error: e instanceof Error ? e.message : String(e) });
      }
    }
    const seen = new Set(files.map((f) => f.toLowerCase()));
    const rows = (
      sub
        ? this.o.db
            .prepare("SELECT path FROM vault_files WHERE path LIKE ? ESCAPE '\\'")
            .all(`${sub.replace(/[\\%_]/g, (c) => `\\${c}`)}/%`)
        : this.o.db.prepare('SELECT path FROM vault_files').all()
    ) as { path: string }[];
    for (const r of rows) if (!seen.has(r.path.toLowerCase())) this.remove(r.path);
    if (notify && changes.length) this.o.onChange?.(changes);
    return changes;
  }

  /** Re-checks the paths the watcher reported. */
  flush(): IndexChange[] {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const paths = [...this.pending];
    this.pending.clear();
    if (paths.length) this.o.onPaths?.(paths);
    const changes: IndexChange[] = [];
    for (const rel of paths) {
      let st;
      try {
        st = lstatSync(absOf(this.o.root, rel));
      } catch {
        this.removeUnder(rel);
        continue;
      }
      try {
        if (st.isDirectory()) changes.push(...this.scan(rel, false));
        else {
          const c = this.indexFile(rel);
          if (c) changes.push(c);
        }
      } catch (e) {
        this.o.log.warn('vault_index_failed', { path: rel, error: e instanceof Error ? e.message : String(e) });
      }
    }
    if (changes.length) this.o.onChange?.(changes);
    return changes;
  }

  /** Watches the vault for changes (Windows and macOS watch a folder tree natively). */
  watch(): void {
    if (this.watcher) return;
    try {
      this.watcher = watch(this.o.root, { recursive: true }, (_event, name) => {
        if (!name) return;
        const rel = String(name).split(path.sep).join('/');
        if (isHiddenRel(rel)) return;
        this.pending.add(rel);
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => this.flush(), DEBOUNCE_MS);
      });
      this.watcher.on('error', (e) => this.o.log.warn('vault_watch_error', { error: String(e) }));
    } catch (e) {
      this.o.log.warn('vault_watch_failed', { error: e instanceof Error ? e.message : String(e) });
    }
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.watcher?.close();
    this.watcher = null;
  }
}
