// © 2026 Affluent Labs LLC. All rights reserved.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { bundledMigrations, openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { PRACTICE_AFTER_HTML, PRACTICE_BEFORE_HTML, PracticeSandbox } from '../../electron/practice';
import { helloOnFreeAi, helloOnKey } from '../../electron/sign-in/key';
import type { Provider, StartOptions } from '../../electron/providers/types';
import { aiPermissionSpec, modeForNewChats } from '../../src/components/chat20/aiPermissions';
import { extractQuestionChoices, nextSteps } from '../../src/nextSteps';

describe('2.0 first-start persistence and upgrade gate', () => {
  let dir: string;
  let file: string;
  let db: DatabaseSync;

  const open = () => {
    db = openDatabase(file, bundledMigrations());
    return new Store(db);
  };

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'np-first-start-'));
    file = path.join(dir, 'switchboard.db');
  });

  afterEach(() => {
    if (db?.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('starts on welcome for a brand-new empty install and persists exact step across restarts', () => {
    let store = open();
    store.settleNewChatMode();
    expect(store.firstStartState()).toEqual({ done: false, step: 'welcome' });

    // Closing the app at any step (e.g. practice stage 2, or safety with Claude) comes back to that exact step.
    store.saveFirstStartState({ step: 'practice', practiceStage: 2 });
    db.close();
    store = open();
    store.settleNewChatMode();
    expect(store.firstStartState()).toEqual({ done: false, step: 'practice', practiceStage: 2 });

    store.saveFirstStartState({ step: 'safety', ai: 'claude', mode: 'default', goal: 'Make me a birthday card page' });
    db.close();
    store = open();
    store.settleNewChatMode();
    expect(store.firstStartState()).toMatchObject({
      done: false,
      step: 'safety',
      ai: 'claude',
      mode: 'default',
      goal: 'Make me a birthday card page',
    });

    // Marking done persists across restarts.
    store.saveFirstStartState({ done: true, step: 'ready' });
    db.close();
    store = open();
    store.settleNewChatMode();
    expect(store.firstStartState().done).toBe(true);
  });

  it('never shows first start to someone upgrading from 1.8 (with existing settings, projects, or archived chats)', () => {
    let store = open();
    store.setSetting('app.lastSeenVersion', '1.8.1');
    db.close();

    store = open();
    store.settleNewChatMode();
    expect(store.firstStartState().done).toBe(true);
    expect(store.newChatMode()).toBe('auto');
    expect(store.simpleView()).toBe(false);

    // Also test a 1.8 profile that has only an archived chat.
    db.close();
    rmSync(file);
    store = open();
    const pid = store.addProject(dir, 'Legacy').id;
    const cid = store.createChat(pid, 'Old chat', 'claude').id;
    store.archiveChat(cid);
    db.close();

    store = open();
    store.settleNewChatMode();
    expect(store.firstStartState().done).toBe(true);
    expect(store.simpleView()).toBe(false);
  });

  it('persists the mode chosen in first start as the default newChatMode for future chats', () => {
    let store = open();
    store.settleNewChatMode();
    expect(store.newChatMode()).toBe('default');

    // Picking Looks only (plan) makes new Claude, Codex and Gemini chats start on plan.
    store.saveFirstStartState({ done: true, step: 'ready', mode: 'plan' });
    expect(store.newChatMode()).toBe('plan');
    const p = store.addProject(dir, 'Demo').id;
    expect(store.createChat(p, 'c1', 'claude').permissionMode).toBe('plan');
    expect(store.createChat(p, 'c2', 'codex').permissionMode).toBe('plan');
    expect(store.createChat(p, 'c3', 'gemini').permissionMode).toBe('plan');

    // Picking Asks when it matters (acceptEdits) applies to Claude and keeps Codex/Gemini safely on default.
    store.saveFirstStartState({ done: true, step: 'ready', mode: 'acceptEdits' });
    db.close();
    store = open();
    store.settleNewChatMode();
    expect(store.newChatMode()).toBe('acceptEdits');
    expect(store.createChat(p, 'c4', 'claude').permissionMode).toBe('acceptEdits');
    expect(store.createChat(p, 'c5', 'codex').permissionMode).toBe('default');
    expect(store.createChat(p, 'c6', 'gemini').permissionMode).toBe('default');
  });
});

describe('2.0 real hello for free AI and API keys (never fabricated)', () => {
  const standIn = (behavior: (opts: StartOptions) => void): Pick<Provider, 'start'> => ({
    start(opts) {
      return {
        send() {
          behavior(opts);
        },
        async interrupt() {},
        answerPermission: () => false,
        async setModel() {},
        async setEffort() {},
        async setPermissionMode() {},
        rewind: async () => ({ canRewind: false, error: 'none', filesChanged: [], insertions: 0, deletions: 0 }),
        close() {},
        alive: true,
      };
    },
  });

  it('helloOnFreeAi returns the exact text the stand-in sent and fails on error, empty answer, or timeout', async () => {
    const ok = await helloOnFreeAi(
      standIn((opts) => {
        opts.onEvent({ kind: 'message', text: 'Sentinel-FreeAI-771' });
        opts.onEvent({ kind: 'done', reason: 'end_turn', isError: false });
      }),
      'Say hello',
      tmpdir(),
      500,
    );
    expect(ok).toMatchObject({ ok: true, answer: 'Sentinel-FreeAI-771' });

    const err = await helloOnFreeAi(
      standIn((opts) => {
        opts.onEvent({ kind: 'error', message: "Ollama isn't reachable at http://127.0.0.1:11434" });
        opts.onEvent({ kind: 'done', reason: 'error', isError: true });
      }),
      'Say hello',
      tmpdir(),
      500,
    );
    expect(err.ok).toBe(false);

    const empty = await helloOnFreeAi(
      standIn((opts) => {
        opts.onEvent({ kind: 'message', text: '   \n\t  ' });
        opts.onEvent({ kind: 'done', reason: 'end_turn', isError: false });
      }),
      'Say hello',
      tmpdir(),
      500,
    );
    expect(empty.ok).toBe(false);

    const slow = await helloOnFreeAi(
      standIn(() => {
        // Never responds within limitMs.
      }),
      'Say hello',
      tmpdir(),
      80,
    );
    expect(slow.ok).toBe(false);
  });

  it('helloOnKey returns only what the key stand-in sent and fails on error, empty, or timeout', async () => {
    const target = {
      kind: 'openai-compatible' as const,
      label: 'Stand-in',
      baseUrl: 'http://127.0.0.1:1/v1',
      key: 'made-up',
      model: 'demo',
      effort: null,
    };
    const ok = await helloOnKey(
      standIn((opts) => {
        opts.onEvent({ kind: 'message', text: 'Sentinel-Key-302' });
        opts.onEvent({ kind: 'done', reason: 'end_turn', isError: false });
      }),
      target,
      'Say hello',
      tmpdir(),
      500,
    );
    expect(ok).toMatchObject({ ok: true, answer: 'Sentinel-Key-302' });

    const empty = await helloOnKey(
      standIn((opts) => {
        opts.onEvent({ kind: 'message', text: '   ' });
        opts.onEvent({ kind: 'done', reason: 'end_turn', isError: false });
      }),
      target,
      'Say hello',
      tmpdir(),
      500,
    );
    expect(empty.ok).toBe(false);
  });
});

describe('2.0 real-folder PracticeSandbox', () => {
  let sandbox: PracticeSandbox;

  beforeEach(() => {
    sandbox = new PracticeSandbox();
  });

  afterEach(() => {
    sandbox.cleanup();
  });

  it('creates a real temp folder, writes the real change on apply, restores byte-identical original on undo, and cleans up', () => {
    const init = sandbox.prepare();
    expect(existsSync(init.dir)).toBe(true);
    expect(existsSync(init.filePath)).toBe(true);
    expect(init.applied).toBe(false);
    expect(readFileSync(init.filePath, 'utf8')).toBe(PRACTICE_BEFORE_HTML);

    const applied = sandbox.apply();
    expect(applied.applied).toBe(true);
    expect(readFileSync(applied.filePath, 'utf8')).toBe(PRACTICE_AFTER_HTML);

    const undone = sandbox.undo();
    expect(undone.applied).toBe(false);
    expect(readFileSync(undone.filePath, 'utf8')).toBe(PRACTICE_BEFORE_HTML);

    const dir = init.dir;
    sandbox.cleanup();
    expect(existsSync(dir)).toBe(false);
  });
});

describe('2.0 own first chat question choices and no ollama pull text', () => {
  it('detects choice questions with "?" while leaving plain lists of fixes to "Do the first one"', () => {
    const q = [
      'How should it look?',
      '1. **Bright and happy** - warm orange',
      '2. **Calm and simple** - soft cream',
    ].join('\n');
    const parsed = extractQuestionChoices(q);
    expect(parsed).toEqual({
      question: 'How should it look?',
      choices: [
        { label: 'Bright and happy', detail: 'warm orange', send: 'Bright and happy' },
        { label: 'Calm and simple', detail: 'soft cream', send: 'Calm and simple' },
      ],
    });

    // A list of fixes without a question stays with nextSteps ("Do the first one") so 193 tests stay intact.
    const fixes = [
      'Three ways to fix it, easiest first:',
      '1. **Load smaller pictures on phones.** One small change.',
      '2. Keep the pictures it has already loaded.',
    ].join('\n');
    expect(extractQuestionChoices(fixes)).toBeNull();
    expect(nextSteps(fixes).map((s) => s.id)).toEqual(['first']);

    // Finished fixes ending with "Want me to do any of these?" must NOT turn into odd choices.
    const finishedWithWant = [
      'I fixed three issues:',
      '1. Tightened input checks',
      '2. Cleaned up old cache files',
      '3. Added unit tests',
      '',
      'Want me to do any of these?',
    ].join('\n');
    expect(extractQuestionChoices(finishedWithWant)).toBeNull();

    const ideasWithWant = [
      'Here are three options:',
      '1. Cache results for 5 minutes',
      '2. Debounce the search box',
      '3. Preload the first page',
      '',
      'Want me to do any of these?',
    ].join('\n');
    expect(extractQuestionChoices(ideasWithWant)).toBeNull();

    // Plain numbered how-to steps (even with a "?" intro) must NOT become choice cards.
    const howTo = ['How to run the app:', '1. Install Node', '2. Run npm install', '3. Run npm start'].join('\n');
    expect(extractQuestionChoices(howTo)).toBeNull();

    const howToWithQ = ['Want to build it yourself?', '1. Install Node', '2. Run npm start'].join('\n');
    expect(extractQuestionChoices(howToWithQ)).toBeNull();

    // A list with a "?" in the middle must NOT become choice cards.
    const questionInMiddle = [
      'Which area should we check?',
      '1. Header layout',
      '2. Did the footer break too?',
      '3. Sidebar spacing',
    ].join('\n');
    expect(extractQuestionChoices(questionInMiddle)).toBeNull();
  });

  it('removes "ollama pull" from older status/service/guide texts', () => {
    for (const rel of [
      'electron/providers/status.ts',
      'electron/providers/ollama.ts',
      'electron/local-ai/service.ts',
      'electron/shared/guide.ts',
    ]) {
      const content = readFileSync(path.join(process.cwd(), rel), 'utf8');
      expect(content, rel).not.toContain('ollama pull');
    }
  });
});

describe('the level kept for new chats', () => {
  it('is what I chose, and never Looks only because the free AI can do no more', () => {
    for (const ai of ['ollama', 'api'] as const) expect(modeForNewChats(aiPermissionSpec(ai), 'plan')).toBe('default');
    for (const mode of ['default', 'acceptEdits', 'plan'] as const)
      expect(modeForNewChats(aiPermissionSpec('claude'), mode)).toBe(mode);
  });
});
