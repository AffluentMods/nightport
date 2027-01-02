import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { Programs } from '../../electron/programs';

// Git, adb and the AIs' status commands: started by a thread of their own, never by the window's.
describe('the thread that starts short programs', () => {
  const node = process.execPath;
  let dir: string;
  let said: string[];
  let threads: Worker[];
  let here: ReturnType<typeof vi.spyOn>;
  let programs: Programs;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'np-programs-'));
    said = [];
    threads = [];
    vi.spyOn(Worker.prototype, 'unref').mockImplementation(function (this: Worker) {
      threads.push(this);
      return this;
    });
    here = vi.spyOn(ChildProcess.prototype as unknown as { spawn(): unknown }, 'spawn');
    programs = new Programs((error) => said.push(error));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const t of threads) await t.terminate();
    rmSync(dir, { recursive: true, force: true });
  });

  it('gives what execFile gives, and starts nothing in this thread', async () => {
    const ok = await programs.run(node, ['-e', 'console.log("héllo"); console.error("aside")'], { cwd: dir });
    expect(ok).toEqual({ error: null, stdout: 'héllo\n', stderr: 'aside\n' });
    expect((await programs.run(node, ['-p', 'process.cwd()'], { cwd: dir })).stdout.trim().toLowerCase()).toBe(
      dir.toLowerCase(),
    );
    const failed = await programs.run(node, [
      '-e',
      'console.log("so far"); console.error("why"); process.exitCode = 3',
    ]);
    expect(failed).toMatchObject({ error: { code: 3, killed: false }, stdout: 'so far\n', stderr: 'why\n' });
    expect(failed.error!.message).toContain('Command failed');
    const missing = await programs.run('no-such-program-here', []);
    expect(missing).toMatchObject({ error: { code: 'ENOENT' }, stdout: '', stderr: '' });
    expect(missing.error).toBeInstanceOf(Error);
    const slow = await programs.run(node, ['-e', 'setTimeout(() => {}, 60000)'], { timeout: 300 });
    expect(slow.error).toMatchObject({ killed: true, signal: 'SIGTERM' });
    const long = await programs.run(node, ['-e', 'console.log("x".repeat(5000))'], { maxBuffer: 1000 });
    expect(long.error).toMatchObject({ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' });
    expect(long.stdout).toHaveLength(1000);
    // Nothing to try with: as execFile, which throws.
    await expect(programs.run(node, ['a\0b'])).rejects.toMatchObject({ code: 'ERR_INVALID_ARG_VALUE' });
    expect(here).not.toHaveBeenCalled();
    expect(said).toEqual([]);
  });

  it('gives a program its input, more than a command line holds, from the thread and from here', async () => {
    const back = ['-e', 'process.stdin.pipe(process.stdout)'];
    const long = `a\0${'é'.repeat(200_000)}`;
    const ends = ['-e', 'process.stdin.destroy(); process.exitCode = 4'];
    for (const alone of [false, true]) {
      if (alone) programs.end();
      expect((await programs.run(node, back, { input: long })).stdout === long).toBe(true);
      expect(await programs.run(node, back, { input: '' })).toEqual({ error: null, stdout: '', stderr: '' });
      // One that doesn't read it, and one that isn't there: an answer, as without it.
      expect((await programs.run(node, ends, { input: long })).error).toMatchObject({ code: 4 });
      expect((await programs.run('no-such-program-here', [], { input: long })).error).toMatchObject({ code: 'ENOENT' });
    }
    expect(said).toEqual([]);
  });

  it('gives bytes as they are, and the environment as it is now or as asked for', async () => {
    const all = await programs.bytes(node, ['-e', 'process.stdout.write(Buffer.from([0, 137, 255, 10, 13]))']);
    expect(all.stdout).toEqual(Buffer.from([0, 137, 255, 10, 13]));
    expect((await programs.bytes('no-such-program-here', [])).stdout).toEqual(Buffer.alloc(0));
    const show = ['-p', 'process.env.NP_TEST_WORD'];
    process.env.NP_TEST_WORD = 'set after the thread began';
    try {
      expect((await programs.run(node, show)).stdout.trim()).toBe('set after the thread began');
      const env = { ...process.env, NP_TEST_WORD: 'given' };
      expect((await programs.run(node, show, { env })).stdout.trim()).toBe('given');
    } finally {
      delete process.env.NP_TEST_WORD;
    }
  });

  it('runs none twice when the thread ends: what it had not begun with is done here', async () => {
    const log = path.join(dir, 'log.txt');
    const write = `require('fs').appendFileSync(${JSON.stringify(log)}, process.argv[1]); setTimeout(() => {}, 1500)`;
    const begun = programs.run(node, ['-e', write, 'first ']);
    await vi.waitFor(() => expect(existsSync(log)).toBe(true), { timeout: 20_000 });
    const stopped = threads[0]!.terminate();
    const after = programs.run(node, ['-e', write, 'second ']);
    await stopped;
    expect(await begun).toMatchObject({ error: { message: expect.stringContaining('cut off') } });
    expect((await after).error).toBeNull();
    expect(said).toEqual([expect.stringMatching(/it ended/)]);
    expect((await programs.run(node, ['-e', write, 'third '])).error).toBeNull();
    expect(readFileSync(log, 'utf8')).toBe('first second third ');
    expect(here).toHaveBeenCalledTimes(2);
    expect(threads).toHaveLength(1);
  });

  it('starts them here on the way out of the app', async () => {
    expect((await programs.run(node, ['-p', '1'])).stdout.trim()).toBe('1');
    expect(here).not.toHaveBeenCalled();
    programs.end();
    const last = programs.run(node, ['-p', '2']);
    // Before the thread goes with the app, so right now.
    expect(here).toHaveBeenCalledTimes(1);
    expect((await last).stdout.trim()).toBe('2');
  });

  // Windows hands a new program every open pipe end: with two started at the same moment, a chat's program kept
  // git's answer from ever ending.
  it.runIf(process.platform === 'win32')(
    'never starts one while this thread starts another, nor the other way',
    async () => {
      const proto = ChildProcess.prototype as unknown as { spawn: unknown };
      const { shared } = programs as unknown as { shared: Int32Array };
      expect((await programs.run(node, ['-p', '1'])).stdout.trim()).toBe('1');

      const log = path.join(dir, 'log.txt');
      let asked: Promise<unknown> | undefined;
      let early = true;
      // A start that takes long here, with the thread asked for another one meanwhile.
      here.mockImplementationOnce(() => {
        asked = programs.run(node, ['-e', `require('fs').writeFileSync(${JSON.stringify(log)}, '')`]);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);
        early = existsSync(log);
      });
      spawn(node, ['-p', '2']);
      expect(early).toBe(false);
      await asked;
      expect(existsSync(log)).toBe(true);

      // The thread is at it: it's waited for, but not for ever.
      const start = () => {
        const from = performance.now();
        spawn(node, ['-p', '3'], { stdio: 'ignore' });
        return performance.now() - from;
      };
      const free = new Worker(
        `const { workerData: s, parentPort } = require('node:worker_threads');
       parentPort.once('message', () => setTimeout(() => { Atomics.store(s, 1, 0); Atomics.notify(s, 1); }, 400));`,
        { eval: true, workerData: shared },
      );
      await new Promise((there) => free.once('online', there));
      Atomics.store(shared, 1, 2);
      free.postMessage('');
      expect(start()).toBeGreaterThan(300);
      expect(shared[1]).toBe(0);
      await free.terminate();
      Atomics.store(shared, 1, 2);
      expect(start()).toBeGreaterThan(2500);

      // Without the thread there is nobody to wait for.
      expect(proto.spawn).not.toBe(here);
      await threads[0]!.terminate();
      await vi.waitFor(() => expect(proto.spawn).toBe(here));
    },
  );
});
