// The threads that touch a project's disk for the store (hands-worker.cjs). The store waits for them in one go, and
// never longer than it says: a network drive that doesn't answer costs one thread, not the app. No Electron imports.
import { MessageChannel, type MessagePort, receiveMessageOnPort, Worker } from 'node:worker_threads';
import source from './hands-worker.cjs?raw';

/** size, mtime, ctime, blocks, mode. Size -1: there is no such file. */
export type Facts = ArrayLike<number>;

export interface Listing {
  dir: string;
  error?: string;
  again?: boolean;
  /** The app's own data: not looked into. */
  own?: boolean;
  names: string;
  count: number;
  /** Null for a folder with very many files: asked for in parts. */
  facts: Float64Array | null;
  subs: string[];
  /** With a link, where it leads. */
  odd: [string, 'link' | 'git' | 'again', string?][];
}

export interface Packed {
  error?: string;
  hash: string;
  packed: number;
  raw: number;
  body: Uint8Array;
  facts: Facts;
}

/** What the plan saw at a place, looked at again right before it is changed: size and time, a link's target, no file. */
export type Now = [number, number] | string | null;

/** One of these: it is the app's own data, a link is on the way there now, where this link leads, the facts, or what went wrong. */
export interface State {
  own?: true;
  moved?: string;
  target?: string;
  facts?: Facts;
  error?: string;
}

export interface Ops {
  walk: { in: { dirs: string[]; root: string; one?: boolean }; out: { lists: Listing[]; rest: string[] } };
  facts: { in: { dir: string; names: string }; out: Float64Array };
  copy: { in: { files: string[] }; out: Packed[] };
  where: { in: { files: string[] }; out: string[][] };
  states: { in: { files: string[] }; out: State[] };
  real: { in: { file: string }; out: string };
  own: { in: { files: string[] }; out: boolean[] };
  link: { in: { file: string; to: string }; out: Facts };
  write: { in: { file: string; data: Uint8Array; run: boolean; now: Now }; out: null };
  linkBack: { in: { from: string; file: string; now: Now }; out: null };
  relink: { in: { file: string; target: string; now: Now }; out: null };
  remove: { in: { file: string; now: Now }; out: null };
}

/** `ms`: how long this one may take; a thread that takes longer is given up. */
export type Job<K extends keyof Ops = keyof Ops> = { op: K; ms?: number } & Ops[K]['in'];

export interface HandsOptions {
  key: Uint8Array;
  /** The app's own data: never listed, copied or written, in whatever spelling a path leads there. */
  never: string[];
  /** Folders in those that are none of its data. */
  except: string[];
  threads?: number;
  stallMs?: number;
  /** Tests put something slow in front. */
  script?: string;
}

interface Hand {
  worker: Worker;
  port: MessagePort;
  /** `job` is one of the run that waits now. */
  job: { n: number; job: unknown; until: number } | null;
}

/** So many threads may hang at once. With more, a folder is called slow without trying. */
const LOST_AT_MOST = 8;

export class Hands {
  private hands: Hand[] = [];
  private readonly signal = new Int32Array(new SharedArrayBuffer(4));
  private n = 0;
  private lost = 0;
  private readonly stallMs: number;

  constructor(private readonly options: HandsOptions) {
    this.stallMs = options.stallMs ?? 5000;
  }

  private start(): Hand {
    const { port1, port2 } = new MessageChannel();
    const { key, never, except } = this.options;
    const worker = new Worker(this.options.script ?? source, {
      eval: true,
      workerData: { port: port2, signal: this.signal, key, never, except },
      transferList: [port2],
    });
    // One that dies never answers, and its job is given up when its time is over.
    worker.on('error', () => undefined);
    worker.unref();
    port1.unref();
    return { worker, port: port1, job: null };
  }

  private giveUp(hand: Hand): void {
    this.hands = this.hands.filter((h) => h !== hand);
    this.lost++;
    hand.worker.once('exit', () => this.lost--);
    hand.port.close();
    void hand.worker.terminate();
  }

  /**
   * Does the jobs, as many at once as there are threads. `done` may answer with more of them. What didn't get
   * done in time comes back: because a job took too long, `until` has passed, or `stop` said so.
   */
  run<K extends keyof Ops>(
    jobs: Job<K>[],
    done: (answer: { value: Ops[K]['out'] } | { error: string }, job: Job<K>) => Job<K>[] | void,
    { until = Infinity, stop }: { until?: number; stop?: () => boolean } = {},
  ): Job<K>[] {
    const queue = [...jobs].reverse();
    const late: Job<K>[] = [];
    if (this.lost >= LOST_AT_MOST) return jobs;
    while (this.hands.length < (this.options.threads ?? 4)) this.hands.push(this.start());
    for (;;) {
      const over = performance.now() > until || stop?.() === true;
      if (over) late.push(...queue.splice(0));
      for (const h of this.hands)
        if (!h.job && queue.length) {
          const job = queue.pop()!;
          h.job = { n: ++this.n, job, until: performance.now() + (job.ms ?? this.stallMs) };
          h.port.postMessage({ n: h.job.n, job });
        }
      const busy = this.hands.filter((h) => h.job);
      if (!busy.length) return late;
      const before = Atomics.load(this.signal, 0);
      let got = false;
      for (const h of busy) {
        const m = receiveMessageOnPort(h.port)?.message as
          | { n: number; value: Ops[K]['out'] }
          | { n: number; error: string }
          | undefined;
        if (!m || m.n !== h.job!.n) continue;
        got = true;
        const job = h.job!.job as Job<K>;
        h.job = null;
        try {
          queue.push(...(done(m, job) ?? []));
        } catch (e) {
          // Nobody waits for the others' answers any more.
          this.abandon();
          throw e;
        }
      }
      if (got) continue;
      const now = performance.now();
      // What is under way when the time is over gets a moment to end.
      const ends = Math.min(...busy.map((h) => Math.min(h.job!.until, over ? until + 500 : Infinity)));
      for (const h of busy)
        if (now >= h.job!.until || (over && now >= until + 500)) {
          late.push(h.job!.job as Job<K>);
          this.giveUp(h);
          if (this.lost >= LOST_AT_MOST) return [...late, ...queue.splice(0), ...this.abandon<K>()];
          this.hands.push(this.start());
          got = true;
        }
      // Woken now and then to see whether it was stopped.
      if (!got) Atomics.wait(this.signal, 0, before, Math.max(1, Math.min(ends, over ? ends : until, now + 200) - now));
    }
  }

  private abandon<K extends keyof Ops>(): Job<K>[] {
    return this.hands
      .filter((h) => h.job)
      .map((h) => {
        this.giveUp(h);
        return h.job!.job as Job<K>;
      });
  }

  /** One job. Throws what went wrong there, with its code; ETIMEDOUT when it took too long. */
  one<K extends keyof Ops>(job: Job<K>): Ops[K]['out'] {
    let out: { value: Ops[K]['out'] } | { error: string } = { error: 'ETIMEDOUT' };
    this.run([job], (a) => void (out = a));
    if ('error' in out) throw Object.assign(new Error(`${job.op}: ${out.error}`), { code: out.error });
    return (out as { value: Ops[K]['out'] }).value;
  }

  close(): void {
    for (const h of this.hands) {
      h.port.close();
      void h.worker.terminate();
    }
    this.hands = [];
  }
}
