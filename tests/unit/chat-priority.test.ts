import { execFile, spawn } from 'node:child_process';
import { copyFileSync, linkSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { NICE, isModelProgram, keepAhead, lowerChatPrograms } from '../../electron/chat-priority';

const run = promisify(execFile);
const BELOW = os.constants.priority.PRIORITY_BELOW_NORMAL;
const NORMAL = os.constants.priority.PRIORITY_NORMAL;
const ABOVE = os.constants.priority.PRIORITY_ABOVE_NORMAL;
let undo: (() => void) | null = null;
const dirs: string[] = [];

afterEach(() => {
  undo?.();
  undo = null;
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** Node under another name, to stand in for a model's program. */
function nodeAs(name: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'np-prio-'));
  dirs.push(dir);
  const file = path.join(dir, process.platform === 'win32' ? `${name}.exe` : name);
  try {
    linkSync(process.execPath, file);
  } catch {
    copyFileSync(process.execPath, file);
  }
  return file;
}

/** Prints its own priority and that of a program it starts. */
const SCRIPT = `
const os = require('node:os');
const child = require('node:child_process').execFileSync(${JSON.stringify(process.execPath)}, ['-p', 'require("node:os").getPriority()']);
console.log(JSON.stringify([os.getPriority(), Number(child)]));`;

describe('typing here goes before what chats run', () => {
  it('knows the models programs from everything else', () => {
    for (const f of ['C:\\Users\\me\\.local\\bin\\claude.exe', '/usr/local/bin/codex', 'agy.exe', 'claude'])
      expect(isModelProgram(f), f).toBe(true);
    expect(isModelProgram('node', ['node', 'C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js', '-p'])).toBe(
      true,
    );
    for (const f of ['git', 'node.exe', 'D:\\claude\\adb.exe', 'cmd.exe', '/srv/codex/bin/tool'])
      expect(isModelProgram(f, [f, 'status']), f).toBe(false);
  });

  // Windows would give a lower program nothing at all on a full PC, so there none of them is lowered.
  it('on macOS and Linux, a model program and what it starts run a little lower; on Windows they do not', async () => {
    const codex = nodeAs('codex');
    undo = lowerChatPrograms();
    const { stdout } = await run(codex, ['-e', SCRIPT]);
    const mine = os.getPriority();
    const want = process.platform === 'win32' ? mine : Math.max(mine, NICE);
    expect(JSON.parse(stdout)).toEqual([want, want]);
  }, 60_000);

  it("leaves the app's own helpers and the app itself alone", async () => {
    const mine = os.getPriority();
    undo = lowerChatPrograms();
    const { stdout } = await run(process.execPath, ['-e', SCRIPT]);
    expect(JSON.parse(stdout)).toEqual([mine, mine]);
    expect(os.getPriority()).toBe(mine);
  }, 60_000);

  it.runIf(process.platform === 'win32')(
    'on Windows the app and its windows run a step above normal, and what they start does not',
    async () => {
      const mine = os.getPriority();
      os.setPriority(NORMAL);
      const shown = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
      const chosen = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
      try {
        os.setPriority(chosen.pid!, BELOW);
        undo = keepAhead(() => [shown.pid!, chosen.pid!, 999_999_996], 50);
        expect(os.getPriority()).toBe(ABOVE);
        expect(os.getPriority(shown.pid)).toBe(ABOVE);
        // One that was given a lower priority keeps it.
        expect(os.getPriority(chosen.pid)).toBe(BELOW);
        const { stdout } = await run(process.execPath, ['-e', SCRIPT]);
        expect(JSON.parse(stdout)).toEqual([NORMAL, NORMAL]);
        // The browser engine puts a window back to normal when it is shown: it is raised again.
        os.setPriority(shown.pid!, NORMAL);
        await expect.poll(() => os.getPriority(shown.pid)).toBe(ABOVE);
      } finally {
        shown.kill();
        chosen.kill();
        undo?.();
        undo = null;
        os.setPriority(mine);
      }
    },
    60_000,
  );
});
