// What the chat folders ask of the disk while many chats work: little, in the background, and never at the
// price of a folder made twice or a file lost.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../electron/chat/inside', async (real) => {
  const m = await real<typeof import('../../electron/chat/inside')>();
  return { insideFolder: vi.fn(m.insideFolder) };
});

// What happens between a transcript's two steps: written under a made-up name, then put in place.
const placed = vi.hoisted(() => ({ wait: null as (() => Promise<void>) | null }));
vi.mock('node:fs/promises', async (real) => {
  const fs = await real<typeof import('node:fs/promises')>();
  const rename: typeof fs.rename = async (from, to) => {
    const wait = placed.wait;
    placed.wait = null;
    await wait?.();
    return fs.rename(from, to);
  };
  return { ...fs, default: { ...fs, rename }, rename };
});

import { insideFolder } from '../../electron/chat/inside';
import { discardIfEmpty } from '../../electron/chat/discard';
import { ChatFolders } from '../../electron/chat/folders';
import type { Logger } from '../../electron/log';
import { artifactWriteAllowed } from '../../electron/providers/attachments';
import { type SmallFiles, writtenHere } from '../../electron/small-files';
import { Attachments } from '../../electron/store/attachments';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
let tmp: string;
let db: DatabaseSync;
let store: Store;
let history: History;
let busy: boolean;
let files: SmallFiles;
let folders: ChatFolders;
let projectId: number;

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'np-folder-work-'));
  db = openDatabase(':memory:');
  store = new Store(db);
  history = new History(db);
  busy = false;
  files = { ...writtenHere, busyIn: () => busy };
  folders = new ChatFolders({ root: tmp, store, history, log, files, attachments: new Attachments(db) });
  folders.init();
  projectId = store.addProject('repo', path.join(tmp, 'repo')).id;
});
afterEach(() => {
  placed.wait = null;
  vi.restoreAllMocks();
  folders.flushPendingSync();
  db.close();
  rmSync(tmp, { recursive: true, force: true });
});

const newChat = (title = 'One') => store.createChat(projectId, title, 'claude').id;
const transcriptIn = (dir: string) => path.join(dir, `${path.basename(dir)}.md`);

describe("a chat's folder", () => {
  it('is looked at in full once in half a minute, and made again at once when it is gone', () => {
    const id = newChat();
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const dir = folders.ensure(id);
    const notes = path.join(dir, 'notes.md');
    rmSync(notes);
    folders.ensure(id);
    expect(existsSync(notes)).toBe(false);
    now += 31_000;
    folders.ensure(id);
    expect(existsSync(notes)).toBe(true);
    rmSync(dir, { recursive: true });
    folders.ensure(id);
    expect(existsSync(notes)).toBe(true);
  });

  it('has a place for a saved code block again when only that was deleted', () => {
    const id = newChat();
    const dir = folders.ensure(id);
    rmSync(path.join(dir, 'artifacts'), { recursive: true });
    const saved = folders.saveSnippet(id, 'js', 'let a;');
    expect(readFileSync(path.join(dir, ...saved.split('/')), 'utf8')).toBe('let a;');
  });

  it('gets its transcript even when it was deleted a moment ago', async () => {
    const id = newChat();
    const dir = folders.ensure(id);
    rmSync(dir, { recursive: true });
    await folders.writeTranscriptAsync(id);
    expect(existsSync(transcriptIn(dir))).toBe(true);
    expect(existsSync(path.join(dir, 'notes.md'))).toBe(true);
  });

  it('stays where it is while a log in it is being written, and moves when asked again after that', () => {
    const id = newChat('Before');
    const old = folders.ensure(id);
    store.renameChat(id, 'After');
    busy = true;
    expect(folders.rename(id)).toBe(false);
    expect(existsSync(old)).toBe(true);
    expect(folders.ensure(id)).toBe(old);
    busy = false;
    expect(folders.rename(id)).toBe(true);
    expect(existsSync(old)).toBe(false);
    // The new place is looked at in full, not taken for the old one.
    const now = folders.ensure(id);
    expect(now).not.toBe(old);
    expect(existsSync(path.join(now, 'notes.md'))).toBe(true);
  });

  it('stays where it is while its transcript is being put in it, so no half of one is left behind', async () => {
    const id = newChat('Before');
    const old = folders.ensure(id);
    history.addMessage({ chatId: id, author: 'claude', kind: 'text', text: 'A word' });
    // Asked for the moment the half with the made-up name is there.
    const halves = () => readdirSync(old).filter((f) => f.endsWith('.tmp'));
    let moved: boolean | null = null;
    const before = store.getChat(id).folder;
    placed.wait = async () => {
      expect(halves()).toHaveLength(1);
      store.renameChat(id, 'After');
      moved = folders.rename(id);
    };
    await folders.writeTranscriptAsync(id);
    expect(moved).toBe(false);
    expect(store.getChat(id).folder).toBe(before);
    expect(halves()).toEqual([]);
    expect(folders.rename(id)).toBe(true);
    const now = folders.ensure(id);
    expect(readFileSync(transcriptIn(now), 'utf8')).toContain('A word');
    expect(readdirSync(now).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('goes only when its log is written, without holding up anything else', async () => {
    const dir = folders.ensure(newChat());
    busy = true;
    let gone = false;
    const going = folders.letGoSoon(dir).then(() => (gone = true));
    let turns = 0;
    const beat = setInterval(() => turns++, 1);
    await new Promise((r) => setTimeout(r, 120));
    expect(gone).toBe(false);
    expect(turns).toBeGreaterThan(0);
    busy = false;
    await going;
    clearInterval(beat);
  });

  it('a new title concerns only the note of its own sidebar folder, a new place all of them', () => {
    const asked = vi.spyOn(folders, 'scheduleFolderNotes').mockImplementation(() => undefined);
    const id = newChat('Before');
    const folder = store.createFolder('Harbor');
    store.setChatListFolder(id, folder.id);
    folders.ensure(id);
    store.renameChat(id, 'After');
    expect(folders.rename(id)).toBe(true);
    expect(asked).toHaveBeenLastCalledWith(folder.id);
    store.setChatListFolder(id, null);
    expect(folders.rename(id)).toBe(true);
    expect(asked).toHaveBeenLastCalledWith(undefined);
    store.renameChat(id, 'Later');
    expect(folders.rename(id)).toBe(true);
    expect(asked).toHaveBeenLastCalledWith(null);
  });
});

describe('the notes of the sidebar folders', () => {
  it('are written also with a chat in one whose project was removed', async () => {
    const [port, dock] = [store.createFolder('Port'), store.createFolder('Dock')];
    const gone = store.addProject('old', path.join(tmp, 'old')).id;
    const old = store.createChat(gone, 'Old', 'claude').id;
    const [near, far] = [newChat('Near'), newChat('Far')];
    for (const id of [old, near]) store.setChatListFolder(id, port.id);
    store.setChatListFolder(far, dock.id);
    for (const id of [old, near, far]) {
      folders.ensure(id);
      history.addMessage({ chatId: id, author: 'affluent', kind: 'text', text: 'Hi' });
    }
    store.removeProject(gone);
    const note = (name: string) => path.join(tmp, 'chats', name, 'README.md');
    await folders.writeFolderNotesAsync();
    expect(readFileSync(note('Port'), 'utf8')).toContain('**Near**');
    expect(readFileSync(note('Port'), 'utf8')).not.toContain('**Old**');
    expect(readFileSync(note('Dock'), 'utf8')).toContain('**Far**');
    for (const name of ['Port', 'Dock']) rmSync(note(name));
    folders.writeFolderNotes();
    expect(readFileSync(note('Port'), 'utf8')).toContain('**Near**');
    expect(readFileSync(note('Dock'), 'utf8')).toContain('**Far**');
  });

  it('are written one after the other', async () => {
    const ends: (() => void)[] = [];
    const write = vi
      .spyOn(folders, 'writeFolderNotesAsync')
      .mockImplementation(() => new Promise<void>((r) => ends.push(r)));
    folders.scheduleFolderNotes(1, 1);
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    folders.scheduleFolderNotes(2, 1);
    await new Promise((r) => setTimeout(r, 60));
    expect(write).toHaveBeenCalledTimes(1);
    ends[0]!();
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    expect(write).toHaveBeenLastCalledWith(2);
    ends[1]!();
  });
});

describe('a chat that goes', () => {
  it('has no transcript written any more: one that waits is dropped, one being written stops where it is', async () => {
    const [first, second] = [newChat('First'), newChat('Second')];
    for (let i = 0; i < 200; i++) history.addMessage({ chatId: first, author: 'claude', kind: 'text', text: `${i}` });
    const pages: number[] = [];
    const real = history.pages.bind(history);
    vi.spyOn(history, 'pages').mockImplementation(function* (...a) {
      for (const page of real(...a)) {
        pages.push(a[0]);
        yield page;
      }
    });
    const one = folders.writeTranscriptAsync(first);
    const two = folders.writeTranscriptAsync(second);
    await vi.waitFor(() => expect(pages).toHaveLength(1), { interval: 1 });
    await folders.forgetTranscript(second);
    await two;
    let ended = false;
    void one.then(() => (ended = true));
    await folders.forgetTranscript(first);
    // Nothing of it is still on its way.
    expect(ended).toBe(true);
    expect(pages.length).toBeLessThan(5);
    expect(new Set(pages)).toEqual(new Set([first]));
    for (const id of [first, second]) expect(existsSync(transcriptIn(folders.ensure(id)))).toBe(false);
    // The next one asked for is written as ever.
    await folders.writeTranscriptAsync(first);
    expect(existsSync(transcriptIn(folders.ensure(first)))).toBe(true);
  });

  it('still gets the last answer into its transcript when it is only archived', async () => {
    const id = newChat();
    const dir = folders.ensure(id);
    history.addMessage({ chatId: id, author: 'claude', kind: 'text', text: 'The last word' });
    // While its transcript is being written, and while it waits for another chat's.
    for (const before of [[], [newChat('Other')]]) {
      for (const other of before) void folders.writeTranscriptAsync(other);
      const writing = folders.writeTranscriptAsync(id);
      store.archiveChat(id);
      await writing;
      expect(readFileSync(transcriptIn(dir), 'utf8')).toContain('The last word');
      rmSync(transcriptIn(dir));
      store.restoreChat(id);
    }
    store.archiveChat(id);
    void folders.writeTranscriptAsync(id);
    folders.flushPendingSync();
    expect(readFileSync(transcriptIn(dir), 'utf8')).toContain('The last word');
    // For everything else it is gone.
    expect(() => folders.ensure(id)).toThrow('no longer exists');
  });

  it('is not kept for a transcript that was half written', () => {
    const id = newChat('New chat');
    const dir = folders.ensure(id);
    writeFileSync(`${transcriptIn(dir)}.1.2.tmp`, 'half');
    expect(discardIfEmpty({ store, folders, log }, id)).toBe(projectId);
    expect(existsSync(dir)).toBe(false);
  });

  it.each(['drawing.tmp', 'notes.md.tmp', 'work.tmp/thesis.docx'])('stays for what I put there: %s', (mine) => {
    const id = newChat('New chat');
    const file = path.join(folders.ensure(id), mine);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, 'mine');
    expect(discardIfEmpty({ store, folders, log }, id)).toBeNull();
    expect(readFileSync(file, 'utf8')).toBe('mine');
  });
});

describe('an edit that may go through without a question', () => {
  it('is looked up on the disk only when its path is in the folder by its words', () => {
    const chat = path.join(tmp, 'chats', 'One');
    const shared = path.join(tmp, 'chats', 'shared');
    const may = (file: string) =>
      artifactWriteAllowed('Edit', { file_path: file }, chat, path.join(tmp, 'repo'), shared);
    const asked = vi.mocked(insideFolder);
    asked.mockClear();
    expect(may('src/main.ts')).toBe(false);
    expect(may(path.join(chat, 'notes.md'))).toBe(false);
    expect(asked).not.toHaveBeenCalled();
    expect(may(path.join(chat, 'artifacts', 'plan.md'))).toBe(true);
    expect(may(path.join(shared, 'plan.md'))).toBe(true);
    expect(asked).toHaveBeenCalledTimes(2);
    expect(may(path.join(chat, 'artifacts', '..', 'notes.md'))).toBe(false);
  });
});

describe("the list of a chat's files", () => {
  it('is whole when the folder takes its new name while it is read', async () => {
    const id = newChat('Before');
    writeFileSync(path.join(folders.ensure(id), 'artifacts', 'a.md'), 'one');
    store.renameChat(id, 'After');
    const list = folders.list(id);
    expect(folders.rename(id)).toBe(true);
    expect(await list).toMatchObject({ folder: folders.ensure(id), artifacts: [{ path: 'artifacts/a.md' }] });
  });
});

describe('a preview', () => {
  it('reads the file as it is now, and says so when there is none', async () => {
    const id = newChat();
    const file = path.join(folders.ensure(id), 'artifacts', 'a.md');
    writeFileSync(file, 'one');
    expect(await folders.preview(id, 'artifacts/a.md')).toMatchObject({ kind: 'markdown', text: 'one', size: 3 });
    expect(readFileSync(file, 'utf8')).toBe('one');
    expect(await folders.preview(id, 'artifacts/b.md')).toMatchObject({ kind: 'none' });
    expect(await folders.preview(id, 'artifacts')).toMatchObject({ kind: 'none' });
  });
});
