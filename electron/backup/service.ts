// Backups as the window asks for them: one thing at a time, each in a thread. Putting one back only makes it
// ready here; swap.ts does it at the next start. No Electron imports: main gives the dialogs and the restart.
import { randomUUID } from 'node:crypto';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { BackupContents, BackupMade, BackupStatus } from '../shared/types';
import type { Store } from '../store/repo';
import { UserError } from '../store/repo';
import { BACKUP_EXTENSION, inWords } from './container';
import type { LookOptions, MakeOptions, PrepareOptions, Prepared } from './engine';
import { PUT_BACK, READY, lastResult, makeReady, seen } from './swap';
import { WINDOW_CHOICES, WINDOW_PICTURE, type WindowLook, theirChoices } from './window';

export type Job =
  | { kind: 'make'; input: Omit<MakeOptions, 'now' | 'free'> }
  | { kind: 'look'; input: Omit<LookOptions, 'migrations' | 'free'> }
  | { kind: 'prepare'; input: Omit<PrepareOptions, 'migrations' | 'free'> };
export type JobAnswer = { ok: true; value: unknown } | { ok: false; known: boolean; message: string; code?: string };

export const BACKUP_LAST_KEY = 'backup.last';

interface Log {
  info(event: string, data?: Record<string, unknown>): void;
  error(event: string, data?: Record<string, unknown>): void;
}

export interface BackupDeps {
  userData: string;
  dbFile: string;
  vaultRoot: string;
  app: string;
  store: Store;
  log: Log;
  /** What the window keeps of my choices, and my picture, as they are now. */
  look: () => Promise<WindowLook>;
  /** The built backup-worker.ts. */
  script: string;
}

export class Backups {
  private busy: BackupStatus['busy'] = null;
  private chosen: { contents: BackupContents; work: string } | null = null;
  private worker: Worker | null = null;
  private readonly root: string;

  constructor(private readonly deps: BackupDeps) {
    this.root = path.join(deps.userData, PUT_BACK, 'work');
    // What a run that was stopped left.
    this.drop(this.root);
  }

  status(): BackupStatus {
    return {
      last: this.deps.store.getSetting<BackupStatus['last']>(BACKUP_LAST_KEY, null),
      busy: this.busy,
      putBack: lastResult(this.deps.userData),
    };
  }

  /** The name the save dialog starts with, by the clock here. */
  name(now = new Date()): string {
    const two = (n: number) => String(n).padStart(2, '0');
    return `Nightport backup ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.${BACKUP_EXTENSION}`;
  }

  make(target: string): Promise<BackupMade> {
    return this.alone('making', async () => {
      const { dbFile, vaultRoot, app, store, log } = this.deps;
      const look = await this.deps.look();
      const work = this.folder();
      try {
        const file = target.toLowerCase().endsWith(`.${BACKUP_EXTENSION}`) ? target : `${target}.${BACKUP_EXTENSION}`;
        const made = await this.run<BackupMade>({
          kind: 'make',
          input: { dbFile, vaultRoot, work, target: file, app, look },
        });
        store.setSetting(BACKUP_LAST_KEY, { at: made.holds.made, file, bytes: made.bytes });
        log.info('backup_made', { bytes: made.bytes, chats: made.holds.chats, notes: made.holds.notes });
        return made;
      } finally {
        this.drop(work);
      }
    });
  }

  /** Checks a file and tells what is in it. Nothing changes until putBack gets its id. */
  choose(file: string): Promise<BackupContents> {
    return this.alone('looking', async () => {
      this.forget();
      const work = this.folder();
      try {
        const found = await this.run<Omit<BackupContents, 'id'>>({
          kind: 'look',
          input: { file, work, app: this.deps.app },
        });
        const contents = { ...found, id: randomUUID() };
        this.chosen = { contents, work };
        this.deps.log.info('backup_chosen', { kind: contents.kind, bytes: contents.bytes, chats: contents.chats });
        return contents;
      } catch (e) {
        this.drop(work);
        throw e;
      }
    });
  }

  /**
   * Makes the chosen one ready for the next start. Nightport must restart right after. `last` is asked once more
   * when it is prepared, and may throw: a chat can have begun meanwhile. The chosen one then stays chosen.
   */
  putBack(id: string, last: () => void = () => undefined): Promise<void> {
    return this.alone('preparing', async () => {
      const chosen = this.chosen;
      if (!chosen || chosen.contents.id !== id) throw new UserError('Choose the backup again.', 'backup_not_chosen');
      const { userData, dbFile, vaultRoot, store, log } = this.deps;
      const done = await this.run<Prepared>({
        kind: 'prepare',
        input: { work: chosen.work, dbFile, vaultRoot, generalDir: path.join(vaultRoot, '.workspace') },
      });
      // Beside the chats as they are now, in the folder that is kept: what the window has is replaced too.
      const now = await this.deps.look();
      store.setSetting(WINDOW_CHOICES, theirChoices(now.choices));
      store.setSetting(WINDOW_PICTURE, now.picture);
      last();
      const ready = path.join(userData, PUT_BACK, READY);
      rmSync(ready, { recursive: true, force: true });
      renameSync(chosen.work, ready);
      rmSync(path.join(ready, 'body.db'), { force: true });
      this.chosen = null;
      makeReady(userData, { name: chosen.contents.name, made: chosen.contents.made, ...done });
      log.info('backup_ready', { notes: done.notes.length });
    });
  }

  forget(): void {
    if (this.chosen) this.drop(this.chosen.work);
    this.chosen = null;
  }

  seen(): void {
    seen(this.deps.userData);
  }

  /** On the way out. */
  dispose(): void {
    void this.worker?.terminate();
    this.forget();
  }

  private folder(): string {
    const dir = path.join(this.root, randomUUID());
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  private drop(dir: string): void {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      // The next start has another go.
      this.deps.log.error('backup_clean_failed', { error: e instanceof Error ? e.message : String(e) });
    }
  }

  private async alone<T>(what: NonNullable<BackupStatus['busy']>, work: () => Promise<T>): Promise<T> {
    if (this.busy) throw new UserError('Nightport is still busy with a backup. Wait until it is done.', 'backup_busy');
    this.busy = what;
    try {
      return await work();
    } catch (e) {
      const known = inWords(e);
      if (known instanceof UserError) throw known;
      this.deps.log.error('backup_failed', { what, error: e instanceof Error ? e.message : String(e) });
      throw new UserError('That did not work. Nothing was changed. The details are in the log.', 'backup_failed');
    } finally {
      this.busy = null;
    }
  }

  private run<T>(job: Job): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const worker = new Worker(this.deps.script, { workerData: job });
      this.worker = worker;
      let answer: JobAnswer | null = null;
      worker.once('message', (a: JobAnswer) => (answer = a));
      worker.once('error', reject);
      // Only when it is gone: then its files are closed.
      worker.once('exit', () => {
        this.worker = null;
        if (!answer) reject(new Error('The thread ended without an answer.'));
        else if (answer.ok) resolve(answer.value as T);
        else reject(answer.known ? new UserError(answer.message, answer.code) : new Error(answer.message));
      });
    });
  }
}
