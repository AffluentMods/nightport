import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeConfig, forgetMissingCommands } from '../../electron/mcp/connect';
import type { ResolvedMcpServer } from '../../electron/mcp/servers';
import { createMemoryService } from '../../electron/memory/service';
import { canRun, CHECK_MS, MISS_MS, placesOnPath, Program } from '../../electron/providers/find';

// Where a program is, is remembered: a look asks for a file in every folder of PATH, on paths that
// run at every turn. An install, an update that moves it and a removal are still noticed.

const WIN = process.platform === 'win32';
let dir: string;
let first: string;
let second: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-program-'));
  first = path.join(dir, 'a', 'tool.exe');
  second = path.join(dir, 'b', 'tool.exe');
  mkdirSync(path.dirname(first));
  mkdirSync(path.dirname(second));
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

/** The two ways to ask have to agree: `now` for a caller that can't wait, and `find`. */
for (const how of ['now', 'find'] as const)
  describe(`Program.${how}`, () => {
    let looks: number;
    let program: Program;
    const ask = async () => program[how]();
    beforeEach(() => {
      looks = 0;
      program = new Program(() => {
        looks++;
        return [first, second];
      });
    });

    it('looks once for a program that stays where it is', async () => {
      writeFileSync(second, '');
      expect(await ask()).toBe(second);
      later(CHECK_MS + 1);
      expect(await ask()).toBe(second);
      later(CHECK_MS * 100);
      expect(await ask()).toBe(second);
      expect(looks).toBe(1);
    });

    it('passes over a link whose target is gone, which an uninstall can leave on PATH', async () => {
      symlinkSync(path.join(dir, 'uninstalled'), first, 'junction');
      writeFileSync(second, '');
      expect(await ask()).toBe(second);
      expect(await program.again()).toBe(second);
    });

    it('looks again once its file is gone', async () => {
      writeFileSync(first, '');
      expect(await ask()).toBe(first);
      rmSync(first);
      writeFileSync(second, '');
      later(CHECK_MS + 1);
      expect(await ask()).toBe(second);
      rmSync(second);
      later(CHECK_MS + 1);
      expect(await ask()).toBeNull();
    });

    it('believes "not installed" for a short while only', async () => {
      expect(await ask()).toBeNull();
      expect(await ask()).toBeNull();
      expect(looks).toBe(1);
      writeFileSync(first, '');
      expect(await ask()).toBeNull();
      later(MISS_MS + 1);
      expect(await ask()).toBe(first);
      expect(MISS_MS).toBeLessThan(60_000);
    });

    it('finds an install at once when the person looks again', async () => {
      expect(await ask()).toBeNull();
      writeFileSync(first, '');
      expect(await program.again()).toBe(first);
      expect(await ask()).toBe(first);
      rmSync(first);
      expect(await program.again()).toBeNull();
      expect(await ask()).toBeNull();
    });
  });

describe('Program', () => {
  it('asked by many at the same time, looks once', async () => {
    let looks = 0;
    const program = new Program(
      () => [first],
      async () => {
        looks++;
        return second;
      },
    );
    expect(await Promise.all([program.find(), program.find(), program.find()])).toEqual([second, second, second]);
    expect(looks).toBe(1);
  });

  it('a look that ends late does not undo a newer one', async () => {
    let end = (_: string | null) => {};
    const answers = [new Promise<string | null>((r) => (end = r)), Promise.resolve(second)];
    const program = new Program(
      () => [],
      () => answers.shift()!,
    );
    const old = program.find();
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    expect(await program.again()).toBe(second);
    end(null);
    expect(await old).toBeNull();
    expect(await program.find()).toBe(second);
  });

  it('a place that fails to answer counts as nothing there', async () => {
    const program = new Program(
      () => [first],
      () => Promise.reject(new Error('no registry')),
    );
    expect(await program.find()).toBeNull();
  });

  it('with a say in what counts, passes over what may not run', async () => {
    mkdirSync(first);
    writeFileSync(second, '', { mode: 0o755 });
    const program = () => new Program(() => [first, second], undefined, canRun);
    expect([program().now(), await program().find()]).toEqual([second, second]);
    const found = program();
    expect(await found.find()).toBe(second);
    rmSync(second);
    mkdirSync(second);
    later(CHECK_MS + 1);
    expect([found.now(), await program().find()]).toEqual([null, null]);
  });

  it.skipIf(process.platform === 'win32')('passes over a file that is not marked as a program', async () => {
    writeFileSync(first, '', { mode: 0o644 });
    writeFileSync(second, '', { mode: 0o755 });
    const program = () => new Program(() => [first, second], undefined, canRun);
    expect([program().now(), await program().find()]).toEqual([second, second]);
  });

  it("lists PATH's folders in order, and none that is empty or counts from where a program runs", () => {
    const dirs = [path.dirname(first), '', '.', 'tools', `"${path.dirname(second)}"`];
    expect(placesOnPath('x', dirs.join(path.delimiter))).toEqual([
      path.join(path.dirname(first), 'x'),
      path.join(path.dirname(second), 'x'),
    ]);
  });
});

describe('who asks for programs at every turn', () => {
  it.runIf(WIN)("a server's command is looked up once, and a change in Settings forgets a missing one", () => {
    vi.stubEnv('PATH', [path.dirname(first), path.dirname(second)].join(';'));
    const server = (command: string) => ({ transport: 'stdio', command, args: ['x'], env: {} }) as ResolvedMcpServer;
    writeFileSync(path.join(dir, 'b', 'np-known.cmd'), '');
    const shim = { type: 'stdio', command: 'cmd', args: ['/c', 'np-known', 'x'] };
    expect(claudeConfig(server('np-known'))).toEqual(shim);
    // Only a new look would see this one, which is before it on PATH.
    writeFileSync(path.join(dir, 'a', 'np-known.exe'), '');
    later(CHECK_MS + 1);
    expect(claudeConfig(server('np-known'))).toEqual(shim);

    expect(claudeConfig(server('np-later'))).toMatchObject({ command: 'np-later' });
    writeFileSync(path.join(dir, 'b', 'np-later.cmd'), '');
    expect(claudeConfig(server('np-later'))).toMatchObject({ command: 'np-later' });
    forgetMissingCommands();
    expect(claudeConfig(server('np-later'))).toMatchObject({ command: 'cmd' });
  });

  it("the memory server's Node is remembered, and a removed one is noticed", () => {
    const exe = WIN ? 'node.exe' : 'node';
    vi.stubEnv('PATH', [path.dirname(first), path.dirname(second)].join(path.delimiter));
    const node = path.join(dir, 'b', exe);
    const script = path.join(dir, 'server.cjs');
    writeFileSync(node, '', { mode: 0o755 });
    writeFileSync(script, '');
    const memory = createMemoryService({ db: null as never, dbFile: path.join(dir, 'x.db'), script, dataDir: dir });
    const command = () => memory.serverCommand({ projectId: 1 }, 'codex')?.command ?? null;
    expect(command()).toBe(node);
    writeFileSync(path.join(dir, 'a', exe), '', { mode: 0o755 });
    later(CHECK_MS + 1);
    expect(command()).toBe(node);
    rmSync(node);
    later(CHECK_MS + 1);
    expect(command()).toBe(path.join(dir, 'a', exe));
    rmSync(script);
    later(CHECK_MS + 1);
    expect(command()).toBeNull();
  });
});
