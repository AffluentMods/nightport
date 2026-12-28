// Whether an attempt ran the project's tests, from its own commands.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { lastTestRun, runsTests } from '../../electron/chat/test-runs';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';

describe('a command that runs tests', () => {
  it.each([
    'npm test',
    'npm run test:unit -- --run',
    'cd app && npm test 2>&1 | tail -20',
    'CI=1 npx vitest run tests/a.test.ts',
    'python -m pytest -q',
    'uv run pytest',
    'cargo test',
    'go test ./...',
    './gradlew testDebug',
    'flutter test -j 6',
    'node --test',
    'npx playwright test a.spec.ts',
    `bash -lc 'cd app && npm test'`,
    'powershell.exe -Command "npm test"',
  ])('%s', (c) => expect(runsTests(c)).toBe(true));

  it.each([
    'cat tests/a.test.ts',
    'git commit -m "npm test passes"',
    'npm run build',
    'npm install vitest',
    'echo done',
    'ls test',
    'go build ./...',
    'mkdir pytest',
  ])('not: %s', (c) => expect(runsTests(c)).toBe(false));
});

describe('the last test run of a chat', () => {
  let dir: string;
  let db: DatabaseSync;
  let history: History;
  let chat: number;
  let n = 0;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'np-runs-'));
    db = openDatabase(path.join(dir, 'test.db'));
    const store = new Store(db);
    history = new History(db);
    chat = store.createChat(store.addProject(path.join(dir, 'repo'), 'Demo').id, 'Work', 'claude').id;
  });
  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const start = (tool: string, input: unknown) => {
    const toolUseId = `t${++n}`;
    history.addToolEvent({ chatId: chat, provider: 'claude', toolUseId, tool, input });
    return toolUseId;
  };
  const step = (tool: string, input: unknown, ok = true, result = '') =>
    history.updateToolEvent(chat, start(tool, input), { ok, result });

  it('is none for a chat that ran none', () => {
    expect(lastTestRun(db, chat)).toBeNull();
    step('Bash', { command: 'npm run build' });
    expect(lastTestRun(db, chat)).toBeNull();
  });

  it('is the newest one, and says when files changed after it', () => {
    step('Bash', { command: 'npm test' }, false, '1 failed');
    step('Edit', { file_path: 'a.ts' });
    expect(lastTestRun(db, chat)).toEqual({ passed: false, command: 'npm test', changedSince: true });
    step('Bash', { command: 'npm test' }, true, '0 failed\n12 passed');
    expect(lastTestRun(db, chat)).toEqual({ passed: true, command: 'npm test', changedSince: false });
    // An edit that didn't work changed nothing.
    step('Edit', { file_path: 'a.ts' }, false);
    expect(lastTestRun(db, chat)!.changedSince).toBe(false);
  });

  it('reads the summary where the shell answers for another command', () => {
    for (const said of [
      'Tests  2 failed | 10 passed',
      'Failures: 1',
      '# pass 3\n# fail 1',
      'test result: FAILED. 1 passed',
    ])
      expect((step('Bash', { command: 'npm test | tail' }, true, said), lastTestRun(db, chat)!.passed), said).toBe(
        false,
      );
    for (const said of ['ok 12 passed, 0 failed', '# pass 3\n# fail 0', 'Failures: 0, Errors: 0'])
      expect((step('Bash', { command: 'npm test | tail' }, true, said), lastTestRun(db, chat)!.passed), said).toBe(
        true,
      );
  });

  it('sees a run that ended after it was first looked at', () => {
    const id = start('Bash', { command: 'npm test' });
    expect(lastTestRun(db, chat)).toBeNull();
    history.updateToolEvent(chat, id, { ok: true, result: '3 passed' });
    expect(lastTestRun(db, chat)?.passed).toBe(true);
  });
});
