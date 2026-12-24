// The system's watches on folders. Before Node says a name that changed, it looks at it on the disk: about 2 ms
// each on a full PC. So a build or an install in one watched project took most of the window's thread, whatever
// was then done with the names. A thread of its own keeps the watches (folder-watch-worker.cjs), and only names
// that count come over. What a watch means is in watch-folder.ts. No Electron imports.
import { watch } from 'node:fs';
import { Worker } from 'node:worker_threads';
import worker from './folder-watch-worker.cjs?raw';

/**
 * Which names count. Whoever is told them may still pass some over: this only says what is never worth it. That
 * something of that kind changed is told as '.', every few seconds at most; on Linux not for the `never` folders,
 * which aren't watched there at all.
 */
export interface Worth {
  /** Nothing in a folder with one of these names does, nor in one whose name starts with a dot. */
  never: readonly string[];
  /** But everything in this one at the top does (in lower case). */
  always?: string;
  /** Else notes do, and what may be a folder that came or went: one with an ending in its name too, if this is set. */
  dotted?: boolean;
}

export interface Hears {
  /** A path in the folder as the system writes it, or null when it lost count of what changed. */
  seen(event: string, name: string | null): void;
  /** The watch is over: it broke or was never opened, or without an error its folder went. */
  over(error?: unknown): void;
}

export interface Watching {
  close(): void;
  /** Ends when it is open, or over; null when it is open already. */
  opening: Promise<void> | null;
  /** Ends once what it named until now was told; left out when nothing is kept back. */
  told?(): Promise<void>;
}

export type Watch = (dir: string, o: { recursive: boolean; worth?: Worth }, hears: Hears) => Watching;

/** In this thread, and every name. */
export const watchHere: Watch = (dir, { recursive }, hears) => {
  const w = watch(dir, { recursive }, (event, name) => hears.seen(event, name));
  w.on('error', (e) => hears.over(e));
  return { close: () => w.close(), opening: null };
};

interface Said {
  n: number;
  open?: true;
  over?: true;
  error?: object;
  names?: [name: string, event: string][];
  lost?: boolean;
  told?: true;
  /** What was thrown at the thread the first time; it goes on. */
  trouble?: string;
}

/** Starts the thread. When it can't start, or ends, folders are watched in this one: `failed` hears it, for the log. */
export function watchApart(failed: (error: string) => void): Watch {
  const live = new Map<number, { hears: Hears; opened(): void; waiting: (() => void)[] }>();
  let last = 0;
  let thread: Worker | null = null;

  const alone = (error: string) => {
    if (!thread) return;
    thread = null;
    const all = [...live.values()];
    live.clear();
    failed(error);
    // As if their folders had gone: each is watched again soon, and what changed meanwhile looked for.
    for (const { hears, opened, waiting } of all) {
      hears.over();
      opened();
      for (const go of waiting) go();
    }
  };
  try {
    thread = new Worker(worker, { eval: true });
    thread.unref();
    thread.once('error', (e: unknown) => alone(e instanceof Error ? e.message : String(e)));
    thread.once('exit', (code) => alone(`it ended (${code})`));
    thread.on('message', ({ n, open, over, error, names, lost, told, trouble }: Said) => {
      if (trouble !== undefined) return failed(`it goes on after: ${trouble}`);
      const one = live.get(n);
      if (!one) return;
      if (open) one.opened();
      // Any of these may close it: it hears nothing after that.
      if (lost) one.hears.seen('change', null);
      for (const [name, event] of names ?? []) if (live.has(n)) one.hears.seen(event, name);
      if (told) one.waiting.shift()?.();
      if (!over || !live.delete(n)) return;
      one.hears.over(error && Object.assign(new Error(), error));
      one.opened();
      for (const go of one.waiting) go();
    });
  } catch (e) {
    thread = null;
    failed(e instanceof Error ? e.message : String(e));
  }

  return (dir, o, hears) => {
    if (!thread) return watchHere(dir, o, hears);
    const n = ++last;
    let opened!: () => void;
    const opening = new Promise<void>((done) => (opened = done));
    const waiting: (() => void)[] = [];
    live.set(n, { hears, opened, waiting });
    thread.postMessage({ n, dir, ...o });
    return {
      opening,
      told: () =>
        new Promise((go) => {
          if (!live.has(n) || !thread) return go();
          waiting.push(go);
          thread.postMessage({ n, tell: true });
        }),
      close() {
        if (!live.delete(n)) return;
        opened();
        for (const go of waiting) go();
        thread?.postMessage({ n, close: true });
      },
    };
  };
}
