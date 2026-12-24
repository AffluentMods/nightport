// Two programs write to the database: Nightport, and each model's memory server. What Nightport does in several steps
// waits for the other one's write instead of failing at once.
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../electron/store/db';
import { Handoffs } from '../../electron/store/handoffs';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import { Tiers } from '../../electron/store/tiers';
import { inTransaction } from '../../electron/store/transaction';

let dir: string;
let db: DatabaseSync;
let store: Store;
let projectId: number;
let other: Worker | null;
const file = () => path.join(dir, 'app.db');

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-write-lock-'));
  db = openDatabase(file());
  store = new Store(db);
  projectId = store.addProject('repo', path.join(dir, 'repo')).id;
  other = null;
});
afterEach(async () => {
  await other?.terminate();
  db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** Another program that holds the write lock for a moment. Done when it has it. */
async function busyFor(ms: number): Promise<void> {
  other = new Worker(
    `const { workerData: w, parentPort } = require('node:worker_threads');
     const { DatabaseSync } = require('node:sqlite');
     const db = new DatabaseSync(w.file);
     db.exec("BEGIN IMMEDIATE; INSERT INTO settings (key, value) VALUES ('other', '1')");
     parentPort.postMessage('has it');
     setTimeout(() => { db.exec('COMMIT'); db.close(); }, w.ms);`,
    { eval: true, workerData: { file: file(), ms } },
  );
  await new Promise<void>((has, failed) => {
    other!.once('message', () => has());
    other!.once('error', failed);
  });
}

describe('while another program writes', () => {
  it('a chat is deleted as soon as it is done', async () => {
    const id = store.createChat(projectId, 'Old', 'claude').id;
    new History(db).addMessage({ chatId: id, author: 'claude', kind: 'text', text: 'Gone with it' });
    store.archiveChat(id);
    await busyFor(300);
    store.deleteChatForever(id);
    expect(db.prepare('SELECT count(*) AS n FROM messages').get()).toEqual({ n: 0 });
    expect(store.getSetting('other', 0)).toBe(1);
  });

  it('a handoff is sent as soon as it is done', async () => {
    const history = new History(db);
    const handoffs = new Handoffs(db, history, new Tiers(db));
    const from = store.createChat(projectId, 'From', 'codex');
    const to = store.createChat(projectId, 'To', 'claude');
    const draft = handoffs.propose({
      chat: from,
      proposer: 'codex',
      to: 'claude',
      summary: 'Look at this',
      body: 'Please look at this.',
    });
    await busyFor(300);
    const { messageId } = handoffs.send(draft.id, 'affluent', { target: to, text: 'Look, please.', confirmed: true });
    expect(history.getMessage(to.id, messageId)).toMatchObject({ text: 'Look, please.' });
  });
});

describe('what is done in one transaction', () => {
  const names = () =>
    (db.prepare("SELECT key FROM settings WHERE key LIKE 't.%' ORDER BY key").all() as { key: string }[]).map(
      (r) => r.key,
    );

  it('is there in full or not at all, and a part of it can fail by itself', () => {
    inTransaction(db, () => {
      store.setSetting('t.one', 1);
      expect(() =>
        inTransaction(db, () => {
          store.setSetting('t.two', 2);
          throw new Error('no');
        }),
      ).toThrow('no');
      inTransaction(db, () => store.setSetting('t.three', 3));
    });
    expect(names()).toEqual(['t.one', 't.three']);
    expect(() =>
      inTransaction(db, () => {
        store.setSetting('t.four', 4);
        inTransaction(db, () => store.setSetting('t.five', 5));
        throw new Error('all of it');
      }),
    ).toThrow('all of it');
    expect(names()).toEqual(['t.one', 't.three']);
    expect(db.isTransaction).toBe(false);
  });
});
