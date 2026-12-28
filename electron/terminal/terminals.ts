// The terminals inside Nightport: real shells beside a chat, in that chat's working folder. Only the
// window on this computer can open, read or type in one. There is no tool for it, so a chat can't,
// and a phone or a linked computer can't either (electron/remote/wire.ts).
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { TerminalEvent, TerminalInfo, TerminalShell } from '../shared/types';
import { findOnPath } from '../providers/find';
import { UserError } from '../store/repo';

/** What this file uses of node-pty, so a test can stand in for it. */
export interface Pty {
  readonly pid: number;
  onData(listener: (data: string) => void): unknown;
  onExit(listener: (e: { exitCode: number }) => void): unknown;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  pause(): void;
  resume(): void;
  kill(): void;
}
export interface PtyModule {
  spawn(
    file: string,
    args: string[],
    options: {
      name: string;
      cwd: string;
      cols: number;
      rows: number;
      env: Record<string, string>;
      useConptyDll?: boolean;
    },
  ): Pty;
}

interface Shell extends TerminalShell {
  file: string;
  args: string[];
}

/** What is kept of a terminal's output, for a window that loads again. */
export const KEEP_CHARS = 400_000;
/** Output goes to the window in batches: a build can write thousands of small pieces a second. */
const BATCH_MS = 12;
/** With this much sent and not drawn yet the program waits, as it would for any slow terminal. */
export const HIGH_WATER = 600_000;
const LOW_WATER = 150_000;
export const MAX_PER_CHAT = 6;
export const MAX_ALL = 24;

/** The shells this computer has, best first. The window picks one by id and never names a program. */
export function findShells(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  there: (file: string) => boolean = existsSync,
  onPath: (exe: string) => string | null = findOnPath,
): Shell[] {
  const shells: Shell[] = [];
  const add = (id: string, name: string, files: (string | null | undefined)[], args: string[]) => {
    const file = files.find((f): f is string => Boolean(f) && path.isAbsolute(f!) && there(f!));
    if (file && !shells.some((s) => s.id === id || s.file === file)) shells.push({ id, name, file, args });
  };
  if (platform === 'win32') {
    const system = path.join(env.SystemRoot ?? 'C:\\Windows', 'System32');
    const programs = env.ProgramFiles ?? 'C:\\Program Files';
    add('pwsh', 'PowerShell 7', [path.join(programs, 'PowerShell', '7', 'pwsh.exe'), onPath('pwsh.exe')], ['-NoLogo']);
    add(
      'powershell',
      'Windows PowerShell',
      [path.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe')],
      ['-NoLogo'],
    );
    add('cmd', 'Command Prompt', [path.join(system, 'cmd.exe')], []);
    add(
      'git-bash',
      'Git Bash',
      [
        path.join(programs, 'Git', 'bin', 'bash.exe'),
        env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'),
      ],
      ['--login', '-i'],
    );
    return shells;
  }
  // A login shell on macOS: a program started from the Dock has almost no PATH without it.
  const args = platform === 'darwin' ? ['-l'] : [];
  if (env.SHELL) add(path.basename(env.SHELL), path.basename(env.SHELL), [env.SHELL], args);
  add('zsh', 'zsh', ['/bin/zsh', '/usr/bin/zsh'], args);
  add('bash', 'bash', ['/bin/bash', '/usr/bin/bash'], args);
  add('sh', 'sh', ['/bin/sh'], []);
  return shells;
}

/** The shell's environment: this computer's own, without what is only about how Nightport was started. */
export function terminalEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env))
    if (typeof v === 'string' && !/^(ELECTRON_|NIGHTPORT_|SWITCHBOARD_|CLAUDECODE$|NODE_OPTIONS$)/i.test(k)) out[k] = v;
  out.TERM_PROGRAM = 'Nightport';
  out.COLORTERM = 'truecolor';
  // Git Bash's login files go to the home folder unless this says to stay.
  out.CHERE_INVOKING = '1';
  return out;
}

interface Session {
  info: TerminalInfo;
  pty: Pty;
  /** The newest output, for a window that starts drawing it later. */
  kept: string;
  /** Not sent yet. */
  waiting: string;
  timer: NodeJS.Timeout | null;
  /** The window draws this one: before that, output is only kept. */
  watched: boolean;
  /** Sent and not drawn yet. */
  undrawn: number;
  paused: boolean;
}

export class Terminals {
  private readonly sessions = new Map<string, Session>();
  private module: PtyModule | null = null;
  private found: Shell[] | null = null;
  private disposed = false;

  constructor(
    private readonly deps: {
      /** Loaded with the first terminal, not at start. */
      load(): Promise<PtyModule>;
      send(event: TerminalEvent): void;
      log: { info(event: string, data?: object): void; warn(event: string, data?: object): void };
      shells?(): Shell[];
    },
  ) {}

  private allShells(): Shell[] {
    return (this.found ??= (this.deps.shells ?? findShells)());
  }

  shells(): TerminalShell[] {
    return this.allShells().map(({ id, name }) => ({ id, name }));
  }

  list(chatId: number): TerminalInfo[] {
    return [...this.sessions.values()].filter((s) => s.info.chatId === chatId).map((s) => s.info);
  }

  /** Opens a shell in `cwd`. Throws a UserError when it can't. */
  async open(input: {
    chatId: number;
    cwd: string;
    shell?: string;
    cols: number;
    rows: number;
  }): Promise<TerminalInfo> {
    const { chatId, cwd, cols, rows } = input;
    try {
      this.module ??= await this.deps.load();
    } catch (e) {
      this.deps.log.warn('terminal_missing', { error: e instanceof Error ? e.message : String(e) });
      throw new UserError("This copy of Nightport can't open terminals: a part of it is missing. Install it again.");
    }
    if (this.disposed) throw new UserError('Nightport is closing.');
    if (!existsSync(cwd)) throw new UserError(`The folder isn't there any more: ${cwd}`);
    if (this.list(chatId).length >= MAX_PER_CHAT)
      throw new UserError(`This chat already has ${MAX_PER_CHAT} terminals. Close one first.`);
    if (this.sessions.size >= MAX_ALL)
      throw new UserError(`${MAX_ALL} terminals are open in your chats. Close one first.`);
    const shells = this.allShells();
    const shell = shells.find((s) => s.id === input.shell) ?? shells[0];
    if (!shell) throw new UserError('No shell was found on this computer.');
    let pty: Pty;
    try {
      pty = this.module.spawn(shell.file, shell.args, {
        name: 'xterm-256color',
        cwd,
        cols,
        rows,
        env: terminalEnv(),
        // Not Windows' own console host: to stop a shell on that one, node-pty starts a helper with this
        // program's own file, which in Nightport opens a second Nightport.
        ...(process.platform === 'win32' ? { useConptyDll: true } : {}),
      });
    } catch (e) {
      this.deps.log.warn('terminal_failed', { shell: shell.id, error: e instanceof Error ? e.message : String(e) });
      throw new UserError(`${shell.name} didn't start. Try another shell from the list beside the plus button.`);
    }
    // The first free number, so the names stay short when others were closed.
    const used = new Set(this.list(chatId).map((t) => t.number));
    let number = 1;
    while (used.has(number)) number++;
    const info: TerminalInfo = {
      id: randomUUID(),
      chatId,
      shell: shell.id,
      name: shell.name,
      number,
      cwd,
      exitCode: null,
    };
    const s: Session = {
      info,
      pty,
      kept: '',
      waiting: '',
      timer: null,
      watched: false,
      undrawn: 0,
      paused: false,
    };
    this.sessions.set(info.id, s);
    pty.onData((data) => this.take(s, data));
    pty.onExit(({ exitCode }) => this.ended(s, exitCode));
    this.deps.log.info('terminal_started', { chatId, shell: shell.id });
    return info;
  }

  private take(s: Session, data: string): void {
    if (this.sessions.get(s.info.id) !== s) return;
    s.kept += data;
    // Cut well past the limit and at a line's start, not on every piece.
    if (s.kept.length > KEEP_CHARS * 1.25) {
      const from = s.kept.length - KEEP_CHARS;
      const line = s.kept.indexOf('\n', from);
      s.kept = s.kept.slice(line >= 0 && line - from < 4000 ? line + 1 : from);
    }
    if (!s.watched) return;
    s.waiting += data;
    s.timer ??= setTimeout(() => this.flush(s), BATCH_MS);
  }

  private flush(s: Session): void {
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
    if (!s.waiting) return;
    const data = s.waiting;
    s.waiting = '';
    s.undrawn += data.length;
    this.deps.send({ kind: 'data', id: s.info.id, data });
    if (!s.paused && s.info.exitCode === null && s.undrawn > HIGH_WATER) {
      s.paused = true;
      s.pty.pause();
    }
  }

  private ended(s: Session, exitCode: number): void {
    if (this.sessions.get(s.info.id) !== s || s.info.exitCode !== null) return;
    this.flush(s);
    s.info = { ...s.info, exitCode };
    this.deps.send({ kind: 'exit', id: s.info.id, exitCode });
  }

  private session(id: string): Session {
    const s = this.sessions.get(id);
    if (!s) throw new UserError('That terminal is closed.');
    return s;
  }

  /** The window starts drawing this one: what it wrote so far, then every new piece as an event. */
  attach(id: string): { info: TerminalInfo; output: string } {
    const s = this.session(id);
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
    s.waiting = '';
    s.undrawn = 0;
    s.watched = true;
    if (s.paused) {
      s.paused = false;
      s.pty.resume();
    }
    return { info: s.info, output: s.kept };
  }

  /** The window has drawn this many characters. */
  drawn(id: string, chars: number): void {
    const s = this.sessions.get(id);
    if (!s) return;
    s.undrawn = Math.max(0, s.undrawn - chars);
    if (s.paused && s.undrawn < LOW_WATER) {
      s.paused = false;
      s.pty.resume();
    }
  }

  write(id: string, data: string): void {
    const s = this.session(id);
    if (s.info.exitCode === null) s.pty.write(data);
  }

  resize(id: string, cols: number, rows: number): void {
    const s = this.sessions.get(id);
    if (!s || s.info.exitCode !== null) return;
    try {
      s.pty.resize(cols, rows);
    } catch {
      // It ended a moment ago, and its exit is on the way.
    }
  }

  /** Stops the shell and what runs in it, and forgets the terminal. */
  close(id: string): void {
    const s = this.sessions.get(id);
    if (!s) return;
    this.sessions.delete(id);
    if (s.timer) clearTimeout(s.timer);
    if (s.info.exitCode === null) {
      try {
        s.pty.kill();
      } catch (e) {
        this.deps.log.warn('terminal_stop_failed', { error: e instanceof Error ? e.message : String(e) });
      }
    }
  }

  /** A chat goes away: a shell left in its folder would keep Windows from removing that folder. */
  closeChat(chatId: number): number {
    const open = this.list(chatId);
    for (const t of open) this.close(t.id);
    if (open.length) this.deps.send({ kind: 'gone', chatId });
    return open.length;
  }

  dispose(): void {
    this.disposed = true;
    for (const id of [...this.sessions.keys()]) this.close(id);
  }
}
