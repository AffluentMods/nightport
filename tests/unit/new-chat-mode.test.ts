// © 2026 Affluent Labs LLC. All rights reserved.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { bundledMigrations, openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { askFirstWords } from '../../src/askFirst';

// Somebody who installs Nightport for the first time starts on Ask first (since 2.0). Whoever had it keeps
// Auto, also when they never chose anything, and no chat that is there changes.

let dir: string;
let file: string;
let db: DatabaseSync;
const open = (migrations = bundledMigrations()) => {
  db = openDatabase(file, migrations);
  return new Store(db);
};
/** As the app starts: the database opens, and before anything else is written it is settled. */
const start = () => {
  const store = open();
  store.settleNewChatMode();
  return store;
};
const again = () => {
  db.close();
  return start();
};

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'np-new-chat-mode-'));
  file = path.join(dir, 'switchboard.db');
});
afterEach(() => {
  if (db?.isOpen) db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('a new install', () => {
  it('starts Claude, Codex and Gemini chats on Ask first, and still does after a restart', () => {
    let store = start();
    const p = store.addProject(dir, 'a').id;
    for (const ai of ['claude', 'codex', 'gemini', 'ollama'] as const)
      expect(store.createChat(p, ai, ai).permissionMode).toBe('default');
    store.setSetting('app.lastSeenVersion', '1.9.0');
    store = again();
    expect(store.newChatMode()).toBe('default');
    expect(store.createChat(p, 'later', 'claude').permissionMode).toBe('default');
  });

  it('every way a chat is made goes by it', () => {
    const store = start();
    const p = store.addProject(dir, 'a').id;
    const first = store.createChat(p, 'first', 'claude');
    // A huddle's guest, and one that stands for a chat: that one keeps the chat's own mode.
    const guest = { provider: 'codex' as const, claudeAccount: null };
    expect(store.createHuddleChat(first.id, 'guest', '.huddles/1', guest).permissionMode).toBe('default');
    store.setChatOptions(first.id, { permissionMode: 'auto' });
    expect(store.createHuddleChat(first.id, 'member', '.huddles/2').permissionMode).toBe('auto');
    // Another AI for a chat starts that AI as a new chat would.
    const to = { projectId: p, provider: 'gemini' as const, claudeAccount: null };
    expect(store.retargetChat(first.id, to).permissionMode).toBe('default');
  });

  it('a start that broke off right after the database was made is still a new install', () => {
    open();
    expect(again().newChatMode()).toBe('default');
  });
});

describe('an update from before', () => {
  it('keeps Auto for new chats, and every chat as it was', () => {
    let store = open();
    store.setSetting('app.lastSeenVersion', '1.8.0');
    const p = store.addProject(dir, 'a').id;
    const never = store.createChat(p, 'never chose', 'claude');
    const plan = store.createChat(p, 'chose plan', 'claude');
    const asks = store.createChat(p, 'chose ask first', 'codex');
    store.setChatOptions(plan.id, { permissionMode: 'plan' });
    store.setChatOptions(asks.id, { permissionMode: 'default' });
    store = again();
    expect([never, plan, asks].map((c) => store.getChat(c.id).permissionMode)).toEqual(['auto', 'plan', 'default']);
    for (const ai of ['claude', 'codex', 'gemini'] as const)
      expect(store.createChat(p, ai, ai).permissionMode).toBe('auto');
  });

  it('keeps Auto where Nightport was only opened, or where every chat is gone', () => {
    let store = open();
    store.setSetting('app.lastSeenVersion', '1.8.0');
    expect(again().newChatMode()).toBe('auto');
    db.close();
    rmSync(file);
    store = open();
    store.addProject(dir, 'a');
    expect(again().newChatMode()).toBe('auto');
  });

  it('a database that missed the question is on Auto, as it was', () => {
    const store = open();
    expect(store.newChatMode()).toBe('auto');
    store.setSetting('chats.newChatMode', 'something else');
    expect(store.newChatMode()).toBe('auto');
  });
});

describe('the words beside the choice', () => {
  it('say that only Claude asks before its own steps', () => {
    expect(askFirstWords('claude')).toMatch(/^Claude asks on a card/);
    expect(askFirstWords('codex')).toMatch(/can't ask/);
    expect(askFirstWords('gemini')).toMatch(/runs commands without asking/);
    expect(askFirstWords('ollama')).toBeNull();
  });

  // Some of these docs are not in the public source.
  it.skipIf(!existsSync('README.public.md'))(
    'no text in the app or the docs says that all new chats start on Auto',
    () => {
      for (const f of [
        'electron/shared/guide.ts',
        'README.public.md',
        'SECURITY.public.md',
        'docs/SECURITY.md',
        'docs/RUNBOOK.md',
      ]) {
        const text = readFileSync(path.join(__dirname, '../..', f), 'utf8');
        for (const line of text.split(/\n(?=[-|]|\s*['"])/))
          if (/start(s|ing)?\s+(there|(in|on)\s+\**Auto)/i.test(line)) expect(line, f).toMatch(/before\s+2\.0/);
      }
    },
  );
});
