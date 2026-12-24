import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdtempSync, rmSync, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { History } from '../../electron/store/history';
import { Attachments } from '../../electron/store/attachments';
import { ChatFolders } from '../../electron/chat/folders';
import type { Logger } from '../../electron/log';

// Pasted screenshots are temporary: they go in the chat folder's temp\, not files\, and a week on
// they are deleted (a draft still holding one loses it too). Picked files stay where they were.

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
const WEEK = 7 * 24 * 60 * 60 * 1000;
let tmp: string;
let db: DatabaseSync;
let store: Store;
let folders: ChatFolders;
let history: History;
let chatId: number;

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const age = (abs: string, ms: number) => {
  const t = (Date.now() - ms) / 1000;
  utimesSync(abs, t, t);
};

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'sb-pasted-'));
  db = openDatabase(':memory:');
  store = new Store(db);
  history = new History(db);
  folders = new ChatFolders({
    root: path.join(tmp, 'Nightport'),
    store,
    history,
    log,
    attachments: new Attachments(db),
  });
  folders.init();
  const projectId = store.addProject(path.join(tmp, 'repo'), 'repo').id;
  chatId = store.createChat(projectId, 'Paste', 'claude').id;
  folders.ensure(chatId);
});

afterEach(() => {
  db.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe('pasted images', () => {
  it('go in temp, not with the chat files', async () => {
    const pasted = folders.importData(chatId, 'pasted image.png', png, true);
    const kept = folders.importData(chatId, 'photo.png', png);
    expect(pasted.path).toBe('temp/pasted image.png');
    expect(kept.path).toBe('files/photo.png');
    expect((await folders.list(chatId)).files.map((f) => f.name)).toEqual(['photo.png']);
  });

  it('are deleted after a week, sent or not; newer ones and real files stay', () => {
    const oldSent = folders.importData(chatId, 'pasted image.png', png, true);
    const oldDraft = folders.importData(chatId, 'pasted image.png', png, true);
    const fresh = folders.importData(chatId, 'pasted image.png', png, true);
    const file = folders.importData(chatId, 'photo.png', png);
    const msg = history.addMessage({ chatId, author: 'affluent', kind: 'text', text: 'see', providerMessageId: 'm1' });
    folders.attachments.link([oldSent.id], msg.id);
    for (const a of [oldSent, oldDraft, file]) age(folders.resolve(chatId, a.path), WEEK + 60_000);

    expect(folders.sweepTemp(WEEK)).toBe(2);
    expect(existsSync(folders.resolve(chatId, oldSent.path))).toBe(false);
    expect(existsSync(folders.resolve(chatId, oldDraft.path))).toBe(false);
    expect(existsSync(folders.resolve(chatId, fresh.path))).toBe(true);
    expect(existsSync(folders.resolve(chatId, file.path))).toBe(true);
    // The sent one keeps its row (the message still names it); the draft's is gone.
    expect(folders.attachments.get(oldSent.id)).not.toBeNull();
    expect(folders.attachments.get(oldDraft.id)).toBeNull();
    expect(folders.attachments.unsentOf(chatId, [oldDraft.id, fresh.id, file.id]).map((a) => a.id)).toEqual([
      fresh.id,
      file.id,
    ]);
  });
});
