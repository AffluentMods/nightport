import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/api', () => ({ api: {}, unwrap: <T>(p: T) => p }));
vi.mock('../../src/workAccount', () => ({ useIsClaudeWork: () => false }));

import { DraftCoalescer } from '../../electron/chat/draft-coalescer';
import { ChatFolders } from '../../electron/chat/folders';
import { EventLoopMonitor } from '../../electron/perf-monitor';
import type { UiEvent } from '../../electron/shared/types';
import { openDatabase } from '../../electron/store/db';
import { Attachments } from '../../electron/store/attachments';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import { createLogger } from '../../electron/log';
import { writtenHere } from '../../electron/small-files';
import { Composer } from '../../src/components/Composer';

const tmpDirs: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.useRealTimers();
  while (tmpDirs.length) rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

describe('DraftCoalescer', () => {
  it('coalesces rapid draft chunks per chat and gates mainWindow to watched chats only', () => {
    vi.useFakeTimers();
    const calls: { chatId: number; event: UiEvent; forMainWindow: boolean }[] = [];
    const c = new DraftCoalescer((chatId, event, forMainWindow) => calls.push({ chatId, event, forMainWindow }), 48);
    c.setWatched([1]);

    c.push(1, { kind: 'draft', text: 'Hel' });
    c.push(1, { kind: 'draft', text: 'lo' });
    c.push(2, { kind: 'draft', text: 'bg-' });
    c.push(2, { kind: 'draft', text: 'chunk' });
    expect(calls).toHaveLength(0);

    vi.advanceTimersByTime(48);
    expect(calls).toEqual([
      { chatId: 1, event: { kind: 'draft', text: 'Hello' }, forMainWindow: true },
      { chatId: 2, event: { kind: 'draft', text: 'bg-chunk' }, forMainWindow: false },
    ]);

    c.dispose();
  });

  it('flushes buffered draft before structural events and drops stale draft on draft-clear', () => {
    vi.useFakeTimers();
    const calls: { chatId: number; event: UiEvent; forMainWindow: boolean }[] = [];
    const c = new DraftCoalescer((chatId, event, forMainWindow) => calls.push({ chatId, event, forMainWindow }), 48);
    c.setWatched([1]);

    c.push(1, { kind: 'draft', text: 'partial' });
    c.push(1, { kind: 'busy', busy: false });
    expect(calls).toEqual([
      { chatId: 1, event: { kind: 'draft', text: 'partial' }, forMainWindow: true },
      { chatId: 1, event: { kind: 'busy', busy: false }, forMainWindow: true },
    ]);

    calls.length = 0;
    c.push(2, { kind: 'draft', text: 'discard-me' });
    c.push(2, { kind: 'draft-clear' });
    vi.advanceTimersByTime(100);
    expect(calls).toEqual([{ chatId: 2, event: { kind: 'draft-clear' }, forMainWindow: false }]);

    // Empty watch list suppresses all mainWindow drafts, null allows all.
    calls.length = 0;
    c.setWatched([]);
    c.push(1, { kind: 'draft', text: 'hidden' });
    vi.advanceTimersByTime(48);
    expect(calls).toEqual([{ chatId: 1, event: { kind: 'draft', text: 'hidden' }, forMainWindow: false }]);

    calls.length = 0;
    c.setWatched(null);
    c.push(1, { kind: 'draft', text: 'huddle' });
    vi.advanceTimersByTime(48);
    expect(calls).toEqual([{ chatId: 1, event: { kind: 'draft', text: 'huddle' }, forMainWindow: true }]);

    c.dispose();
  });
});

describe('EventLoopMonitor', () => {
  it('detects stalls above threshold with active/last op and caps history', () => {
    let clock = 1000;
    const seen: number[] = [];
    const mon = new EventLoopMonitor({
      intervalMs: 100,
      thresholdMs: 250,
      maxHistory: 2,
      now: () => clock,
      context: () => ({ busyChats: 3 }),
      onStall: (e) => seen.push(e.lagMs),
    });
    mon.start();

    // Normal tick (10ms jitter): ignored.
    clock = 1110;
    expect(mon.sample()).toBeNull();

    // Stall while op is active.
    const end = mon.beginOp('graphOf');
    clock = 1600; // expected 1210 -> lag 390ms
    const s1 = mon.sample();
    expect(s1).not.toBeNull();
    expect(s1!.lagMs).toBe(390);
    expect(s1!.activeOp).toBe('graphOf');
    expect(s1!.extra).toEqual({ busyChats: 3 });
    end();

    // Two more stalls to check maxHistory ring cap.
    clock = 2100;
    mon.sample();
    clock = 2600;
    mon.sample();
    expect(seen).toHaveLength(3);
    expect(mon.recent()).toHaveLength(2);
    expect(mon.recent()[0]!.lastOp).toBe('graphOf');
    mon.stop();
  });
});

describe('038_usage_created_index migration', () => {
  it('indexes usage_events(created_at) so usageReport uses an index range scan', () => {
    const dir = makeTmp('np-idx-');
    const db = openDatabase(path.join(dir, 'test.db'));
    try {
      const plan = db
        .prepare(
          `EXPLAIN QUERY PLAN
           SELECT provider, COUNT(*) AS n, SUM(input_tokens) AS i, SUM(output_tokens) AS o, SUM(cost_usd) AS c,
                  SUM(CASE WHEN exact = 1 THEN cost_usd ELSE 0 END) AS s, MIN(exact) AS allExact
           FROM (SELECT provider, input_tokens, output_tokens, cost_usd, exact FROM usage_events WHERE created_at >= ?1
                 UNION ALL
                 SELECT 'claude-api', input_tokens, output_tokens, cost_usd, 1 FROM assistant_usage WHERE created_at >= ?1)
           GROUP BY +provider`,
        )
        .all('2026-12-01 00:00:00') as { detail: string }[];
      const text = plan.map((r) => r.detail).join(' | ');
      expect(text).toContain('SEARCH usage_events USING COVERING INDEX usage_events_created_idx');
    } finally {
      db.close();
    }
  });
});

describe('ChatFolders async transcript write', () => {
  it('writes transcript asynchronously and flushes debounced folder notes on shutdown', async () => {
    const dir = makeTmp('np-folders-');
    const repo = makeTmp('np-repo-');
    const db = openDatabase(path.join(dir, 'test.db'));
    try {
      const store = new Store(db);
      const history = new History(db);
      const attachments = new Attachments(db);
      const log = createLogger(path.join(dir, 'logs'));
      const folders = new ChatFolders({ root: dir, store, history, attachments, log });
      const project = store.addProject('Demo', repo);
      const listFolder = store.createFolder('Work');
      const chat = store.createChat(project.id, 'Async chat', 'claude');
      store.setChatListFolder(chat.id, listFolder.id);
      history.addMessage({ chatId: chat.id, author: 'affluent', kind: 'text', text: 'Ping' });
      history.addMessage({ chatId: chat.id, author: 'claude', kind: 'text', text: 'Pong' });

      await folders.writeTranscriptAsync(chat.id);
      const chatDir = folders.ensure(chat.id);
      const md = readFileSync(path.join(chatDir, `${path.basename(chatDir)}.md`), 'utf8');
      expect(md).toContain('Ping');
      expect(md).toContain('Pong');

      // Debounced folder note flushes cleanly on shutdown.
      folders.flushPendingSync();
      const readme = readFileSync(path.join(dir, 'chats', 'Work', 'README.md'), 'utf8');
      expect(readme).toContain('Async chat');
    } finally {
      db.close();
    }
  });

  it('writes a long chat a page at a time, the same as in one go, and whole when the app closes meanwhile', async () => {
    const dir = makeTmp('np-folders-');
    const db = openDatabase(path.join(dir, 'test.db'));
    try {
      const store = new Store(db);
      const history = new History(db);
      const attachments = new Attachments(db);
      const log = createLogger(path.join(dir, 'logs'));
      const folders = new ChatFolders({ root: dir, store, history, attachments, log });
      const project = store.addProject('Demo', makeTmp('np-repo-'));
      const chat = store.createChat(project.id, 'Long chat', 'claude');
      const first = history.addMessage({
        chatId: chat.id,
        author: 'affluent',
        kind: 'text',
        text: 'With a file <% x %>',
      });
      const file = attachments.add({
        chatId: chat.id,
        name: 'a.txt',
        path: 'files/a.txt',
        mime: 'text/plain',
        size: 1,
      });
      attachments.link([file.id], first.id);
      for (let i = 0; i < 700; i++) {
        history.addToolEvent({
          chatId: chat.id,
          provider: 'claude',
          toolUseId: `t${i}`,
          tool: 'Edit',
          input: { file_path: `src/${i}.ts`, new_string: `\`quoted\` "text" ${'x'.repeat(i)}` },
        });
        history.updateToolEvent(chat.id, `t${i}`, { ok: i % 3 !== 0, result: 'done' });
        if (i % 5 === 0) history.addMessage({ chatId: chat.id, author: 'claude', kind: 'text', text: `Reply ${i}` });
      }
      const at = path.join(folders.ensure(chat.id), `${path.basename(folders.ensure(chat.id))}.md`);
      const withoutTime = (s: string) => s.replace(/^updated: .*$/m, '');

      // Other work gets its turn while it reads.
      let turns = 0;
      const beat = setInterval(() => turns++, 0);
      await folders.writeTranscriptAsync(chat.id);
      clearInterval(beat);
      expect(turns).toBeGreaterThan(0);
      const paged = readFileSync(at, 'utf8');
      folders.writeTranscript(chat.id);
      expect(withoutTime(paged)).toBe(withoutTime(readFileSync(at, 'utf8')));
      expect(paged).toContain('Reply 695');
      expect(paged).toContain('a.txt');
      expect(paged).not.toContain('<%');

      // Closing while it reads: the last message is in the file all the same.
      history.addMessage({ chatId: chat.id, author: 'claude', kind: 'text', text: 'The very last words' });
      const going = folders.writeTranscriptAsync(chat.id);
      await new Promise((r) => setImmediate(r));
      folders.flushPendingSync();
      expect(readFileSync(at, 'utf8')).toContain('The very last words');
      await going;
      expect(readFileSync(at, 'utf8')).toContain('The very last words');
    } finally {
      db.close();
    }
  }, 60_000);

  it('writes one transcript at a time, a little at a time, and once for several asks', async () => {
    const dir = makeTmp('np-folders-');
    const db = openDatabase(path.join(dir, 'test.db'));
    try {
      const store = new Store(db);
      const history = new History(db);
      const log = createLogger(path.join(dir, 'logs'));
      const folders = new ChatFolders({ root: dir, store, history, attachments: new Attachments(db), log });
      const project = store.addProject('Demo', makeTmp('np-repo-'));
      const chats = ['One', 'Two', 'Three'].map((title) => store.createChat(project.id, title, 'claude'));
      for (const c of chats)
        for (let i = 0; i < 100; i++)
          history.addToolEvent({ chatId: c.id, provider: 'claude', toolUseId: `t${i}`, tool: 'Read', input: { i } });

      let reading = 0;
      let most = 0;
      const reads: number[] = [];
      const real = history.pages.bind(history);
      vi.spyOn(history, 'pages').mockImplementation(function* (chatId, size, chars) {
        reads.push(chatId);
        most = Math.max(most, ++reading);
        for (const page of real(chatId, size, chars)) {
          expect(page.length).toBeLessThanOrEqual(50);
          yield page;
        }
        reading--;
      });
      const [one, two, three] = chats.map((c) => c.id) as [number, number, number];
      await Promise.all([one, two, three, two, three, two].map((id) => folders.writeTranscriptAsync(id)));
      expect(reads).toEqual([one, two, three]);
      expect(most).toBe(1);

      // Asked again while it is being written: once more after it, with what came since.
      const going = folders.writeTranscriptAsync(one);
      await new Promise((r) => setTimeout(r, 5));
      history.addMessage({ chatId: one, author: 'claude', kind: 'text', text: 'Said meanwhile' });
      await Promise.all([going, folders.writeTranscriptAsync(one), folders.writeTranscriptAsync(one)]);
      const at = folders.ensure(one);
      expect(readFileSync(path.join(at, `${path.basename(at)}.md`), 'utf8')).toContain('Said meanwhile');
      expect(reads.slice(3)).toEqual([one, one]);
    } finally {
      db.close();
    }
  });

  it('a chat renamed while its transcript is read gets it in its new folder, and the old one stays gone', async () => {
    const dir = makeTmp('np-folders-');
    const db = openDatabase(path.join(dir, 'test.db'));
    try {
      const store = new Store(db);
      const history = new History(db);
      const log = createLogger(path.join(dir, 'logs'));
      const folders = new ChatFolders({ root: dir, store, history, attachments: new Attachments(db), log });
      const chat = store.createChat(store.addProject('Demo', makeTmp('np-repo-')).id, 'Before', 'claude');
      for (let i = 0; i < 300; i++)
        history.addToolEvent({ chatId: chat.id, provider: 'claude', toolUseId: `t${i}`, tool: 'Read', input: { i } });
      const old = folders.ensure(chat.id);
      const going = folders.writeTranscriptAsync(chat.id);
      await new Promise((r) => setTimeout(r, 5));
      store.renameChat(chat.id, 'After');
      expect(folders.rename(chat.id)).toBe(true);
      await going;
      const at = folders.ensure(chat.id);
      expect(at).not.toBe(old);
      await vi.waitFor(() => expect(existsSync(path.join(at, `${path.basename(at)}.md`))).toBe(true), 5000);
      expect(existsSync(old)).toBe(false);
    } finally {
      db.close();
    }
  });

  it("a chat's tool log is handed over a second's worth at a time, and all of it on the way out", async () => {
    const dir = makeTmp('np-folders-');
    const db = openDatabase(path.join(dir, 'test.db'));
    try {
      const store = new Store(db);
      const log = createLogger(path.join(dir, 'logs'));
      const handed: [string, string][] = [];
      const files = {
        ...writtenHere,
        append: (file: string, text: string) => void handed.push([file, text]),
      };
      const attachments = new Attachments(db);
      const folders = new ChatFolders({ root: dir, store, history: new History(db), attachments, log, files });
      const chat = store.createChat(store.addProject('Demo', makeTmp('np-repo-')).id, 'Before', 'claude');
      const old = folders.ensure(chat.id);
      folders.appendToolLog(chat.id, { event: 'one' });
      folders.appendToolLog(chat.id, { event: 'two' });
      expect(handed).toEqual([]);
      await vi.waitFor(() => expect(handed).toHaveLength(1), 5000);
      expect(handed[0]![0]).toBe(path.join(old, 'logs', 'tools.jsonl'));
      expect(handed[0]![1].trim().split('\n')).toHaveLength(2);
      // On the way out nothing waits for its second.
      folders.appendToolLog(chat.id, { event: 'three' });
      folders.flushPendingSync();
      folders.appendToolLog(chat.id, { event: 'four' });
      expect(handed.slice(1).map(([, text]) => (JSON.parse(text) as { event: string }).event)).toEqual([
        'three',
        'four',
      ]);
    } finally {
      db.close();
    }
  });

  it('reads only what is asked for: messages, waiting ones, and finished steps of some tools since a time', () => {
    const dir = makeTmp('np-folders-');
    const db = openDatabase(path.join(dir, 'test.db'));
    try {
      const store = new Store(db);
      const history = new History(db);
      const chat = store.createChat(store.addProject('Demo', makeTmp('np-repo-')).id, 'Reads', 'claude');
      history.addMessage({ chatId: chat.id, author: 'affluent', kind: 'text', text: 'One' });
      const step = (toolUseId: string, tool: string, ok?: boolean) => {
        const item = history.addToolEvent({ chatId: chat.id, provider: 'claude', toolUseId, tool, input: { a: 1 } });
        if (ok !== undefined) history.updateToolEvent(chat.id, toolUseId, { ok, result: 'long' });
        return item;
      };
      const wrote = step('t1', 'Write', true);
      step('t2', 'Read', true);
      step('t3', 'Write', false);
      step('t4', 'Write');
      const edited = step('t5', 'Edit', true);
      history.addMessage({ chatId: chat.id, author: 'affluent', kind: 'text', text: 'Two', held: true });
      const all = history.list(chat.id);
      expect(history.messages(chat.id)).toEqual(all.filter((i) => i.type === 'message'));
      const steps = history.finishedSteps(chat.id, ['Edit', 'Write']);
      expect(steps).toEqual([
        { id: wrote.id, tool: 'Write', toolUseId: 't1', createdAt: wrote.createdAt },
        { id: edited.id, tool: 'Edit', toolUseId: 't5', createdAt: edited.createdAt },
      ]);
      expect(history.finishedSteps(chat.id, ['Edit', 'Write'], '9999')).toEqual([]);
      expect(history.stepInputs([edited.id])).toEqual(new Map([[edited.id, { a: 1 }]]));
      expect(history.stepInputs([]).size).toBe(0);
      expect(history.held(chat.id).map((m) => m.text)).toEqual(['Two']);
    } finally {
      db.close();
    }
  });
});

describe('Composer isolation', () => {
  it('wraps Composer in React.memo so streaming draft ticks do not re-render it', () => {
    expect((Composer as unknown as { $$typeof: symbol }).$$typeof).toBe(Symbol.for('react.memo'));
  });
});
