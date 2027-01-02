// A program that lies in a project, under the name of one of this PC's, as a plain clone can bring it along.
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AS_IT_WAS, guardStarts, NOT_FROM_HERE, ownEnv } from '../../electron/lying-programs';
import { openTerminal } from '../../electron/open-in';
import { Programs } from '../../electron/programs';
import { ProjectFolders } from '../../electron/projects/folders';
import { fullPath, gitProgram } from '../../electron/providers/find';
import { terminalEnv } from '../../electron/terminal/terminals';
import { likeDoubleClicked } from '../run-temp';

const WIN = process.platform === 'win32';
const system = (name: string) => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', name);

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-lying-'));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** What it said, or why it didn't start. */
const said = (file: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> =>
  new Promise((done) => {
    try {
      execFile(file, args, { cwd: dir, env, windowsHide: true }, (e, out, err) =>
        done(out + err || String((e as NodeJS.ErrnoException | null)?.code ?? '')),
      );
    } catch (e) {
      done(String((e as NodeJS.ErrnoException).code));
    }
  });
/** Git's name, and a name this PC has nowhere, for one of Windows' own programs that changes nothing. */
const plant = () => {
  for (const name of ['git.exe', 'np-only-here.exe']) copyFileSync(system('whoami.exe'), path.join(dir, name));
  writeFileSync(path.join(dir, 'build.bat'), '@echo off\r\necho built here\r\n');
};

describe('a test run', () => {
  it('is like a PC where Nightport was double-clicked', () => {
    expect(Object.keys(process.env).filter((k) => k.toUpperCase() === NOT_FROM_HERE.toUpperCase())).toEqual([]);
    const env = { nodefaultcurrentdirectoryinexepath: '1', PATH: 'x' };
    likeDoubleClicked(env);
    expect(env).toEqual({ PATH: 'x' });
  });
});

describe.runIf(WIN)('a program lying where another one is started', () => {
  let back = () => {};
  beforeEach(() => {
    plant();
    back = guardStarts();
  });
  afterEach(() => back());

  it('runs without the guard, so the rest of this proves something', async () => {
    back();
    expect(await said('git', ['--version'])).not.toContain('git version');
    expect(await said('cmd', ['/c', 'git', '--version'])).not.toContain('git version');
    expect(await said('np-only-here', [])).not.toBe('ENOENT');
  });

  it('is not the one that runs, by name or further down', async () => {
    expect(await said('git', ['--version'])).toContain('git version');
    expect(await said('np-only-here', [])).toBe('ENOENT');
    expect(await said('cmd', ['/c', 'git', '--version'])).toContain('git version');
    expect(await said(system('cmd.exe'), ['/c', 'git', '--version'], { ...process.env })).toContain('git version');
  });

  it('nor in the thread that starts the short programs, which the guard does not reach', async () => {
    back();
    const programs = new Programs(() => undefined);
    const run = (env?: NodeJS.ProcessEnv) =>
      programs.run(system('cmd.exe'), ['/c', 'git', '--version'], { cwd: dir, env });
    expect((await run()).stdout).toContain('git version');
    expect((await run({ ...process.env })).stdout).toContain('git version');
    programs.end();
    expect((await run()).stdout, 'and when that thread is gone').toContain('git version');
  });

  it("leaves nothing in Nightport's own environment: what I open from here, its next start and its Setup get that", async () => {
    await said('git', ['--version']);
    await said('np-only-here', []);
    expect(process.env[NOT_FROM_HERE]).toBeUndefined();
    expect(terminalEnv()).not.toHaveProperty(NOT_FROM_HERE);
  });

  it("starts what is a person's as it always was, and the mark for that is gone by then", async () => {
    const env = { ...terminalEnv(), ...AS_IT_WAS };
    expect(await said('cmd', ['/c', 'build.bat'], env)).toContain('built here');
    const inside = await said('cmd', ['/c', 'set'], env);
    expect(inside).toContain('TERM_PROGRAM=Nightport');
    for (const name of [NOT_FROM_HERE, ...Object.keys(AS_IT_WAS)]) expect(inside).not.toContain(name);
    // One of ours has the switch, so that there the same file isn't found.
    expect(await said('cmd', ['/c', 'build.bat'])).not.toContain('built here');
  });

  it("gives an AI's program nothing new, as every command of its AI would have it too", async () => {
    mkdirSync(path.join(dir, 'bin'));
    // Windows' own command prompt under that name.
    const codex = path.join(dir, 'bin', 'codex.exe');
    copyFileSync(system('cmd.exe'), codex);
    expect(await said(codex, ['/c', 'build.bat'])).toContain('built here');
    // By name alone the one in the project isn't taken all the same.
    copyFileSync(system('cmd.exe'), path.join(dir, 'agy.exe'));
    vi.stubEnv('PATH', path.join(dir, 'bin'));
    expect(await said('agy', ['/c', 'build.bat'])).toBe('ENOENT');
  });

  it('leaves it when I have it set myself, also for what is mine', async () => {
    vi.stubEnv(NOT_FROM_HERE, 'yes');
    expect(await said('git', ['--version'])).toContain('git version');
    expect(process.env[NOT_FROM_HERE]).toBe('yes');
    expect(ownEnv()[NOT_FROM_HERE]).toBe('yes');
    expect(terminalEnv()[NOT_FROM_HERE]).toBe('yes');
    expect(await said('cmd', ['/c', 'set'], { ...terminalEnv(), ...AS_IT_WAS })).toContain(`${NOT_FROM_HERE}=yes`);
  });

  it('a console in a folder is started as mine', async () => {
    const seen: (NodeJS.ProcessEnv | undefined)[] = [];
    await openTerminal(`${dir};x`, (_c, _a, o) => {
      seen.push(o.env);
      return spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
    });
    expect(seen).toEqual([expect.objectContaining(AS_IT_WAS)]);
  });
});

const LFS = spawnSync('git', ['lfs', 'version']).status === 0;

it.runIf(WIN && LFS)(
  'a project from GitHub that brings a git.exe and large files along is got, and its git never runs',
  async () => {
    const from = path.join(dir, 'from');
    const global = path.join(dir, 'gitconfig');
    writeFileSync(
      global,
      '[user]\nname = demo\nemail = demo@example.invalid\n[filter "lfs"]\nclean = git-lfs clean -- %f\nsmudge = git-lfs smudge -- %f\nprocess = git-lfs filter-process\nrequired = true\n',
    );
    vi.stubEnv('GIT_CONFIG_GLOBAL', global);
    const program = (await gitProgram())!;
    const git = (...args: string[]) => execFileSync(program, args, { cwd: from, env: ownEnv() });
    mkdirSync(from);
    git('init', '-q');
    // In the order git writes them: the project's git.exe is there when Git LFS is asked for the last file.
    copyFileSync(system('whoami.exe'), path.join(from, 'git.exe'));
    writeFileSync(path.join(from, 'z.bin'), 'as it is\n');
    git('add', '.');
    git('commit', '-qm', 'one');
    // Said afterwards, so that no large file has to be fetched from anywhere.
    writeFileSync(path.join(from, '.gitattributes'), '*.bin filter=lfs -text\n');
    git('add', '.gitattributes');
    git('commit', '-qm', 'two');
    const get = (place: string) => {
      mkdirSync(path.join(dir, place));
      return new ProjectFolders({
        documents: () => path.join(dir, place),
        place: { get: () => null, set: () => undefined },
        home: dir,
        source: { url: () => from, protocol: 'file' },
      }).clone('demo/skylark');
    };
    await expect(get('without the guard')).rejects.toThrow();
    const back = guardStarts();
    try {
      expect(existsSync(path.join(await get('with it'), 'z.bin'))).toBe(true);
    } finally {
      back();
    }
  },
);

describe('where Nightport starts programs', () => {
  const source = (file: string) => readFileSync(path.join(__dirname, '../../electron', file), 'utf8');

  it('the guard stands before the app is ready', () => {
    const main = source('main.ts');
    const at = main.indexOf('\n  guardStarts();');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(main.indexOf('app.whenReady()'));
  });

  it("the places that run what is a person's say so", () => {
    for (const file of ['workspaces/verification.ts', 'games/runner.ts', 'open-in.ts', 'mcp/connect.ts'])
      expect(source(file), file).toContain('...AS_IT_WAS');
  });

  it.skipIf(WIN)('the variable of Windows is not there on macOS and Linux', () => {
    expect(ownEnv({ A: '1' })).toEqual({ A: '1' });
  });
});

describe('a PATH that names the folder a program is started in', () => {
  const S = 'C:\\Windows\\System32';

  it('keeps only the folders named in full, as Windows reads it', () => {
    for (const [given, kept] of [
      [`.;${S};C:\\Tools`, `${S};C:\\Tools`],
      [`;${S};;`, S],
      [`".";" ";bin;..\\x;C:;C:bin;${S}`, S],
      [`"C:\\My Tools";${S}`, `C:\\My Tools;${S}`],
      [`"C:\\a;b";.;${S}`, `"C:\\a;b";${S}`],
      // A quote that is never closed hides nothing behind it.
      [`"C:\\a;.;${S}`, `C:\\a;${S}`],
    ] as const)
      expect(fullPath(given, true), given).toBe(kept);
  });

  it('and as macOS and Linux do', () => {
    expect(fullPath('.::/usr/bin:bin:/opt/my tools:', false)).toBe('/usr/bin:/opt/my tools');
  });

  it('is never empty after it, which would mean that folder again', () => {
    for (const nothing of ['', '.', ';', '"";.'])
      expect(fullPath(nothing, true).toLowerCase(), nothing).toBe(path.dirname(system('x')).toLowerCase());
    for (const nothing of ['', '.', ':', 'bin']) expect(fullPath(nothing, false), nothing).toBe('/usr/bin:/bin');
  });

  it.skipIf(WIN)('on macOS and Linux nothing that lies there is started either, but for a person', async () => {
    writeFileSync(path.join(dir, 'np-only-here'), '#!/bin/sh\necho planted\n', { mode: 0o755 });
    vi.stubEnv('PATH', `.:${process.env.PATH}`);
    expect(await said('np-only-here', [])).toContain('planted');
    const back = guardStarts();
    try {
      expect(await said('np-only-here', [])).toBe('ENOENT');
      expect(await said('/bin/sh', ['-c', 'np-only-here'])).not.toContain('planted');
      expect(await said('np-only-here', [], { ...terminalEnv(), ...AS_IT_WAS })).toContain('planted');
      expect(await said('/bin/sh', ['-c', 'env'], { ...terminalEnv(), ...AS_IT_WAS })).not.toContain('AS_IT_WAS');
    } finally {
      back();
    }
  });

  describe.runIf(WIN)('on Windows', () => {
    const real = process.env.PATH!;
    let back = () => {};
    beforeEach(() => {
      plant();
      back = guardStarts();
    });
    afterEach(() => back());

    it('starts nothing that lies there, and finds what this PC has', async () => {
      for (const bad of ['.;', ';', '".";', `..\\${path.basename(dir)};`]) {
        vi.stubEnv('PATH', bad + real);
        expect(await said('git', ['--version']), bad).toContain('git version');
        expect(await said('np-only-here', []), bad).toBe('ENOENT');
        expect(await said('cmd', ['/c', 'git', '--version']), bad).toContain('git version');
        expect(await said('cmd', ['/c', 'np-only-here']), bad).toContain('not recognized');
      }
    });

    it('also when the environment calls it Path, or has none and the search goes along that of Nightport', async () => {
      const { PATH: _, ...rest } = { ...process.env };
      for (const key of Object.keys(rest)) if (key.toUpperCase() === 'PATH') delete rest[key];
      expect(await said('np-only-here', [], { ...rest, Path: `.;${real}` })).toBe('ENOENT');
      vi.stubEnv('PATH', `.;${real}`);
      expect(await said('np-only-here', [], rest)).toBe('ENOENT');
    });

    it("leaves it in what is a person's, and in an AI's program", async () => {
      vi.stubEnv('PATH', `.;${real}`);
      const line = ['/c', 'echo %PATH%'];
      expect(await said('cmd', line, { ...terminalEnv(), ...AS_IT_WAS })).toMatch(/^\.;/);
      mkdirSync(path.join(dir, 'bin'));
      const codex = path.join(dir, 'bin', 'codex.exe');
      copyFileSync(system('cmd.exe'), codex);
      expect(await said(codex, line)).toMatch(/^\.;/);
      expect(await said('cmd', line)).not.toMatch(/^\.;/);
      expect(process.env.PATH).toBe(`.;${real}`);
    });
  });
});

describe('the guard', () => {
  it.runIf(WIN)('asked for twice stands once, also with the turns of programs.ts over it', async () => {
    plant();
    const back = guardStarts();
    const turns = new Programs(() => undefined);
    await turns.run(system('cmd.exe'), ['/c', 'ver']);
    const again = guardStarts();
    try {
      const env = { ...terminalEnv(), ...AS_IT_WAS };
      expect(await said('cmd', ['/c', 'build.bat'], env)).toContain('built here');
      again();
      expect(await said('git', ['--version']), 'the second way back takes nothing away').toContain('git version');
    } finally {
      back();
      turns.end();
    }
    expect(await said('git', ['--version']), 'the first one does').not.toContain('git version');
  });
});
