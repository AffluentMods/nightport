// Short programs that say something and end: git, adb, an AI's own status command. Windows makes a program
// inside the call that starts it: 20 to 500 ms each on a full PC, and in the window's thread every key waited
// for that. So a thread of its own starts them (programs-worker.cjs), in the order they were asked for. What
// runs on beside the app (a chat's program, an emulator) is started where it is used. No Electron imports.
import { ChildProcess, execFile, type ExecFileOptions } from 'node:child_process';
import { SHARE_ENV, Worker } from 'node:worker_threads';
import { isModelProgram, NICE } from './chat-priority';
import { ownEnv } from './lying-programs';
import worker from './programs-worker.cjs?raw';

export interface ProgramOptions {
  cwd?: string;
  /** This process's own when left out. */
  env?: NodeJS.ProcessEnv;
  /** After so many ms it is ended. */
  timeout?: number;
  maxBuffer?: number;
  /** What it reads as its input, which ends there: for more than a command line holds. */
  input?: string;
}

/** What execFile gives: `code` is the exit code, or a word such as ENOENT when it never started. */
export type ProgramError = Error & { code?: number | string | null; killed?: boolean; signal?: string | null };

export interface Ran<Out = string> {
  error: ProgramError | null;
  stdout: Out;
  stderr: string;
}

interface Job {
  n: number;
  file: string;
  args: string[];
  options: ExecFileOptions & { encoding: 'utf8' | 'buffer' };
  input?: string;
  answer(ran: Ran<string | Uint8Array>): void;
  /** It couldn't even be tried (a command line that is too long, say): execFile throws then. */
  refuse(e: Error): void;
}

interface Answer extends Ran<string | Uint8Array> {
  n: number;
  refused?: object;
}

const rebuilt = (facts: object): ProgramError => Object.assign(new Error(), facts);

/** What both threads look at: the last job the thread began with, who starts a program now, whether this one waits to. */
const BEGUN = 0;
const STARTING = 1;
const WAITS = 2;
/** Who that is. */
const NOBODY = 0;
const HERE = 1;
const THERE = 2;
/** How long a start is waited for at most. */
const TURN_MS = 3000;

type Start = (this: ChildProcess, ...a: unknown[]) => unknown;

/**
 * Windows hands a new program every handle that can be inherited at that moment. With two threads starting one at
 * the same time, a chat's program got git's end of the pipe as well, and git's answer was waited for until that
 * program ended, or a minute. So from here on this thread and the other one take turns; this one goes first, and
 * waits for one start at most. Returns the way back.
 */
function takeTurns(shared: Int32Array<SharedArrayBuffer>): () => void {
  if (process.platform !== 'win32') return () => undefined;
  const proto = ChildProcess.prototype as unknown as { spawn: Start };
  const start = proto.spawn;
  const inTurn: Start = function (...a) {
    const until = performance.now() + TURN_MS;
    Atomics.store(shared, WAITS, 1);
    let mine = false;
    for (let left = TURN_MS; !mine && left > 0; left = until - performance.now()) {
      mine = Atomics.compareExchange(shared, STARTING, NOBODY, HERE) === NOBODY;
      if (!mine) Atomics.wait(shared, STARTING, THERE, left);
    }
    try {
      return start.apply(this, a);
    } finally {
      if (mine) Atomics.store(shared, STARTING, NOBODY);
      Atomics.store(shared, WAITS, 0);
      Atomics.notify(shared, STARTING);
      Atomics.notify(shared, WAITS);
    }
  };
  proto.spawn = inTurn;
  return () => {
    if (proto.spawn === inTurn) proto.spawn = start;
  };
}

/** Started from this thread, as the worker does it. */
function startHere(job: Job): void {
  try {
    const child = execFile(job.file, job.args, job.options, (error, stdout, stderr) =>
      job.answer({ error: error as ProgramError | null, stdout, stderr: String(stderr) }),
    );
    if (job.input === undefined) return;
    // One that ends before it read all of it says why itself.
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(job.input);
  } catch (e) {
    job.refuse(e as Error);
  }
}

export class Programs {
  /** BEGUN, STARTING and WAITS. */
  private readonly shared = new Int32Array(new SharedArrayBuffer(12));
  private noTurns: () => void = () => undefined;
  private readonly waiting = new Map<number, Job>();
  private last = 0;
  private thread: Worker | null = null;
  /** The thread failed, or the app is closing: from here on they are started in this one. */
  private alone = false;

  /** `failed` hears it when the thread can't start or ends by itself. */
  constructor(private readonly failed: (error: string) => void) {}

  run(file: string, args: string[], options?: ProgramOptions): Promise<Ran> {
    return this.hand(file, args, { ...options, encoding: 'utf8' }) as Promise<Ran>;
  }

  /** The same, with what it wrote as bytes (a picture). */
  async bytes(file: string, args: string[], options?: ProgramOptions): Promise<Ran<Buffer>> {
    const ran = (await this.hand(file, args, { ...options, encoding: 'buffer' })) as Ran<Uint8Array>;
    const { buffer, byteOffset, byteLength } = ran.stdout;
    return { ...ran, stdout: Buffer.from(buffer as ArrayBuffer, byteOffset, byteLength) };
  }

  /** On the way out: what is still asked is started right here, before the thread goes with the app. */
  end(): void {
    this.alone = true;
  }

  private hand(
    file: string,
    args: string[],
    { env, input, ...options }: ProgramOptions & { encoding: 'utf8' | 'buffer' },
  ): Promise<Ran<string | Uint8Array>> {
    return new Promise((answer, refuse) => {
      const job: Job = {
        n: ++this.last,
        file,
        args,
        // A copy: process.env itself can't be sent to a thread. Nor does the guard on this thread's starts count there.
        options: { ...options, windowsHide: true, env: ownEnv(env) },
        input,
        answer,
        refuse,
      };
      const thread = this.alone ? null : (this.thread ??= this.start());
      if (!thread) return startHere(job);
      this.waiting.set(job.n, job);
      // The hook on process starts (lowerChatPrograms) is this thread's alone.
      const nice = process.platform !== 'win32' && isModelProgram(file, [file, ...args]) ? NICE : 0;
      thread.postMessage({ n: job.n, file, args, options: job.options, input, nice });
    });
  }

  private start(): Worker | null {
    try {
      let why = '';
      const thread = new Worker(worker, { eval: true, workerData: { shared: this.shared }, env: SHARE_ENV });
      thread.unref();
      thread.on('message', (m: Answer) => {
        const job = this.waiting.get(m.n);
        this.waiting.delete(m.n);
        if (m.refused) job?.refuse(rebuilt(m.refused));
        else job?.answer({ error: m.error && rebuilt(m.error), stdout: m.stdout, stderr: m.stderr });
      });
      thread.once('error', (e: unknown) => (why = e instanceof Error ? e.message : String(e)));
      // Every answer it still sent is in by now.
      thread.once('exit', (code) => this.over(why || `it ended (${code})`));
      this.noTurns = takeTurns(this.shared);
      return thread;
    } catch (e) {
      this.over(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  private over(error: string): void {
    this.alone = true;
    this.thread = null;
    this.noTurns();
    const begun = Atomics.load(this.shared, BEGUN);
    const left = [...this.waiting.values()];
    this.waiting.clear();
    for (const job of left) {
      if (job.n > begun) startHere(job);
      // It may have done its work: a second commit is worse than an error that says so.
      else
        job.answer({
          error: new Error('it was cut off before it answered'),
          stdout: job.options.encoding === 'utf8' ? '' : new Uint8Array(),
          stderr: '',
        });
    }
    this.failed(error);
  }
}

let failed: (error: string) => void = () => undefined;
const shared = new Programs((error) => failed(error));

/** Runs a short program, never through a shell. Rejects only when it couldn't even be tried. */
export const runProgram = shared.run.bind(shared);
export const runProgramBytes = shared.bytes.bind(shared);
/** On the way out of the app (Programs.end). */
export const endProgramThread = () => shared.end();
/** Who hears that the thread failed: the log. */
export const onProgramThreadFailed = (to: (error: string) => void) => {
  failed = to;
};
