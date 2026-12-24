import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { History } from '../../electron/store/history';
import { MessageQueue } from '../../electron/store/queue';
import { Attachments } from '../../electron/store/attachments';
import { ChatFolders } from '../../electron/chat/folders';
import { discardAllEmpty, discardIfEmpty, type DiscardDeps } from '../../electron/chat/discard';
import type { Logger } from '../../electron/log';

// A chat opened with New chat and left with nothing sent goes away, folder and all; anything I did
// in it (a message, a name, a star, a file) keeps it.

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
let tmp: string;
let db: DatabaseSync;
let store: Store;
let history: History;
let folders: ChatFolders;
let deps: DiscardDeps;
let projectId: number;

const newChat = (title = 'New chat') => {
  const chat = store.createChat(projectId, title, 'claude');
  folders.ensure(chat.id);
  folders.writeTranscript(chat.id);
  return store.getChat(chat.id);
};
const folderOf = (id: number) => path.join(tmp, 'Nightport', 'chats', store.getChat(id).folder!);
const ids = () => store.listChats(projectId).map((c) => c.id);

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'sb-discard-'));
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
  projectId = store.addProject(path.join(tmp, 'repo'), 'repo').id;
  deps = { store, folders, log };
});

afterEach(() => {
  db.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe('an empty New chat', () => {
  it('stays while it is on a team', () => {
    const [lead, builder, none] = [newChat(), newChat(), newChat()];
    db.prepare('INSERT INTO teams (id, project_id, lead_chat_id) VALUES (1, ?, ?)').run(projectId, lead.id);
    db.prepare('INSERT INTO team_members (team_id, chat_id, ord) VALUES (1, ?, 1)').run(builder.id);
    expect(store.emptyChats().map((c) => c.id)).toEqual([none.id]);
    db.prepare("UPDATE teams SET ended_at = datetime('now')").run();
    expect(store.emptyChats()).toHaveLength(3);
  });

  it('goes, with the folder Nightport made for it', () => {
    const chat = newChat();
    const dir = folderOf(chat.id);
    expect(existsSync(dir)).toBe(true);
    const closed: number[] = [];
    expect(discardIfEmpty({ ...deps, closing: (id) => closed.push(id) }, chat.id)).toBe(projectId);
    expect(ids()).not.toContain(chat.id);
    expect(existsSync(dir)).toBe(false);
    expect(closed).toEqual([chat.id]);
    // Asking again is harmless.
    expect(discardIfEmpty(deps, chat.id)).toBeNull();
  });

  it('stays once anything happened in it', () => {
    const sent = newChat();
    history.addMessage({ chatId: sent.id, author: 'affluent', kind: 'text', text: 'hello' });
    const queued = newChat();
    new MessageQueue(db).add(queued.id, 'later');
    const named = newChat('Release plan');
    const starred = newChat();
    store.setStarred(starred.id, true);
    const withFile = newChat();
    writeFileSync(path.join(folderOf(withFile.id), 'files', 'spec.md'), '# spec');
    const withNotes = newChat();
    writeFileSync(path.join(folderOf(withNotes.id), 'notes.md'), 'remember the uploader');
    const worktree = newChat();
    store.setChatWorktree(worktree.id, path.join(tmp, 'wt'), 'nightport/x-1', 'main');
    const helper = store.createChat(projectId, 'New chat', 'claude', { helperOf: sent.id });

    for (const c of [sent, queued, named, starred, withFile, withNotes, worktree, helper])
      expect(discardIfEmpty(deps, c.id), `chat ${c.id}`).toBeNull();
    expect(ids()).toHaveLength(8);
  });

  it('archived chats are left alone', () => {
    const chat = newChat();
    store.archiveChat(chat.id);
    expect(store.emptyChats()).toEqual([]);
    expect(store.listArchivedChats().map((c) => c.id)).toEqual([chat.id]);
  });

  it('at start, every one left behind goes and the projects that lost one are named', () => {
    const a = newChat();
    const b = newChat();
    const kept = newChat();
    history.addMessage({ chatId: kept.id, author: 'affluent', kind: 'text', text: 'keep me' });
    expect(discardAllEmpty(deps)).toEqual([projectId]);
    expect(ids()).toEqual([kept.id]);
    expect(ids()).not.toContain(a.id);
    expect(ids()).not.toContain(b.id);
    expect(discardAllEmpty(deps)).toEqual([]);
  });
});
