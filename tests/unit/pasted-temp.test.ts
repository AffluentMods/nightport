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
// sent ones are recycled. Drafts and queued pastes stay. Picked files stay where they were.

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

const sentAgo = (messageId: number, ms: number) =>
  void db
    .prepare('UPDATE messages SET created_at = ? WHERE id = ?')
    .run(new Date(Date.now() - ms).toISOString(), messageId);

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

  it('recycle only sent pastes after a week, retaining drafts and files', async () => {
    const oldSent = folders.importData(chatId, 'pasted image.png', png, true);
    const oldDraft = folders.importData(chatId, 'pasted image.png', png, true);
    const fresh = folders.importData(chatId, 'pasted image.png', png, true);
    const file = folders.importData(chatId, 'photo.png', png);
    const msg = history.addMessage({ chatId, author: 'affluent', kind: 'text', text: 'see', providerMessageId: 'm1' });
    folders.attachments.link([oldSent.id], msg.id);
    sentAgo(msg.id, WEEK + 60_000);
    for (const a of [oldSent, oldDraft, file]) age(folders.resolve(chatId, a.path), WEEK + 60_000);

    expect(
      await folders.sweepTemp(WEEK, async () => {
        throw new Error('unavailable');
      }),
    ).toBe(0);
    expect(existsSync(folders.resolve(chatId, oldSent.path))).toBe(true);
    expect(await folders.sweepTemp(WEEK, async (file) => rmSync(file))).toBe(1);
    expect(existsSync(folders.resolve(chatId, oldSent.path))).toBe(false);
    expect(existsSync(folders.resolve(chatId, oldDraft.path))).toBe(true);
    expect(existsSync(folders.resolve(chatId, fresh.path))).toBe(true);
    expect(existsSync(folders.resolve(chatId, file.path))).toBe(true);
    // The sent one keeps its row (the message still names it); the draft remains usable.
    expect(folders.attachments.get(oldSent.id)).not.toBeNull();
    expect(folders.attachments.get(oldDraft.id)).not.toBeNull();
    expect(folders.attachments.unsentOf(chatId, [oldDraft.id, fresh.id, file.id]).map((a) => a.id)).toEqual([
      oldDraft.id,
      fresh.id,
      file.id,
    ]);
  });

  it('stay while a paused chat holds the message, and for a week from when it goes out', async () => {
    const pasted = folders.importData(chatId, 'pasted image.png', png, true);
    const msg = history.addMessage({
      chatId,
      author: 'affluent',
      kind: 'text',
      text: 'see',
      providerMessageId: 'm1',
      held: true,
    });
    folders.attachments.link([pasted.id], msg.id);
    sentAgo(msg.id, 3 * WEEK);
    const abs = folders.resolve(chatId, pasted.path);
    age(abs, 3 * WEEK);
    const bin = async (file: string) => rmSync(file);
    expect(await folders.sweepTemp(WEEK, bin)).toBe(0);

    folders.sentNow(chatId, [pasted]);
    history.release(chatId, [msg.id]);
    expect(await folders.sweepTemp(WEEK, bin)).toBe(0);
    expect(await folders.sweepTemp(WEEK, bin, Date.now() + WEEK + 60_000)).toBe(1);
    expect(existsSync(abs)).toBe(false);
  });

  it('pasted long before the message was sent, they still stay a week', async () => {
    const pasted = folders.importData(chatId, 'pasted image.png', png, true);
    age(folders.resolve(chatId, pasted.path), 3 * WEEK);
    const msg = history.addMessage({ chatId, author: 'affluent', kind: 'text', text: 'see', providerMessageId: 'm1' });
    folders.attachments.link([pasted.id], msg.id);
    expect(await folders.sweepTemp(WEEK, async (file) => rmSync(file))).toBe(0);
    expect(existsSync(folders.resolve(chatId, pasted.path))).toBe(true);
  });
});
