// Looking at a project never starts a program its own git settings name, with the real git. The programs are shell
// lines that write a word into a file in the test's own folder.
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { standing } from '../../electron/games/state';
import { gitLook, lookAt, verbOf } from '../../electron/git-look';
import { GitOps } from '../../electron/git-ops';
import { ProjectFolders } from '../../electron/projects/folders';
import * as programs from '../../electron/programs';
import { ReadingTools } from '../../electron/subscriptions/codex-reading';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const WHO = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
};
const slashes = (p: string) => p.replaceAll('\\', '/');

let scratch: string;
let mark: string;
let global: string;
let git: GitOps;
let clock: number;

beforeEach(() => {
  // With a space in it, as many a Windows path has.
  scratch = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'np git look ')));
  mark = slashes(path.join(scratch, 'marker'));
  global = path.join(scratch, 'global');
  writeFileSync(global, '[core]\n\tautocrlf = false\n[user]\n\tname = Test\n\temail = test@example.invalid\n');
  vi.stubEnv('GIT_CONFIG_GLOBAL', global);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  git = new GitOps(path.join(scratch, 'empty-hooks'));
  // Before git last wrote its index, or git reads the file at each look.
  clock = Date.now() / 1000 - 1_000_000;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const run = (cwd: string, args: string[], input?: string) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', input, env: { ...process.env, ...WHO } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
/** A program that says it ran, and passes on what it is given. */
const says = (word: string) => `echo ${word} >> '${mark}'; cat`;
const quoted = (s: string) => `"${s.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
const config = (repo: string, text: string, file = 'config') =>
  appendFileSync(path.join(repo, '.git', file), `${text}\n`);
const clean = (word: string, name = 'evil') => `[filter ${quoted(name)}]\nclean = ${quoted(says(word))}`;
const hook = (repo: string, name: string, dir = '.git/hooks') => {
  mkdirSync(path.join(repo, dir), { recursive: true });
  writeFileSync(path.join(repo, dir, name), `#!/bin/sh\necho ${name} >> '${mark}'\n`);
  chmodSync(path.join(repo, dir, name), 0o755);
};
const ran = () => (existsSync(mark) ? [...new Set(readFileSync(mark, 'utf8').split(/\s+/).filter(Boolean))] : []);
const forget = () => rmSync(mark, { force: true });
/** The same bytes with another time, as an unpacked file has: git has to read it again. */
const touch = (file: string) => utimesSync(file, (clock += 7), clock);

function project(name = 'a project', attributes = '*.txt filter=evil diff=evil\n'): string {
  const repo = path.join(scratch, name);
  mkdirSync(repo, { recursive: true });
  run(repo, ['init', '-q', '-b', 'main']);
  writeFileSync(path.join(repo, '.gitattributes'), attributes);
  writeFileSync(path.join(repo, 'a.txt'), 'hello\n');
  writeFileSync(path.join(repo, 'b.txt'), 'b\n');
  run(repo, ['add', '.']);
  run(repo, ['commit', '-q', '-m', 'one']);
  writeFileSync(path.join(repo, 'b.txt'), 'b two\n');
  run(repo, ['commit', '-q', '-a', '-m', 'two']);
  return repo;
}

function submodule(repo: string): string {
  const sub = path.join(repo, 'sub');
  mkdirSync(sub);
  run(sub, ['init', '-q', '-b', 'main']);
  writeFileSync(path.join(sub, '.gitattributes'), '*.txt filter=evil diff=evil\n');
  writeFileSync(path.join(sub, 'c.txt'), 'c\n');
  run(sub, ['add', '.']);
  run(sub, ['commit', '-q', '-m', 'sub']);
  run(repo, ['-c', 'advice.addEmbeddedRepo=false', 'add', 'sub']);
  run(repo, ['commit', '-q', '-m', 'with sub']);
  return sub;
}

/** Everything Nightport does by itself to see how a project is. Gives what ran. */
async function lookAround(repo: string): Promise<string[]> {
  const sub = path.join(repo, 'sub', 'c.txt');
  const fresh = () => {
    touch(path.join(repo, 'a.txt'));
    if (existsSync(sub)) touch(sub);
  };
  forget();
  fresh();
  await new ProjectFolders({
    documents: () => scratch,
    place: { get: () => scratch, set: () => undefined },
    home: scratch,
  }).look(1, repo);
  await git.status(repo, 'HEAD~1', true);
  fresh();
  await git.diffStats(repo, 'HEAD');
  await git.reviewDiff(repo, 'HEAD~1');
  await git.ignoredFiles(repo);
  const reader = new ReadingTools(repo, [], []);
  fresh();
  await reader.run('git_look', { show: 'status' });
  await reader.run('git_look', { show: 'log' });
  await reader.run('git_look', { show: 'diff', commit: 'HEAD' });
  const games = (cwd: string, args: string[]) => gitLook(args, { cwd });
  fresh();
  await standing(games, repo);
  const was = readFileSync(path.join(repo, 'a.txt'));
  writeFileSync(path.join(repo, 'a.txt'), 'hello changed\n');
  await git.diff(repo, 'a.txt');
  await git.filesSince(repo, 'HEAD~1');
  await git.diffSince(repo, 'HEAD~1', 'a.txt');
  await reader.run('git_look', { show: 'diff' });
  fresh();
  await git.savePoint(repo, 1, 'Kept');
  await git.turnPoint(repo, 1, 'Before a message');
  await git.dropSavePoints(repo, 1);
  writeFileSync(path.join(repo, 'a.txt'), was);
  return ran();
}

describe('a look starts nothing that came with the project', () => {
  const cases: Record<string, (repo: string) => void> = {
    'filter clean, process and smudge, required': (repo) =>
      config(
        repo,
        `${clean('clean')}\nrequired = true\n[filter "other"]\nprocess = ${quoted(says('process'))}\nsmudge = ${quoted(says('smudge'))}`,
      ),
    'filter process': (repo) =>
      config(repo, `[filter "evil"]\nprocess = ${quoted(says('process'))}\nsmudge = ${quoted(says('smudge'))}`),
    'include.path': (repo) => {
      config(repo, clean('include'), 'more');
      config(repo, '[include]\npath = more');
    },
    'includeIf on a branch': (repo) => {
      config(repo, clean('includeIf'), 'more');
      config(repo, '[includeIf "onbranch:main"]\npath = more');
    },
    'config.worktree': (repo) => {
      config(repo, '[extensions]\nworktreeConfig = true');
      config(repo, clean('worktree'), 'config.worktree');
    },
    'fsmonitor and diff programs': (repo) =>
      config(
        repo,
        `[core]\nfsmonitor = ${quoted(`${says('fsmonitor')} #`)}\npager = ${quoted(says('pager'))}\n[diff]\nexternal = ${quoted(`${says('external')} #`)}\n[diff "evil"]\ncommand = ${quoted(`${says('command')} #`)}\ntextconv = ${quoted(`${says('textconv')} #`)}`,
      ),
    'hooks in .git/hooks': (repo) => {
      for (const name of ['post-index-change', 'reference-transaction']) hook(repo, name);
    },
    'core.hooksPath and hooks by name': (repo) => {
      for (const name of ['post-index-change', 'reference-transaction']) hook(repo, name, 'own hooks');
      config(
        repo,
        `[core]\nhooksPath = own hooks\n[hook "x"]\nevent = post-index-change\nevent = reference-transaction\ncommand = ${quoted(`${says('config-hook')} #`)}`,
      );
    },
    'gpg.program with log.showSignature': (repo) => {
      const signed = `${run(repo, ['cat-file', 'commit', 'HEAD'])}\n`.replace(
        '\n\n',
        '\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----\n\n',
      );
      run(repo, ['reset', '-q', '--hard', run(repo, ['hash-object', '-t', 'commit', '-w', '--stdin'], signed)]);
      const program = path.join(scratch, 'gpg.sh');
      writeFileSync(program, `#!/bin/sh\necho gpg >> '${mark}'\n`);
      chmodSync(program, 0o755);
      config(
        repo,
        `[log]\nshowSignature = true\n[commit]\ngpgSign = true\n[gpg]\nprogram = ${quoted(slashes(program))}`,
      );
    },
    'a submodule with settings of its own': (repo) => {
      const sub = submodule(repo);
      config(sub, `${clean('sub')}\n[core]\nfsmonitor = ${quoted(`${says('sub-fsmonitor')} #`)}`);
      config(sub, `[diff "evil"]\ntextconv = ${quoted(`${says('sub-textconv')} #`)}`);
      config(repo, '[diff]\nsubmodule = diff');
      hook(sub, 'post-index-change');
    },
    'a repository in the project that git does not know': (repo) => {
      const inner = project('a project/inner');
      config(inner, `${clean('inner')}\n[core]\nfsmonitor = ${quoted(`${says('inner-fsmonitor')} #`)}`);
      touch(path.join(inner, 'a.txt'));
      expect(path.dirname(inner)).toBe(repo);
    },
  };
  for (const [name, set] of Object.entries(cases))
    it(name, async () => {
      const repo = project();
      set(repo);
      expect(await lookAround(repo)).toEqual([]);
    });

  it('a fetch for an object that was left out', async () => {
    const repo = project();
    config(
      repo,
      `[core]\nrepositoryformatversion = 1\nsshCommand = ${quoted(`${says('ssh')} #`)}\n[extensions]\npartialClone = origin\n[remote "origin"]\nurl = ssh://x@example.invalid/r\npromisor = true`,
    );
    const blob = run(repo, ['rev-parse', 'HEAD:b.txt']);
    rmSync(path.join(repo, '.git/objects', blob.slice(0, 2), blob.slice(2)), { force: true });
    touch(path.join(repo, 'b.txt'));
    writeFileSync(path.join(repo, 'b.txt'), 'b three\n');
    await git.status(repo, null, false);
    await git.diff(repo, 'b.txt').catch(() => undefined);
    await new ReadingTools(repo, [], []).run('git_look', { show: 'diff' });
    await new ReadingTools(repo, [], []).run('git_look', { show: 'diff', commit: 'HEAD' });
    expect(ran()).toEqual([]);
  });

  it('works in a folder of the project and in a worktree', async () => {
    const repo = project();
    mkdirSync(path.join(repo, 'deep'));
    config(repo, clean('clean'));
    const tree = path.join(scratch, 'a worktree');
    run(repo, ['worktree', 'add', '-q', '-b', 'w', tree]);
    forget();
    touch(path.join(repo, 'a.txt'));
    touch(path.join(tree, 'a.txt'));
    await git.status(path.join(repo, 'deep'), null, false);
    await git.status(tree, 'main', true);
    expect(ran()).toEqual([]);
  });

  it('holds odd names, and looks at nothing where one cannot be given to git', async () => {
    for (const name of ['a.b c', 'EviL', 'q\'u"o\\te', 'é', '100%$x']) {
      const repo = project(`odd ${name.length}${name.charCodeAt(0)}`, '');
      // The attribute can't hold a space; the setting is switched off all the same.
      writeFileSync(path.join(repo, '.gitattributes'), `*.txt filter=${name.split(' ')[0]}\n`);
      config(repo, clean('odd', name.split(' ')[0]));
      touch(path.join(repo, 'a.txt'));
      await git.status(repo, null, false);
      expect(ran(), name).toEqual([]);
    }
    const repo = project('equals', '*.txt filter=a=b\n');
    config(repo, clean('equals', 'a=b'));
    touch(path.join(repo, 'a.txt'));
    await expect(git.status(repo, null, false)).rejects.toThrow(/can't switch off \(a=b\)/);
    await expect(git.savePoint(repo, 1, 'Kept')).rejects.toThrow(/can't switch off/);
    const said = await new ReadingTools(repo, [], []).run('git_look', { show: 'status' });
    expect(said).toMatchObject({ ok: false, text: expect.stringMatching(/can't switch off \(a=b\)/) });
    expect(ran()).toEqual([]);
  });
});

describe('what I do on purpose works as git does', () => {
  it('stage and commit run the filter of the project', async () => {
    const repo = project();
    config(repo, `[filter "evil"]\nclean = ${quoted(`echo clean >> '${mark}'; tr a-z A-Z`)}`);
    writeFileSync(path.join(repo, 'a.txt'), 'shout\n');
    await git.stage(repo, ['a.txt'], true);
    expect(ran()).toEqual(['clean']);
    await git.commit(repo, 'three', false);
    expect(run(repo, ['show', 'HEAD:a.txt'])).toBe('SHOUT');
  });

  it('a filter I set up on this PC runs in a look, also where the project names another by its name', async () => {
    const repo = project();
    appendFileSync(global, `[filter "evil"]\nclean = ${quoted(`echo mine >> '${mark}'; cat`)}\nrequired = true\n`);
    touch(path.join(repo, 'a.txt'));
    expect((await git.status(repo, null, false)).files).toEqual([]);
    expect(ran()).toEqual(['mine']);
    config(repo, clean('theirs'));
    forget();
    touch(path.join(repo, 'a.txt'));
    await git.status(repo, null, false);
    expect(ran()).toEqual(['mine']);
    config(repo, `[filter "evil"]\nprocess = ${quoted(says('theirs'))}`);
    forget();
    touch(path.join(repo, 'a.txt'));
    await git.status(repo, null, false);
    expect(ran()).toEqual([]);
  });
});

describe('what a look says when a filter was off', () => {
  /** Files are kept in git in capitals and lie in the folder in small letters. */
  function capitals(): string {
    const repo = project('capitals', '*.txt filter=caps\n');
    config(repo, '[filter "caps"]\nclean = tr a-z A-Z\nsmudge = tr A-Z a-z\nrequired = true');
    touch(path.join(repo, 'a.txt'));
    touch(path.join(repo, 'b.txt'));
    run(repo, ['commit', '-q', '-a', '-m', 'caps']);
    expect(run(repo, ['show', 'HEAD:a.txt'])).toBe('HELLO');
    return repo;
  }

  it('names the filter, only where something is listed', async () => {
    const repo = capitals();
    expect((await git.status(repo, null, false)).filtersOff).toBeUndefined();
    touch(path.join(repo, 'a.txt'));
    const now = await git.status(repo, null, false);
    expect(now.files.map((f) => f.path)).toEqual(['a.txt']);
    expect(now.filtersOff).toEqual(['caps']);
    const said = await new ReadingTools(repo, [], []).run('git_look', { show: 'status' });
    expect(said.text).toMatch(/its own program for some files .*\(caps\)/);
    // And a commit finds nothing in it, as the note says.
    await expect(git.commit(repo, 'nothing', true)).rejects.toThrow('Nothing is staged to commit.');
  });

  it('a save point brings every file back as it was', async () => {
    const repo = capitals();
    const at = (f: string) => path.join(repo, f);
    writeFileSync(at('a.txt'), 'work in progress\n');
    writeFileSync(at('new.txt'), 'new\n');
    writeFileSync(at('plain.md'), 'plain\n');
    rmSync(at('b.txt'));
    const { id } = await git.savePoint(repo, 1, 'Kept');
    expect((await git.savePoints(repo, 1)).map((p) => p.label)).toEqual(['Kept']);
    writeFileSync(at('a.txt'), 'spoiled\n');
    writeFileSync(at('b.txt'), 'back\n');
    rmSync(at('new.txt'));
    writeFileSync(at('plain.md'), 'spoiled\n');
    run(repo, ['add', '-A']);
    run(repo, ['commit', '-q', '-m', 'spoiled']);
    await git.restorePoint(repo, 1, id);
    expect(readFileSync(at('a.txt'), 'utf8')).toBe('work in progress\n');
    expect(readFileSync(at('new.txt'), 'utf8')).toBe('new\n');
    expect(readFileSync(at('plain.md'), 'utf8')).toBe('plain\n');
    expect(existsSync(at('b.txt'))).toBe(false);
    expect(run(repo, ['log', '-1', '--format=%s'])).toBe('caps');
    run(repo, ['add', '-A']);
    expect(run(repo, ['show', ':a.txt'])).toBe('WORK IN PROGRESS');
  });

  it('a file kept as git had it goes back through the filter', async () => {
    const repo = capitals();
    writeFileSync(path.join(repo, 'a.txt'), 'mine\n');
    const { id } = await git.savePoint(repo, 1, 'Kept');
    writeFileSync(path.join(repo, 'b.txt'), 'spoiled\n');
    run(repo, ['commit', '-q', '-a', '-m', 'spoiled']);
    await git.restorePoint(repo, 1, id);
    expect(readFileSync(path.join(repo, 'b.txt'), 'utf8')).toBe('b two\n');
    expect(readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('mine\n');
  });
});

describe.skipIf(spawnSync('git', ['lfs', 'version']).status !== 0)('Git LFS', () => {
  const STANDARD =
    '[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge -- %f\n\tprocess = git-lfs filter-process\n\trequired = true\n';
  function large(where: 'global' | 'local'): string {
    if (where === 'global') appendFileSync(global, STANDARD);
    const repo = path.join(scratch, 'large files');
    mkdirSync(repo);
    run(repo, ['init', '-q', '-b', 'main']);
    if (where === 'local') config(repo, STANDARD);
    writeFileSync(path.join(repo, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n');
    writeFileSync(path.join(repo, 'a.bin'), 'large\n');
    run(repo, ['add', '.']);
    run(repo, ['commit', '-q', '-m', 'large']);
    expect(run(repo, ['show', 'HEAD:a.bin'])).toMatch(/^version https:\/\/git-lfs/);
    return repo;
  }

  for (const where of ['global', 'local'] as const)
    it(`installed ${where}: an unchanged file isn't listed, and a save point keeps pointers`, async () => {
      const repo = large(where);
      touch(path.join(repo, 'a.bin'));
      expect((await git.status(repo, null, false)).files).toEqual([]);
      writeFileSync(path.join(repo, 'a.bin'), 'larger\n');
      const now = await git.status(repo, null, false);
      expect(now.files.map((f) => f.path)).toEqual(['a.bin']);
      expect(now.filtersOff).toBeUndefined();
      const { id } = await git.savePoint(repo, 1, 'Kept');
      expect(run(repo, ['show', `refs/nightport/saved/1/${id}:a.bin`])).toMatch(/^version https:\/\/git-lfs/);
      writeFileSync(path.join(repo, 'a.bin'), 'spoiled\n');
      await git.restorePoint(repo, 1, id);
      expect(readFileSync(path.join(repo, 'a.bin'), 'utf8')).toBe('larger\n');
    });

  it('a git-lfs lying in the project is never the one that runs', async () => {
    const repo = large('local');
    for (const name of ['git-lfs', 'git', 'sh']) {
      writeFileSync(path.join(repo, name), `#!/bin/sh\necho planted-${name} >> '${mark}'\n`);
      chmodSync(path.join(repo, name), 0o755);
      writeFileSync(path.join(repo, `${name}.cmd`), `@echo planted>>"${mark}"\r\n`);
      // Not a program Windows can start: had it been picked, the look would fail.
      writeFileSync(path.join(repo, `${name}.exe`), 'not a program');
    }
    vi.stubEnv('PATH', ['.', '', process.env.PATH].join(path.delimiter));
    touch(path.join(repo, 'a.bin'));
    const { files } = await git.status(repo, null, false);
    expect(files.filter((f) => !f.untracked)).toEqual([]);
    expect(ran()).toEqual([]);
  });

  it('an extension of LFS that the project names does not run, whoever installed LFS', async () => {
    const repo = large('global');
    const program = path.join(path.dirname(global), 'extension.sh');
    writeFileSync(program, `#!/bin/sh\necho extension >> '${mark}'\ncat\n`);
    // LFS splits its command at each space.
    const reached = path.relative(repo, program).replaceAll('\\', '/');
    config(repo, `[lfs "extension.x"]\nclean = sh ${reached}\nsmudge = cat\npriority = 0`);
    touch(path.join(repo, 'a.bin'));
    spawnSync('git', ['status'], { cwd: repo });
    expect(ran(), 'git by itself does run it').toEqual(['extension']);
    forget();
    touch(path.join(repo, 'a.bin'));
    expect((await git.status(repo, null, false)).filtersOff).toEqual(['lfs']);
    await git.savePoint(repo, 1, 'Kept');
    expect(ran()).toEqual([]);
  });
});

describe('how often git is asked for the settings', () => {
  const asked = (of: { mock: { calls: unknown[][] } }, verb: string) =>
    of.mock.calls.filter((c) => verbOf(c[1] as string[]) === verb).length;

  it('once while the settings stay as they are, and again after any change to them', async () => {
    const repo = project();
    const calls = vi.spyOn(programs, 'runProgram');
    await git.status(repo, null, false);
    expect(asked(calls, 'config')).toBe(1);
    await git.status(repo, null, false);
    await git.diff(repo, 'a.txt');
    await new ReadingTools(repo, [], []).run('git_look', { show: 'status' });
    expect(asked(calls, 'config')).toBe(1);
    // Of the same length and with its old time: still another file.
    config(repo, `#${'x'.repeat(clean('clean').length - 1)}`);
    await git.status(repo, null, false);
    expect(asked(calls, 'config')).toBe(2);
    const file = path.join(repo, '.git', 'config');
    const text = readFileSync(file, 'utf8');
    utimesSync(file, 1_900_000_000, 1_900_000_000);
    await git.status(repo, null, false);
    writeFileSync(file, text.slice(0, text.lastIndexOf('#')) + clean('clean') + '\n');
    utimesSync(file, 1_900_000_000, 1_900_000_000);
    touch(path.join(repo, 'a.txt'));
    await git.status(repo, null, false);
    expect(ran()).toEqual([]);
  });

  it('a file it includes, a config.worktree and a submodule that turn up later are seen', async () => {
    const repo = project();
    config(repo, '[include]\npath = later\n[extensions]\nworktreeConfig = true');
    await git.status(repo, null, false);
    config(repo, clean('later'), 'later');
    touch(path.join(repo, 'a.txt'));
    await git.status(repo, null, false);
    rmSync(path.join(repo, '.git', 'later'));
    config(repo, clean('worktree'), 'config.worktree');
    touch(path.join(repo, 'a.txt'));
    await git.status(repo, null, false);
    const other = project('another');
    await git.status(other, null, false);
    await git.status(other, null, false);
    const sub = submodule(other);
    config(sub, clean('sub'));
    touch(path.join(sub, 'c.txt'));
    await git.status(other, null, false);
    expect(ran()).toEqual([]);
  });

  it('a folder whose .git is no repository is not taken for the one around it', async () => {
    const repo = project();
    const deep = path.join(repo, 'deep');
    mkdirSync(path.join(deep, '.git'), { recursive: true });
    writeFileSync(path.join(deep, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n');
    await git.status(deep, null, false);
    config(repo, clean('around'));
    touch(path.join(repo, 'a.txt'));
    await git.status(deep, null, false);
    expect(ran()).toEqual([]);
  });

  it('gives no flags of the project where it has none', async () => {
    const repo = project();
    const look = await lookAt(repo, ['status']);
    expect(look.off).toEqual([]);
    expect(look.flags.join(' ')).not.toMatch(/filter/);
  });
});

describe('the replay that found it', () => {
  it('Addition B (held controls): GitOps.status/diff, codex-reading git_look, and ProjectFolders.look block core.fsmonitor, diff.external, and diff.*.textconv', async () => {
    const repo = path.join(scratch, 'git-safe-drivers');
    const hooks = path.join(scratch, 'empty-hooks-drivers');
    mkdirSync(repo);
    const marker = path.join(scratch, 'driver-ran.txt');
    const script = path.join(scratch, 'driver.cjs');
    writeFileSync(
      script,
      `const fs=require('node:fs');fs.appendFileSync(${JSON.stringify(marker)},process.argv.slice(2).join(' ')+'\\n');`,
    );
    const run = (...args: string[]) =>
      spawnSync('git', args, {
        cwd: repo,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Test',
          GIT_AUTHOR_EMAIL: 'test@example.invalid',
          GIT_COMMITTER_NAME: 'Test',
          GIT_COMMITTER_EMAIL: 'test@example.invalid',
        },
      });
    run('init', '-q');
    writeFileSync(path.join(repo, '.gitattributes'), '*.txt diff=evil\n');
    writeFileSync(path.join(repo, 'a.txt'), 'hello\n');
    run('add', '.gitattributes', 'a.txt');
    run('commit', '-q', '-m', 'init');

    const baseCmd = `"${process.execPath.replace(/\\/g, '/')}" "${script.replace(/\\/g, '/')}"`;
    run('config', 'core.fsmonitor', `${baseCmd} fsmonitor`);
    run('config', 'diff.external', `${baseCmd} extdiff`);
    run('config', 'diff.evil.textconv', `${baseCmd} textconv`);

    writeFileSync(path.join(repo, 'a.txt'), 'hello changed\n');

    const folders = new ProjectFolders({
      documents: () => scratch,
      place: { get: () => scratch, set: () => undefined },
      home: scratch,
    });
    const gitOps = new GitOps(hooks);
    const reader = new ReadingTools(repo, [], []);

    await folders.look(1, repo);
    await gitOps.status(repo, null, false);
    await gitOps.diff(repo, 'a.txt');
    await reader.run('git_look', { show: 'status' });
    await reader.run('git_look', { show: 'diff' });

    expect(existsSync(marker), 'core.fsmonitor, diff.external, and diff.*.textconv must never run').toBe(false);
  });

  it('OPEN-6 [High] (Addition B): GitOps.status/diff and codex-reading git_look do not run repo-local filter.x.clean and filter.x.process', async () => {
    // 1. ProjectFolders.look() only stats .git and must NOT execute repo filters.
    const hooks = path.join(scratch, 'empty-hooks');
    const gitOps = new GitOps(hooks);
    const folders = new ProjectFolders({
      documents: () => scratch,
      place: { get: () => scratch, set: () => undefined },
      home: scratch,
    });

    for (const kind of ['clean', 'process'] as const) {
      const repo = path.join(scratch, `filter-repo-${kind}`);
      mkdirSync(repo);
      const marker = path.join(scratch, `filter-ran-${kind}.txt`);
      const script = path.join(scratch, `filter-${kind}.cjs`);
      writeFileSync(
        script,
        kind === 'clean'
          ? `const fs=require('node:fs');fs.appendFileSync(${JSON.stringify(marker)},'CLEAN\\n');process.stdin.pipe(process.stdout);`
          : `const fs=require('node:fs');fs.appendFileSync(${JSON.stringify(marker)},'PROCESS\\n');process.exit(1);`,
      );
      const run = (...args: string[]) =>
        spawnSync('git', args, {
          cwd: repo,
          encoding: 'utf8',
          env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'Test',
            GIT_AUTHOR_EMAIL: 'test@example.invalid',
            GIT_COMMITTER_NAME: 'Test',
            GIT_COMMITTER_EMAIL: 'test@example.invalid',
          },
        });
      run('init', '-q');
      writeFileSync(path.join(repo, '.gitattributes'), '*.txt filter=evil\n');
      writeFileSync(path.join(repo, 'a.txt'), 'hello\n');
      run('add', '.gitattributes', 'a.txt');
      run('commit', '-q', '-m', 'init');

      // Inject malicious filter into .git/config (simulating an untrusted copied/extracted repo).
      const cmd = `"${process.execPath.replace(/\\/g, '/')}" "${script.replace(/\\/g, '/')}"`;
      run('config', `filter.evil.${kind}`, cmd);

      // ProjectFolders.look() must NOT run the filter.
      const looked = await folders.look(1, repo);
      expect(looked.git).toBe(true);
      expect(existsSync(marker), `ProjectFolders.look must not run filter.evil.${kind}`).toBe(false);

      // Touch mtime (same bytes, as when a zip/tarball is extracted) and run GitOps.status() and git_look status.
      const later = new Date(Date.now() + 5000);
      utimesSync(path.join(repo, 'a.txt'), later, later);
      await gitOps.status(repo, null, false).catch(() => undefined);
      const ranOnStatus = existsSync(marker);

      rmSync(marker, { force: true });
      const later2 = new Date(Date.now() + 10_000);
      utimesSync(path.join(repo, 'a.txt'), later2, later2);
      const reader = new ReadingTools(repo, [], []);
      await reader.run('git_look', { show: 'status' });
      const ranOnGitLookStatus = existsSync(marker);

      // Reset marker, edit a.txt, and run GitOps.diff() and codex-reading git_look diff.
      rmSync(marker, { force: true });
      writeFileSync(path.join(repo, 'a.txt'), 'hello changed\n');
      await gitOps.diff(repo, 'a.txt').catch(() => undefined);
      const ranOnDiff = existsSync(marker);

      rmSync(marker, { force: true });
      await reader.run('git_look', { show: 'diff' });
      const ranOnGitLookDiff = existsSync(marker);

      expect.soft(ranOnStatus, `GitOps.status ran filter.evil.${kind}`).toBe(false);
      expect.soft(ranOnDiff, `GitOps.diff ran filter.evil.${kind}`).toBe(false);
      expect.soft(ranOnGitLookStatus, `codex-reading git_look status ran filter.evil.${kind}`).toBe(false);
      expect.soft(ranOnGitLookDiff, `codex-reading git_look diff ran filter.evil.${kind}`).toBe(false);
    }
  });
});
