// The thread a backup is made, looked into and prepared in: a large database takes a while, and chats go on.
import { parentPort, workerData } from 'node:worker_threads';
import { bundledMigrations } from '../store/db';
import { UserError } from '../store/repo';
import { inWords, lookInto, makeBackup, prepare } from './engine';
import type { Job, JobAnswer } from './service';

async function run(job: Job): Promise<unknown> {
  if (job.kind === 'make') return makeBackup(job.input);
  const migrations = bundledMigrations();
  return job.kind === 'look' ? lookInto({ ...job.input, migrations }) : prepare({ ...job.input, migrations });
}

run(workerData as Job).then(
  (value) => parentPort?.postMessage({ ok: true, value } satisfies JobAnswer),
  (e: unknown) => {
    const error = inWords(e);
    const known = error instanceof UserError;
    parentPort?.postMessage({
      ok: false,
      known,
      message: error.message,
      ...(known && error.code ? { code: error.code } : {}),
    } satisfies JobAnswer);
  },
);
