// Copies the database's journal (its -wal file) back into the database, in a thread of its own:
// checkpoints.ts starts it. It waits for a quiet moment, because a write that comes while the disk is
// asked to finish has to wait for it too.
'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');

const { file, closed, lookMs, quietMs, longMs, pages, roomMb, roomMs } = workerData;
const db = new DatabaseSync(file);
// The small cache is for makeRoom: what fits in it never gets to the journal.
db.exec(
  'PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA wal_autocheckpoint = 0; PRAGMA cache_size = 20;',
);
const version = db.prepare('PRAGMA data_version');
// How much is in the journal, and how much of that was copied back. Does nothing.
const look = db.prepare('PRAGMA wal_checkpoint(NOOP)');
// PASSIVE: never waits for anybody, and nobody has to wait for a lock of its.
const copyBack = db.prepare('PRAGMA wal_checkpoint(PASSIVE)');

let seen;
let changedAt = 0;
/** What is still to be copied, in pages. */
let waiting = 0;
/**
 * Since when that is enough to do it. Not after every few pages: once all of it is copied, the next write starts
 * the journal from its beginning and has to wait until the disk has that.
 */
let since = null;
let roomy = false;

/**
 * Makes the journal file long once, with a write that is taken back: SQLite writes over what is there, and on a
 * busy disk that is many times quicker than making the file longer with every write. Nobody else can write
 * meanwhile, so on a disk that is slow right now it stops early. Only behind something that is not copied yet:
 * a journal that starts from its beginning waits for the disk first.
 */
function makeRoom() {
  roomy = true;
  try {
    const end = performance.now() + roomMs;
    db.exec('BEGIN IMMEDIATE; CREATE TABLE journal_room (x)');
    const piece = db.prepare('INSERT INTO journal_room VALUES (zeroblob(1048576))');
    for (let mb = 0; mb < roomMb && performance.now() < end; mb++) piece.run();
  } catch {
    // It is only slower without: a full disk, or somebody else writing all the time.
  }
  if (db.isTransaction) db.exec('ROLLBACK');
}

const timer = setInterval(() => {
  const now = performance.now();
  const at = version.get().data_version;
  if (at !== seen) {
    seen = at;
    changedAt = now;
    const j = look.get();
    waiting = j.log - j.checkpointed;
    if (waiting >= pages) since ??= now;
  }
  const quiet = now - changedAt >= quietMs;
  if (quiet && !roomy && waiting > 0) makeRoom();
  if (since === null || (!quiet && now - since < longMs)) return;
  const r = copyBack.get();
  // Not all of it: something was written meanwhile, or somebody still reads what was there before.
  since = r.busy || r.checkpointed < r.log ? performance.now() : null;
}, lookMs);

parentPort.once('message', () => {
  clearInterval(timer);
  db.close();
  Atomics.store(closed, 0, 1);
  Atomics.notify(closed, 0);
});
parentPort.postMessage('ready');
