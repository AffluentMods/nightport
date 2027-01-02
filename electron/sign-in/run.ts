// One program asked one thing, with a time limit, and nothing of it left afterwards. What it is asked goes in by its
// input, never on its command line. No Electron imports.
import { type ChildProcess, spawn, type SpawnOptions } from 'node:child_process';
import { endTree } from '../process-tree';
import { programCommand } from '../subscriptions/exe';
import type { Said } from './programs';

/** What is kept of an answer: these programs say a few lines. */
const MAX_SAID = 512 * 1024;
/** How long an ended program may take to be gone. */
const GONE_MS = 5000;

/** How long what it said last may still be on its way. */
const LAST_WORDS_MS = 500;

const WIN = process.platform === 'win32';

export type Start = (file: string, args: string[], options: SpawnOptions) => ChildProcess;

/** Comes back when the program has ended, or couldn't start. */
export const ended = (child: ChildProcess): Promise<number | null> =>
  new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode) return resolve(child.exitCode);
    child.once('exit', (code) => resolve(code));
    child.once('error', () => resolve(null));
  });

/**
 * Told once when it ended by itself or was ended, with what it said last. Not by `close` alone: that waits for everybody
 * who holds its output, and the browser a sign-in opened can be one of them until it is closed.
 */
export function whenOver(child: ChildProcess, over: (code: number | null) => void): void {
  let told = false;
  const tell = () => {
    if (told) return;
    told = true;
    over(child.exitCode);
  };
  child.once('close', tell);
  child.once('exit', () => setTimeout(tell, LAST_WORDS_MS));
}

const within = (gone: Promise<unknown>, ms: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    void gone.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });

/**
 * Ends this one program and nothing it started. For a sign-in: the browser it opened can be its child, with all my
 * other tabs in it. None of the three starts anything else there.
 */
export async function endOnly(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode) return;
  const gone = ended(child);
  child.kill();
  const sure = setTimeout(() => child.kill('SIGKILL'), 1500);
  await within(gone, GONE_MS);
  clearTimeout(sure);
}

export interface Asked {
  /** Ended before it was through: the time was up, or `stop` was called. */
  cut: boolean;
  said: Said;
  /** It couldn't be started at all. */
  failed: boolean;
}

/** Runs it to its end, or to the end of its time. `stop` ends it early. */
export function ask(
  file: string,
  args: string[],
  o: { input?: string; env?: NodeJS.ProcessEnv; cwd?: string; limitMs: number; start?: Start },
): { answer: Promise<Asked>; stop(leaving?: boolean): void } {
  const [program, all] = programCommand(file, args);
  const said: Said = { code: null, out: '', err: '' };
  let child: ChildProcess;
  try {
    child = (o.start ?? spawn)(program, all, {
      cwd: o.cwd,
      env: o.env,
      windowsHide: true,
      detached: !WIN,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch {
    return { answer: Promise.resolve({ cut: false, said, failed: true }), stop: () => undefined };
  }
  let cut = false;
  let over: () => void = () => undefined;
  const stop = (leaving = false) => {
    if (cut) return;
    cut = true;
    const gone = ended(child);
    endTree(child, leaving);
    void within(gone, GONE_MS).then(() => over());
  };
  const answer = new Promise<Asked>((resolve) => {
    const timer = setTimeout(() => stop(), o.limitMs);
    const finish = (failed: boolean) => {
      clearTimeout(timer);
      resolve({ cut, said, failed });
    };
    over = () => finish(false);
    child.stdout?.setEncoding('utf8').on('data', (d: string) => (said.out = (said.out + d).slice(-MAX_SAID)));
    child.stderr?.setEncoding('utf8').on('data', (d: string) => (said.err = (said.err + d).slice(-MAX_SAID)));
    child.stdin?.on('error', () => undefined);
    child.on('error', () => finish(!child.pid));
    whenOver(child, (code) => {
      said.code = code;
      finish(false);
    });
    child.stdin?.end(o.input ?? '');
  });
  return { answer, stop };
}
