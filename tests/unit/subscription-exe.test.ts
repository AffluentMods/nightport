import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Program } from '../../electron/providers/find';
import { claudePlaces, codexElsewhere, codexOnPath } from '../../electron/subscriptions/exe';

// The public build runs the Claude Code and Codex the person installed: found the way a terminal
// would find them, without a shell.
const WIN = process.platform === 'win32';
const dirs: string[] = [];
const installedClaude = (env: NodeJS.ProcessEnv, home: string) => new Program(() => claudePlaces(env, home)).now();
const installedCodex = (env: NodeJS.ProcessEnv, storeFolders?: string[]) =>
  new Program(
    () => codexOnPath(env, env.HOME ?? temp()),
    () => codexElsewhere(env, storeFolders),
  ).find();

function temp(): string {
  const d = mkdtempSync(path.join(tmpdir(), 'np-cli-exe-'));
  dirs.push(d);
  return d;
}
function touch(...parts: string[]): string {
  const p = path.join(...parts);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, '');
  return p;
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('installedClaude', () => {
  it('prefers the native installer copy in ~/.local/bin', () => {
    const home = temp();
    const bin = temp();
    const native = touch(home, '.local', 'bin', WIN ? 'claude.exe' : 'claude');
    touch(bin, WIN ? 'claude.exe' : 'claude');
    expect(installedClaude({ PATH: bin }, home)).toBe(native);
  });

  it('finds one on PATH', () => {
    const bin = temp();
    const onPath = touch(bin, WIN ? 'claude.exe' : 'claude');
    expect(installedClaude({ PATH: bin }, temp())).toBe(onPath);
  });

  it("uses npm's package entry point, not its .cmd shim", () => {
    const appData = temp();
    touch(appData, 'npm', 'claude.cmd');
    const cli = touch(appData, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
    expect(installedClaude({ PATH: path.join(appData, 'npm'), APPDATA: appData }, temp())).toBe(cli);
  });

  it('is null when Claude Code is not installed', () => {
    expect(installedClaude({ PATH: temp() }, temp())).toBeNull();
  });
});

describe('installedCodex', () => {
  it('finds one on PATH', async () => {
    const bin = temp();
    const onPath = touch(bin, WIN ? 'codex.exe' : 'codex');
    expect(await installedCodex({ PATH: bin })).toBe(onPath);
  });

  it("finds the program inside npm's @openai/codex", async () => {
    const appData = temp();
    const exe = touch(
      appData,
      'npm',
      'node_modules',
      '@openai',
      'codex',
      'node_modules',
      '@openai',
      'codex-win32-x64',
      'vendor',
      'x86_64-pc-windows-msvc',
      'bin',
      WIN ? 'codex.exe' : 'codex',
    );
    expect(await installedCodex({ PATH: temp(), APPDATA: appData })).toBe(exe);
  });

  /** A profile whose LOCALAPPDATA has the Codex app's per-user folder, as an installed one does. */
  const withCodexApp = () => {
    const local = temp();
    mkdirSync(path.join(local, 'Packages', 'OpenAI.Codex_2p2nqsd0c76g0'), { recursive: true });
    return local;
  };

  it.runIf(WIN)('finds the program inside the Codex desktop app, newest folder that has it', async () => {
    const old = temp();
    const current = temp();
    const exe = touch(current, 'app', 'resources', 'codex.exe');
    const missing = path.join(temp(), 'gone');
    const env = { PATH: temp(), APPDATA: temp(), LOCALAPPDATA: withCodexApp() };
    expect(await installedCodex(env, [missing, current, old])).toBe(exe);
  });

  it.runIf(WIN)("doesn't use the desktop app when this profile doesn't have it", async () => {
    const app = temp();
    touch(app, 'app', 'resources', 'codex.exe');
    expect(await installedCodex({ PATH: temp(), APPDATA: temp(), LOCALAPPDATA: temp() }, [app])).toBeNull();
  });

  it.runIf(WIN)('prefers a Codex on PATH over the desktop app', async () => {
    const bin = temp();
    const onPath = touch(bin, 'codex.exe');
    const app = temp();
    touch(app, 'app', 'resources', 'codex.exe');
    expect(await installedCodex({ PATH: bin, LOCALAPPDATA: withCodexApp() }, [app])).toBe(onPath);
  });

  it("finds it where OpenAI's installer puts it, before PATH knows", async () => {
    const own = temp();
    const exe = WIN
      ? touch(own, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe')
      : touch(own, '.local', 'bin', 'codex');
    expect(await installedCodex({ PATH: temp(), APPDATA: temp(), LOCALAPPDATA: own, HOME: own })).toBe(exe);
  });

  it('is null when Codex is not installed', async () => {
    expect(await installedCodex({ PATH: temp(), APPDATA: temp(), LOCALAPPDATA: temp() })).toBeNull();
  });
});
