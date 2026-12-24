// Small files that are written all the time: the log, each chat's tool log, the status file. Such a write takes no
// time at all until the disk is busy with something else, and then it held the window for up to a second. So a
// thread of its own writes them (small-files-worker.cjs), in the order they came. No Electron imports.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { writeAtomic } from './vault/markdown';
import worker from './small-files-worker.cjs?raw';

export interface SmallFiles {
  /**
   * Adds to the end of a file. One that has `max` bytes by then is put aside first, under the first of the names
   * in `aside`; what had that name takes the next. Its folder is made when only that is missing: in the folder of
   * a chat that was deleted nothing comes back. What can't be written is dropped.
   */
  append(file: string, text: string, max: number, aside: readonly string[]): void;
  /**
   * Puts this in the file's place, in one step. `note`: one Nightport keeps up to date, so it's written only when
   * the file says something else, and its folder is made when it isn't there.
   */
  replace(file: string, text: string, failed: (error: string) => void, note?: boolean): void;
  /** Whether something in this folder is still to be written: Windows moves no folder with an open file in it. */
  busyIn(folder: string): boolean;
  /** Waits until all of it is written, or all of it in this folder: before it is deleted. */
  finish(folder?: string): void;
}

interface Job {
  n: number;
  file: string;
  text: string;
  /** Only when it is added to the end. */
  max?: number;
  aside?: readonly string[];
  /** Only when it takes the file's place. */
  note?: boolean;
}

/** How long finish() waits at most: a disk that takes longer doesn't get better by waiting. */
const FINISH_MS = 5000;

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

const within = (folder: string, file: string) => path.resolve(file).startsWith(path.resolve(folder) + path.sep);

const saysAlready = (file: string, text: string) => {
  try {
    return readFileSync(file, 'utf8') === text;
  } catch {
    return false;
  }
};

/** Does it, and again once its folder is made when that wasn't there. */
const withFolder = (file: string, write: () => void) => {
  try {
    write();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    mkdirSync(path.dirname(file));
    write();
  }
};

/** Writes them right away, in this thread. The worker does the same. */
export const writtenHere: SmallFiles = {
  append(file, text, max, aside) {
    try {
      try {
        if (statSync(file).size >= max) {
          for (let i = aside.length - 1; i > 0; i--)
            if (existsSync(aside[i - 1]!)) renameSync(aside[i - 1]!, aside[i]!);
          renameSync(file, aside[0]!);
        }
      } catch {
        // No such file yet, or somebody has it open: it gets longer then.
      }
      withFolder(file, () => appendFileSync(file, text));
    } catch {
      // Keeping a log must never break what it is about.
    }
  },
  replace(file, text, failed, note) {
    try {
      if (!note) writeAtomic(file, text);
      else if (!saysAlready(file, text)) withFolder(file, () => writeAtomic(file, text));
    } catch (e) {
      failed(words(e));
    }
  },
  busyIn: () => false,
  finish: () => undefined,
};

/**
 * Starts the thread. `end()` is for the way out: it waits for what is still to be written, and what comes after
 * that is written here. So is everything when the thread can't start or fails, what it had not done included.
 */
export function smallFilesApart(failed: (error: string) => void): SmallFiles & { end(): void } {
  /** The number of the last one that was done: the thread counts. */
  const done = new Int32Array(new SharedArrayBuffer(4));
  /** What was handed over and may not be done yet. */
  let waiting: Job[] = [];
  const answers = new Map<number, (error: string) => void>();
  let last = 0;
  let thread: Worker | null = null;

  const here = (job: Job) => {
    if (job.aside) writtenHere.append(job.file, job.text, job.max!, job.aside);
    else writtenHere.replace(job.file, job.text, answers.get(job.n)!, job.note);
    answers.delete(job.n);
  };
  const alone = (error: string) => {
    if (!thread) return;
    thread = null;
    const left = waiting.filter((j) => j.n > Atomics.load(done, 0));
    waiting = [];
    for (const job of left) here(job);
    failed(error);
  };
  const hand = (job: Omit<Job, 'n'>, answer?: (error: string) => void) => {
    const all = { ...job, n: ++last };
    if (answer) answers.set(all.n, answer);
    if (!thread) return here(all);
    const upTo = Atomics.load(done, 0);
    while (waiting.length && waiting[0]!.n <= upTo) waiting.shift();
    waiting.push(all);
    thread.postMessage(all);
  };
  /** The number of the last one still to be written in this folder; 0 when there is none. */
  const lastIn = (folder: string) => {
    const upTo = Atomics.load(done, 0);
    return waiting.findLast((j) => j.n > upTo && within(folder, j.file))?.n ?? 0;
  };
  const finish = (folder?: string) => {
    const end = folder === undefined ? last : lastIn(folder);
    const until = performance.now() + FINISH_MS;
    for (let at; thread && (at = Atomics.load(done, 0)) < end; ) {
      const left = until - performance.now();
      if (left <= 0) return;
      Atomics.wait(done, 0, at, left);
    }
  };

  try {
    thread = new Worker(worker, { eval: true, workerData: { done } });
    thread.unref();
    thread.once('error', (e: unknown) => alone(words(e)));
    thread.once('exit', (code) => alone(`it ended (${code})`));
    thread.on('message', ({ n, error }: { n: number; error: string | null }) => {
      const answer = answers.get(n);
      answers.delete(n);
      if (error !== null) answer?.(error);
    });
  } catch (e) {
    thread = null;
    // Said once the caller has what is made here: its log needs it.
    queueMicrotask(() => failed(words(e)));
  }

  return {
    append: (file, text, max, aside) => hand({ file, text, max, aside }),
    replace: (file, text, answer, note) => hand({ file, text, note }, answer),
    busyIn: (folder) => thread !== null && lastIn(folder) > 0,
    finish,
    end() {
      finish();
      thread = null;
    },
  };
}
