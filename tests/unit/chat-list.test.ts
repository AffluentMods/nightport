import { beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { History } from '../../electron/store/history';

// The sidebar as one list of chats (2026-12-01): my folders hold chats, the list follows each
// chat's last message, new Claude chats start in Auto, and a new chat can still change where it
// works and who answers before its first message.

let db: DatabaseSync;
let store: Store;
let history: History;

beforeEach(() => {
  db = openDatabase(':memory:');
  store = new Store(db);
  history = new History(db);
});

describe('folders hold chats', () => {
  it('files a chat in a folder and takes it out again; where it works is unchanged', () => {
    const p = store.addProject('C:\\code\\a', 'a');
    const chat = store.createChat(p.id, 'One', 'claude');
    expect(chat.listFolderId).toBeNull();
    const f = store.createFolder('Lanternfish');
    expect(store.setChatListFolder(chat.id, f.id)).toMatchObject({ listFolderId: f.id, projectId: p.id });
    expect(store.setChatListFolder(chat.id, null).listFolderId).toBeNull();
  });

  it('deleting a folder keeps its chats, out of any folder', () => {
    const p = store.addProject('C:\\code\\a', 'a');
    const chat = store.createChat(p.id, 'One', 'claude');
    const f = store.createFolder('Old');
    store.setChatListFolder(chat.id, f.id);
    store.removeFolder(f.id);
    expect(store.getChat(chat.id).listFolderId).toBeNull();
  });

  it('refuses a folder that does not exist', () => {
    const p = store.addProject('C:\\code\\a', 'a');
    const chat = store.createChat(p.id, 'One', 'claude');
    expect(() => store.setChatListFolder(chat.id, 999)).toThrow();
  });
});

describe('the list follows activity, not opening', () => {
  it("a message sets the chat's last activity; opening it doesn't", () => {
    const p = store.addProject('C:\\code\\a', 'a');
    const chat = store.createChat(p.id, 'One', 'claude');
    expect(chat.activeAt).toBeNull();
    store.markOpened(chat.id);
    expect(store.getChat(chat.id).activeAt).toBeNull();
    const m = history.addMessage({ chatId: chat.id, author: 'affluent', kind: 'text', text: 'hi' });
    expect(store.getChat(chat.id).activeAt).toBe(m.createdAt);
  });
});

describe('new chats', () => {
  it('a new Claude, Gemini or Codex chat starts in Auto; the ones that only answer in Ask first', () => {
    const p = store.addProject('C:\\code\\a', 'a');
    expect(store.createChat(p.id, 'c', 'claude').permissionMode).toBe('auto');
    expect(store.createChat(p.id, 'x', 'codex').permissionMode).toBe('auto');
    expect(store.createChat(p.id, 'g', 'gemini').permissionMode).toBe('auto');
    expect(store.createChat(p.id, 'o', 'ollama').permissionMode).toBe('default');
  });

  it('before its first message, a chat changes where it works and who answers', () => {
    const a = store.addProject('C:\\code\\a', 'a');
    const b = store.addProject('D:\\notes', 'notes');
    const chat = store.createChat(a.id, 'New chat', 'claude');
    expect(store.setChatOptions(chat.id, { model: 'opus', effort: 'high', ultra: true }).ultra).toBe(true);
    const moved = store.retargetChat(chat.id, { projectId: b.id, provider: 'codex', claudeAccount: 'work' });
    expect(moved).toMatchObject({
      projectId: b.id,
      provider: 'codex',
      claudeAccount: null,
      model: null,
      effort: null,
      ultra: false,
      permissionMode: 'auto',
    });
    expect(store.retargetChat(chat.id, { projectId: b.id, provider: 'claude', claudeAccount: 'work' })).toMatchObject({
      provider: 'claude',
      claudeAccount: 'work',
      permissionMode: 'auto',
    });
  });

  for (const provider of ['claude', 'codex'] as const) {
    it(`keeps model settings when changing only the ${provider} account in an existing chat`, () => {
      const projectId = store.addProject('C:/code/switch', 'switch').id;
      const chat = store.createChat(projectId, 'Builder', provider);
      const model = provider === 'claude' ? 'opus' : 'gpt';
      const settings = { model, effort: 'high' as const, ultra: true };
      store.setChatOptions(chat.id, settings);
      for (const account of ['work', null]) {
        const target = {
          projectId,
          provider,
          claudeAccount: provider === 'claude' ? account : null,
          codexAccount: provider === 'codex' ? account : null,
        };
        expect(store.retargetChat(chat.id, target)).toMatchObject({ ...target, ...settings });
      }
    });
  }

  it('counts messages and forgets provider sessions, for the switch', () => {
    const p = store.addProject('C:\\code\\a', 'a');
    const chat = store.createChat(p.id, 'New chat', 'claude');
    history.setProviderSession(chat.id, 'claude', 's-1');
    expect(history.messageCount(chat.id)).toBe(0);
    history.clearProviderSessions(chat.id);
    expect(history.getProviderSession(chat.id, 'claude')).toBeNull();
    history.addMessage({ chatId: chat.id, author: 'affluent', kind: 'text', text: 'hi' });
    expect(history.messageCount(chat.id)).toBe(1);
  });
});
