// Keeps the wait for the disk out of the window's thread. What is written goes to the database's journal (its -wal
// file) first, which is quick. Now and then SQLite copies the journal back into the database, and does that inside
// whichever write comes next, with the disk told to finish twice: on a busy disk that held the window for up to
// some seconds. Here a thread of its own does it (checkpoint-worker.cjs). No Electron imports.
import type { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import type { Logger } from '../log';
import worker from './checkpoint-worker.cjs?raw';

/** SQLite's own measure, in pages of 4 KB: with this many in the journal the next write copies them back. */
const PAGES_ALONE = 1000;
/** The same while the thread does it: only for when it doesn't get to it (256 MB). */
const PAGES_WITH_HELP = 65_536;
/** From this many on the thread copies them back, at the next quiet moment (8 MB). */
const PAGES_ENOUGH = 2000;
/** How long the journal file is made at the first quiet moment: what is written between two copies mostly fits. */
const ROOM_MB = 16;
/** How long the way out waits for the thread to let go of the file. */
const CLOSE_MS = 3000;

export interface CheckpointTimes {
  /** How often it looks whether something was written. */
  lookMs?: number;
  /** Nothing written for this long counts as a quiet moment. */
  quietMs?: number;
  /** With fewer pages than this in the journal nothing is copied. */
  pages?: number;
  /** After this long without a quiet moment it is done anyway: whoever writes while the disk is asked to finish waits too. */
  longMs?: number;
  /** How long making the journal file long may keep others from writing. */
  roomMs?: number;
}

/**
 * Hands the copying back to a thread of its own. The answer ends that: call it before the database is closed, or
 * the journal stays beside it. If the thread can't start or fails, SQLite does it as it always did.
 */
export function copyBackApart(db: DatabaseSync, file: string, log: Logger, times: CheckpointTimes = {}): () => void {
  const closed = new Int32Array(new SharedArrayBuffer(4));
  let over = false;
  const alone = (error: string) => {
    if (over) return;
    over = true;
    log.warn('db_copy_thread_failed', { error });
    db.exec(`PRAGMA wal_autocheckpoint = ${PAGES_ALONE}`);
  };
  let thread: Worker;
  try {
    thread = new Worker(worker, {
      eval: true,
      workerData: {
        file,
        closed,
        lookMs: 500,
        quietMs: 1000,
        longMs: 600_000,
        pages: PAGES_ENOUGH,
        roomMb: ROOM_MB,
        roomMs: 100,
        ...times,
      },
    });
  } catch (e) {
    alone(e instanceof Error ? e.message : String(e));
    return () => undefined;
  }
  thread.unref();
  thread.once('error', (e: unknown) => alone(e instanceof Error ? e.message : String(e)));
  thread.once('exit', (code) => alone(`it ended (${code})`));
  thread.once('message', () => {
    if (over) return;
    db.exec(`PRAGMA wal_autocheckpoint = ${PAGES_WITH_HELP}`);
    log.info('db_copy_thread_ready');
  });
  return () => {
    if (over) return;
    over = true;
    thread.postMessage('close');
    Atomics.wait(closed, 0, 0, CLOSE_MS);
  };
}
