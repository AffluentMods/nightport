import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { MAX_PENDING, Reminders, reminderMessage } from '../../electron/chat/reminders';
import { remindArgs, renameArgs } from '../../electron/chat/crew';

// remind_me: a chat's text comes back to it as a message when due; up to MAX_PENDING per chat, gone
// with the chat. And the checks on the new tools' arguments.

let db: DatabaseSync;
let store: Store;
let chatId: number;

beforeEach(() => {
  db = openDatabase(':memory:');
  store = new Store(db);
  const projectId = store.addProject('C:\\repo', 'repo').id;
  chatId = store.createChat(projectId, 'Build', 'claude').id;
});

afterEach(() => db.close());

describe('reminders', () => {
  it('come due after their minutes, oldest first, and go once removed', () => {
    const now = new Date('2026-12-07T12:00:00Z');
    const later = new Reminders(db).add(chatId, 'second', 30, now);
    const r = new Reminders(db);
    const soon = r.add(chatId, 'first', 5, now);
    expect(soon.dueAt).toBe(now.getTime() + 5 * 60_000);
    expect(r.due(new Date(now.getTime() + 4 * 60_000))).toEqual([]);
    expect(r.due(new Date(now.getTime() + 31 * 60_000)).map((x) => x.text)).toEqual(['first', 'second']);
    r.remove(soon.id);
    expect(r.pending(chatId).map((x) => x.id)).toEqual([later.id]);
  });

  it(`holds up to ${MAX_PENDING} per chat`, () => {
    const r = new Reminders(db);
    for (let i = 0; i < MAX_PENDING; i++) r.add(chatId, `r${i}`, 10);
    expect(() => r.add(chatId, 'one more', 10)).toThrow(`already has ${MAX_PENDING} reminders`);
  });

  it('wait while their chat is archived, and are deleted with it', () => {
    const r = new Reminders(db);
    r.add(chatId, 'gone soon', 10);
    store.archiveChat(chatId);
    expect(r.due(new Date(Date.now() + 3600_000))).toEqual([]);
    store.deleteChatForever(chatId);
    expect(r.pending(chatId)).toEqual([]);
  });

  it('come back saying the chat set them, with the text', () => {
    const r = new Reminders(db).add(chatId, 'Check the build.', 1);
    expect(reminderMessage(r)).toMatch(
      /^A reminder this chat set at \d{1,2}:\d\d [AP]M \(Nightport sent it on its own, as the chat asked\):\n\nCheck the build\.$/,
    );
  });
});

describe('the new tools check their arguments', () => {
  it('remind_me: 1 to 1440 whole minutes and some text', () => {
    expect(remindArgs({ minutes: 20, text: ' check CI ' })).toEqual({ minutes: 20, text: 'check CI' });
    expect(() => remindArgs({ minutes: 0, text: 'x' })).toThrow('minutes');
    expect(() => remindArgs({ minutes: 1441, text: 'x' })).toThrow('minutes');
    expect(() => remindArgs({ minutes: 2.5, text: 'x' })).toThrow('minutes');
    expect(() => remindArgs({ minutes: 5, text: '  ' })).toThrow('text');
  });

  it('rename_chat: 1 to 60 characters', () => {
    expect(renameArgs({ title: '  Uploader   review ' })).toEqual({ title: 'Uploader review' });
    expect(() => renameArgs({ title: '' })).toThrow('60');
    expect(() => renameArgs({ title: 'x'.repeat(61) })).toThrow('60');
  });
});
