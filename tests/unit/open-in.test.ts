import { describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { openTerminal } from '../../electron/open-in';

/** A spawn that records what it was asked to start, and starts it (or fails) at once. */
function fakeSpawn(fails: string[] = []) {
  const calls: { command: string; args: string[]; options: SpawnOptions }[] = [];
  const spawn = (command: string, args: string[], options: SpawnOptions) => {
    calls.push({ command, args, options });
    const child = Object.assign(new EventEmitter(), { unref: () => undefined }) as unknown as ChildProcess;
    setTimeout(() => child.emit(fails.includes(command) ? 'error' : 'spawn', new Error('not found')), 0);
    return child;
  };
  return { calls, spawn };
}

// By its full path: Windows would run a cmd.exe that lies in the folder first.
const cmd = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\cmd.exe`;

describe('opening a terminal in a folder', () => {
  it('uses Windows Terminal with the folder as an argument, never a shell', async () => {
    const { calls, spawn } = fakeSpawn();
    expect(await openTerminal('C:\\code\\demo', spawn)).toBe('windows-terminal');
    expect(calls).toEqual([
      { command: 'wt.exe', args: ['-d', 'C:\\code\\demo'], options: expect.not.objectContaining({ shell: true }) },
    ]);
  });

  it('falls back to a console when Windows Terminal is missing', async () => {
    const { calls, spawn } = fakeSpawn(['wt.exe']);
    expect(await openTerminal('C:\\code\\demo', spawn)).toBe('console');
    expect(calls.map((c) => c.command)).toEqual(['wt.exe', cmd]);
  });

  it('never hands Windows Terminal a path with ";" in it, which it would read as a second command', async () => {
    const { calls, spawn } = fakeSpawn();
    expect(await openTerminal('C:\\code\\a;new-tab calc', spawn)).toBe('console');
    expect(calls).toEqual([
      { command: cmd, args: [], options: expect.objectContaining({ cwd: 'C:\\code\\a;new-tab calc' }) },
    ]);
  });
});
