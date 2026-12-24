// Long work on the thread that also answers my typing, done a little at a time. No Electron imports.

/** Names work to the freeze recorder (perf-monitor.ts); the answer ends it. */
export type Op = (name: string) => () => void;

/** How long the window may be kept waiting at a time. */
const SLICE_MS = 12;

/** Runs something in one go, named in the log if it holds up the window. */
export function named<T>(op: Op | undefined, name: string, work: () => T): T {
  const done = op?.(name);
  try {
    return work();
  } finally {
    done?.();
  }
}

/** Runs work that yields wherever it can stop, giving way to the window after each slice. */
export async function inSlices<T>(work: Generator<unknown, T>, name: string, op?: Op): Promise<T> {
  for (;;) {
    const step = named(op, name, () => {
      const until = performance.now() + SLICE_MS;
      let s = work.next();
      while (!s.done && performance.now() < until) s = work.next();
      return s;
    });
    if (step.done) return step.value;
    await new Promise<void>((turn) => setImmediate(turn));
  }
}

/** The same in one go, for whoever can't wait. */
export function atOnce<T>(work: Generator<unknown, T>): T {
  let s = work.next();
  while (!s.done) s = work.next();
  return s.value;
}
