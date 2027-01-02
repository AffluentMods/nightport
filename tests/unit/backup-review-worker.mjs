// Real second-process helper for adversarial backup review tests.
// Runs in a separate Node OS process against temp folders only.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const mode = process.argv[2];

if (mode === 'hammer-db') {
  // Continuously writes paired rows (left/right) in BEGIN IMMEDIATE transactions
  // and forces periodic WAL checkpoints while the parent runs makeBackup().
  const dbFile = process.argv[3];
  const stopFile = process.argv[4];
  const readyFile = process.argv[5];
  const db = new DatabaseSync(dbFile);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 10000;');
  const ins = db.prepare(
    "INSERT INTO messages (chat_id, author, kind, text, ord) VALUES (1, 'affluent', 'text', ?, ?)",
  );
  let i = 10_000;
  let commits = 0;
  let errors = 0;
  writeFileSync(readyFile, 'ready');
  while (!existsSync(stopFile) && commits < 5000) {
    try {
      db.exec('BEGIN IMMEDIATE');
      ins.run(`pair-left ${i}`, i);
      ins.run(`pair-right ${i}`, i);
      db.exec('COMMIT');
      i++;
      commits++;
      if (commits % 25 === 0) {
        try {
          db.exec('PRAGMA wal_checkpoint(PASSIVE)');
        } catch {
          // ignore busy checkpoint
        }
      }
    } catch {
      errors++;
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
    }
  }
  db.close();
  process.stdout.write(JSON.stringify({ commits, errors }));
} else if (mode === 'lock-db') {
  // Holds an exclusive write lock on dbFile until stopFile appears OR optional releaseMs elapses.
  const dbFile = process.argv[3];
  const stopFile = process.argv[4];
  const readyFile = process.argv[5];
  const releaseMs = Number(process.argv[6] || '0');
  const db = new DatabaseSync(dbFile);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('BEGIN EXCLUSIVE');
  db.exec("UPDATE chats SET title = 'Locked' WHERE id = 1");
  writeFileSync(readyFile, 'locked');
  const started = Date.now();
  const wait = () => {
    if ((stopFile && existsSync(stopFile)) || (releaseMs > 0 && Date.now() - started >= releaseMs)) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      db.close();
      process.exit(0);
    }
    setTimeout(wait, 25);
  };
  wait();
} else if (mode === 'swap-race') {
  // Imports swap.ts via tsx/node or waits on a barrier file, then invokes atStart().
  // We pass a compiled/ts runner via vitest or node --experimental-strip-types.
  const userData = process.argv[3];
  const dbFile = process.argv[4];
  const vaultRoot = process.argv[5];
  const goFile = process.argv[6];
  const readyFile = process.argv[7];
  const swapModule = process.argv[8];
  const delayStep = process.argv[9] || '';
  const delayMs = Number(process.argv[10] || '0');
  const killStep = process.argv[11] || '';
  const signalFile = process.argv[12] || '';

  const mod = await import(swapModule);
  const swap = mod.default ?? mod;
  writeFileSync(readyFile, String(process.pid));
  while (!existsSync(goFile)) {
    await new Promise((r) => setTimeout(r, 5));
  }
  const sleepSync = (ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // spin briefly to hold OS thread mid-step
    }
  };
  try {
    const onTrial = swap.atStart({
      userData,
      dbFile,
      vaultRoot,
      step: (name) => {
        if (killStep && name === killStep) {
          // Real abrupt OS process kill (SIGKILL-equivalent exit without finally/catch).
          process.kill(process.pid, 'SIGKILL');
        }
        if (delayStep && name === delayStep && delayMs > 0) {
          if (signalFile) writeFileSync(signalFile, name);
          sleepSync(delayMs);
        }
      },
    });
    process.stdout.write(JSON.stringify({ ok: true, onTrial }));
  } catch (e) {
    process.stdout.write(
      JSON.stringify({
        ok: false,
        name: e?.name ?? 'Error',
        message: e?.message ?? String(e),
        why: e?.why ?? null,
        kept: e?.kept ?? null,
      }),
    );
  }
} else {
  mkdirSync(path.dirname(process.argv[3] || '.'), { recursive: true });
  process.stderr.write(`Unknown mode: ${mode}\n`);
  process.exit(2);
}
