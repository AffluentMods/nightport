// Which checks a project brings along, from the files its own tools keep: package.json, pubspec.yaml, Cargo.toml,
// go.mod, .NET projects, a Python project's own environment, Gradle's wrapper. Reads small files and starts nothing.
// What would have to fetch or install something first is listed as blocked, with the reason. Games have checks of
// their own (electron/games), so a game's folder is passed over. No Electron imports.
import { createHash } from 'node:crypto';
import { type Dirent, readdirSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectGame } from '../games/detect';
import { riskOf } from '../shared/risk';
import {
  VERIFY_KINDS,
  VERIFY_NAMES,
  type VerifyCheck,
  type VerifyKind,
  type VerifyScript,
} from '../shared/verification';

export interface FindDeps {
  /** A program on PATH by its plain name ("npm"), in full. */
  find(name: string): string | null;
  node(): string | null;
  /** The home folder, for Gradle's own store. */
  home?: string;
}

/** A check with the program behind it. */
export interface FoundCheck {
  check: VerifyCheck;
  /** Null while it is blocked. */
  program: string | null;
  args: string[];
  cwd: string;
  /** Stands for what it can reach besides what is shown: another one means it changed since I looked. */
  reaches: string;
}

const WIN = process.platform === 'win32';
const SKIP =
  /^(\..*|node_modules|bower_components|vendor|third_party|target|build|dist|out|bin|obj|coverage|Pods|__pycache__|venv|env|site-packages|packages-cache|fixtures|__fixtures__|testdata|templates?)$/i;
const MAX_DIRS = 150;
const MAX_TEXT = 1_000_000;
export const MAX_CHECKS = 40;
const MINUTES: Record<VerifyKind, number> = { types: 10, lint: 10, tests: 20, build: 30 };

function text(file: string): string {
  try {
    return statSync(file).size > MAX_TEXT ? '' : readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return '';
  }
}
function entries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}
const is = (file: string, kind: 'file' | 'dir' = 'file'): boolean => {
  try {
    const s = statSync(file);
    return kind === 'file' ? s.isFile() : s.isDirectory();
  } catch {
    return false;
  }
};

interface Place {
  root: string;
  dir: string;
  /** From the project's folder, with forward slashes; '' is that folder. */
  rel: string;
  names: Dirent[];
}

/** What one kind of tool found in a folder, before it gets its place in the list. */
interface Draft {
  tool: string;
  kind: VerifyKind;
  /** Tells two of a kind in one folder apart. */
  part?: string;
  title?: string;
  command: string;
  program: string | null;
  args: string[];
  scripts?: VerifyScript[];
  warnings?: string[];
  blocked?: string | null;
  reaches?: string;
  /** It takes long or needs something running, so it starts without its tick. */
  extra?: boolean;
}

const missing = (name: string) => `${name} isn't on this computer, or not where programs are looked for.`;

/** This folder and the ones above it, up to the project's. */
function upwards(p: Place): string[] {
  const out = [p.dir];
  while (out.at(-1) !== p.root) {
    const up = path.dirname(out.at(-1)!);
    if (up === out.at(-1)) break;
    out.push(up);
  }
  return out;
}

// ---------- JavaScript and TypeScript ----------

type Manager = 'npm' | 'pnpm' | 'yarn' | 'bun';
const LOCKS: [string, Manager][] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
];
const SCRIPTS: Record<VerifyKind, string[]> = {
  types: ['typecheck', 'type-check', 'check-types', 'check:types', 'types', 'tsc', 'check'],
  lint: ['lint', 'lint:check', 'eslint'],
  tests: ['test', 'test:unit', 'tests', 'unit'],
  build: ['build'],
};
/** Tests that open windows or need a server: listed, not ticked. */
const LONG_TESTS = ['test:e2e', 'e2e', 'test:integration', 'integration'];
/** A name that needs no quoting anywhere. */
const PLAIN = /^[\w][\w:.-]*$/;
const CALLS = /\b(npm|pnpm|yarn|bun|npm-run-all2?|run-s|run-p|concurrently|turbo|nx|lerna|wireit|node\s+--run)\b/;
/** It runs something in another folder: the scripts there are part of what a yes to it means. */
const ELSEWHERE =
  /(?:^|\s)(?:--workspaces?|--ws|-ws?|--recursive|-r|--filter|-F|--prefix|-C|--cwd)(?=[\s=]|$)|\b(?:workspaces?|turbo|nx|lerna|wireit)\b|\bcd\s/;
/** Scripts shown with a check. One look at them has to be possible. */
const MAX_SCRIPTS = 40;

interface Package {
  scripts?: Record<string, unknown>;
  dependencies?: object;
  devDependencies?: object;
  packageManager?: unknown;
}
const packageAt = (dir: string): Package | null => {
  try {
    const v = JSON.parse(text(path.join(dir, 'package.json'))) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Package) : null;
  } catch {
    return null;
  }
};

function managerOf(p: Place): Manager {
  for (const dir of upwards(p)) {
    const said = packageAt(dir)?.packageManager;
    const named = typeof said === 'string' ? /^(npm|pnpm|yarn|bun)@/.exec(said)?.[1] : null;
    if (named) return named as Manager;
    const lock = LOCKS.find(([f]) => is(path.join(dir, f)));
    if (lock) return lock[1];
  }
  return 'npm';
}

/** The names in a script's text that may be scripts. concurrently writes npm:lint for "npm run lint". */
const wordsOf = (body: string): string[] =>
  body.split(/[\s"'&|;()=]+/).map((w) => w.replace(/^(?:npm|pnpm|yarn|bun|node|deno):(?=.)/, ''));

/** A script with the ones that run before and after it, and every one it calls: what a yes to it really means. */
export function scriptsBehind(all: Record<string, string>, name: string): VerifyScript[] {
  const seen = new Map<string, string>();
  const add = (n: string) => {
    for (const one of [`pre${n}`, n, `post${n}`]) {
      const body = Object.hasOwn(all, one) ? all[one]! : null;
      if (body === null || seen.has(one)) continue;
      seen.set(one, body);
      if (!CALLS.test(body)) continue;
      for (const word of wordsOf(body)) {
        if (Object.hasOwn(all, word)) add(word);
        // run-p lint:* calls every one that begins so.
        else if (/^[\w:.*-]*\*[\w:.*-]*$/.test(word)) {
          const like = new RegExp(`^${word.replace(/[.]/g, '\\.').replace(/\*+/g, '.*')}$`);
          for (const k of Object.keys(all)) if (like.test(k)) add(k);
        }
      }
    }
  };
  add(name);
  // The one that was asked for first, then what comes along.
  return [...seen]
    .map(([n, t]) => ({ name: n, text: t }))
    .sort((a, b) => Number(b.name === name) - Number(a.name === name));
}

const NEVER_ENDS =
  /(?:^|\s)--watch(?:All)?(?!(?:=|\s+)false\b)(?=[\s=]|$)|\bnodemon\b|\b(?:next|astro|nuxt|vite|wrangler|remix) dev\b|\b(?:webpack|ng|vue-cli-service) serve\b/;
/** The programs whose -w means that they go on watching. To npm and pnpm it is a workspace, to Prettier "write". */
const W_WATCHES = /\b(?:tsc|tsup|vitest|jest|mocha|ava|webpack|rollup|esbuild|swc|babel|sass|postcss|tailwindcss)\b/;
const neverEnds = (body: string): boolean =>
  NEVER_ENDS.test(body) ||
  body
    .split(/[&|;]+/)
    .some((c) => /\s-w(?=\s|$)/.test(c) && W_WATCHES.test(c) && !/^\s*(?:npm|pnpm|yarn|bun)\s/.test(c));

export function warningsOf(scripts: readonly VerifyScript[]): string[] {
  const out = new Set<string>();
  for (const { name, text: t } of scripts) {
    const risk = riskOf({ command: t });
    if (risk) out.add(risk.label);
    if (/(?:^|\s)--(?:fix|write)\b|\bprettier\b[^&|;]*\s-w(?=\s|$)/.test(t)) out.add('Changes files');
    if (/\b(?:migrat\w*|db[: ](?:push|reset|seed|deploy)|seed)\b/i.test(`${name} ${t}`)) out.add('Changes a database');
    if (/\b(?:deploy|publish|release)\b/i.test(`${name} ${t}`)) out.add('Publishes or uploads');
  }
  return [...out];
}

type Scripts = Record<string, string>;
const scriptsOf = (pkg: Package): Scripts =>
  Object.fromEntries(
    Object.entries(pkg.scripts ?? {}).filter(
      (e): e is [string, string] => typeof e[1] === 'string' && e[1].trim() !== '',
    ),
  );

/** The packages of a project, by their folder. */
function packagesIn(all: readonly Place[]): Map<string, Scripts> {
  const out = new Map<string, Scripts>();
  for (const p of all) {
    const pkg = p.names.some((n) => n.isFile() && n.name === 'package.json') ? packageAt(p.dir) : null;
    if (pkg) out.set(p.rel, scriptsOf(pkg));
  }
  return out;
}

/** With those of other packages that a script here calls, each named by its folder. */
function withOthers(own: VerifyScript[], here: string, packages: ReadonlyMap<string, Scripts>): VerifyScript[] {
  const calls = own.filter((s) => ELSEWHERE.test(s.text));
  if (!calls.length) return own;
  const words = new Set(calls.flatMap((s) => wordsOf(s.text)));
  const out = new Map<string, string>();
  for (const [rel, scripts] of packages)
    if (rel !== here)
      for (const word of words)
        if (Object.hasOwn(scripts, word))
          for (const s of scriptsBehind(scripts, word)) out.set(`${rel || '.'}: ${s.name}`, s.text);
  return [...own, ...[...out].map(([name, body]) => ({ name, text: body }))];
}

const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

function nodeChecks(p: Place, d: FindDeps, packages: ReadonlyMap<string, Scripts>): Draft[] {
  if (!p.names.some((n) => n.isFile() && n.name === 'package.json')) return [];
  const pkg = packageAt(p.dir);
  if (!pkg) return [];
  const all = scriptsOf(pkg);
  const manager = managerOf(p);
  const program = d.find(manager);
  const needs = Object.keys(pkg.dependencies ?? {}).length + Object.keys(pkg.devDependencies ?? {}).length > 0;
  const installed =
    !needs || upwards(p).some((dir) => is(path.join(dir, 'node_modules'), 'dir') || is(path.join(dir, '.pnp.cjs')));
  const noPackages = `Its packages aren't installed. Run ${manager} install in ${p.rel || "the project's folder"} yourself first.`;
  const one = (kind: VerifyKind, name: string, extra = false): Draft => {
    const own = scriptsBehind(all, name);
    const scripts = withOthers(own, p.rel, packages);
    const hidden = scripts.length - MAX_SCRIPTS;
    return {
      tool: 'node',
      kind,
      part: name,
      command: `${manager} run ${name}`,
      program,
      args: ['run', name],
      scripts: scripts.slice(0, MAX_SCRIPTS),
      warnings: [
        ...warningsOf(scripts),
        ...(hidden > 0 ? [`Runs ${hidden} more ${hidden === 1 ? 'script' : 'scripts'} than are shown`] : []),
      ],
      extra,
      // A script can be called in ways that aren't known here, so any other text in the file counts as a change.
      reaches: hash([all, own.some((s) => ELSEWHERE.test(s.text)) ? [...packages] : null]),
      blocked: !program
        ? missing(manager)
        : scripts.some((s) => neverEnds(s.text))
          ? 'It keeps running and never ends by itself.'
          : installed
            ? null
            : noPackages,
    };
  };
  const has = (name: string) => PLAIN.test(name) && Object.hasOwn(all, name) && !/no test specified/i.test(all[name]!);
  const out: Draft[] = [];
  for (const kind of VERIFY_KINDS) {
    const name = SCRIPTS[kind].find(has);
    if (name) out.push(one(kind, name));
  }
  const long = LONG_TESTS.find(has);
  if (long) out.push({ ...one('tests', long, true), title: 'Longer tests' });
  if (!out.some((c) => c.kind === 'types')) {
    const config = text(path.join(p.dir, 'tsconfig.json'));
    // With references this file checks nothing itself: a clean answer would mean nothing.
    if (config && !/"references"\s*:/.test(config)) {
      const tsc = upwards(p)
        .map((dir) => path.join(dir, 'node_modules', 'typescript', 'bin', 'tsc'))
        .find((f) => is(f));
      const node = d.node();
      out.unshift({
        tool: 'node',
        kind: 'types',
        part: 'tsc',
        command: 'tsc --noEmit -p .',
        program: node,
        args: tsc ? [tsc, '--noEmit', '--pretty', 'false', '-p', '.'] : [],
        blocked: !tsc
          ? installed
            ? "TypeScript isn't among its packages."
            : noPackages
          : node
            ? null
            : missing('Node'),
      });
    }
  }
  return out;
}

// ---------- Flutter and Dart ----------

function dartChecks(p: Place, d: FindDeps): Draft[] {
  if (!p.names.some((n) => n.isFile() && n.name === 'pubspec.yaml')) return [];
  const spec = text(path.join(p.dir, 'pubspec.yaml'));
  const flutter = /^\s+sdk:\s*flutter\s*$/m.test(spec);
  const name = flutter ? 'flutter' : 'dart';
  const program = d.find(name);
  const fetched = upwards(p).some((dir) => is(path.join(dir, '.dart_tool', 'package_config.json')));
  const blocked = !program
    ? missing(flutter ? 'Flutter' : 'Dart')
    : fetched
      ? null
      : `Its packages aren't fetched. Run ${name} pub get in ${p.rel || "the project's folder"} yourself first.`;
  const args = flutter ? ['analyze', '--no-pub'] : ['analyze'];
  const out: Draft[] = [
    { tool: 'dart', kind: 'lint', title: 'Analyze', command: `${name} ${args.join(' ')}`, program, args, blocked },
  ];
  if (is(path.join(p.dir, 'test'), 'dir')) {
    // Every tester is a program of its own: half the processor, so the computer stays usable.
    const jobs = String(Math.min(6, Math.max(1, Math.floor(os.cpus().length / 2))));
    const run = flutter ? ['test', '--no-pub', '-j', jobs] : ['test', '-j', jobs];
    out.push({ tool: 'dart', kind: 'tests', command: `${name} ${run.join(' ')}`, program, args: run, blocked });
  }
  return out;
}

// ---------- Rust and Go ----------

function rustChecks(p: Place, d: FindDeps): Draft[] {
  if (!p.names.some((n) => n.isFile() && n.name === 'Cargo.toml')) return [];
  // A member of a workspace is checked from the workspace.
  if (
    upwards(p)
      .slice(1)
      .some((dir) => /^\s*\[workspace\]/m.test(text(path.join(dir, 'Cargo.toml'))))
  )
    return [];
  const program = d.find('cargo');
  const locked = is(path.join(p.dir, 'Cargo.lock')) ? ['--locked'] : [];
  const all = /^\s*\[workspace\]/m.test(text(path.join(p.dir, 'Cargo.toml'))) ? ['--workspace'] : [];
  const one = (kind: VerifyKind, verb: string): Draft => {
    const args = [verb, ...all, ...locked, '--offline'];
    return {
      tool: 'rust',
      kind,
      command: `cargo ${args.join(' ')}`,
      program,
      args,
      blocked: program ? null : missing('Cargo'),
    };
  };
  return [
    one('types', 'check'),
    ...(d.find('cargo-clippy') ? [one('lint', 'clippy')] : []),
    one('tests', 'test'),
    one('build', 'build'),
  ];
}

function goChecks(p: Place, d: FindDeps): Draft[] {
  if (!p.names.some((n) => n.isFile() && n.name === 'go.mod')) return [];
  const program = d.find('go');
  const blocked = program ? null : missing('Go');
  // vet compiles everything too, so a build of its own would only leave a program behind.
  return (
    [
      ['lint', ['vet', './...'], 'Compile and vet'],
      ['tests', ['test', './...'], undefined],
    ] as const
  ).map(([kind, args, title]) => ({
    tool: 'go',
    kind,
    ...(title ? { title } : {}),
    command: `go ${args.join(' ')}`,
    program,
    args: [...args],
    blocked,
  }));
}

// ---------- .NET ----------

/** Project files at most three folders down. */
function csprojs(dir: string): string[] {
  const out: string[] = [];
  let level = [dir];
  let looked = 0;
  for (let depth = 0; depth <= 3 && level.length; depth++) {
    const next: string[] = [];
    for (const at of level) {
      if (++looked > MAX_DIRS) return out;
      for (const n of entries(at)) {
        if (n.isFile() && /\.(cs|fs|vb)proj$/i.test(n.name)) out.push(path.join(at, n.name));
        else if (n.isDirectory() && !SKIP.test(n.name)) next.push(path.join(at, n.name));
      }
    }
    level = next;
  }
  return out;
}

function dotnetChecks(p: Place, d: FindDeps): Draft[] {
  const file = (re: RegExp) => p.names.find((n) => n.isFile() && re.test(n.name))?.name;
  const target = file(/\.slnx?$/i) ?? file(/\.(cs|fs|vb)proj$/i);
  if (!target) return [];
  const projects = csprojs(p.dir);
  if (!projects.length) return [];
  const program = d.find('dotnet');
  const blocked = !program
    ? missing('.NET')
    : projects.some((f) => is(path.join(path.dirname(f), 'obj', 'project.assets.json')))
      ? null
      : `Its packages aren't restored. Run dotnet restore in ${p.rel || "the project's folder"} yourself first.`;
  const one = (kind: VerifyKind, verb: string): Draft => ({
    tool: 'dotnet',
    kind,
    command: `dotnet ${verb} ${/\s/.test(target) ? `"${target}"` : target} --no-restore`,
    program,
    args: [verb, target, '--no-restore', '-nologo', '-nodeReuse:false'],
    blocked,
  });
  const tested = projects.some((f) => /Microsoft\.NET\.Test\.Sdk|<IsTestProject>\s*true|\bTUnit\b/i.test(text(f)));
  return [...(tested ? [one('tests', 'test')] : []), one('build', 'build')];
}

// ---------- Python ----------

function pythonChecks(p: Place): Draft[] {
  const has = (name: string) => p.names.some((n) => n.isFile() && n.name === name);
  if (!['pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'pytest.ini', 'tox.ini'].some(has)) return [];
  const tests =
    has('pytest.ini') ||
    is(path.join(p.dir, 'tests'), 'dir') ||
    is(path.join(p.dir, 'test'), 'dir') ||
    p.names.some((n) => n.isFile() && /^(test_.*|.*_test)\.py$/.test(n.name));
  const toml = text(path.join(p.dir, 'pyproject.toml'));
  const typed = has('mypy.ini') || /^\s*\[tool\.mypy\]/m.test(toml);
  const venv = upwards(p)
    .flatMap((dir) => ['.venv', 'venv', 'env'].map((v) => path.join(dir, v)))
    .find((v) => is(path.join(v, 'pyvenv.cfg')));
  if (!venv)
    // Never the computer's own Python: what is installed there says nothing about this project.
    return tests
      ? [
          {
            tool: 'python',
            kind: 'tests',
            command: 'python -m pytest',
            program: null,
            args: [],
            blocked: 'It has no environment of its own (.venv) to run in.',
          },
        ]
      : [];
  const program = WIN ? path.join(venv, 'Scripts', 'python.exe') : path.join(venv, 'bin', 'python');
  const libs = WIN
    ? [path.join(venv, 'Lib', 'site-packages')]
    : entries(path.join(venv, 'lib')).map((n) => path.join(venv, 'lib', n.name, 'site-packages'));
  const module = (name: string) => libs.some((l) => is(path.join(l, name), 'dir'));
  const one = (kind: VerifyKind, name: string, args: string[]): Draft => ({
    tool: 'python',
    kind,
    command: `python -m ${[name, ...args].join(' ')}`,
    program,
    args: ['-m', name, ...args],
    blocked: !is(program)
      ? 'Its environment has no Python any more.'
      : module(name)
        ? null
        : `${name} isn't in its environment.`,
  });
  return [
    ...(typed ? [one('types', 'mypy', ['.'])] : []),
    ...(module('ruff') ? [one('lint', 'ruff', ['check', '.'])] : []),
    ...(tests ? [one('tests', 'pytest', [])] : []),
  ];
}

// ---------- Gradle: Java, Kotlin, Android ----------

function gradleChecks(p: Place, d: FindDeps): Draft[] {
  const wrapper = path.join(p.dir, WIN ? 'gradlew.bat' : 'gradlew');
  if (!is(wrapper)) return [];
  const url = /^distributionUrl=(.+)$/m.exec(
    text(path.join(p.dir, 'gradle', 'wrapper', 'gradle-wrapper.properties')),
  )?.[1];
  const dist = url ? path.posix.basename(url.trim().replaceAll('\\', '')).replace(/\.zip$/, '') : null;
  const store = path.join(
    process.env.GRADLE_USER_HOME ?? path.join(d.home ?? os.homedir(), '.gradle'),
    'wrapper',
    'dists',
  );
  const there = dist !== null && /^[\w.-]+$/.test(dist) && is(path.join(store, dist), 'dir');
  const blocked = there ? null : "Its version of Gradle isn't on this computer yet, and Nightport doesn't fetch it.";
  const app = p.names
    .filter((n) => n.isDirectory() && !SKIP.test(n.name))
    .map((n) => path.join(p.dir, n.name))
    .concat(p.dir)
    .some((dir) =>
      ['build.gradle', 'build.gradle.kts'].some((f) =>
        /com\.android\.application|android\.application/.test(text(path.join(dir, f))),
      ),
    );
  const one = (kind: VerifyKind, task: string): Draft => {
    const args = [task, '--offline', '--no-daemon', '--console=plain'];
    return {
      tool: 'gradle',
      kind,
      command: `gradlew ${args.join(' ')}`,
      // Its own file comes with the project, so it is part of what I say yes to.
      program: wrapper,
      args,
      blocked,
    };
  };
  return [
    ...(app ? [one('lint', 'lint')] : []),
    one('tests', 'test'),
    one('build', app ? 'assembleDebug' : 'assemble'),
  ];
}

// ---------- Together ----------

/** The folders to look in: the project's, and two levels below it. */
function places(root: string): Place[] {
  const game = detectGame(root)?.dir ?? null;
  const out: Place[] = [];
  let level = [root];
  for (let depth = 0; depth <= 2 && level.length; depth++) {
    const next: string[] = [];
    for (const dir of level) {
      if (dir === game) continue;
      if (out.length >= MAX_DIRS) return out;
      const names = entries(dir);
      out.push({ root, dir, rel: path.relative(root, dir).replaceAll('\\', '/'), names });
      // A link isn't followed: it may lead out of the project.
      for (const n of names) if (n.isDirectory() && !SKIP.test(n.name)) next.push(path.join(dir, n.name));
    }
    level = next.sort();
  }
  return out;
}

const under = (rel: string, above: string) => above === '' || rel === above || rel.startsWith(`${above}/`);

export function findChecks(dir: string, d: FindDeps): { checks: FoundCheck[]; more: number } {
  const root = path.resolve(dir);
  const found: { draft: Draft; place: Place }[] = [];
  const all = places(root);
  const packages = packagesIn(all);
  for (const place of all) {
    const has = (tool: string) => found.some((f) => f.draft.tool === tool && under(place.rel, f.place.rel));
    for (const draft of [
      ...nodeChecks(place, d, packages),
      ...dartChecks(place, d),
      ...rustChecks(place, d),
      ...goChecks(place, d),
      // Those below a solution belong to it.
      ...(has('dotnet') ? [] : dotnetChecks(place, d)),
      ...pythonChecks(place),
      // A Flutter app's android folder is built through Flutter.
      ...(has('gradle') || has('dart') ? [] : gradleChecks(place, d)),
    ])
      found.push({ draft, place });
  }
  const checks = found.map(({ draft: c, place }): FoundCheck => {
    // cmd.exe would put something else in a % sign's place.
    const odd = WIN && c.program !== null && /\.(cmd|bat)$/i.test(c.program) && /["%]/.test(c.program);
    const blocked =
      c.blocked ?? (odd ? "There is a % sign in its program's path, which Windows can't run safely." : null);
    const warnings = c.warnings ?? [];
    // The same kind above it may run this one too, or not (Dart's doesn't): it is listed, and I tick it.
    const covered = found.some(
      (o) =>
        o.place !== place &&
        o.draft.tool === c.tool &&
        o.draft.kind === c.kind &&
        !o.draft.blocked &&
        under(place.rel, o.place.rel),
    );
    return {
      check: {
        id: [c.tool, place.rel, c.part ?? c.kind].join(':'),
        kind: c.kind,
        title: c.title ?? VERIFY_NAMES[c.kind],
        folder: place.rel,
        command: c.command,
        scripts: c.scripts ?? [],
        minutes: MINUTES[c.kind],
        warnings,
        blocked,
        // A build replaces what was built before, so it waits for a tick of its own.
        selected: !blocked && !warnings.length && !c.extra && !covered && c.kind !== 'build',
      },
      program: blocked ? null : c.program,
      args: c.args,
      cwd: place.dir,
      reaches: c.reaches ?? '',
    };
  });
  // By folder, then the quick ones first; what can run before what can't when not all fit.
  const order = (f: FoundCheck) => VERIFY_KINDS.indexOf(f.check.kind);
  const kept = [...checks.filter((f) => !f.check.blocked), ...checks.filter((f) => f.check.blocked)].slice(
    0,
    MAX_CHECKS,
  );
  kept.sort((a, b) => a.check.folder.localeCompare(b.check.folder) || order(a) - order(b));
  return { checks: kept, more: checks.length - kept.length };
}

/** An argument cmd.exe takes as it stands. */
const SAFE_ARG = /^[\w:./=@-]+$/;

/** How to start it without a shell; a .cmd or .bat goes through Windows' own command prompt, named in full. */
export function startOf(program: string, args: readonly string[]): { file: string; args: string[]; verbatim: boolean } {
  if (!WIN || !/\.(cmd|bat)$/i.test(program)) return { file: program, args: [...args], verbatim: false };
  if (/["%]/.test(program) || !args.every((a) => SAFE_ARG.test(a)))
    throw new Error('That command has a sign in it that Windows reads as its own.');
  const cmd = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe');
  return { file: cmd, args: ['/d', '/s', '/c', `""${program}" ${args.join(' ')}"`], verbatim: true };
}
