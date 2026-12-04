import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { History } from '../../electron/store/history';
import { ChatManager } from '../../electron/chat/manager';
import { FakeProvider } from '../../electron/providers/fake';
import {
  DEFAULTS_KEY,
  DEFAULT_DENY_RULES,
  DENY_RULES_KEY,
  WINDOW_KEY,
  denyRules,
  providerDefaults,
  savedWindowBounds,
  validateRules,
} from '../../electron/settings';
import type { Logger } from '../../electron/log';

let db: DatabaseSync;
let store: Store;

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };

beforeEach(() => {
  db = openDatabase(':memory:');
  store = new Store(db);
});

afterEach(() => db.close());

describe('deny rules', () => {
  it('accepts tool names with optional patterns and rejects anything else', () => {
    const v = validateRules([
      'Read(**/.env)',
      '  Bash(rm *)  ',
      'WebFetch',
      'mcp__srv__tool',
      'Read(**/.env)',
      '',
      'rm -rf /',
      'Bash(',
      '(x)',
    ]);
    expect(v.rules).toEqual(['Read(**/.env)', 'Bash(rm *)', 'WebFetch', 'mcp__srv__tool']);
    expect(v.invalid).toEqual(['rm -rf /', 'Bash(', '(x)']);
  });

  it('falls back to the defaults, and ignores junk saved by hand', () => {
    expect(denyRules(store)).toEqual([...DEFAULT_DENY_RULES]);
    store.setSetting(DENY_RULES_KEY, ['Bash(curl *)', 42, 'not a rule!']);
    expect(denyRules(store)).toEqual(['Bash(curl *)']);
    store.setSetting(DENY_RULES_KEY, []);
    expect(denyRules(store)).toEqual([]);
  });
});

describe('defaults per provider', () => {
  it('keeps only valid models and effort levels', () => {
    store.setSetting(DEFAULTS_KEY, {
      claude: { model: 'opus', effort: 'high' },
      codex: { model: '', effort: 'ludicrous' },
      nope: {},
    });
    expect(providerDefaults(store)).toEqual({
      claude: { model: 'opus', effort: 'high' },
      codex: { model: null, effort: null },
    });
  });
});

describe('theme and window', () => {
  it('restores a saved window size only when it looks sane', () => {
    expect(savedWindowBounds(store)).toBeNull();
    store.setSetting(WINDOW_KEY, { x: 10, y: 20, width: 1400, height: 900, maximized: true });
    expect(savedWindowBounds(store)).toEqual({ x: 10, y: 20, width: 1400, height: 900, maximized: true });
    store.setSetting(WINDOW_KEY, { x: 10, y: 20, width: 50, height: 900 });
    expect(savedWindowBounds(store)).toBeNull();
    store.setSetting(WINDOW_KEY, { x: 'a', y: 20, width: 1400, height: 900 });
    expect(savedWindowBounds(store)).toBeNull();
    store.setSetting(WINDOW_KEY, 'junk');
    expect(savedWindowBounds(store)).toBeNull();
  });
});

describe('crash recovery', () => {
  it('marks chats that were mid-turn as interrupted at startup, until the next message', () => {
    const p = store.addProject('C:\\code\\x', 'x');
    const a = store.createChat(p.id, 'a', 'claude').id;
    const b = store.createChat(p.id, 'b', 'claude').id;
    store.setRunning(a, true);
    store.setRunning(b, true);
    store.setRunning(b, false);
    expect(store.recoverInterrupted()).toEqual([a]);
    expect(store.isInterrupted(a)).toBe(true);
    expect(store.isInterrupted(b)).toBe(false);
    expect(store.recoverInterrupted()).toEqual([]);
    store.setRunning(a, true);
    expect(store.isInterrupted(a)).toBe(false);
  });
});

describe('settings take effect on the next message', () => {
  it('closes idle sessions now and busy ones after their turn', async () => {
    const fake = new FakeProvider('claude');
    const history = new History(db);
    const manager = new ChatManager({
      store,
      history,
      providers: { claude: fake },
      log,
      denyRules: () => denyRules(store),
      preamble: () => '',
      reviewDiff: async () => '',
      emit: () => undefined,
      notify: () => undefined,
    });
    const p = store.addProject('C:\\code\\y', 'y');
    const idle = store.createChat(p.id, 'idle', 'claude').id;
    const busy = store.createChat(p.id, 'busy', 'claude').id;
    manager.send(idle, 'hello');
    await vi.waitFor(() => expect(manager.isBusy(idle)).toBe(false));
    manager.send(busy, 'go slow');
    store.setSetting(DENY_RULES_KEY, ['Bash(curl *)']);
    manager.applySettings();
    expect(fake.sessions[0]!.alive).toBe(false);
    expect(fake.sessions[1]!.alive).toBe(true);
    await manager.interrupt(busy);
    await vi.waitFor(() => expect(manager.isBusy(busy)).toBe(false));
    expect(fake.sessions[1]!.alive).toBe(false);
    manager.send(idle, 'again');
    await vi.waitFor(() => expect(manager.isBusy(idle)).toBe(false));
    expect(fake.sessions[2]!.opts.denyRules).toEqual(['Bash(curl *)']);
    manager.closeAll();
  });
});
