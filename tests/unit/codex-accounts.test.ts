import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { CODEX_ACCOUNT_CONFIG, CODEX_DEFAULT_ID, CodexAccounts } from '../../electron/subscriptions/codex-accounts';
import { codexEnv } from '../../electron/subscriptions/codex';

let dir: string;
let store: Store;
let accounts: CodexAccounts;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-codex-accounts-'));
  store = new Store(openDatabase(':memory:'));
  accounts = new CodexAccounts(store, path.join(dir, 'codex-accounts'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('Codex accounts', () => {
  it('starts with the codex command own sign-in only, which has no folder of its own', () => {
    expect(accounts.list()).toEqual([{ id: CODEX_DEFAULT_ID, name: 'Default', isDefault: true }]);
    expect(accounts.home(null)).toBeNull();
    expect(accounts.home(CODEX_DEFAULT_ID)).toBeNull();
  });

  it('gives an added account its own CODEX_HOME that keeps the sign-in in a file there', () => {
    const a = accounts.add('  Work Plan ');
    expect(a).toEqual({ id: 'codex-work-plan', name: 'Work Plan', isDefault: false });
    const home = accounts.home(a.id)!;
    expect(home).toBe(path.join(dir, 'codex-accounts', 'codex-work-plan'));
    expect(readFileSync(path.join(home, 'config.toml'), 'utf8')).toBe(CODEX_ACCOUNT_CONFIG);
    expect(CODEX_ACCOUNT_CONFIG).toContain('cli_auth_credentials_store = "file"');
  });

  it('keeps names unique and ids distinct', () => {
    accounts.add('Work');
    expect(() => accounts.add('work')).toThrow(/already a ChatGPT account called work/);
    const second = accounts.add('Work!');
    expect(second.id).toBe('codex-work-2');
    expect(() => accounts.add('   ')).toThrow(/Give the account a name/);
  });

  it('renames an added account and the default one', () => {
    const a = accounts.add('Work');
    expect(accounts.rename(a.id, 'Job').name).toBe('Job');
    expect(accounts.rename(CODEX_DEFAULT_ID, 'Personal').name).toBe('Personal');
    expect(() => accounts.rename(a.id, 'personal')).toThrow(/already a ChatGPT account/);
    expect(accounts.list().map((x) => x.name)).toEqual(['Personal', 'Job']);
  });

  it('removes an account and its folder, but not while a chat runs on it, and never the default', () => {
    const a = accounts.add('Work');
    const home = accounts.home(a.id)!;
    expect(() => accounts.remove(a.id, 1)).toThrow('1 chat runs on this account. Archive it first.');
    expect(() => accounts.remove(CODEX_DEFAULT_ID, 0)).toThrow(/stays/);
    accounts.remove(a.id, 0);
    expect(existsSync(home)).toBe(false);
    expect(() => accounts.get(a.id)).toThrow(/isn't in Settings/);
  });

  it('remembers a Codex chat account and counts the chats on it', () => {
    const p = store.addProject('C:\\code\\demo', 'Demo');
    const a = accounts.add('Work');
    const chat = store.createChat(p.id, 'Demo', 'codex', { codexAccount: a.id });
    expect(chat.codexAccount).toBe(a.id);
    // A Claude chat never carries a Codex account.
    expect(store.createChat(p.id, 'Demo 2', 'claude', { codexAccount: a.id }).codexAccount).toBeNull();
    expect(store.chatsOnCodexAccount(a.id)).toBe(1);
  });
});

describe('codexEnv', () => {
  it('copies the environment and points CODEX_HOME at the account folder', () => {
    const env = codexEnv('D:\\accounts\\codex-work', { PATH: 'C:\\bin', CODEX_HOME: 'C:\\old', EMPTY: undefined });
    expect(env).toEqual({ PATH: 'C:\\bin', CODEX_HOME: 'D:\\accounts\\codex-work' });
  });
});
