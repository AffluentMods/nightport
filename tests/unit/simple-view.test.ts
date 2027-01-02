import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { bundledMigrations, openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { SIMPLE_VIEW_SETTING_KEY, resolveSimpleView } from '../../electron/shared/simple-view';

describe('Simple view initial setting (new install vs upgrade)', () => {
  it('defaults to Simple view (true) on a brand-new install', () => {
    expect(
      resolveSimpleView({
        stored: null,
        hasProjects: false,
        hasFolders: false,
        hasChats: false,
        lastSeenVersion: null,
      }),
    ).toBe(true);

    // First launch seeds lastSeenVersion equal to currentVersion: still a brand-new install.
    expect(
      resolveSimpleView({
        stored: null,
        hasProjects: false,
        hasFolders: false,
        hasChats: false,
        lastSeenVersion: '1.8.0',
        currentVersion: '1.8.0',
      }),
    ).toBe(true);
  });

  it('defaults to everything shown (false) when upgrading from 1.8 with existing projects, folders, chats, or version', () => {
    expect(
      resolveSimpleView({
        stored: null,
        hasProjects: true,
        hasFolders: false,
        hasChats: false,
        lastSeenVersion: null,
      }),
    ).toBe(false);

    expect(
      resolveSimpleView({
        stored: null,
        hasProjects: false,
        hasFolders: true,
        hasChats: false,
        lastSeenVersion: null,
      }),
    ).toBe(false);

    expect(
      resolveSimpleView({
        stored: null,
        hasProjects: false,
        hasFolders: false,
        hasChats: false,
        lastSeenVersion: '1.8.0',
      }),
    ).toBe(false);

    expect(
      resolveSimpleView({
        stored: null,
        hasProjects: false,
        hasFolders: false,
        hasChats: false,
        lastSeenVersion: '1.8.1',
      }),
    ).toBe(false);
  });

  it('always respects an explicitly stored true or false choice', () => {
    expect(
      resolveSimpleView({
        stored: true,
        hasProjects: true,
        hasFolders: true,
        hasChats: true,
        lastSeenVersion: '1.8.0',
      }),
    ).toBe(true);

    expect(
      resolveSimpleView({
        stored: false,
        hasProjects: false,
        hasFolders: false,
        hasChats: false,
        lastSeenVersion: null,
      }),
    ).toBe(false);
  });
});

describe('Store.settleNewChatMode decides Ask first and Simple view together at start', () => {
  let dir: string;
  let file: string;
  let db: DatabaseSync;

  const open = () => {
    db = openDatabase(file, bundledMigrations());
    return new Store(db);
  };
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
    dir = mkdtempSync(path.join(tmpdir(), 'np-simple-view-'));
    file = path.join(dir, 'switchboard.db');
  });

  afterEach(() => {
    if (db?.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('starts a brand-new install in Simple view with Ask first and keeps it across restarts', () => {
    let store = start();
    expect(store.newChatMode()).toBe('default');
    expect(store.simpleView()).toBe(true);

    const project = store.addProject(dir, 'Skylark');
    store.createChat(project.id, 'First chat', 'claude');
    store.setSetting('app.lastSeenVersion', '2.0.0');

    store = again();
    expect(store.newChatMode()).toBe('default');
    expect(store.simpleView()).toBe(true);
  });

  it('treats a 1.8 profile that has ONLY archived chats as an existing install (simpleView=false, Auto)', () => {
    let store = open();
    const project = store.addProject(dir, 'General');
    const chat = store.createChat(project.id, 'Old archived chat', 'claude');
    store.archiveChat(chat.id);
    // Simulate a database with no settings rows and no active chats - only the archived row in chats.
    db.prepare('DELETE FROM settings').run();
    db.prepare('DELETE FROM projects WHERE id != ?').run(project.id);
    expect(store.listChats(project.id)).toHaveLength(0);

    store = again();
    expect(store.simpleView()).toBe(false);
    expect(store.newChatMode()).toBe('auto');
  });

  it('treats a 1.8.1 profile that already settled chats.newChatMode as an existing install (simpleView=false)', () => {
    let store = open();
    store.setSetting('chats.newChatMode', 'auto');
    expect(store.getSetting<boolean | null>(SIMPLE_VIEW_SETTING_KEY, null)).toBeNull();

    store = again();
    expect(store.newChatMode()).toBe('auto');
    expect(store.simpleView()).toBe(false);
  });

  it('defaults to false if settleNewChatMode has not run yet', () => {
    const store = open();
    expect(store.simpleView()).toBe(false);
  });
});
