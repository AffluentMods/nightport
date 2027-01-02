// The thread the store of saved copies lives in (copies.ts starts it). One call after the other; only the first copy
// of a folder and the tidying pause between their parts, so that an AI's step in another chat doesn't wait for them.
import { parentPort, workerData } from 'node:worker_threads';
import { problemOf, type StoreOptions, UndoStore } from './store';
import { type Answer, PROBLEMS } from './types';

export type Call = {
  [K in keyof Calls]: { n: number; name: K; args: Parameters<Calls[K]>; stop?: Int32Array };
}[keyof Calls];

/** What the other side may ask for. */
export type Calls = Pick<
  UndoStore,
  | 'baseline'
  | 'ready'
  | 'standing'
  | 'place'
  | 'look'
  | 'turnStart'
  | 'turnEnd'
  | 'beside'
  | 'besideEnd'
  | 'beforeStep'
  | 'afterStep'
  | 'beforeCommand'
  | 'kept'
  | 'turns'
  | 'changes'
  | 'lines'
  | 'plan'
  | 'planTo'
  | 'undo'
  | 'undoTo'
  | 'bringBack'
  | 'finish'
  | 'notKept'
  | 'tidy'
  | 'limits'
  | 'forget'
  | 'freeBig'
  | 'space'
  | 'close'
>;

export type Said = { n: number; answer: Answer<unknown> } | { n: number; done: number; all: number };

const { dir, options } = workerData as { dir: string; options: StoreOptions };
let store: UndoStore | null = null;
const long: { n: number; work: Generator<void, unknown> }[] = [];

const say = (said: Said) => parentPort!.postMessage(said);
/** Opened at the first call, and tried again at the next one when it couldn't be. */
const open = () => (store ??= new UndoStore(dir, options));

function pump(): void {
  const first = long[0];
  if (!first) return;
  try {
    const r = first.work.next();
    if (r.done) {
      long.shift();
      say({ n: first.n, answer: { ok: true, value: r.value } });
    }
  } catch (e) {
    long.shift();
    say({ n: first.n, answer: { ok: false, problem: problemOf(e) } });
  }
  if (long.length) setImmediate(pump);
}

function later(n: number, work: Generator<void, unknown>): void {
  long.push({ n, work });
  if (long.length === 1) setImmediate(pump);
}

parentPort!.on('message', ({ n, name, args, stop }: Call) => {
  try {
    if (name === 'close') {
      for (const l of long.splice(0))
        say({ n: l.n, answer: { ok: false, problem: { code: 'stopped', text: PROBLEMS.stopped } } });
      store?.close();
      store = null;
      say({ n, answer: { ok: true, value: null } });
      parentPort!.close();
      return;
    }
    const s = open();
    if (name === 'baseline')
      later(
        n,
        s.looking(args[0], {
          first: true,
          stop: () => stop !== undefined && Atomics.load(stop, 0) === 1,
          progress: (done, all) => say({ n, done, all }),
        }),
      );
    else if (name === 'tidy') later(n, s.tidying(...args));
    else if (name === 'forget') later(n, s.forgetting(...args));
    else if (name === 'freeBig') later(n, s.freeing());
    else say({ n, answer: { ok: true, value: (s[name] as (...a: unknown[]) => unknown)(...args) } });
  } catch (e) {
    say({ n, answer: { ok: false, problem: problemOf(e) } });
  }
});
