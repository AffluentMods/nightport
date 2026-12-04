import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { searchMessages } from '../../electron/memory/tools';
import { History } from '../../electron/store/history';

// A huddle's own chats (one per member, standing in for my chat): fresh, never listed, removable.
let db: DatabaseSync;
let store: Store;

beforeEach(() => {
  db = openDatabase(':memory:');
  store = new Store(db);
});

afterEach(() => db.close());

describe('huddle chats', () => {
  it("copy my chat's model and account, live in a hidden folder, and appear in no list", () => {
    const p = store.addProject('C:\code\alpha', 'alpha');
    const mine = store.createChat(p.id, 'ZestSSH 2', 'claude', { claudeAccount: 'work' });
    const folder = store.createFolder('Room');
    store.setChatListFolder(mine.id, folder.id);
    store.setStarred(mine.id, true);
    const t = store.createHuddleChat(mine.id, 'Huddle · ZestSSH 2', '.huddles/huddle-1-1');
    expect(t).toMatchObject({
      provider: 'claude',
      claudeAccount: 'work',
      projectId: p.id,
      folder: '.huddles/huddle-1-1',
    });
    expect(t.listFolderId).toBeNull();
    expect(store.listChats(p.id).map((c) => c.id)).toEqual([mine.id]);
    expect(store.listChatsInListFolder(folder.id).map((c) => c.id)).toEqual([mine.id]);
    expect(store.chatsOnAccount('work')).toBe(1);
    expect(store.pinnedChats().starred.map((c) => c.id)).toEqual([mine.id]);
    expect(store.listArchivedChats()).toEqual([]);
    expect(store.tempChats().map((c) => c.id)).toEqual([t.id]);
  });

  it("a worktree chat's stand-in works in the same worktree and branch, and removing it leaves them", () => {
    const p = store.addProject('C:/code/alpha', 'alpha');
    const mine = store.createChat(p.id, 'Feature', 'claude');
    store.setChatWorktree(mine.id, 'C:/code/alpha-wt/feature', 'np/feature', 'main');
    const t = store.createHuddleChat(mine.id, 'Huddle · Feature', '.huddles/huddle-1-1');
    expect(t).toMatchObject({ worktreePath: 'C:/code/alpha-wt/feature', branch: 'np/feature', baseBranch: 'main' });
    store.purgeTempChat(t.id);
    expect(store.getChat(mine.id)).toMatchObject({ worktreePath: 'C:/code/alpha-wt/feature', branch: 'np/feature' });
  });

  it("a fresh chat joining a chat's huddle: another model and account, the same project and worktree, unlisted", () => {
    const p = store.addProject('C:/code/alpha', 'alpha');
    const mine = store.createChat(p.id, 'Feature', 'gemini');
    store.setChatWorktree(mine.id, 'C:/code/alpha-wt/feature', 'np/feature', 'main');
    store.setChatOptions(mine.id, { model: 'gemini-pro' });
    const c = store.createHuddleChat(mine.id, 'Huddle · Claude', '.huddles/huddle-1-1-0', {
      provider: 'claude',
      claudeAccount: 'work',
    });
    expect(c).toMatchObject({
      provider: 'claude',
      claudeAccount: 'work',
      model: null,
      permissionMode: 'auto',
      projectId: p.id,
      worktreePath: 'C:/code/alpha-wt/feature',
      branch: 'np/feature',
    });
    const x = store.createHuddleChat(mine.id, 'Huddle · Codex', '.huddles/huddle-1-1-1', {
      provider: 'codex',
      claudeAccount: 'work',
    });
    // An account only means something for Claude.
    expect(x).toMatchObject({ provider: 'codex', claudeAccount: null, permissionMode: 'default' });
    expect(store.listChats(p.id).map((k) => k.id)).toEqual([mine.id]);
    expect(store.tempChats().map((k) => k.id)).toEqual([c.id, x.id]);
  });

  it("their messages don't show in search, and they can be removed (only they can)", () => {
    const p = store.addProject('C:\code\alpha', 'alpha');
    const mine = store.createChat(p.id, 'Mine', 'codex');
    const t = store.createHuddleChat(mine.id, 'Huddle · Mine', '.huddles/huddle-1-1');
    const history = new History(db);
    history.addMessage({ chatId: t.id, author: 'codex', kind: 'text', text: 'zebra crossing plan' });
    history.addMessage({ chatId: mine.id, author: 'affluent', kind: 'text', text: 'zebra in my own chat' });
    const hits = searchMessages(db, { query: 'zebra', limit: 10 });
    expect(hits.map((h) => h.chatId)).toEqual([mine.id]);
    store.purgeTempChat(mine.id); // not temporary: left alone
    store.purgeTempChat(t.id);
    expect(store.tempChats()).toEqual([]);
    expect(store.getChat(mine.id).title).toBe('Mine');
    expect(() => store.getChat(t.id)).toThrow();
  });
});
