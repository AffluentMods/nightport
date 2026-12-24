import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatFolders } from '../../electron/chat/folders';
import { isWritten, madeEntries, stepFiles, WrittenFiles, writtenPaths } from '../../electron/chat/made-files';
import type { Logger } from '../../electron/log';
import { Attachments } from '../../electron/store/attachments';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';

describe('files a chat made', () => {
  it("reads Claude's and Gemini's writes and edits, and Codex's patches (not its deletes)", () => {
    expect(stepFiles('Write', { file_path: 'a.md' })).toEqual(['a.md']);
    expect(stepFiles('NotebookEdit', { notebook_path: 'n.ipynb' })).toEqual(['n.ipynb']);
    expect(
      stepFiles('Patch', {
        changes: [
          { path: 'x.ts', kind: 'update' },
          { path: 'gone.ts', kind: 'delete' },
        ],
      }),
    ).toEqual(['x.ts']);
    expect(stepFiles('Read', { file_path: 'a.md' })).toEqual([]);
    expect(stepFiles('Bash', { command: 'echo hi > a.md' })).toEqual([]);
  });

  it('lists written files once, newest first, made absolute against the working folder', () => {
    const cwd = path.resolve('/work/repo');
    const steps = [['old.md'], [], [path.join(cwd, 'OLD.md')], [path.resolve('/elsewhere/resume.html')]];
    const written = writtenPaths(steps, cwd);
    expect(written[0]).toBe(path.resolve('/elsewhere/resume.html'));
    expect(written).toHaveLength(process.platform === 'win32' ? 2 : 3);
    expect(isWritten(written, path.resolve('/elsewhere/resume.html'))).toBe(true);
    expect(isWritten(written, path.resolve('/elsewhere/other.html'))).toBe(false);
  });

  it("lists the ones still there, leaving out the chat folder's own lists", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'np-made-'));
    const artifacts = path.join(root, 'chat', 'artifacts');
    mkdirSync(artifacts, { recursive: true });
    mkdirSync(path.join(root, 'other'));
    const inChat = path.join(artifacts, 'a.md');
    const outside = path.join(root, 'other', 'resume.html');
    writeFileSync(inChat, 'a');
    writeFileSync(outside, '<p>hi</p>');
    const entries = await madeEntries([outside, inChat, path.join(root, 'gone.txt')], [artifacts]);
    expect(entries.map((e) => e.path)).toEqual([outside]);
    expect(entries[0]).toMatchObject({ name: 'resume.html', size: 9 });
  });
});

// The Files panel and a huddle's room ask for these every few seconds while a chat works, on the thread
// that answers my typing, and each step holds the whole text it wrote.
describe('the files a chat wrote, asked for again and again', () => {
  let db: ReturnType<typeof openDatabase>;
  let store: Store;
  let history: History;
  let folders: ChatFolders;
  let repo: string;
  beforeEach(() => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'np-made-'));
    repo = path.join(root, 'repo');
    mkdirSync(repo);
    db = openDatabase(':memory:');
    store = new Store(db);
    history = new History(db);
    const log = { info: () => undefined, warn: () => undefined, error: () => undefined } as unknown as Logger;
    folders = new ChatFolders({ root, store, history, attachments: new Attachments(db), log });
  });
  afterEach(() => db.close());

  const newChat = () =>
    store.createChat(store.listProjects()[0]?.id ?? store.addProject(repo, 'Demo').id, 'Work', 'claude').id;
  let n = 0;
  const step = (chatId: number, tool: string, input: unknown, ok: boolean | null = true) => {
    const toolUseId = `t${++n}`;
    const { id } = history.addToolEvent({ chatId, provider: 'claude', toolUseId, tool, input });
    if (ok !== null) history.updateToolEvent(chatId, toolUseId, { ok, result: 'done' });
    return { id, toolUseId };
  };
  const names = (chatId: number, since?: string) => folders.written(chatId, since).map((f) => path.relative(repo, f));

  it('are read once a step, however often they are asked for', () => {
    const chat = newChat();
    step(chat, 'Write', { file_path: 'a.md', content: 'x'.repeat(50_000) });
    step(chat, 'Patch', { changes: [{ path: 'b.ts', kind: 'update' }] });
    step(chat, 'Read', { file_path: 'read.md' });
    step(chat, 'Edit', { file_path: 'failed.md' }, false);
    const slow = step(chat, 'Write', { file_path: 'slow.md' }, null);
    const read = vi.spyOn(history, 'stepInputs');
    const asked = () => read.mock.calls.flatMap((c) => c[0]);
    expect(names(chat)).toEqual(['b.ts', 'a.md']);
    expect(asked()).toHaveLength(2);
    expect(names(chat)).toEqual(['b.ts', 'a.md']);
    expect(asked()).toHaveLength(2);
    // One that finishes and one that is new are read, and nothing else is read again.
    history.updateToolEvent(chat, slow.toolUseId, { ok: true, result: 'done' });
    const late = step(chat, 'Edit', { file_path: 'c.md' });
    expect(names(chat)).toEqual(['c.md', 'slow.md', 'b.ts', 'a.md']);
    expect(asked().slice(2)).toEqual([slow.id, late.id]);
    // Asked from a time on, only what was written since.
    expect(names(chat, '9999')).toEqual([]);
    expect(names(chat, '2000')).toHaveLength(4);
  });

  it("stay right when steps are taken back or their chat is deleted, and SQLite gives a step's id out again", () => {
    const chat = newChat();
    step(chat, 'Write', { file_path: 'kept.md' });
    const from = history.addMessage({ chatId: chat, author: 'affluent', kind: 'text', text: 'Now this' });
    const gone = step(chat, 'Write', { file_path: 'gone.md' });
    expect(names(chat)).toEqual(['gone.md', 'kept.md']);
    history.cutFrom(chat, from.ord);
    const again = step(chat, 'Write', { file_path: 'next.md' });
    expect(again.id).toBe(gone.id);
    expect(names(chat)).toEqual(['next.md', 'kept.md']);
    history.cutFrom(chat, from.ord);
    expect(names(chat)).toEqual(['kept.md']);

    const brief = newChat();
    const theirs = step(brief, 'Write', { file_path: 'theirs.md' });
    expect(names(brief)).toEqual(['theirs.md']);
    store.archiveChat(brief);
    store.deleteChatForever(brief);
    expect(() => folders.written(brief)).toThrow();
    const mine = step(chat, 'Write', { file_path: 'mine.md' });
    expect(mine.id).toBe(theirs.id);
    expect(names(chat)).toEqual(['mine.md', 'kept.md']);
  });

  it('are remembered up to a limit, those of the chat asked about longest ago going first', () => {
    const chats = [newChat(), newChat(), newChat()];
    for (const c of chats) for (const f of ['a.md', 'b.md']) step(c, 'Write', { file_path: f });
    const read = vi.spyOn(history, 'stepInputs');
    const files = new WrittenFiles(history, 4);
    const reads = (chat: number) => {
      read.mockClear();
      expect(files.of(chat)).toEqual([['a.md'], ['b.md']]);
      return read.mock.calls.flatMap((c) => c[0]).length;
    };
    expect(chats.map(reads)).toEqual([2, 2, 2]);
    expect(reads(chats[2]!)).toBe(0);
    expect(reads(chats[1]!)).toBe(0);
    expect(reads(chats[0]!)).toBe(2);
    expect(reads(chats[2]!)).toBe(2);
    // More steps than that in one chat: the list is still whole, only read again each time.
    const small = new WrittenFiles(history, 1);
    expect(small.of(chats[0]!)).toEqual([['a.md'], ['b.md']]);
    expect(small.of(chats[0]!)).toEqual([['a.md'], ['b.md']]);
  });
});
