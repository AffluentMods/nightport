import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KeepAwakeController, KEEP_AWAKE_KEY, type AwakeSettings, type PowerBlocker } from '../../electron/power-awake';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import {
  applyWorktreeSetup,
  isAllowedShareDir,
  isSafeWorktreeRel,
  isSecretWorktreeFile,
  mayHoldSecret,
  readWorktreeConfig,
  unlinkWorktreeSharedDirs,
} from '../../electron/chat/worktree-setup';
import { BrowserService } from '../../electron/browser/service';
import { formatSnoozeUntil, isChatSnoozed, matchesInboxFilter, snoozeUntilFor } from '../../src/inbox';
import { SHORTCUTS } from '../../electron/shared/guide';
import {
  asBound,
  captureShortcut,
  keybindings,
  matchesShortcut,
  setKeybindings,
  SHORTCUT_DEFS,
  shortcutProblem,
} from '../../src/keybindings';
import { formatDiffComments, pairSideBySide, parseUnifiedDiff, readComments } from '../../src/components/DiffView';
import { addTab, moveTab, MAX_TABS, tabAfterClosing, takeClosed } from '../../src/tabs';

const tempDirs: string[] = [];
function makeTemp(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/** The window's storage, which a unit test doesn't have. */
function stubStorage(): Map<string, string> {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
  return kept;
}

afterEach(() => {
  vi.unstubAllGlobals();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('KeepAwakeController', () => {
  function makeController() {
    const bag = new Map<string, unknown>();
    const settings: AwakeSettings = {
      getSetting: <T>(k: string, fb: T) => (bag.has(k) ? (bag.get(k) as T) : fb),
      setSetting: (k, v) => void bag.set(k, v),
    };
    let nextId = 1;
    const live = new Set<number>();
    const blocker: PowerBlocker = {
      start: () => {
        const id = nextId++;
        live.add(id);
        return id;
      },
      stop: (id) => {
        live.delete(id);
      },
      isStarted: (id) => live.has(id),
    };
    return { ctrl: new KeepAwakeController(settings, blocker), live, bag };
  }

  it('acquires blocker only while enabled and work is active, and releases when idle or disposed', () => {
    const { ctrl, live, bag } = makeController();
    expect(ctrl.status()).toEqual({ enabled: true, active: false });
    expect(live.size).toBe(0);

    expect(ctrl.sync(2)).toEqual({ enabled: true, active: true });
    expect(live.size).toBe(1);

    // Calling sync again while active does not leak a second blocker.
    expect(ctrl.sync(3)).toEqual({ enabled: true, active: true });
    expect(live.size).toBe(1);

    // Disabling immediately stops the blocker.
    expect(ctrl.setEnabled(false)).toEqual({ enabled: false, active: false });
    expect(bag.get(KEEP_AWAKE_KEY)).toBe(false);
    expect(live.size).toBe(0);

    // Re-enabling while work is active resumes the blocker.
    expect(ctrl.setEnabled(true)).toEqual({ enabled: true, active: true });
    expect(live.size).toBe(1);

    // Going idle releases the blocker.
    expect(ctrl.sync(0)).toEqual({ enabled: true, active: false });
    expect(live.size).toBe(0);

    ctrl.sync(1);
    expect(live.size).toBe(1);
    ctrl.dispose();
    expect(live.size).toBe(0);
  });
});

describe('Chat snooze migration 050 and inbox filter', () => {
  it('persists snoozedUntil in SQLite and shows it again when it asks something or its time is up', () => {
    const dir = makeTemp('np-snooze-');
    const db = openDatabase(path.join(dir, 'test.db'));
    try {
      const store = new Store(db);
      const proj = store.addProject(dir, 'Atlas');
      const chat = store.createChat(proj.id, 'Sync engine', 'claude');
      expect(chat.snoozedUntil).toBeNull();

      const future = snoozeUntilFor('1h', new Date('2026-12-27T10:00:00.000Z'));
      const snoozed = store.setSnoozedUntil(chat.id, future);
      expect(snoozed.snoozedUntil).toBe(future);

      const now = Date.parse('2026-12-27T10:15:00.000Z');
      expect(isChatSnoozed(snoozed, { waiting: 0 }, now)).toBe(true);
      expect(isChatSnoozed(snoozed, undefined, now)).toBe(true);
      expect(isChatSnoozed(snoozed, { waiting: 1 }, now)).toBe(false);
      expect(isChatSnoozed(snoozed, { waiting: 0 }, Date.parse('2026-12-27T12:00:00.000Z'))).toBe(false);

      expect(matchesInboxFilter(snoozed, 'all', {}, now)).toBe(false);
      expect(matchesInboxFilter(snoozed, 'snoozed', {}, now)).toBe(true);
      // Its AI gives no sign any more: that waits for a look from me, and is no work.
      const quiet = { [chat.id]: { busy: true, waiting: 0, quiet: 5 } };
      expect(
        (['all', 'working', 'needs', 'snoozed'] as const).map((f) => matchesInboxFilter(snoozed, f, quiet, now)),
      ).toEqual([true, false, true, false]);
      // Snoozed while it works, it stays out of the way until something new happens in it.
      expect(matchesInboxFilter(snoozed, 'all', { [chat.id]: { busy: true, waiting: 0 } }, now)).toBe(false);
      expect(matchesInboxFilter(snoozed, 'working', { [chat.id]: { busy: true, waiting: 0 } }, now)).toBe(true);
      expect(matchesInboxFilter(snoozed, 'needs', { [chat.id]: { busy: false, waiting: 1 } }, now)).toBe(true);
      expect(formatSnoozeUntil(future, new Date('2026-12-27T10:15:00.000Z'))).toContain('Until');

      // A new turn wakes it for good, and says so once.
      expect(store.wakeSnoozed(chat.id)?.snoozedUntil).toBeNull();
      expect(store.getChat(chat.id).snoozedUntil).toBeNull();
      expect(store.wakeSnoozed(chat.id)).toBeNull();

      store.setSnoozedUntil(chat.id, future);
      const woken = store.setSnoozedUntil(chat.id, null);
      expect(woken.snoozedUntil).toBeNull();
    } finally {
      db.close();
    }
  });
});

describe('Keybindings', () => {
  it('captures and matches modifier combos cleanly', () => {
    const ev = { key: '\\', code: 'Backslash', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false };
    expect(captureShortcut(ev)).toBe('Ctrl+\\');
    expect(matchesShortcut(ev, 'Ctrl+\\')).toBe(true);
    expect(matchesShortcut(ev, 'Ctrl+Shift+\\')).toBe(false);

    const plain = { key: 'a', code: 'KeyA', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };
    expect(captureShortcut(plain)).toBeNull();

    const shiftF = { key: 'F', code: 'KeyF', ctrlKey: true, altKey: false, shiftKey: true, metaKey: false };
    expect(captureShortcut(shiftF)).toBe('Ctrl+Shift+F');
    expect(matchesShortcut(shiftF, 'Ctrl+Shift+F')).toBe(true);
  });

  it('leaves AltGr alone: it types a character, though Windows reads it as Ctrl+Alt', () => {
    const altGr = {
      key: '\\',
      code: 'Minus',
      ctrlKey: true,
      altKey: true,
      shiftKey: false,
      metaKey: false,
      getModifierState: (k: string) => k === 'AltGraph',
    };
    expect(captureShortcut(altGr)).toBeNull();
    expect(matchesShortcut(altGr, 'Ctrl+Alt+\\')).toBe(false);
  });

  it('keeps new keys, tells every hint, and refuses keys that already do something', () => {
    const kept = stubStorage();
    const usual = { ...keybindings() };
    try {
      setKeybindings({ ...usual, toggleTerminal: 'Ctrl+Alt+T' });
      expect(keybindings().toggleTerminal).toBe('Ctrl+Alt+T');
      expect(asBound('Ctrl+`', keybindings())).toBe('Ctrl+Alt+T');
      expect(asBound('Ctrl+Enter', keybindings())).toBe('Ctrl+Enter');
      expect([...kept.values()].join()).toContain('Ctrl+Alt+T');

      expect(shortcutProblem('Ctrl+3', 'newChat', usual)).toMatch(/open chat tabs/);
      expect(shortcutProblem('Ctrl+C', 'newChat', usual)).toMatch(/already copies/);
      expect(shortcutProblem('Ctrl+B', 'newChat', usual)).toMatch(/already used by "Show or hide the sidebar"/);
      expect(shortcutProblem('Ctrl+N', 'newChat', usual)).toBeNull();
      expect(shortcutProblem('Ctrl+Alt+N', 'newChat', usual)).toBeNull();
    } finally {
      setKeybindings(usual);
    }
    expect(kept.size).toBe(0);
  });

  it('are all in the guide, so Help and the tour can name them', () => {
    const told = SHORTCUTS.flatMap((g) => g.keys.map((k) => k.keys));
    for (const d of SHORTCUT_DEFS) expect(told, d.action).toContain(d.defaultCombo);
  });
});

describe('Chat tabs', () => {
  const all = { has: () => true };
  const without = (...gone: number[]) => ({ has: (id: number) => !gone.includes(id) });

  it('adds a tab last, and past the limit drops one whose chat is gone, then the oldest not on screen', () => {
    expect(addTab([1, 2], 2, all)).toEqual([1, 2]);
    expect(addTab([1, 2], 3, all)).toEqual([1, 2, 3]);
    const full = Array.from({ length: MAX_TABS }, (_, i) => i + 1);
    const pins = new Set([1, 2]);
    expect(addTab(full, 99, all, [], pins)).toEqual([...full, 99]);
    expect(addTab([...full, 97, 98], 99, without(1), [3], pins)).toEqual([
      ...full.filter((id) => id !== 4),
      97,
      98,
      99,
    ]);
    expect(moveTab([1, 2, 3], 1, 3)).toEqual([2, 3, 1]);
    expect(moveTab([1, 2, 3], 3, 1)).toEqual([3, 1, 2]);
    expect(addTab(full, 99, all)).toEqual([...full.slice(1), 99]);
    expect(addTab(full, 99, all, [1, 2])).toEqual([1, 2, ...full.slice(3), 99]);
    expect(addTab(full, 99, without(7))).toEqual([...full.filter((x) => x !== 7), 99]);
  });

  it('goes to the neighbour on closing, past chats that are gone', () => {
    expect(tabAfterClosing([1, 2, 3], 2, all)).toBe(3);
    expect(tabAfterClosing([1, 2, 3], 3, all)).toBe(2);
    expect(tabAfterClosing([1, 2, 3], 2, without(3))).toBe(1);
    // The closed one may itself be gone: it was archived a moment ago.
    expect(tabAfterClosing([1, 2, 3], 2, without(2))).toBe(3);
    expect(tabAfterClosing([2], 2, all)).toBeNull();
    expect(tabAfterClosing([1, 2], 2, without(1))).toBeNull();
  });

  it('opens the last closed tab that can still be opened', () => {
    expect(takeClosed([5, 4, 3], [1], all)).toEqual([5, [4, 3]]);
    expect(takeClosed([5, 4, 3], [4], without(5))).toEqual([3, []]);
    expect(takeClosed([5], [1], without(5))).toEqual([null, []]);
  });
});

describe('DiffView helpers', () => {
  it('pairs deletions/additions for side-by-side view and formats batched review comments', () => {
    const sample = [
      '@@ -10,4 +10,5 @@',
      ' const a = 1;',
      '-const b = 2;',
      '+const b = 20;',
      '+const c = 30;',
      ' return a + b;',
    ].join('\n');
    const rows = parseUnifiedDiff(sample);
    const pairs = pairSideBySide(rows);
    expect(pairs).toHaveLength(5);
    expect(pairs[2]).toEqual({
      left: expect.objectContaining({ kind: 'del', oldNo: 11, text: 'const b = 2;' }),
      right: expect.objectContaining({ kind: 'add', newNo: 11, text: 'const b = 20;' }),
    });
    expect(pairs[3]).toEqual({
      left: null,
      right: expect.objectContaining({ kind: 'add', newNo: 12, text: 'const c = 30;' }),
    });

    const prompt = formatDiffComments([
      { id: '1', path: 'src/sync.ts', line: 12, side: 'new', code: 'const c = 30;', body: 'Use a named constant.' },
    ]);
    expect(prompt).toContain('`src/sync.ts:12`');
    expect(prompt).toContain('Use a named constant.');
    expect(
      formatDiffComments([{ id: '2', path: 'a.ts', line: 4, side: 'old', code: 'old()', body: 'Why gone?' }]),
    ).toContain('- `a.ts:4` (a removed line: `old()`): Why gone?');
  });

  it('reads kept comments back, and takes anything else for none', () => {
    const one = { id: '1', path: 'src/sync.ts', line: 12, side: 'new', code: 'x', body: 'Why?' };
    expect(readComments(JSON.stringify([one, null, { id: 2 }, 'text']))).toEqual([one]);
    for (const bad of ['', '{', '{}', 'null', '"x"']) expect(readComments(bad)).toEqual([]);
  });
});

describe('Worktree dependency sharing (worktree-setup)', () => {
  it('rejects traversal, absolute paths, .git, arbitrary writable dirs, and secrets while linking shared deps and unlinking safely', async () => {
    expect(isSafeWorktreeRel('node_modules')).toBe(true);
    expect(isSafeWorktreeRel('apps/web/node_modules')).toBe(true);
    expect(isSafeWorktreeRel('../escape')).toBe(false);
    expect(isSafeWorktreeRel('.git/hooks')).toBe(false);
    expect(isSafeWorktreeRel('C:\\Windows')).toBe(false);

    expect(isAllowedShareDir('node_modules')).toBe(true);
    expect(isAllowedShareDir('apps/web/node_modules')).toBe(true);
    expect(isAllowedShareDir('.venv')).toBe(true);
    expect(isAllowedShareDir('.cargo')).toBe(false);
    expect(isAllowedShareDir('.gradle')).toBe(false);
    expect(isAllowedShareDir('.cache')).toBe(false);
    expect(isAllowedShareDir('src')).toBe(false);
    expect(isAllowedShareDir('.aws')).toBe(false);
    expect(isAllowedShareDir('.ssh')).toBe(false);

    expect(isSecretWorktreeFile('.env')).toBe(true);
    expect(isSecretWorktreeFile('.env.local')).toBe(true);
    expect(isSecretWorktreeFile('.npmrc')).toBe(true);
    expect(isSecretWorktreeFile('.aws/credentials')).toBe(true);
    expect(isSecretWorktreeFile('credentials.json')).toBe(true);
    expect(isSecretWorktreeFile('keys/prod.pem')).toBe(true);
    expect(isSecretWorktreeFile('android/app/google-services.json')).toBe(true);
    expect(isSecretWorktreeFile('.env.example')).toBe(false);

    const project = makeTemp('np-wt-proj-');
    const wt = makeTemp('np-wt-copy-');
    const outside = makeTemp('np-wt-outside-');

    mkdirSync(path.join(project, 'node_modules', 'pkg'), { recursive: true });
    mkdirSync(path.join(project, 'src'), { recursive: true });
    mkdirSync(path.join(project, '.aws'), { recursive: true });
    writeFileSync(path.join(project, 'node_modules', 'pkg', 'index.js'), 'module.exports = 42;');
    writeFileSync(path.join(project, 'src', 'index.ts'), 'export const x = 1;');
    writeFileSync(path.join(project, '.env'), 'SECRET=nope');
    writeFileSync(path.join(project, '.npmrc'), '//registry/:_authToken=secret');
    writeFileSync(path.join(project, '.aws', 'credentials'), '[default]\naws_secret_access_key=nope');
    writeFileSync(path.join(project, 'credentials.json'), '{"token":"nope"}');
    writeFileSync(path.join(project, '.env.example'), 'PORT=3000\n');
    writeFileSync(path.join(outside, 'leak.txt'), 'secret');
    try {
      symlinkSync(outside, path.join(project, 'linked_outside'), process.platform === 'win32' ? 'junction' : 'dir');
    } catch {
      // Ignore if environment forbids creating this symlink.
    }
    writeFileSync(
      path.join(project, 'nightport.json'),
      JSON.stringify({
        worktree: {
          shareDirs: ['node_modules', 'src', '.aws', '../outside', '.git', 'linked_outside'],
          copyFiles: ['.env.example', '.env', '.npmrc', '.aws/credentials', 'credentials.json', '../escape.txt'],
        },
      }),
    );

    const cfg = await readWorktreeConfig(project);
    expect(cfg?.shareDirs).toContain('node_modules');

    // Default (automatic) setup never creates writable junctions without explicit approval.
    const autoRes = await applyWorktreeSetup(project, wt);
    expect(autoRes.linkedDirs).toEqual([]);
    expect(autoRes.copiedFiles).toEqual(['.env.example']);
    expect(autoRes.skipped).toContain('node_modules');

    // Explicit approval links clean approved dependency dirs and rejects everything unsafe.
    const wtApproved = makeTemp('np-wt-approved-');
    const res = await applyWorktreeSetup(project, wtApproved, undefined, { allowShareDirs: true });
    expect(res.linkedDirs).toEqual(['node_modules']);
    expect(res.copiedFiles).toEqual(['.env.example']);
    expect(res.skipped).toEqual(
      expect.arrayContaining([
        'src',
        '.aws',
        '../outside',
        '.git',
        'linked_outside',
        '.env',
        '.npmrc',
        '.aws/credentials',
        'credentials.json',
        '../escape.txt',
      ]),
    );

    expect(lstatSync(path.join(wtApproved, 'node_modules')).isSymbolicLink()).toBe(true);
    expect(readFileSync(path.join(wtApproved, 'node_modules', 'pkg', 'index.js'), 'utf8')).toBe('module.exports = 42;');
    expect(readFileSync(path.join(wtApproved, '.env.example'), 'utf8')).toBe('PORT=3000\n');

    // Unlinking removes the worktree junction without deleting main repo's node_modules!
    await unlinkWorktreeSharedDirs(project, wtApproved);
    expect(() => lstatSync(path.join(wtApproved, 'node_modules'))).toThrow();
    expect(readFileSync(path.join(project, 'node_modules', 'pkg', 'index.js'), 'utf8')).toBe('module.exports = 42;');

    // A package's own code may be called credentials: a program, not somebody's sign-in.
    expect(mayHoldSecret('credentials.js', false)).toBe(false);
    expect(mayHoldSecret('credentials.d.ts', false)).toBe(false);
    expect(mayHoldSecret('credentials.json', false)).toBe(true);
    expect(mayHoldSecret('.env', false)).toBe(true);
    expect(mayHoldSecret('.aws', true)).toBe(true);
    expect(mayHoldSecret('lib', true)).toBe(false);
    writeFileSync(path.join(project, 'node_modules', 'pkg', 'credentials.js'), 'export class Credentials {}');
    const withCode = await applyWorktreeSetup(
      project,
      makeTemp('np-wt-code-'),
      { shareDirs: ['node_modules'] },
      { allowShareDirs: true },
    );
    expect(withCode.linkedDirs).toEqual(['node_modules']);
    expect(withCode.refused).toBeUndefined();

    // Nested secret file inside node_modules causes the whole dir to be rejected.
    writeFileSync(path.join(project, 'node_modules', 'pkg', '.env'), 'NESTED=secret');
    const wtNestedSecret = makeTemp('np-wt-secret-');
    const nestedSecretRes = await applyWorktreeSetup(
      project,
      wtNestedSecret,
      { shareDirs: ['node_modules'] },
      { allowShareDirs: true },
    );
    expect(nestedSecretRes.linkedDirs).toEqual([]);
    expect(nestedSecretRes.skipped).toContain('node_modules');
    expect(nestedSecretRes.refused).toBe('node_modules: it has something that may hold a key (pkg/.env)');
    rmSync(path.join(project, 'node_modules', 'pkg', '.env'));

    // Nested escaping symlink/junction inside node_modules causes the whole dir to be rejected.
    const nestedLink = path.join(project, 'node_modules', 'pkg', 'escape_link');
    symlinkSync(outside, nestedLink, process.platform === 'win32' ? 'junction' : 'dir');
    const wtNestedLink = makeTemp('np-wt-link-');
    const nestedLinkRes = await applyWorktreeSetup(
      project,
      wtNestedLink,
      { shareDirs: ['node_modules'] },
      { allowShareDirs: true },
    );
    expect(nestedLinkRes.linkedDirs).toEqual([]);
    expect(nestedLinkRes.skipped).toContain('node_modules');
    expect(nestedLinkRes.refused).toBe('node_modules: a link in it goes outside the folder (pkg/escape_link)');
    rmSync(nestedLink, { recursive: true, force: true });

    // Nested symlink/junction pointing to another in-project directory (outside node_modules) is also rejected.
    const inProjectLink = path.join(project, 'node_modules', 'pkg', 'src_link');
    symlinkSync(path.join(project, 'src'), inProjectLink, process.platform === 'win32' ? 'junction' : 'dir');
    const wtInProjectLink = makeTemp('np-wt-inproj-');
    const inProjectLinkRes = await applyWorktreeSetup(
      project,
      wtInProjectLink,
      { shareDirs: ['node_modules'] },
      { allowShareDirs: true },
    );
    expect(inProjectLinkRes.linkedDirs).toEqual([]);
    expect(inProjectLinkRes.skipped).toContain('node_modules');
    rmSync(inProjectLink, { recursive: true, force: true });
  });
});

describe('BrowserService.pickElement', () => {
  function makeService(
    runImpl: (action: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>,
    extensionVersion = (
      JSON.parse(readFileSync('electron/browser/extension/manifest.json', 'utf8')) as { version: string }
    ).version,
  ) {
    const dir = makeTemp('np-browser-');
    const svc = new BrowserService({
      dataDir: dir,
      version: '1.4.0',
      getSetting: <T>(_k: string, fb: T) => (typeof fb === 'boolean' ? (true as T) : fb),
      setSetting: () => undefined,
      getSecret: () => null,
      setSecret: () => undefined,
      log: { file: '', info: () => undefined, warn: () => undefined, error: () => undefined },
    });
    (svc as unknown as { bridge: unknown }).bridge = {
      status: () => ({ connected: true, extensionVersion }),
      run: runImpl,
      stop: async () => undefined,
    };
    return svc;
  }

  it('refuses outdated extensions, resolves an explicit Nightport tab, refuses guarded pages before dispatch, and strips query strings', async () => {
    const oldCalls: string[] = [];
    const oldSvc = makeService(async (action) => {
      oldCalls.push(action);
      return { ok: true };
    }, '1.7.1');
    await expect(oldSvc.pickElement()).rejects.toThrow(/Reload the Nightport browser extension/i);
    expect(oldCalls).toEqual([]);
    const calls: { action: string; args: Record<string, unknown> }[] = [];
    const guardedSvc = makeService(async (action, args) => {
      calls.push({ action, args });
      if (action === 'tabs') {
        return { ok: true, text: 'tab 42: Inbox | https://mail.google.com/mail/u/0/#inbox' };
      }
      return { ok: true, text: 'should never run' };
    });
    await expect(guardedSvc.pickElement()).rejects.toThrow(/disabled on sign-in, mail, banking/i);
    // Guarded check happens BEFORE dispatching pick_element!
    expect(calls.map((c) => c.action)).toEqual(['tabs']);

    const okCalls: { action: string; args: Record<string, unknown> }[] = [];
    const okSvc = makeService(async (action, args) => {
      okCalls.push({ action, args });
      if (action === 'tabs') {
        return { ok: true, text: 'tab 77: Local App | http://localhost:5173/dashboard?token=secret123#frag' };
      }
      return {
        ok: true,
        url: 'http://localhost:5173/dashboard?token=secret123#frag',
        title: 'Local App',
        text: 'Picked browser element on Local App',
      };
    });
    const picked = await okSvc.pickElement();
    expect(okCalls).toEqual([
      { action: 'tabs', args: {} },
      { action: 'pick_element', args: { tab: 77 } },
    ]);
    expect(picked.url).toBe('http://localhost:5173/dashboard');
  });
});
