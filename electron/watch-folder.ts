// Watches a folder that may be deleted, or replaced by another, while it is watched. When a watched folder
// is deleted Windows doesn't say so with an error: it reports a change to the folder itself, tens of
// thousands of times a second and without end, which keeps a processor core busy and whoever waits for quiet
// waiting for ever. So a watch that hears of its own folder closes, and opens again once a folder is there.
// A folder that is only renamed says nothing at all, and its watch goes with it: so every now and then a look
// tells whether the folder in this place is still the same one. No Electron imports.
import { type BigIntStats, statSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { type Watch, watchHere, type Watching, type Worth } from './watches';

const LOOK_AGAIN_MS = 10_000;
/** A watch that lasted less than this broke at once: after a few of those only look() tries again. */
const LASTED_MS = 60_000;
const BROKEN_TRIES = 3;
/** Another folder each time, this many looks in a row: it is the drive that gives a new number every time. */
const FICKLE = 3;
/** So long a watch is waited for that another thread opens: one folder on a drive that is away holds up the next. */
const OPEN_MS = 5000;
/** And so long for what it saw and has not said yet. */
const TOLD_MS = 500;

export interface FolderWatchOpts {
  dir: string;
  recursive?: boolean;
  /** What watches: this thread when left out (watches.ts). `worth` says which names count there. */
  watch?: Watch;
  worth?: Worth;
  /** Something changed: the path in the folder, with forward slashes, or '' when the system named none. */
  seen(event: string, rel: string): void;
  /** The folder is watched again after a gap, or another folder took its place: anything may have changed. */
  back(): void;
  /** The folder isn't there: said once, until it is watched again. */
  gone?(): void;
  /** The folder can't be watched, or the watch broke. */
  failed(error: unknown): void;
  /** How often to look whether the folder is there, and the same. */
  lookAgainMs?: number;
}

/** Which folder it is, whatever its name. */
export interface FolderId {
  ino: bigint;
  /** When it was made, or 0 on a drive that doesn't know. */
  born: bigint;
}

const idFrom = (st: BigIntStats): FolderId | null => (st.isDirectory() ? { ino: st.ino, born: st.birthtimeNs } : null);

const idOf = (dir: string): FolderId | null => {
  try {
    return idFrom(statSync(dir, { bigint: true }));
  } catch {
    return null;
  }
};

/** Linux gives the number of a deleted folder to the next one made, so the number alone doesn't tell. */
const same = (a: FolderId, b: FolderId) => a.ino === b.ino && a.born === b.born;

/**
 * Asks off this thread which folder is there, one watch after another: on a drive that is away an answer can
 * take many seconds, and the whole app has only a few threads for its files.
 */
let line: Promise<unknown> = Promise.resolve();
const ask = (dir: string): Promise<{ id: FolderId | null; took: number }> => {
  const answer = line.then(async () => {
    const from = performance.now();
    const id = await stat(dir, { bigint: true }).then(idFrom, () => null);
    return { id, took: performance.now() - from };
  });
  line = answer;
  return answer;
};

/** Which folder is there, asked off this thread; null when there is none. */
export const folderId = async (dir: string): Promise<FolderId | null> => (await ask(dir)).id;

export class FolderWatch {
  private watcher: Watching | null = null;
  private opening: Promise<void> | null = null;
  private id: FolderId | null = null;
  private openedAt = 0;
  /** Whether it was tried before: from the second time on there was a gap. */
  private tried = false;
  private broken = 0;
  private swaps = 0;
  /** What the look before this one saw. */
  private last: FolderId | null = null;
  private missing = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(private readonly o: FolderWatchOpts) {}

  private get every(): number {
    return this.o.lookAgainMs ?? LOOK_AGAIN_MS;
  }

  /**
   * Watches the folder that is there now: opens, or opens again when it was replaced. With `there` false
   * whoever calls knows it is missing: it is only waited for. With `seen` they know which folder it is.
   */
  look(there = true, seen?: FolderId): void {
    if (this.closed) return;
    const id = there ? (seen ?? idOf(this.o.dir)) : null;
    if (!id) return this.gone();
    if (this.watcher && this.still(id)) return;
    this.open(id);
  }

  /**
   * Ends when what changes from now on is seen, or there is nothing to see. When that takes too long it ends
   * before, and back() tells once it is.
   */
  opened(): Promise<void> {
    return this.opening ?? Promise.resolve();
  }

  /** Ends when what it saw until now was told, or that takes too long. */
  async told(): Promise<void> {
    const all = this.watcher?.told?.();
    if (!all) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([all, new Promise<void>((late) => (timer = setTimeout(late, TOLD_MS)))]);
    clearTimeout(timer);
  }

  close(): void {
    this.closed = true;
    this.drop();
  }

  /** Whether the folder watched is the one that is there now. */
  private still(id: FolderId): boolean {
    const twice = this.last !== null && same(id, this.last);
    this.last = id;
    if (this.id && same(id, this.id)) {
      this.swaps = 0;
      return true;
    }
    // Seen twice now: the drive doesn't give a new number every time after all.
    if (twice) this.swaps = 0;
    if (this.swaps >= FICKLE) return true;
    this.swaps += 1;
    return false;
  }

  private open(id: FolderId): void {
    this.drop();
    const gap = this.tried;
    this.tried = true;
    let w: Watching;
    try {
      const { dir, recursive = false, worth } = this.o;
      w = (this.o.watch ?? watchHere)(
        dir,
        { recursive, ...(worth ? { worth } : {}) },
        {
          seen: (event, name) => {
            if (this.watcher !== w) return;
            if (this.isEnd(event, name)) this.lost(w);
            else this.o.seen(event, (name ?? '').split(path.sep).join('/'));
          },
          over: (e) => this.lost(w, e),
        },
      );
    } catch (e) {
      this.broke(e);
      return;
    }
    this.watcher = w;
    this.id = id;
    this.missing = false;
    this.openedAt = performance.now();
    this.lookLater();
    this.opening = w.opening && this.untilOpen(w, w.opening, gap);
    if (!w.opening && gap) this.o.back();
  }

  private untilOpen(w: Watching, opening: Promise<void>, gap: boolean): Promise<void> {
    return new Promise((done) => {
      let late = false;
      const timer = setTimeout(() => {
        late = true;
        done();
      }, OPEN_MS);
      timer.unref();
      void opening.then(() => {
        clearTimeout(timer);
        done();
        if (this.watcher === w && (gap || late)) this.o.back();
      });
    });
  }

  /** Whether this is the word of the folder's own end, not of something in it. */
  private isEnd(event: string, name: string | null): boolean {
    // Windows lost count of what changed: nothing is known.
    if (name === null) return false;
    // Windows gives the folder's own full path.
    if (path.isAbsolute(name)) return true;
    // Linux gives no name, or with a watch on this folder alone the folder's own, which something in it may have too.
    if (event !== 'rename' || (name && name !== path.basename(this.o.dir))) return false;
    const id = idOf(this.o.dir);
    return !id || !this.id || !same(id, this.id);
  }

  /** No folder there now: it is waited for. */
  private gone(ms = this.every): void {
    this.tried = true;
    this.unwatch();
    if (!this.timer) this.lookLater(ms);
    if (this.missing) return;
    this.missing = true;
    this.o.gone?.();
  }

  private unwatch(): void {
    const w = this.watcher;
    this.watcher = null;
    w?.close();
  }

  private drop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.unwatch();
  }

  private lost(w: Watching, error?: unknown): void {
    if (this.watcher !== w) return;
    const lasted = performance.now() - this.openedAt >= LASTED_MS;
    this.drop();
    if (lasted) this.broken = 0;
    // Some systems do give an error for a deleted folder.
    if (error === undefined || !idOf(this.o.dir)) this.lookLater();
    else this.broke(error);
  }

  private broke(error: unknown): void {
    this.broken += 1;
    if (this.broken === 1) this.o.failed(error);
    if (this.broken < BROKEN_TRIES) this.lookLater();
  }

  private lookLater(ms = this.every): void {
    if (this.closed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      const w = this.watcher;
      void ask(this.o.dir).then(({ id, took }) => {
        // Closed, or somebody looked meanwhile.
        if (this.closed || this.timer || this.watcher !== w) return;
        // A drive that takes long to answer is asked less often.
        const next = Math.max(this.every, took * 5);
        if (!id) this.gone(next);
        else if (w && this.still(id)) this.lookLater(next);
        else this.open(id);
      });
    }, ms);
    this.timer.unref();
  }
}
