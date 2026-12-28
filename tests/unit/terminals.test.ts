import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contract } from '../../electron/ipc/contract';
import { mayChangeStatus } from '../../electron/ipc/reads';
import { remoteAllowed } from '../../electron/remote/wire';
import type { TerminalEvent } from '../../electron/shared/types';
import {
  findShells,
  HIGH_WATER,
  KEEP_CHARS,
  MAX_PER_CHAT,
  type Pty,
  terminalEnv,
  Terminals,
} from '../../electron/terminal/terminals';
import { MOST_CHARS, terminalQuote } from '../../src/components/terminalText';

class FakePty implements Pty {
  pid = 1;
  data: (d: string) => void = () => undefined;
  exit: (e: { exitCode: number }) => void = () => undefined;
  written: string[] = [];
  calls: string[] = [];
  onData(l: (d: string) => void) {
    this.data = l;
  }
  onExit(l: (e: { exitCode: number }) => void) {
    this.exit = l;
  }
  write(d: string) {
    this.written.push(d);
  }
  resize(c: number, r: number) {
    this.calls.push(`resize ${c}x${r}`);
  }
  pause() {
    this.calls.push('pause');
  }
  resume() {
    this.calls.push('resume');
  }
  kill() {
    this.calls.push('kill');
  }
}

const SHELLS = [
  { id: 'one', name: 'Shell One', file: '/one', args: [] },
  { id: 'two', name: 'Shell Two', file: '/two', args: ['-x'] },
];
const log = { info: () => undefined, warn: () => undefined };
let cwd: string;
let events: TerminalEvent[];
let ptys: FakePty[];
let spawned: unknown[][];
let terminals: Terminals;

beforeEach(() => {
  vi.useFakeTimers();
  cwd = mkdtempSync(path.join(os.tmpdir(), 'np-term-'));
  events = [];
  ptys = [];
  spawned = [];
  terminals = new Terminals({
    load: async () => ({
      spawn: (...args) => {
        spawned.push(args);
        const pty = new FakePty();
        ptys.push(pty);
        return pty;
      },
    }),
    send: (e) => events.push(e),
    log,
    shells: () => SHELLS,
  });
});
afterEach(() => {
  terminals.dispose();
  vi.useRealTimers();
  rmSync(cwd, { recursive: true, force: true });
});

const open = (chatId = 1, shell?: string) => terminals.open({ chatId, cwd, shell, cols: 80, rows: 20 });

describe('terminals', () => {
  it('starts the shell the window names by id, and the first one for a name it does not have', async () => {
    await open(1, 'two');
    await open(1, 'C:\\evil.exe');
    expect(spawned.map((s) => s[0])).toEqual(['/two', '/one']);
    expect(spawned[0]![2]).toMatchObject({ cwd, cols: 80, rows: 20 });
  });

  it('keeps output until someone looks, then sends it in batches', async () => {
    const t = await open();
    ptys[0]!.data('before ');
    vi.runAllTimers();
    expect(events).toEqual([]);
    expect(terminals.attach(t.id).output).toBe('before ');
    ptys[0]!.data('a');
    ptys[0]!.data('b');
    vi.runAllTimers();
    expect(events).toEqual([{ kind: 'data', id: t.id, data: 'ab' }]);
  });

  it('holds back a program that writes faster than the window draws', async () => {
    const t = await open();
    terminals.attach(t.id);
    ptys[0]!.data('x'.repeat(HIGH_WATER + 1));
    vi.runAllTimers();
    expect(ptys[0]!.calls).toEqual(['pause']);
    terminals.drawn(t.id, HIGH_WATER);
    expect(ptys[0]!.calls).toEqual(['pause', 'resume']);
  });

  it('a window that loads again gets a held program going', async () => {
    const t = await open();
    terminals.attach(t.id);
    ptys[0]!.data('x'.repeat(HIGH_WATER + 1));
    vi.runAllTimers();
    terminals.attach(t.id);
    expect(ptys[0]!.calls).toEqual(['pause', 'resume']);
  });

  it('keeps only the newest output, cut at the start of a line', async () => {
    const t = await open();
    for (let i = 0; i < 9000; i++) ptys[0]!.data(`${String(i).padStart(99, '.')}\n`);
    const { output } = terminals.attach(t.id);
    expect(output.length).toBeLessThanOrEqual(KEEP_CHARS * 1.25);
    expect(output.length % 100).toBe(0);
    expect(output.endsWith('8999\n')).toBe(true);
  });

  it('says how it ended after its last words, and takes no typing then', async () => {
    const t = await open();
    terminals.attach(t.id);
    ptys[0]!.data('bye');
    ptys[0]!.exit({ exitCode: 3 });
    expect(events).toEqual([
      { kind: 'data', id: t.id, data: 'bye' },
      { kind: 'exit', id: t.id, exitCode: 3 },
    ]);
    terminals.write(t.id, 'x');
    expect(ptys[0]!.written).toEqual([]);
    terminals.close(t.id);
    expect(ptys[0]!.calls).toEqual([]);
  });

  it("closing a chat stops its shells and no other chat's", async () => {
    await open(1);
    await open(1);
    await open(2);
    expect(terminals.closeChat(1)).toBe(2);
    expect(ptys.map((p) => p.calls)).toEqual([['kill'], ['kill'], []]);
    expect(events).toEqual([{ kind: 'gone', chatId: 1 }]);
    terminals.dispose();
    expect(ptys[2]!.calls).toEqual(['kill']);
    await expect(open(2)).rejects.toThrow('closing');
  });

  it('numbers them by the first free number, and has a limit', async () => {
    const all = [];
    for (let i = 0; i < MAX_PER_CHAT; i++) all.push(await open());
    expect(all.map((t) => t.number)).toEqual([1, 2, 3, 4, 5, 6]);
    await expect(open()).rejects.toThrow('Close one first');
    terminals.close(all[1]!.id);
    expect((await open()).number).toBe(2);
  });

  it('says so when the folder is gone', async () => {
    await expect(terminals.open({ chatId: 1, cwd: path.join(cwd, 'no'), cols: 80, rows: 20 })).rejects.toThrow(
      "isn't there",
    );
  });
});

describe('what a terminal starts with', () => {
  it('finds the shells of Windows, best first, in full paths only', () => {
    const env = { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' };
    const found = findShells(
      'win32',
      env,
      (f) => !f.includes('LOCAL'),
      () => null,
    );
    if (process.platform === 'win32') expect(found.map((s) => s.id)).toEqual(['pwsh', 'powershell', 'cmd', 'git-bash']);
  });

  it.runIf(process.platform !== 'win32')('lists my own shell first and none twice', () => {
    const found = findShells('linux', { SHELL: '/bin/zsh' }, () => true);
    expect(found.map((s) => s.id)).toEqual(['zsh', 'bash', 'sh']);
  });

  it('leaves out what is only about how Nightport was started', () => {
    const env = terminalEnv({
      PATH: '/bin',
      ELECTRON_RUN_AS_NODE: '1',
      NODE_OPTIONS: '--x',
      CLAUDECODE: '1',
      SWITCHBOARD_FAKE_PROVIDERS: '1',
    });
    expect(env).toEqual({ PATH: '/bin', TERM_PROGRAM: 'Nightport', COLORTERM: 'truecolor', CHERE_INVOKING: '1' });
  });
});

describe('who may use a terminal', () => {
  const channels = Object.keys(contract).filter((c) => c.startsWith('terminal:'));
  it('is only the window on this computer', () => {
    expect(channels).toHaveLength(8);
    for (const c of channels) expect(remoteAllowed(c), c).toBe(false);
  });
  it('and typing in one writes no status file', () => {
    for (const c of channels) expect(mayChangeStatus(c as keyof typeof contract), c).toBe(false);
  });
});

describe('terminal output in a message', () => {
  it('is a block its own text cannot close', () => {
    expect(terminalQuote('PowerShell 7', '\r\nerror   \r\n```\r\nx\r\n\r\n')).toBe(
      'From the terminal (PowerShell 7):\n\n````\nerror\n```\nx\n````',
    );
  });
  it('keeps the end of a long one', () => {
    const text = terminalQuote('sh', `${'a line\n'.repeat(5000)}the failure`);
    expect(text.length).toBeLessThan(MOST_CHARS + 100);
    expect(text).toContain('the end of it');
    expect(text).toContain('the failure\n```');
  });
});
