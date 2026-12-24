// Keeps the vault index (vault_files, vault_fts) in step with the Markdown files on disk: a full
// scan at startup, then a file watcher. Generated transcripts and index notes are left out (their
// messages are searchable already), and so is anything under a dot folder (.obsidian, .trash).
// Text is redacted before it is stored, like every message.
import { type Stats, lstatSync, readFileSync, statSync } from 'node:fs';
import { lstat, readFile, readdir, stat } from 'node:fs/promises';
import type { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type { NoteKind } from '../shared/types';
import { type Listed, eachSlowly, listDir, listDirSlowly } from '../list-dir';
import type { Logger } from '../log';
import { redactText } from '../store/redact';
import { FolderWatch } from '../watch-folder';
import type { Watch } from '../watches';
import { VAULT, absOf, classify, isHiddenRel, isMarkdownRel, isTranscriptRel } from './layout';
import { firstHeading, parseFrontMatter, prop, stripComments } from './markdown';
import { STATUS_FILE } from './status';

const MAX_FILES = 20_000;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_TEXT = 1_000_000;
const DEBOUNCE_MS = 400;
/** Up to this many paths at once are each looked up. Past it, going through whole folders is quicker. */
const FEW = 20;
/** How long the index works at a stretch before the window gets its turn. */
const SLICE_MS = 12;
/**
 * How long until the whole vault is gone through once more. When very much is written or deleted at once
 * Windows says only that something changed, over and over, and then there is nothing else for it.
 */
const WHOLE_REST_MS = 60_000;
/** How many notes go from the index in one commit. */
const AT_ONCE = 50;
/** How many notes are read before what they say is written: their texts are held until then. */
const TOGETHER = 16;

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

/** What is at a path. */
type There = 'folder' | 'file' | null;

interface Row {
  id: number;
  mtime_ms: number;
  size: number;
}

/** What was seen at a note's place, and what the index had of it then. */
interface Look {
  row: Row | undefined;
  /** Null: no note to read there. */
  st: Pick<Stats, 'size' | 'mtimeMs'> | null;
  /** Its text when it isn't the note the index has, null when it couldn't be read. */
  raw?: string | null;
}

/** Whether the index has a note as it is on the disk. */
const isSame = (row: Row | undefined, st: Stats) =>
  row !== undefined && row.mtime_ms === Math.trunc(st.mtimeMs) && row.size === st.size;

const canRead = (st: Stats) => st.isFile() && st.size <= MAX_FILE_BYTES;

const isGenerated = (raw: string) => SKIPPED.has(prop(parseFrontMatter(raw).props, 'switchboard') ?? '');

/** Whether anything is to be written for what was seen: only then is the database locked. */
const writes = ({ row, st, raw }: Look) =>
  st ? typeof raw === 'string' && (row !== undefined || !isGenerated(raw.slice(0, 4096))) : row !== undefined;

const AWAY = 'the vault went away while it was read';

export class VaultIndexer {
  private watcher: FolderWatch | null = null;
  /** Paths the watcher reported; true: made, moved, renamed or deleted (not only changed). */
  private pending = new Map<string, boolean>();
  private timer: NodeJS.Timeout | null = null;
  /** Something changed and nobody knows what: the whole vault is to be gone through. */
  private missed = false;
  private wholeAt = -Infinity;
  /** Set while that waits for its rest to be over. */
  private later: NodeJS.Timeout | null = null;
  /** The reading of what the watcher reported: one after another. */
  private reading: Promise<unknown> = Promise.resolve();
  private sliceEnds = 0;
  /** Set when a note that was to be read wasn't there. */
  private unfound = false;
  /** Ends the freeze recorder's note of the slice under way. */
  private sliceDone: (() => void) | undefined;
  private closed = false;

  constructor(
    private readonly o: {
      root: string;
      db: DatabaseSync;
      log: Logger;
      /** Called after notes were added or changed (not for removals). */
      onChange?(changes: IndexChange[]): void;
      /** Told each path the watcher names, notes or not; '' when nobody knows which changed. */
      heard?(rel: string): void;
      /** What watches the vault: this thread when left out (watches.ts). */
      watch?: Watch;
      /** Names its work to the freeze recorder (perf-monitor.ts); the answer ends it. */
      op?(name: string): () => void;
    },
  ) {}

  private existing(rel: string): Row | undefined {
    return this.o.db.prepare('SELECT id, mtime_ms, size FROM vault_files WHERE path = ?').get(rel) as Row | undefined;
  }

  private isNote(rel: string): boolean {
    return !isHiddenRel(rel) && isMarkdownRel(rel) && !isTranscriptRel(rel) && !rel.includes('/node_modules/');
  }

  /**
   * Indexes one file if it changed. Returns what changed, or null. With what was seen of it just before
   * (lookAt) the disk isn't asked again.
   */
  indexFile(rel: string, force = false, seen?: Look): IndexChange | null {
    if (!this.isNote(rel)) return null;
    const row = this.existing(rel);
    // Indexed by somebody else since it was seen: that may have been newer.
    const still =
      seen && row?.id === seen.row?.id && row?.mtime_ms === seen.row?.mtime_ms && row?.size === seen.row?.size;
    const look = still ? seen : this.lookNow(rel, row, force);
    if (!look) return null;
    const { st, raw } = look;
    if (!st) {
      if (row) this.remove(rel);
      return null;
    }
    if (typeof raw !== 'string') return null;
    const parsed = parseFrontMatter(raw);
    if (SKIPPED.has(prop(parsed.props, 'switchboard') ?? '')) {
      if (row) this.remove(rel);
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

  /** Looks at a note's place on this thread; null when nothing can be told of it. */
  private lookNow(rel: string, row: Row | undefined, force: boolean): Look | null {
    const abs = absOf(this.o.root, rel);
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      this.unfound = true;
      // On a drive that went away every note seems gone.
      return this.rootThere() ? { row, st: null } : null;
    }
    if (!canRead(st)) return { row, st: null };
    if (!force && isSame(row, st)) return { row, st };
    try {
      return { row, st, raw: readFileSync(abs, 'utf8') };
    } catch {
      return { row, st, raw: null };
    }
  }

  /** The same off this thread. */
  private async lookAt(rel: string, row: Row | undefined): Promise<Look> {
    const st = await this.at(rel);
    if (!st || !canRead(st)) return { row, st: null };
    if (isSame(row, st)) return { row, st };
    return { row, st, raw: await readFile(absOf(this.o.root, rel), 'utf8').catch(() => null) };
  }

  /** What is at a path, asked off this thread; null when nothing is. */
  private async at(rel: string): Promise<Stats | null> {
    const abs = absOf(this.o.root, rel);
    const st = await lstat(abs).catch(() => null);
    if (st) return st;
    // On a drive that went away everything seems gone, and it may be back by now.
    await this.mustBeThere();
    return lstat(abs).catch(() => null);
  }

  remove(rel: string): void {
    this.o.db.prepare('DELETE FROM vault_files WHERE path = ?').run(rel);
  }

  /**
   * The notes at a path or under it, all of them for the vault itself. The paths come from their index,
   * without a look at any note's text.
   */
  private under(rel: string): { id: number; path: string }[] {
    if (!rel) return this.o.db.prepare('SELECT id, path FROM vault_files').all() as { id: number; path: string }[];
    // '0' comes right after '/'. The column doesn't tell capitals apart, as LIKE doesn't.
    return this.o.db
      .prepare('SELECT id, path FROM vault_files WHERE path = ? OR (path > ? AND path < ?)')
      .all(rel, `${rel}/`, `${rel}0`) as { id: number; path: string }[];
  }

  /** Removes these paths and everything under them (deleted or renamed folders). */
  private async removeUnder(rels: ReadonlySet<string>): Promise<void> {
    if (!rels.size) return;
    const ids: number[] = [];
    if (rels.size <= FEW) for (const rel of rels) ids.push(...this.under(rel).map((r) => r.id));
    else {
      // A chat clearing its temp folder deletes thousands of files in one go: every path is gone
      // through once for all of them.
      const gone = new Set([...rels].map((r) => r.toLowerCase()));
      for (const row of this.under('')) {
        let at = row.path.toLowerCase();
        while (at && !gone.has(at)) at = at.slice(0, Math.max(0, at.lastIndexOf('/')));
        if (at) ids.push(row.id);
      }
    }
    // Some at a time, each its own commit. What a note was found by is taken out with it, and that takes longest.
    for (let i = 0; i < ids.length && !this.closed; i += AT_ONCE) {
      this.o.db
        .prepare('DELETE FROM vault_files WHERE id IN (SELECT value FROM json_each(?))')
        .run(JSON.stringify(ids.slice(i, i + AT_ONCE)));
      await this.breath();
    }
  }

  /** Whether a walk goes into this folder, or takes this file. A link is neither: it could lead out of the vault. */
  private takes(rel: string, { name, kind }: Listed): boolean {
    // A tool's own packages, in what a chat made, are nobody's notes.
    if (name.startsWith('.') || name === 'node_modules') return false;
    return kind === 'dir' || (kind === 'file' && isMarkdownRel(name) && !isTranscriptRel(rel));
  }

  private walk(dir: string, rel: string, out: string[]): void {
    for (const e of listDir(dir)) {
      if (out.length >= MAX_FILES) return;
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (!this.takes(childRel, e)) continue;
      if (e.kind === 'dir') this.walk(path.join(dir, e.name), childRel, out);
      else out.push(childRel);
    }
  }

  /** The same walk off this thread, the folders of one depth after those of the one before. */
  private async walkSlowly(dir: string, rel: string, out: string[]): Promise<void> {
    for (let level = [{ dir, rel }]; level.length; ) {
      const inner: typeof level = [];
      // Some hundreds at a time: the window gets its turn while the next ones are listed.
      for (let i = 0; i < level.length; i += 200) {
        const some = level.slice(i, i + 200);
        const lists = await this.away(eachSlowly(some, (f) => listDirSlowly(f.dir)));
        if (this.closed) return;
        for (const [k, list] of lists.entries())
          for (const e of list) {
            if (out.length >= MAX_FILES) return;
            const childRel = some[k]!.rel ? `${some[k]!.rel}/${e.name}` : e.name;
            if (!this.takes(childRel, e)) continue;
            if (e.kind === 'dir') inner.push({ dir: path.join(some[k]!.dir, e.name), rel: childRel });
            else out.push(childRel);
          }
      }
      level = inner;
    }
  }

  /** Lets the window have its turn when this has worked for a while. */
  private async breath(): Promise<void> {
    if (performance.now() >= this.sliceEnds) await this.away(new Promise<void>((done) => setImmediate(done)));
  }

  /** Waits for something that doesn't happen on this thread. */
  private async away<T>(until: Promise<T>): Promise<T> {
    this.sliceDone?.();
    this.sliceDone = undefined;
    try {
      return await until;
    } finally {
      this.beginSlice();
    }
  }

  private beginSlice(): void {
    this.sliceEnds = performance.now() + SLICE_MS;
    this.sliceDone = this.closed ? undefined : this.o.op?.('background:vault');
  }

  /** Brings the index in step with the disk under `sub` (the whole vault by default). */
  scan(sub = '', notify = true): IndexChange[] {
    // Away right now: what the walk doesn't see then isn't gone, though the vault may be back by its end.
    if (!this.rootThere()) {
      this.again();
      return [];
    }
    const files: string[] = [];
    this.walk(sub ? absOf(this.o.root, sub) : this.o.root, sub, files);
    const changes: IndexChange[] = [];
    for (const rel of files) {
      const c = this.tryFile(rel);
      if (c) changes.push(c);
    }
    const seen = new Set(files.map((f) => f.toLowerCase()));
    // On a drive that is away every note seems gone: they stay as they are, and are read once it is back.
    if (!this.rootThere()) this.again();
    else for (const r of this.under(sub)) if (!seen.has(r.path.toLowerCase())) this.remove(r.path);
    if (notify && changes.length) this.o.onChange?.(changes);
    return changes;
  }

  /** The same without holding up the window: for a folder that was made or moved, or the whole vault. */
  private async scanSlowly(sub: string, changes: IndexChange[]): Promise<void> {
    const files: string[] = [];
    await this.walkSlowly(sub ? absOf(this.o.root, sub) : this.o.root, sub, files);
    if (this.closed) return;
    // The drive went away meanwhile: that says nothing about the notes.
    const there = await this.away(this.rootThereLater());
    if (this.closed) return;
    if (!there) return this.again();
    await this.readFiles(files, changes);
    if (this.closed) return;
    const seen = new Set(files.map((f) => f.toLowerCase()));
    // Looked at again by itself: it may have come after the walk. One that is gone goes.
    const unseen = this.under(sub).filter((r) => !seen.has(r.path.toLowerCase()));
    await this.readFiles(
      unseen.map((r) => r.path),
      changes,
    );
  }

  /** Whether the vault can be reached now (it may be on another drive, through a link). */
  private rootThere(): boolean {
    try {
      return statSync(this.o.root).isDirectory();
    } catch {
      return false;
    }
  }

  /** The same, asked off this thread. */
  private rootThereLater(): Promise<boolean> {
    return stat(this.o.root).then(
      (st) => st.isDirectory(),
      () => false,
    );
  }

  /** Stops what is being read when the vault went away meanwhile: that says nothing about its notes. */
  private async mustBeThere(): Promise<void> {
    if (!(await this.rootThereLater())) throw new Error(AWAY);
  }

  /** The whole vault is to be gone through, after a rest: what was to be read is in nobody's list any more. */
  private again(): void {
    this.missed = true;
    this.wholeAt = performance.now();
  }

  /** Indexes these files. They are read off this thread before the database is locked for what they say. */
  private async readFiles(rels: readonly string[], changes: IndexChange[]): Promise<void> {
    for (let i = 0; i < rels.length; i += TOGETHER) {
      if (this.closed) return;
      const some = rels.slice(i, i + TOGETHER).filter((rel) => this.isNote(rel));
      const rows = some.map((rel) => this.existing(rel));
      const looks = await this.away(eachSlowly(some, (rel, k) => this.lookAt(rel, rows[k])));
      await this.write(some, looks, changes);
    }
  }

  /** Writes what was seen of these files, as many at a time as one turn takes: each turn is one commit. */
  private async write(rels: readonly string[], looks: readonly Look[], changes: IndexChange[]): Promise<void> {
    const locks = looks.some(writes);
    for (let i = 0; i < rels.length; ) {
      await this.breath();
      if (this.closed) return;
      const told = changes.length;
      this.unfound = false;
      if (locks) this.o.db.exec('BEGIN IMMEDIATE');
      try {
        do {
          const c = this.tryFile(rels[i]!, looks[i++]);
          if (c) changes.push(c);
        } while (i < rels.length && performance.now() < this.sliceEnds);
        if (this.unfound && !this.rootThere()) throw new Error(AWAY);
        if (locks) this.o.db.exec('COMMIT');
      } catch (e) {
        changes.length = told;
        // Never left open: everything else in Nightport uses this connection too.
        try {
          if (locks) this.o.db.exec('ROLLBACK');
        } catch {
          // SQLite had undone it already (a full disk).
        }
        throw e;
      }
    }
  }

  private tryFile(rel: string, seen?: Look): IndexChange | null {
    try {
      return this.indexFile(rel, false, seen);
    } catch (e) {
      this.o.log.warn('vault_index_failed', { path: rel, error: e instanceof Error ? e.message : String(e) });
      return null;
    }
  }

  /**
   * Says what is at a path now, for this many of them. Asking for a file that isn't there takes far longer
   * than listing its folder, and a chat clearing its temp folder names thousands of those in one go.
   */
  private looker(paths: number): (rel: string) => There | Promise<There> {
    const ask = async (rel: string): Promise<There> => {
      const st = await this.away(this.at(rel));
      return st && (st.isDirectory() ? 'folder' : 'file');
    };
    if (paths <= FEW) return ask;
    const folders = new Map<string, { names: Map<string, There>; lower: Set<string> } | 'ask' | null>();
    const list = async (dir: string) => {
      if (dir && (await look(dir)) !== 'folder') return null;
      try {
        const names = new Map<string, There>();
        const lower = new Set<string>();
        const at = dir ? absOf(this.o.root, dir) : this.o.root;
        for (const e of await this.away(readdir(at, { withFileTypes: true }))) {
          lower.add(e.name.toLowerCase());
          // A link, or a file kept online: left out here, so it is asked for by itself.
          if (!e.isSymbolicLink()) names.set(e.name, e.isDirectory() ? 'folder' : 'file');
        }
        return { names, lower };
      } catch {
        return 'ask';
      }
    };
    const look = async (rel: string): Promise<There> => {
      const cut = rel.lastIndexOf('/');
      const dir = rel.slice(0, Math.max(0, cut));
      const name = rel.slice(cut + 1);
      let folder = folders.get(dir);
      if (folder === undefined) folders.set(dir, (folder = await list(dir)));
      if (!folder) return null;
      if (folder === 'ask') return ask(rel);
      return folder.names.get(name) ?? (folder.lower.has(name.toLowerCase()) ? ask(rel) : null);
    };
    return look;
  }

  /** Re-checks the paths the watcher reported, a little at a time, so the window keeps answering. */
  flush(): Promise<IndexChange[]> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const run = this.reading.then(async () => {
      try {
        return await this.readPending();
      } finally {
        if (this.missed && !this.closed)
          this.later ??= setTimeout(
            () => {
              this.later = null;
              void this.flush().catch(() => undefined);
            },
            Math.max(DEBOUNCE_MS, this.wholeAt + WHOLE_REST_MS - performance.now()),
          );
      }
    });
    this.reading = run.catch((e: unknown) =>
      this.closed
        ? undefined
        : this.o.log.warn('vault_index_failed', { error: e instanceof Error ? e.message : String(e) }),
    );
    return run;
  }

  private async readPending(): Promise<IndexChange[]> {
    const pending = this.pending;
    const all = this.missed && performance.now() - this.wholeAt >= WHOLE_REST_MS;
    if (this.closed || (!pending.size && !all)) return [];
    this.pending = new Map();
    // On a drive that is away every note seems gone: they stay as they are until it is back.
    const there = await this.rootThereLater();
    if (this.closed) return [];
    if (!there) {
      this.again();
      return [];
    }
    const changes: IndexChange[] = [];
    this.beginSlice();
    try {
      if (all) {
        this.missed = false;
        pending.clear();
        await this.scanSlowly('', changes);
        this.wholeAt = performance.now();
      }
      const gone = new Set<string>();
      const files: string[] = [];
      const folders: string[] = [];
      // A folder that went, or that is read through, takes along what was named in it.
      const whole = new Set<string>();
      const isIn = (rel: string) => {
        for (let at = rel.lastIndexOf('/'); at > 0; at = rel.lastIndexOf('/', at - 1))
          if (whole.has(rel.slice(0, at))) return true;
        return false;
      };
      const look = this.looker(pending.size);
      // In this order a folder comes before what is in it.
      for (const rel of [...pending.keys()].sort()) {
        if (isIn(rel)) continue;
        const now = await look(rel);
        await this.breath();
        if (this.closed) return [];
        if (!now) {
          gone.add(rel);
          whole.add(rel);
        } else if (now === 'file') {
          if (isMarkdownRel(rel)) files.push(rel);
        }
        // Made, moved or renamed: read through. Otherwise something in it changed, and that has its
        // own event; reading the whole folder again for each one cost far more than the change.
        else if (pending.get(rel)) {
          folders.push(rel);
          whole.add(rel);
        }
      }
      if (gone.size) await this.away(this.mustBeThere());
      if (this.closed) return [];
      // Before the rest is read: a new name that differs only in its capitals counts as the same path here.
      await this.removeUnder(gone);
      for (const rel of folders) {
        if (this.closed) return [];
        await this.scanSlowly(rel, changes);
      }
      await this.readFiles(files, changes);
    } catch (e) {
      // A database that stays locked, a full disk, a drive that went away. What did get in is told.
      this.again();
      if (changes.length && !this.closed) this.o.onChange?.(changes);
      throw e;
    } finally {
      this.sliceDone?.();
      this.sliceDone = undefined;
    }
    if (changes.length && !this.closed) this.o.onChange?.(changes);
    return changes;
  }

  /** Watches the vault for changes (Windows and macOS watch a folder tree natively). */
  watch(): void {
    if (this.closed) return;
    this.watcher ??= new FolderWatch({
      dir: this.o.root,
      recursive: true,
      ...(this.o.watch ? { watch: this.o.watch } : {}),
      // A chat's folder has its title in its name, which may end in anything. `heard` is told of every file of a skill.
      worth: { never: ['node_modules'], always: VAULT.skills, dotted: true },
      seen: (event, rel) => {
        this.o.heard?.(rel);
        if (!rel) {
          this.missed = true;
          return this.flushSoon();
        }
        if (isHiddenRel(rel) || rel.split('/').includes('node_modules')) return;
        // Nightport writes these all the time, and they are never indexed.
        if (rel === STATUS_FILE || isTranscriptRel(rel)) return;
        // Another kind of file, changed: no note, and no folder that came or went.
        if (event !== 'rename' && !isMarkdownRel(rel)) return;
        this.pending.set(rel, event === 'rename' || this.pending.get(rel) === true);
        this.flushSoon();
      },
      // Whatever came and went meanwhile was not seen.
      back: () => {
        this.o.heard?.('');
        this.missed = true;
        this.wholeAt = -Infinity;
        this.flushSoon();
      },
      failed: (e) => this.o.log.warn('vault_watch_failed', { error: e instanceof Error ? e.message : String(e) }),
    });
    this.watcher.look();
  }

  private flushSoon(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush().catch(() => undefined), DEBOUNCE_MS);
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.later) clearTimeout(this.later);
    this.timer = this.later = null;
    this.watcher?.close();
    this.watcher = null;
  }
}
