import type { DatabaseSync } from 'node:sqlite';

/**
 * Does `work` in one transaction: all of it, or nothing. The write lock comes first: a model's memory server writes
 * too, and a transaction that began by reading can't wait for it but fails at once. Inside another one it is a part
 * that can be taken back by itself.
 */
export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  const inner = db.isTransaction;
  db.exec(inner ? 'SAVEPOINT part' : 'BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec(inner ? 'RELEASE part' : 'COMMIT');
    return result;
  } catch (e) {
    // SQLite may have taken it back itself (a full disk).
    if (db.isTransaction) db.exec(inner ? 'ROLLBACK TO part; RELEASE part' : 'ROLLBACK');
    throw e;
  }
}
