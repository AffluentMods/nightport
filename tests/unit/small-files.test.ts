import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { createLogger } from '../../electron/log';
import { smallFilesApart, writtenHere } from '../../electron/small-files';

// The log, the tool logs and the status file are written by a thread of their own, never by the window's.
describe('the thread that writes small files', () => {
  let dir: string;
  let at: (name: string) => string;
  let said: string[];
  let threads: Worker[];
  let files: ReturnType<typeof smallFilesApart>;
  const text = (name: string) => readFileSync(at(name), 'utf8');

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'np-small-'));
    at = (name) => path.join(dir, name);
    said = [];
    threads = [];
    vi.spyOn(Worker.prototype, 'unref').mockImplementation(function (this: Worker) {
      threads.push(this);
      return this;
    });
    files = smallFilesApart((error) => said.push(error));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    files.end();
    for (const t of threads) await t.terminate();
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes them in order, and finish() waits for all of it', () => {
    for (let i = 0; i < 500; i++) files.append(at('a.log'), `${i}\n`, 1e6, [at('a.1.log')]);
    files.replace(at('s.json'), 'one', () => said.push('one'));
    files.replace(at('s.json'), 'two', () => said.push('two'));
    files.finish();
    expect(text('a.log')).toBe(Array.from({ length: 500 }, (_, i) => `${i}\n`).join(''));
    expect(text('s.json')).toBe('two');
    // Nothing is open any more: the folder can be moved right away.
    mkdirSync(at('chat'));
    files.append(at('chat/tools.jsonl'), 'x\n', 1e6, [at('chat/tools.jsonl.1')]);
    files.finish();
    renameSync(at('chat'), at('renamed'));
    expect(text('renamed/tools.jsonl')).toBe('x\n');
    expect(said).toEqual([]);
  });

  it.each([
    ['the thread', () => files],
    ['this one', () => writtenHere],
  ])('puts a long file aside, keeps as many as asked for, and says what it could not replace: %s', async (_, who) => {
    const aside = [at('a.1.log'), at('a.2.log')];
    for (const line of ['one', 'two', 'three', 'four']) who().append(at('a.log'), `${line}\n`, 4, aside);
    who().finish();
    expect(
      readdirSync(dir)
        .sort()
        .map((n) => [n, text(n)]),
    ).toEqual([
      ['a.1.log', 'three\n'],
      ['a.2.log', 'two\n'],
      ['a.log', 'four\n'],
    ]);
    // Nowhere to write to: a log says nothing, whoever wants a file replaced hears of it.
    who().append(at('a.log/no/b.log'), 'x', 4, aside);
    who().replace(at('no/s.json'), 'x', (error) => said.push(error));
    await vi.waitFor(() => expect(said).toEqual([expect.stringContaining('ENOENT')]), { timeout: 10_000 });
    // A log's folder that is gone is made again, but never that of a chat that was deleted.
    who().append(at('chat/logs/tools.jsonl'), 'x\n', 4, aside);
    who().finish();
    expect(existsSync(at('chat'))).toBe(false);
    mkdirSync(at('chat'));
    who().append(at('chat/logs/tools.jsonl'), 'x\n', 4, aside);
    who().finish();
    expect(text('chat/logs/tools.jsonl')).toBe('x\n');
    who().append(at('b.log'), 'still there', 4, aside);
    who().finish();
    expect(text('b.log')).toBe('still there');
  });

  it.each([
    ['the thread', () => files],
    ['this one', () => writtenHere],
  ])('leaves a note alone that says the same already, when asked to: %s', (_, who) => {
    const failed = (error: string) => said.push(error);
    writeFileSync(at('note.md'), 'same');
    utimesSync(at('note.md'), 1000, 1000);
    who().replace(at('note.md'), 'same', failed, true);
    who().finish();
    expect(statSync(at('note.md')).mtimeMs).toBe(1_000_000);
    who().replace(at('note.md'), 'other', failed, true);
    who().replace(at('new.md'), 'new', failed, true);
    // Notes whose folder was deleted: it is made again, and the last text is the one that stays.
    for (const [name, says] of ['a', 'b', 'a'].entries()) who().replace(at(`gone/${says}.md`), `${name}`, failed, true);
    who().finish();
    expect([text('note.md'), text('new.md'), text('gone/a.md'), text('gone/b.md')]).toEqual(['other', 'new', '2', '1']);
    expect(said).toEqual([]);
  });

  it('knows what it still has to write in one folder, and waits for that alone', () => {
    // As if it had not come to any of it yet.
    const real = Atomics.load;
    let held = true;
    vi.spyOn(Atomics, 'load').mockImplementation(((a: Int32Array, i: number) => (held ? 0 : real(a, i))) as never);
    files.append(at('chat/tools.jsonl'), 'x\n', 1e6, [at('chat/tools.jsonl.1')]);
    expect(files.busyIn(at('chat'))).toBe(true);
    expect(files.busyIn(at('cha'))).toBe(false);
    expect(files.busyIn(at('other'))).toBe(false);
    // Nothing in this one: no wait at all.
    const waited = vi.spyOn(Atomics, 'wait');
    files.finish(at('other'));
    expect(waited).not.toHaveBeenCalled();
    held = false;
    files.finish(at('chat'));
    expect(files.busyIn(at('chat'))).toBe(false);
    expect(text('chat/tools.jsonl')).toBe('x\n');
  });

  it('writes the log', () => {
    const handed = vi.spyOn(files, 'append');
    const log = createLogger(dir, { files });
    log.info('first');
    log.warn('second', { note: 'token=' + 'abc123def456ghi789' });
    files.finish();
    const lines = text('main.log').trim().split('\n');
    expect(lines.map((l) => (JSON.parse(l) as { event: string }).event)).toEqual(['first', 'second']);
    expect(lines[1]).toContain('[REDACTED]');
    expect(handed).toHaveBeenCalledTimes(2);
  });

  it('loses nothing when the thread fails or on the way out: the rest is written here', async () => {
    files.append(at('a.log'), 'before\n', 1e6, [at('a.1.log')]);
    files.finish();
    // Handed to a thread that is stopped at that moment.
    const stopped = threads[0]!.terminate();
    files.append(at('a.log'), 'meanwhile\n', 1e6, [at('a.1.log')]);
    files.replace(at('s.json'), 'meanwhile', () => said.push('not replaced'));
    await stopped;
    await vi.waitFor(() => expect(said).toHaveLength(1));
    expect(said[0]).toMatch(/it ended/);
    files.append(at('a.log'), 'after\n', 1e6, [at('a.1.log')]);
    expect(text('a.log')).toBe('before\nmeanwhile\nafter\n');
    expect(text('s.json')).toBe('meanwhile');
    files.end();

    const other = smallFilesApart((error) => said.push(error));
    other.append(at('b.log'), 'one\n', 1e6, [at('b.1.log')]);
    other.end();
    // Right away, without the thread.
    other.append(at('b.log'), 'two\n', 1e6, [at('b.1.log')]);
    expect(text('b.log')).toBe('one\ntwo\n');
    await threads[1]!.terminate();
    expect(said).toHaveLength(1);
    expect(existsSync(at('a.1.log'))).toBe(false);
  });
});
