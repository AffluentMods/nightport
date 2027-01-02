import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store, UserError } from '../../electron/store/repo';

let db: DatabaseSync;
let store: Store;

beforeEach(() => {
  db = openDatabase(':memory:');
  store = new Store(db);
});

afterEach(() => db.close());

describe('projects', () => {
  it('adds, lists and removes projects without losing chats', () => {
    const p = store.addProject('C:\\code\\alpha', 'alpha');
    store.addProject('C:\\code\\Beta', 'Beta');
    expect(store.listProjects().map((x) => x.name)).toEqual(['alpha', 'Beta']);

    const chat = store.createChat(p.id, 'first', 'claude');
    store.removeProject(p.id);
    expect(store.listProjects().map((x) => x.name)).toEqual(['Beta']);
    expect(() => store.listChats(p.id)).toThrow(UserError);

    // Adding the same folder again restores the project and its chats.
    const again = store.addProject('C:\\code\\alpha', 'alpha');
    expect(again.id).toBe(p.id);
    expect(store.listChats(p.id).map((c) => c.id)).toEqual([chat.id]);
  });

  it('names the folders nobody works in any more, and the ones in use', () => {
    const a = store.addProject('C:\\code\\alpha', 'alpha');
    const b = store.addProject('C:\\code\\beta', 'beta');
    const own = (p: number, folder: string) => {
      const c = store.createChat(p, folder, 'claude');
      store.setChatWorktree(c.id, folder, 'x', 'main');
      return c.id;
    };
    own(a.id, 'C:\\copies\\1');
    const put = own(b.id, 'C:\\copies\\2');
    own(b.id, 'C:\\copies\\3');
    expect(store.goneFolders()).toEqual([]);
    store.archiveChat(put);
    expect(store.goneFolders()).toEqual(['C:\\copies\\2']);
    store.removeProject(a.id);
    expect(store.goneFolders(a.id).sort()).toEqual(['C:\\code\\alpha', 'C:\\copies\\1']);
    expect(store.goneFolders(b.id)).toEqual(['C:\\copies\\2']);
    expect(store.goneFolders()).toHaveLength(3);
    expect(store.workFolders()).toEqual([
      { projectId: b.id, folder: 'C:\\code\\beta' },
      { projectId: b.id, folder: 'C:\\copies\\3' },
    ]);
    // Added again, it is in use again.
    store.addProject('C:\\code\\alpha', 'alpha');
    expect(store.goneFolders()).toEqual(['C:\\copies\\2']);
  });

  it('reports a missing project as a user error', () => {
    expect(() => store.removeProject(404)).toThrow(UserError);
    expect(() => store.createChat(404, 'x', 'claude')).toThrow(UserError);
  });
});

describe('chats', () => {
  it('creates, lists newest first, renames and archives', () => {
    const p = store.addProject('C:\\code\\alpha', 'alpha');
    const a = store.createChat(p.id, 'a', 'claude');
    const b = store.createChat(p.id, 'b', 'ollama');
    expect(store.listChats(p.id).map((c) => c.id)).toEqual([b.id, a.id]);
    expect(b.provider).toBe('ollama');

    expect(store.renameChat(a.id, 'renamed').title).toBe('renamed');
    store.archiveChat(a.id);
    expect(store.listChats(p.id).map((c) => c.id)).toEqual([b.id]);
    expect(() => store.renameChat(a.id, 'x')).toThrow(UserError);
    expect(() => store.archiveChat(a.id)).toThrow(UserError);
  });
});

describe('project folders, favorites and recents (Phase 11.1)', () => {
  it('puts projects in folders, keeps their order, and moves them out when a folder goes', () => {
    const a = store.addProject('C:\code\a', 'a');
    const b = store.addProject('C:\code\b', 'b');
    const c = store.addProject('C:\code\c', 'c');
    const games = store.createFolder('Steam Games');
    const work = store.createFolder('Work');
    // A new folder goes to the top; dragging puts folders where I want them.
    expect(store.listFolders().map((f) => f.name)).toEqual(['Work', 'Steam Games']);
    store.moveFolder(work.id, null);
    expect(store.listFolders().map((f) => f.name)).toEqual(['Steam Games', 'Work']);

    store.moveProject(a.id, games.id, null);
    store.moveProject(c.id, games.id, a.id); // c before a
    expect(
      store
        .listProjects()
        .filter((p) => p.folderId === games.id)
        .map((p) => p.name),
    ).toEqual(['c', 'a']);
    expect(
      store
        .listProjects()
        .filter((p) => p.folderId === null)
        .map((p) => p.name),
    ).toEqual(['b']);

    store.moveFolder(work.id, games.id);
    expect(store.listFolders().map((f) => f.name)).toEqual(['Work', 'Steam Games']);
    expect(store.setFolderCollapsed(games.id, true).collapsed).toBe(true);
    expect(store.renameFolder(games.id, 'Games').name).toBe('Games');

    const chat = store.createChat(a.id, 'kept', 'claude');
    store.removeFolder(games.id);
    expect(store.listFolders().map((f) => f.name)).toEqual(['Work']);
    expect(store.listProjects().every((p) => p.folderId === null)).toBe(true);
    expect(store.listChats(a.id).map((x) => x.id)).toEqual([chat.id]);
    expect(() => store.moveProject(b.id, games.id, null)).toThrow(UserError);
  });

  it('keeps starred chats and the ones I opened last, in live projects only', () => {
    const p = store.addProject('C:\code\p', 'p');
    const q = store.addProject('C:\code\q', 'q');
    const one = store.createChat(p.id, 'one', 'claude');
    const two = store.createChat(p.id, 'two', 'codex');
    const gone = store.createChat(q.id, 'gone', 'claude');
    expect(store.setStarred(two.id, true).starred).toBe(true);
    store.setStarred(gone.id, true);
    store.markOpened(one.id);
    store.markOpened(gone.id);
    store.markOpened(two.id);
    store.removeProject(q.id);
    const pinned = store.pinnedChats();
    expect(pinned.starred.map((c) => c.title)).toEqual(['two']);
    expect(pinned.recent.map((c) => c.title)).toEqual(['two', 'one']);
    expect(store.getChat(one.id).openedAt).not.toBeNull();
  });
});
