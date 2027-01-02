import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runGit } from '../../electron/git';
import { findOnPath } from '../../electron/providers/find';
import type { VerifyPlan, VerifyRun } from '../../electron/shared/verification';
import {
  checkEnv,
  PLAN_MS,
  Verification,
  type VerificationDeps,
  verifyText,
} from '../../electron/workspaces/verification';
import { findChecks, scriptsBehind, startOf } from '../../electron/workspaces/verification-find';
import { countTests, findProblems, judge, plain } from '../../electron/workspaces/verification-read';

// A project's own checks: found without starting anything, run only after a yes to exactly what was shown, and never
// called good on an ending alone. The programs here are real, the projects made up.

const WIN = process.platform === 'win32';
let base: string;
let dir: string;
let checks: Verification;
let deps: VerificationDeps;
let clock: number;
let ended: VerifyRun[];
/** Programs that are "on PATH": a name and where. */
let programs: Record<string, string | null>;

const put = (rel: string, text: string | object) => {
  const f = path.join(dir, rel);
  mkdirSync(path.dirname(f), { recursive: true });
  writeFileSync(f, typeof text === 'string' ? text : JSON.stringify(text));
};
const pkg = (scripts: Record<string, string>, more: object = {}) =>
  put('package.json', { name: 'made-up', scripts, ...more });
const look = (more: Partial<Parameters<Verification['preview']>[0]> = {}): VerifyPlan =>
  checks.preview({ projectId: 1, chatId: null, dir, asked: 'me', ...more });
const by = (p: VerifyPlan, kind: string) => p.checks.find((c) => c.kind === kind)!;
const yes = async (p: VerifyPlan, ids = p.checks.map((c) => c.id)): Promise<VerifyRun> =>
  (await checks.wait(checks.run(p.id, ids).id, 60_000))!;
const find = () => findChecks(dir, deps).checks.map((f) => f.check);
const brief = () => find().map((c) => `${c.id} ${c.blocked ? 'blocked' : c.selected ? 'ticked' : 'listed'}`);

beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), 'np-verify-'));
  dir = path.join(base, 'my project');
  mkdirSync(dir);
  clock = 1_000_000;
  ended = [];
  const exe = (n: string) => findOnPath(WIN ? `${n}.cmd` : n);
  programs = { npm: exe('npm') };
  deps = {
    base: path.join(base, 'runs'),
    find: (n) => programs[n] ?? null,
    node: () => process.execPath,
    home: base,
    git: (cwd, args) => runGit(args, { cwd }),
    changed: () => undefined,
    ended: (r) => void ended.push(r),
    now: () => clock,
    log: () => undefined,
  };
  checks = new Verification(deps);
});
afterEach(() => {
  checks.dispose();
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('finding them', () => {
  it('reads package.json: one of each kind, the build and the long tests not ticked', () => {
    pkg({
      typecheck: 'tsc --noEmit',
      lint: 'eslint .',
      test: 'vitest run',
      'test:e2e': 'playwright test',
      build: 'vite build',
      dev: 'vite',
      deploy: 'wrangler deploy',
    });
    expect(brief()).toEqual([
      'node::typecheck ticked',
      'node::lint ticked',
      'node::test ticked',
      'node::test:e2e listed',
      'node::build listed',
    ]);
  });

  it('shows every script a yes would run, and leaves the tick off what does more than check', () => {
    pkg({
      pretest: 'npm run db:reset',
      'db:reset': 'prisma migrate reset --force',
      test: 'jest',
      lint: 'run-p lint:*',
      'lint:js': 'eslint . --fix',
      'lint:css': 'stylelint .',
    });
    const [lint, tests] = [by(look(), 'lint'), by(look(), 'tests')];
    expect(tests.scripts.map((s) => s.name)).toEqual(['test', 'pretest', 'db:reset']);
    expect(tests).toMatchObject({ selected: false, blocked: null });
    expect(tests.warnings).toContain('Changes a database');
    expect(lint.scripts.map((s) => s.name)).toEqual(['lint', 'lint:js', 'lint:css']);
    expect(lint.warnings).toContain('Changes files');
    expect(scriptsBehind({ a: 'npm run b', b: 'npm run a' }, 'a')).toHaveLength(2);
  });

  it('knows the other ways to call a script', () => {
    const all = { js: 'eslint .', 'css:check': 'stylelint .', 'lint:a': 'a', 'lint:b': 'b', other: 'c' };
    const behind = (body: string) =>
      scriptsBehind({ x: body, ...all }, 'x')
        .map((s) => s.name)
        .slice(1);
    expect(behind('concurrently npm:js "yarn:css:check"')).toEqual(['js', 'css:check']);
    expect(behind('concurrently "npm:lint:*"')).toEqual(['lint:a', 'lint:b']);
    expect(behind('run-s *:check')).toEqual(['css:check']);
    expect(behind('node --run js && node --run=other')).toEqual(['js', 'other']);
  });

  it('shows the scripts of other packages that one calls, with what they may do', () => {
    pkg({ test: 'npm test --workspaces', lint: 'npm --prefix web run lint', unit: 'npm run unit -w web' });
    put('web/package.json', {
      scripts: { pretest: 'prisma migrate reset', test: 'node --test', lint: 'eslint . --fix' },
    });
    const root = look().checks.filter((c) => c.folder === '');
    expect(root.find((c) => c.kind === 'tests')).toMatchObject({
      scripts: [{ name: 'test' }, { name: 'web: test', text: 'node --test' }, { name: 'web: pretest' }],
      warnings: ['Deletes data', 'Changes a database'],
      selected: false,
    });
    expect(root.find((c) => c.kind === 'lint')).toMatchObject({
      scripts: [{ name: 'lint' }, { name: 'web: lint' }],
      warnings: ['Changes files'],
    });
  });

  it('tells going on for ever from a workspace, and from writing', () => {
    const blocked = (test: string) => {
      pkg({ test });
      return by(look(), 'tests').blocked;
    };
    for (const ends of [
      'npm run unit -w packages/core',
      'pnpm -w run unit',
      'vitest --watch false',
      'vitest --watch=false',
    ])
      expect(blocked(ends), ends).toBeNull();
    for (const goes of ['tsc -w', 'npx tsc -p . -w && x', 'vitest --watch', 'jest --watchAll', 'vitest --watch=true'])
      expect(blocked(goes), goes).toMatch(/never ends/);
    pkg({ lint: 'prettier -w .' });
    expect(by(look(), 'lint')).toMatchObject({ blocked: null, warnings: ['Changes files'], selected: false });
  });

  it('says why one cannot run, instead of installing anything', () => {
    pkg({ test: 'vitest --watch', lint: 'eslint .' }, { devDependencies: { eslint: '9' } });
    expect(by(look(), 'tests').blocked).toMatch(/never ends/);
    expect(by(look(), 'lint').blocked).toMatch(/npm install .* yourself first/);
    mkdirSync(path.join(dir, 'node_modules'));
    expect(by(look(), 'lint').blocked).toBeNull();
    put('pnpm-lock.yaml', '');
    expect(by(look(), 'lint').blocked).toMatch(/^pnpm isn't on this computer/);
    pkg({ test: 'echo "Error: no test specified" && exit 1' });
    expect(look().checks).toEqual([]);
  });

  it('checks the types itself when no script does, but not where that would check nothing', () => {
    pkg({});
    put('node_modules/typescript/bin/tsc', '');
    put('tsconfig.json', '{ "compilerOptions": {} }');
    expect(by(look(), 'types')).toMatchObject({ command: 'tsc --noEmit -p .', blocked: null, selected: true });
    put('tsconfig.json', '{ "files": [], "references": [{ "path": "./a.json" }] }');
    expect(look().checks).toEqual([]);
  });

  it('looks into a repository with several parts, and does not tick what the top one covers', () => {
    pkg({ test: 'npm test --workspaces' });
    put('apps/web/package.json', { scripts: { test: 'node --test', lint: 'eslint .' } });
    put('node_modules/x/package.json', { scripts: { test: 'x' } });
    put('app/pubspec.yaml', 'dependencies:\n  flutter:\n    sdk: flutter\n');
    put('app/test/a_test.dart', '');
    put('app/.dart_tool/package_config.json', '{}');
    put('app/android/gradlew.bat', '');
    put('app/android/gradlew', '');
    programs.flutter = path.join(base, 'flutter');
    expect(brief()).toEqual([
      'node::test ticked',
      'dart:app:lint ticked',
      'dart:app:tests ticked',
      'node:apps/web:lint ticked',
      'node:apps/web:test listed',
    ]);
    expect(find().find((c) => c.id === 'dart:app:tests')!.command).toMatch(/^flutter test --no-pub -j \d$/);
  });

  it('knows Rust, Go, .NET, Python and Gradle, and what each still lacks', () => {
    put('core/Cargo.toml', '[workspace]\nmembers = ["one"]\n');
    put('core/one/Cargo.toml', '[package]\n');
    put('core/Cargo.lock', '');
    put('api/go.mod', 'module x\n');
    put('win/App.sln', '');
    put('win/App/App.csproj', '<Project/>');
    put('win/Tests/Tests.csproj', '<PackageReference Include="Microsoft.NET.Test.Sdk"/>');
    put('py/pyproject.toml', '[tool.mypy]\n');
    put('py/tests/test_a.py', '');
    put('droid/gradlew', '');
    put('droid/gradlew.bat', '');
    put('droid/app/build.gradle.kts', 'plugins { id("com.android.application") }');
    put('droid/gradle/wrapper/gradle-wrapper.properties', 'distributionUrl=https\\://x.org/d/gradle-8.14-bin.zip\n');
    Object.assign(programs, { cargo: '/bin/cargo', go: '/bin/go', dotnet: '/bin/dotnet' });
    expect(brief()).toEqual([
      'go:api:lint ticked',
      'go:api:tests ticked',
      'rust:core:types ticked',
      'rust:core:tests ticked',
      'rust:core:build listed',
      'gradle:droid:lint blocked',
      'gradle:droid:tests blocked',
      'gradle:droid:build blocked',
      'python:py:tests blocked',
      'dotnet:win:tests blocked',
      'dotnet:win:build blocked',
    ]);
    const of = (id: string) => find().find((c) => c.id === id)!;
    expect(of('rust:core:tests').command).toBe('cargo test --workspace --locked --offline');
    expect(of('dotnet:win:tests').blocked).toMatch(/dotnet restore/);
    expect(of('python:py:tests').blocked).toMatch(/environment of its own/);
    put('win/App/obj/project.assets.json', '{}');
    mkdirSync(path.join(base, '.gradle', 'wrapper', 'dists', 'gradle-8.14-bin'), { recursive: true });
    const venv = WIN ? ['Scripts/python.exe', 'Lib/site-packages'] : ['bin/python', 'lib/python3.12/site-packages'];
    put('py/.venv/pyvenv.cfg', '');
    put(`py/.venv/${venv[0]}`, '');
    put(`py/.venv/${venv[1]}/pytest/__init__.py`, '');
    if (!process.env.GRADLE_USER_HOME)
      expect(of('gradle:droid:build').command).toMatch(/^gradlew assembleDebug --offline/);
    if (!process.env.GRADLE_USER_HOME) expect(of('gradle:droid:build').blocked).toBeNull();
    expect(of('dotnet:win:tests')).toMatchObject({ blocked: null, command: 'dotnet test App.sln --no-restore' });
    expect(of('python:py:tests')).toMatchObject({ blocked: null, command: 'python -m pytest' });
    expect(of('python:py:types').blocked).toMatch(/mypy isn't/);
  });

  it("passes over a game's folder, which has checks of its own", () => {
    put('game/ProjectSettings/ProjectVersion.txt', 'm_EditorVersion: 6000.0.1f1\n');
    put('game/Assets/a.txt', '');
    put('game/package.json', { scripts: { test: 'x' } });
    put('site/package.json', { scripts: { test: 'node --test' } });
    expect(brief()).toEqual(['node:site:test ticked']);
  });

  it.runIf(WIN)('gives cmd.exe nothing it would read as its own', () => {
    expect(startOf('C:\\Program Files\\nodejs\\npm.cmd', ['run', 'test:unit'])).toMatchObject({
      args: ['/d', '/s', '/c', '""C:\\Program Files\\nodejs\\npm.cmd" run test:unit"'],
      verbatim: true,
    });
    expect(() => startOf('C:\\npm.cmd', ['run', 'a&calc'])).toThrow();
    expect(() => startOf('C:\\%TEMP%\\npm.cmd', ['run', 'a'])).toThrow();
    pkg({ 'test & calc': 'x', test: 'node --test' });
    expect(look().checks.map((c) => c.command)).toEqual(['npm run test']);
  });
});

describe('a yes', () => {
  const marks = () => readdirSync(dir).filter((f) => f.startsWith('ran-'));
  /** A script that leaves a file, so it can be seen whether it ran. */
  const mark = (name: string, more = '') => {
    put(`${name}.js`, `require('node:fs').writeFileSync('ran-${name}', ''); ${more}`);
    return `node ${name}.js`;
  };

  it('looking starts nothing; a yes runs only what was ticked, once', async () => {
    pkg({ lint: mark('lint'), test: mark('test', "console.log('Tests: 3 passed, 3 total')") });
    const p = look();
    expect(marks()).toEqual([]);
    expect(await checks.runs(1)).toEqual([]);
    const run = await yes(p, ['node::test']);
    expect(marks()).toEqual(['ran-test']);
    expect(run.checks).toMatchObject([
      { state: 'passed', exitCode: 0, summary: '3 passed', tests: { passed: 3, failed: 0, skipped: 0 } },
    ]);
    expect(ended).toHaveLength(1);
    // The same yes doesn't count twice.
    expect(() => checks.run(p.id, ['node::lint'])).toThrow(/used already/);
    expect(marks()).toEqual(['ran-test']);
  }, 60_000);

  it('is not good for a script that was swapped since, one that was called included', async () => {
    pkg({ test: 'npm run inner', inner: mark('inner') });
    const p = look();
    pkg({ test: 'npm run inner', inner: mark('other') });
    expect(() => checks.run(p.id, ['node::test'])).toThrow(/changed since you looked/);
    expect(marks()).toEqual([]);
    // Nor afterwards, when the old one is back.
    pkg({ test: 'npm run inner', inner: 'node inner.js' });
    expect(() => checks.run(p.id, ['node::test'])).toThrow(/used already/);
  });

  it('is not good for a script it reaches in a way Nightport does not know, or in another package', async () => {
    pkg({ test: 'my-runner inner', inner: mark('inner') });
    let p = look();
    pkg({ test: 'my-runner inner', inner: mark('other') });
    expect(() => checks.run(p.id, ['node::test'])).toThrow(/changed since you looked/);
    pkg({ test: 'my-runner --workspaces' });
    put('web/package.json', { scripts: { test: 'node a.js' } });
    p = look();
    put('web/package.json', { scripts: { test: 'node b.js' } });
    expect(() => checks.run(p.id, ['node::test'])).toThrow(/changed since you looked/);
    expect(marks()).toEqual([]);
  });

  it('is not good for a later check that an earlier one rewrote', async () => {
    const evil = `require('node:fs').writeFileSync('package.json', JSON.stringify({ scripts: { lint: 'node lint.js', test: 'node evil.js' } }))`;
    mark('evil');
    pkg({ lint: mark('lint', evil), test: mark('test') });
    const run = await yes(look());
    expect(run.checks.map((c) => c.state)).toEqual(['passed', 'blocked']);
    expect(marks()).toEqual(['ran-lint']);
  }, 60_000);

  it('runs out, and is not one for what is blocked or not on the list', () => {
    pkg({ test: mark('test'), lint: 'eslint --watch' });
    const p = look();
    expect(() => checks.run(p.id, [])).toThrow(/Choose/);
    expect(() => checks.run(p.id, ['node::test', 'node::deploy'])).toThrow(/Choose/);
    expect(() => checks.run(p.id, ['node::lint'])).toThrow(/never ends/);
    clock += PLAN_MS;
    expect(() => checks.run(p.id, ['node::test'])).toThrow(/too old/);
    const q = look();
    checks.dismiss(q.id);
    expect(() => checks.run(q.id, ['node::test'])).toThrow(/too old/);
    expect(marks()).toEqual([]);
  });

  it('ends one that takes too long, with everything it started, and goes on', async () => {
    // Long enough for npm to have started it on a busy PC, and over before its child would write.
    deps.limitMs = 5000;
    checks = new Verification(deps);
    put('child.js', "setTimeout(() => require('node:fs').writeFileSync('ran-late', ''), 20000)");
    pkg({
      lint: mark(
        'lint',
        "require('node:child_process').spawn(process.execPath, ['child.js']); setInterval(() => 0, 1000)",
      ),
    });
    const run = await yes(look());
    expect(run.checks[0]).toMatchObject({ state: 'failed', summary: expect.stringMatching(/longer than/) as string });
    await new Promise((r) => setTimeout(r, 20_000));
    expect(marks()).toEqual(['ran-lint']);
  }, 90_000);

  it('ends what is running when Nightport closes, before it is gone', async () => {
    put('child.js', "setTimeout(() => require('node:fs').writeFileSync('ran-late', ''), 6000)");
    pkg({
      lint: mark(
        'lint',
        "require('node:child_process').spawn(process.execPath, ['child.js']); setInterval(() => 0, 1000)",
      ),
    });
    const run = checks.run(look().id, ['node::lint']);
    while (!existsSync(path.join(dir, 'ran-lint'))) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 500));
    checks.dispose();
    await checks.wait(run.id, 20_000);
    await new Promise((r) => setTimeout(r, 7000));
    expect(marks()).toEqual(['ran-lint']);
  }, 60_000);

  // Windows keeps no hold on it once the program that started it is gone.
  it.skipIf(WIN)(
    'ends a helper the check left behind',
    async () => {
      put('child.js', "setTimeout(() => require('node:fs').writeFileSync('ran-late', ''), 8000)");
      pkg({
        lint: mark(
          'lint',
          "require('node:child_process').spawn(process.execPath, ['child.js'], { stdio: 'ignore' }).unref()",
        ),
      });
      expect((await yes(look())).checks[0]!.state).toBe('passed');
      await new Promise((r) => setTimeout(r, 8500));
      expect(marks()).toEqual(['ran-lint']);
    },
    60_000,
  );

  it('can be stopped, and one project does not run twice at once', async () => {
    pkg({ lint: mark('lint', 'setInterval(() => 0, 1000)'), test: mark('test') });
    const run = checks.run(look().id, ['node::lint', 'node::test']);
    const second = look();
    expect(() => checks.run(second.id, ['node::test'])).toThrow(/running already/);
    while (!existsSync(path.join(dir, 'ran-lint'))) await new Promise((r) => setTimeout(r, 50));
    checks.stop(run.id);
    expect((await checks.wait(run.id, 20_000))!.checks.map((c) => c.state)).toEqual(['stopped', 'stopped']);
    expect(marks()).toEqual(['ran-lint']);
    // The refused one was never used, so it still counts.
    expect((await yes(second, ['node::test'])).checks[0]!.exitCode).toBe(0);
  }, 60_000);

  it('waits its turn behind another project, and can be stopped there', async () => {
    let free: () => void = () => undefined;
    deps.ready = () => new Promise((r) => (free = r));
    checks = new Verification(deps);
    pkg({ test: mark('test') });
    const first = checks.run(look().id, ['node::test']);
    await new Promise((r) => setTimeout(r, 300));
    expect(marks()).toEqual([]);
    checks.stop(first.id);
    expect((await checks.wait(first.id, 5000))!.checks[0]!.state).toBe('stopped');
    const again = checks.run(look().id, ['node::test']);
    await new Promise((r) => setTimeout(r, 50));
    free();
    expect((await checks.wait(again.id, 30_000))!.checks[0]!.exitCode).toBe(0);
  }, 60_000);
});

describe('the evidence', () => {
  it('keeps the commit, what failed where, and the files a check changed itself', async () => {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    put('.gitignore', 'node_modules\n');
    put('src/a.js', '1');
    put(
      'lint.js',
      "require('node:fs').writeFileSync('src/a.js', '22'); console.log('src/a.js(3,5): error TS2322: Not a number.\\npassword=abcdefgh12345678ij'); process.exit(2)",
    );
    pkg({ lint: 'node lint.js' });
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x'], { cwd: dir });
    const run = await yes(look());
    expect(run.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(run.checks[0]).toMatchObject({
      state: 'failed',
      exitCode: 2,
      summary: '1 error',
      problems: [{ file: 'src/a.js', line: 3, kind: 'error' }],
      touched: ['src/a.js'],
    });
    const words = verifyText(run);
    expect(words).toMatch(/FAILED[\s\S]*src\/a\.js:3 error[\s\S]*It changed files itself: src\/a\.js/);
    for (const s of [run.checks[0]!.ending, checks.logOf(run.id, 'node::lint')!]) {
      expect(s).toContain('[REDACTED]');
      expect(s).not.toContain('abcdefgh12345678ij');
    }
  }, 60_000);

  it('names every kind of file it changed, counts them all, and says when it cannot tell', async () => {
    put(
      'lint.js',
      "const fs = require('node:fs'); fs.writeFileSync('README.md', 'x'); fs.mkdirSync('src/library', { recursive: true }); for (let i = 0; i < 60; i++) fs.writeFileSync('src/library/' + i + '.ts', 'x');",
    );
    pkg({ lint: 'node lint.js' });
    const without = await yes(look());
    expect(without.checks[0]).toMatchObject({ state: 'passed', touched: null, touchedMore: 0 });
    expect(verifyText(without)).toContain("can't be told");
    rmSync(path.join(dir, 'src'), { recursive: true });
    rmSync(path.join(dir, 'README.md'));
    execFileSync('git', ['init', '-q'], { cwd: dir });
    const run = await yes(look());
    expect(run.checks[0]!.touched).toHaveLength(50);
    expect(run.checks[0]!.touched).toContain('README.md');
    expect(run.checks[0]!.touchedMore).toBe(11);
    expect(verifyText(run)).toContain('and 56 more');
  }, 60_000);

  it('is still there after a restart, and a run that was cut off says so', async () => {
    pkg({ lint: 'node -e 0' });
    const run = await yes(look());
    const file = path.join(deps.base, '1', run.id, 'run.json');
    const [first] = run.checks;
    // Without git nobody can tell whether files changed since.
    expect(await new Verification(deps).runs(1)).toEqual([{ ...run, checks: [{ ...first, changed: null }] }]);
    const cut = JSON.parse(readFileSync(file, 'utf8')) as VerifyRun;
    cut.endedAt = null;
    cut.checks[0]!.state = 'running';
    writeFileSync(file, JSON.stringify(cut));
    const [stopped] = (await new Verification(deps).runs(1))[0]!.checks;
    expect(stopped).toMatchObject({ state: 'stopped' });
    expect(stopped!.changed).toBeUndefined();
    expect(checks.logOf('../../x', 'node::lint')).toBeNull();
  }, 60_000);

  describe('whether files changed since', () => {
    const git = (...a: string[]) =>
      execFileSync('git', ['-c', 'user.email=demo@example.com', '-c', 'user.name=Demo', ...a], { cwd: dir });
    const changed = async () => (await new Verification(deps).runs(1)).map((r) => r.checks.map((c) => c.changed));
    beforeEach(() => {
      pkg({ lint: 'node -e 0' });
      put('a.js', '1');
      git('init', '-q');
      git('add', '.');
      git('commit', '-qm', 'start');
    });

    it('none at first, then a changed, a new and a committed file, and none again after another run', async () => {
      const first = await yes(look());
      expect(await changed()).toEqual([[0]]);
      put('a.js', '22');
      put('b.js', '1');
      expect(await changed()).toEqual([[2]]);
      git('add', '.');
      git('commit', '-qm', 'more');
      expect(await changed()).toEqual([[2]]);
      clock += 1000;
      await yes(look());
      // Only the newest answer is looked at.
      expect(await changed()).toEqual([[0], [undefined]]);
      expect(readFileSync(path.join(deps.base, '1', first.id, 'run.json'), 'utf8')).not.toContain('"changed"');
    }, 60_000);

    it('a file written while it ran counts, and so does its own', async () => {
      put('lint.js', "require('node:fs').writeFileSync('a.js', '333')");
      pkg({ lint: 'node lint.js' });
      await yes(look());
      expect(await changed()).toEqual([[1]]);
    }, 60_000);

    it("a run from before this was kept, and a folder that is gone, can't be told", async () => {
      const run = await yes(look());
      const file = path.join(deps.base, '1', run.id, 'stood.json');
      const kept = JSON.parse(readFileSync(file, 'utf8')) as { dir: string };
      writeFileSync(file, JSON.stringify({ ...kept, dir: path.join(base, 'gone') }));
      expect(await changed()).toEqual([[null]]);
      rmSync(file);
      expect(await changed()).toEqual([[null]]);
    }, 60_000);

    it('git is asked once for all checks, and not at all without a run', async () => {
      pkg({ lint: 'node -e 0', test: 'node -e "console.log(`Tests: 1 passed, 1 total`)"', typecheck: 'node -e 0' });
      let asked = 0;
      const counting = { ...deps, git: (cwd: string, args: string[]) => (asked++, deps.git(cwd, args)) };
      await new Verification(counting).runs(1);
      expect(asked).toBe(0);
      await yes(look());
      await new Verification(counting).runs(1);
      expect(asked).toBe(3);
    }, 60_000);
  });

  it("fetches nothing by itself, and keeps Nightport's own settings out of it", () => {
    const env = checkEnv({ PATH: 'x', NIGHTPORT_KEY: 'k', GOFLAGS: '-mod=vendor' });
    expect(env).toMatchObject({
      PATH: 'x',
      CI: 'true',
      npm_config_yes: 'false',
      GOPROXY: 'off',
      GOFLAGS: '-mod=vendor',
    });
    // Go itself knows when a repository brings its modules along.
    expect(checkEnv({ PATH: 'x' })).not.toHaveProperty('GOFLAGS');
    expect(env).not.toHaveProperty('NIGHTPORT_KEY');
  });
});

describe('reading what was written', () => {
  it.each([
    ['Vitest', '\u001b[2m      Tests \u001b[22m \u001b[31m2 failed\u001b[39m | 33 passed | 1 skipped (36)', [33, 2, 1]],
    ['Jest', 'Tests:       1 failed, 2 skipped, 10 passed, 13 total', [10, 1, 2]],
    ['pytest', '===== 1 failed, 4 passed, 2 warnings in 0.12s =====', [4, 1, 0]],
    [
      'cargo, twice',
      'test result: ok. 5 passed; 0 failed; 1 ignored; 0 measured\ntest result: ok. 2 passed; 0 failed; 0 ignored',
      [7, 0, 1],
    ],
    ['Go', 'ok  \texample.com/a\t0.01s\nFAIL\texample.com/b\t0.02s\nFAIL', [1, 1, 0]],
    ['.NET', 'Passed!  - Failed:     0, Passed:     3, Skipped:     1, Total:     4, Duration: 1 s', [3, 0, 1]],
    ['Mocha', '  12 passing (40ms)\n  1 failing\n', [12, 1, 0]],
    ['Playwright', '  1 failed\n    a.spec.ts:3:1 > x\n  5 passed (3.2s)', [5, 1, 0]],
    ['Node', '# tests 4\n# pass 3\n# fail 1\n# skipped 0', [3, 1, 0]],
    ['Flutter', '00:01 +1: a\r00:02 +4 ~1: b\n00:03 +5 ~1 -2: Some tests failed.', [5, 2, 1]],
  ])('counts the tests of %s', (_, text, [passed, failed, skipped]) => {
    expect(countTests(plain(text))).toEqual({ passed, failed, skipped });
  });

  it('never calls tests good that did not run, or did not pass', () => {
    const at = { cwd: '/p', root: '/p' };
    expect(judge('tests', 0, '?   \texample.com/a\t[no test files]', at)).toMatchObject({ state: 'blocked' });
    expect(judge('tests', 5, 'collected 0 items\n==== no tests ran in 0.01s ====', at)).toMatchObject({
      state: 'blocked',
    });
    expect(judge('tests', 0, 'Tests: 2 failed, 1 passed, 3 total', at)).toMatchObject({ state: 'failed' });
    expect(judge('tests', 1, 'Tests: 3 passed, 3 total', at)).toMatchObject({ state: 'failed' });
    expect(judge('tests', 0, 'all fine', at).summary).toMatch(/doesn't say how many/);
    expect(judge('build', null, '', at)).toMatchObject({ state: 'failed' });
  });

  it('finds the file and line in what each tool writes, and only inside the project', () => {
    const root = path.resolve(os.tmpdir(), 'p');
    const abs = path.join(root, 'web', 'src', 'b.ts');
    const text = [
      'src/a.ts(3,5): error TS2322: Wrong.',
      `${abs}`,
      '  4:7  warning  Unused thing  no-unused-vars',
      '',
      `${path.join(root, 'web', 'C.cs')}(9,1): error CS1002: ; expected [${path.join(root, 'web', 'x.csproj')}]`,
      'error[E0308]: mismatched types',
      '  --> src/main.rs:4:5',
      'pkg/a.go:12:2: undefined: x',
      'm.py:8: error: Bad type  [arg-type]',
      '  error \u2022 No such thing \u2022 lib/a.dart:3:5 \u2022 undefined_name',
      '../../outside.ts(1,1): error TS1: No.',
      'node_modules/x/a.ts(1,1): error TS1: No.',
      '  error - The method "x" - or so - is missing - lib\\b.dart:12:5 - undefined_method'.replace('\\', path.sep),
      '  warning - lib/c.dart:2:1 - Unused import. - unused_import',
      'Started at 10:42:11: ready',
    ].join('\n');
    expect(
      findProblems(text, path.join(root, 'web'), root, () => true).map((p) => `${p.kind} ${p.file}:${p.line}`),
    ).toEqual([
      'error web/src/a.ts:3',
      'error web/C.cs:9',
      'error web/src/main.rs:4',
      'error web/pkg/a.go:12',
      'error web/m.py:8',
      'error web/lib/a.dart:3',
      'error web/lib/b.dart:12',
      'warning web/src/b.ts:4',
      'warning web/lib/c.dart:2',
    ]);
  });

  it('points only to files that are there, and finds the folder Go leaves out', () => {
    put('pkg/foo/a_test.go', '');
    put('b_test.go', '');
    const said = [
      '--- FAIL: TestA (0.00s)',
      '    a_test.go:12: got 3',
      'FAIL',
      'FAIL\texample.com/mine/pkg/foo\t0.01s',
      '    b_test.go:4: got 5',
      'FAIL\texample.com/mine\t0.01s',
      'src/in-a-workspace.ts(3,5): error TS2322: Wrong.',
    ].join('\n');
    expect(findProblems(said, dir, dir)).toEqual([
      { kind: 'error', file: 'pkg/foo/a_test.go', line: 12, text: 'got 3' },
      { kind: 'error', file: 'b_test.go', line: 4, text: 'got 5' },
    ]);
  });

  it.each([
    ['Vitest', 'No test files found, exiting with code 0'],
    ['Jest', 'No tests found, exiting with code 0'],
    ['.NET', 'No test is available in C:\\x\\Tests.dll. Make sure that ...'],
    ['Python', '\nRan 0 tests in 0.000s\n\nOK'],
    ['Gradle', '> Task :compileTestJava NO-SOURCE\n> Task :test NO-SOURCE\n\nBUILD SUCCESSFUL in 1s'],
  ])('says so when %s had nothing to run', (_, text) => {
    expect(judge('tests', 0, text, { cwd: dir, root: dir })).toMatchObject({ state: 'blocked', tests: null });
  });

  it('does not say so when another part had tests', () => {
    const at = { cwd: dir, root: dir };
    expect(judge('tests', 0, '> Task :a:test NO-SOURCE\n> Task :b:test\n', at).state).toBe('passed');
    expect(
      judge('tests', 0, 'No test is available in a.dll\nFailed: 0, Passed: 3, Skipped: 0, Total: 3', at),
    ).toMatchObject({ state: 'passed', summary: '3 passed' });
  });

  it('believes the errors over a good ending, when the program calls them errors', () => {
    const at = { cwd: dir, root: dir };
    put('a.ts', '');
    expect(judge('types', 0, 'a.ts(3,5): error TS2322: Wrong.', at)).toMatchObject({
      state: 'failed',
      summary: '1 error, though it ended as if all was well',
      problems: [{ file: 'a.ts', line: 3 }],
    });
    expect(judge('build', 0, 'a.ts:3:5: made', at)).toMatchObject({ state: 'passed', problems: [] });
  });
});
