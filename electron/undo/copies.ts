// What the rest of the app uses of the saved copies: each call goes to the store's own thread (undo-worker.ts) and
// comes back as an answer, never as an error, so an AI's work goes on whatever happens here. No Electron imports.
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { StoreOptions } from './store';
import { type Answer, type ProblemCode, PROBLEMS, type UndoCopies, UndoProblem } from './types';
import type { Call, Calls, Said } from './undo-worker';

/** An AI waits for these. When the thread is busy for longer, it goes on without a copy. */
const WAIT_MS = 45_000;
const CLOSE_MS = 3000;

const no = (code: ProblemCode, text = PROBLEMS[code]): Answer<never> => ({ ok: false, problem: { code, text } });

/** Where the built thread lies. In the packaged app it is beside the archive, not in it. */
export const undoWorkerFile = (buildDir: string): string =>
  path
    .join(buildDir, 'undo-worker.cjs')
    .replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);

/**
 * `dir`: the store's own folder, outside every project. `key`: asked for when it is first needed, and again after
 * it failed (undoKey in key.ts). `failed`: for the log; it never names a file.
 */
export function openUndoCopies(
  worker: string,
  dir: string,
  key: () => Uint8Array,
  options: Omit<StoreOptions, 'key'> & { waitMs?: number } = {},
  failed: (error: string) => void = () => undefined,
): UndoCopies {
  const { waitMs = WAIT_MS, ...rest } = options;
  let thread: Worker | null = null;
  let closed = false;
  let last = 0;
  const waiting = new Map<
    number,
    { answer(a: Answer<unknown>): void; progress?: (done: number, all: number) => void }
  >();

  const start = (): Worker => {
    const t = new Worker(worker, { workerData: { dir, options: { ...rest, key: key() } } });
    t.unref();
    const over = (error: string) => {
      if (thread !== t) return;
      thread = null;
      if (!closed) failed(error);
      for (const w of [...waiting.values()]) w.answer(no('stopped'));
      waiting.clear();
    };
    t.on('error', (e: unknown) => over(e instanceof Error ? e.message : String(e)));
    t.on('exit', (code) => over(`it ended (${code})`));
    t.on('message', (said: Said) => {
      const w = waiting.get(said.n);
      if (!w) return;
      if ('done' in said) w.progress?.(said.done, said.all);
      else {
        waiting.delete(said.n);
        if (!waiting.size) t.unref();
        w.answer(said.answer);
      }
    });
    return t;
  };

  const ask = <K extends keyof Calls>(
    name: K,
    args: Parameters<Calls[K]>,
    more: {
      stop?: Int32Array;
      progress?: (done: number, all: number) => void;
      late?: (a: Answer<ReturnType<Calls[K]>>) => void;
    } = {},
  ): Promise<Answer<ReturnType<Calls[K]>>> =>
    new Promise((resolve) => {
      if (closed) return resolve(no('stopped'));
      try {
        thread ??= start();
      } catch (e) {
        return resolve(e instanceof UndoProblem ? no(e.code, e.message) : no('store'));
      }
      const n = ++last;
      let timer: NodeJS.Timeout | undefined;
      if (more.late)
        timer = setTimeout(() => {
          waiting.set(n, { answer: (a) => more.late!(a as Answer<ReturnType<Calls[K]>>) });
          resolve(no('slow'));
        }, waitMs);
      waiting.set(n, {
        progress: more.progress,
        answer: (a) => {
          clearTimeout(timer);
          resolve(a as Answer<ReturnType<Calls[K]>>);
        },
      });
      thread.ref();
      thread.postMessage({ n, name, args, stop: more.stop } as unknown as Call);
    });
  const nothing = () => undefined;

  return {
    baseline(folder, { onProgress, signal } = {}) {
      const stop = new Int32Array(new SharedArrayBuffer(4));
      const end = () => Atomics.store(stop, 0, 1);
      if (signal?.aborted) end();
      signal?.addEventListener('abort', end, { once: true });
      return ask('baseline', [folder], { stop, progress: onProgress }).finally(() =>
        signal?.removeEventListener('abort', end),
      );
    },
    look: (folder) => ask('look', [folder], { late: nothing }),
    ready: (folder) => ask('ready', [folder], { late: nothing }),
    standing: (folder) => ask('standing', [folder], { late: nothing }),
    place: (folder) => ask('place', [folder]),
    turnStart: (folder, chat, label) =>
      ask('turnStart', [folder, chat, label], {
        // Nobody knows of this turn any more.
        late: (a) => void (a.ok && ask('turnEnd', [a.value.turn])),
      }),
    turnEnd: (turn) => ask('turnEnd', [turn]),
    beside: (folder, chat) => ask('beside', [folder, chat]),
    besideEnd: (turn) => ask('besideEnd', [turn]),
    beforeStep: (turn, files) => ask('beforeStep', [turn, files], { late: nothing }),
    afterStep: (turn, files) => ask('afterStep', [turn, files], { late: nothing }),
    beforeCommand: (turn) => ask('beforeCommand', [turn], { late: nothing }),
    kept: (files) => ask('kept', [files], { late: nothing }),
    turns: (folder, limit, chat) => ask('turns', [folder, limit, chat]),
    changes: (turn) => ask('changes', [turn]),
    lines: (turns, file) => ask('lines', [turns, file]),
    plan: (turn, inside) => ask('plan', [turn, inside]),
    planTo: (turn, inside) => ask('planTo', [turn, inside]),
    undo: (turn, also, only) => ask('undo', [turn, also, only]),
    undoTo: (turn, also, inside) => ask('undoTo', [turn, also, inside]),
    bringBack: (undo, also, inside) => ask('bringBack', [undo, also, inside]),
    finish: (undo, also, inside) => ask('finish', [undo, also, inside]),
    notKept: (folder) => ask('notKept', [folder]),
    tidy: () => ask('tidy', []),
    limits(days, capBytes) {
      // A thread that has to start again starts with these.
      Object.assign(rest, { days, capBytes });
      return ask('limits', [days, capBytes]);
    },
    forget: (folders, how) => ask('forget', [folders, how]),
    freeBig: () => ask('freeBig', []),
    space: () => ask('space', []),
    async close() {
      if (!thread) {
        closed = true;
        return;
      }
      const t = thread;
      const asked = ask('close', []);
      closed = true;
      await Promise.race([asked, new Promise((r) => setTimeout(r, CLOSE_MS).unref())]);
      await t.terminate();
    },
  };
}
