// An account added only to be signed in to: cancelled or failed, it goes again, and everything else stays.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FOR_NEW_CHATS, newAccounts } from '../../electron/sign-in/new-accounts';
import { SignIns } from '../../electron/sign-in/service';
import type { SignInStatus } from '../../electron/shared/sign-in';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { ClaudeAccounts } from '../../electron/subscriptions/claude-accounts';
import { CodexAccounts } from '../../electron/subscriptions/codex-accounts';

const PRETEND = path.join(__dirname, '..', 'fakes', 'pretend-ai.js');
const LONG = { timeout: 15_000, interval: 20 };
let dir: string;
let store: Store;
let claude: ClaudeAccounts;
let codex: CodexAccounts;
let signIns: SignIns;
let seen: SignInStatus[];

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-new-accounts-'));
  store = new Store(openDatabase(':memory:'));
  again();
  vi.stubEnv('PRETEND_DIR', dir);
});
/** As after a restart: what was only remembered is gone. */
function again() {
  claude = new ClaudeAccounts(store, path.join(dir, 'claude-accounts'));
  codex = new CodexAccounts(store, path.join(dir, 'codex-accounts'));
  seen = [];
  const log = () => undefined;
  signIns = new SignIns({
    find: async () => PRETEND,
    folder: (ai, id) => (ai === 'claude' ? claude.configDir(id) : ai === 'codex' ? codex.home(id) : null),
    open: async () => undefined,
    copy: () => undefined,
    reach: async () => true,
    changed: (s) => void seen.push(s),
    forget: () => undefined,
    added: newAccounts(store, claude, codex),
    log: { info: log, warn: log },
  });
}
afterEach(() => {
  signIns.dispose();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const how = (is: string) => vi.stubEnv('PRETEND_AI', is);
const names = (ai: 'claude' | 'codex') => (ai === 'claude' ? claude : codex).list().map((a) => a.name);
const folder = (ai: 'claude' | 'codex', id: string) =>
  ai === 'claude' ? path.join(claude.root, id) : path.join(codex.root, id);

describe.each(['claude', 'codex'] as const)('a new %s account', (ai) => {
  const own = ai === 'claude' ? 'Personal' : 'Default';
  const add = () => (ai === 'claude' ? claude : codex).add('Work').id;

  it('goes again with Cancel, with its folder, and may be added again', async () => {
    how('hangs');
    const id = add();
    store.setSetting(FOR_NEW_CHATS, { [ai]: id });
    await signIns.start(ai, id, true);
    expect(signIns.status(ai).state).toBe('waiting');
    await signIns.cancel(ai);
    expect(seen.at(-1)?.state).toBe('cancelled');
    expect(names(ai)).toEqual([own]);
    expect(existsSync(folder(ai, id))).toBe(false);
    expect(store.getSetting<Record<string, string>>(FOR_NEW_CHATS, {})[ai]).toBeUndefined();
    expect(add()).toBe(id);
  });

  it('goes again when the sign-in fails', async () => {
    how('refused');
    await signIns.start(ai, add(), true);
    await vi.waitFor(() => expect(signIns.status(ai).state).toBe('failed'), LONG);
    expect(names(ai)).toEqual([own]);
  });

  it('stays once it is signed in, also when a later sign-in is cancelled', async () => {
    how('yes');
    const id = add();
    await signIns.start(ai, id, true);
    await vi.waitFor(() => expect(signIns.status(ai).state).toBe('done'), LONG);
    rmSync(path.join(dir, 'signed-in'));
    how('hangs');
    await signIns.start(ai, id, true);
    await signIns.cancel(ai);
    expect(names(ai)).toEqual([own, 'Work']);
    expect(existsSync(folder(ai, id))).toBe(true);
  });

  it('stays when it was there before this start of Nightport', async () => {
    how('hangs');
    const id = add();
    signIns.dispose();
    again();
    await signIns.start(ai, id, true);
    await signIns.cancel(ai);
    expect(names(ai)).toEqual([own, 'Work']);
    expect(existsSync(folder(ai, id))).toBe(true);
  });

  it('stays when its sign-in is started once more, when a chat runs on it, and when it turns out signed in', async () => {
    how('hangs');
    const id = add();
    await signIns.start(ai, id, true);
    await signIns.start(ai, id, true);
    expect(names(ai)).toEqual([own, 'Work']);
    const p = store.addProject(path.join(dir, 'harbor'), 'harbor');
    const chat = store.createChat(p.id, 'Harbor', ai, ai === 'claude' ? { claudeAccount: id } : { codexAccount: id });
    await signIns.cancel(ai);
    expect(names(ai)).toEqual([own, 'Work']);
    store.archiveChat(chat.id);
    await signIns.start(ai, id, true);
    writeFileSync(path.join(dir, 'signed-in'), '');
    await signIns.cancel(ai);
    expect(names(ai)).toEqual([own, 'Work']);
  });

  it('a folder that was there, or that holds something, stays', async () => {
    how('hangs');
    mkdirSync(folder(ai, ai === 'claude' ? 'work' : 'codex-work'), { recursive: true });
    const old = add();
    await signIns.start(ai, old, true);
    await signIns.cancel(ai);
    expect(names(ai)).toEqual([own]);
    expect(existsSync(folder(ai, old))).toBe(true);

    rmSync(folder(ai, old), { recursive: true });
    const id = add();
    writeFileSync(path.join(folder(ai, id), 'left.txt'), 'kept');
    await signIns.start(ai, id, true);
    await signIns.cancel(ai);
    expect(names(ai)).toEqual([own]);
    expect(readFileSync(path.join(folder(ai, id), 'left.txt'), 'utf8')).toBe('kept');
  });
});
