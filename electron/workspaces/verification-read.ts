// What a check's output says: how many tests ran, and which files have something wrong. Only the endings of programs
// people really use; what isn't known is said to be unknown, never guessed. No Electron imports.
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { VerifyKind, VerifyProblem, VerifyResult, VerifyState } from '../shared/verification';

type Counts = NonNullable<VerifyResult['tests']>;

// eslint-disable-next-line no-control-regex
const COLORS = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g;
/** Without its colours, and a line that was drawn over is left as it ended. */
export const plain = (s: string): string =>
  s
    .replace(COLORS, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\r+$/, '').split('\r').at(-1)!)
    .join('\n');

const num = (s: string | undefined) => (s ? Number(s) : 0);
const said = (line: string, word: string) => num(new RegExp(`(\\d+) ${word}`).exec(line)?.[1]);

/** How many tests ran, as the program summed it up; null when it said nothing known. Several runs are added up. */
export function countTests(text: string): Counts | null {
  const sum: Counts = { passed: 0, failed: 0, skipped: 0 };
  let any = false;
  const add = (passed: number, failed: number, skipped: number) => {
    any = true;
    sum.passed += passed;
    sum.failed += failed;
    sum.skipped += skipped;
  };
  /** Dart draws one line over and over: only its last one counts. */
  let dart: RegExpExecArray | null = null;
  const node = { pass: 0, fail: 0, skipped: 0, any: false };
  for (const line of text.split('\n')) {
    let m: RegExpExecArray | null;
    // Vitest: "Tests  2 failed | 33 passed (35)"; Jest: "Tests: 1 failed, 10 passed, 11 total".
    if (/^\s*Tests:?\s+\d+ (?:passed|failed|skipped|todo|pending|total|expected fail)/.test(line))
      add(
        said(line, 'passed'),
        said(line, 'failed'),
        said(line, 'skipped') + said(line, 'todo') + said(line, 'pending'),
      );
    // pytest: "==== 1 failed, 4 passed in 0.10s ====", also without the signs.
    else if (
      /^(?:=+ )?(?:\d+ [a-z]+, )*\d+ [a-z]+ in [\d.]+s(?: \([\d:]+\))?(?: =+)?$/.test(line.trim()) &&
      /passed|failed|skipped|error/.test(line)
    )
      add(said(line, 'passed'), said(line, 'failed') + said(line, 'errors?'), said(line, 'skipped'));
    // cargo: "test result: ok. 5 passed; 0 failed; 1 ignored; ..."
    else if ((m = /^test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored/.exec(line)))
      add(num(m[1]), num(m[2]), num(m[3]));
    // .NET, one line for each project.
    else if ((m = /Failed:\s*(\d+), Passed:\s*(\d+), Skipped:\s*(\d+), Total:/.exec(line)))
      add(num(m[2]), num(m[1]), num(m[3]));
    else if ((m = /^\s*Test summary: total: \d+, failed: (\d+), succeeded: (\d+), skipped: (\d+)/i.exec(line)))
      add(num(m[2]), num(m[1]), num(m[3]));
    // Mocha and Playwright write each number on a line of its own.
    else if (
      (m = /^\s{2,}(\d+) (passing|failing|pending|passed|failed|skipped|flaky)(?: \([\d.]+\s?m?[smh]\))?\s*$/.exec(
        line,
      ))
    )
      add(
        /passing|passed|flaky/.test(m[2]!) ? num(m[1]) : 0,
        /failing|failed/.test(m[2]!) ? num(m[1]) : 0,
        /pending|skipped/.test(m[2]!) ? num(m[1]) : 0,
      );
    // Node's own: "# pass 3" or with its sign.
    else if ((m = /^(?:#|\u2139) (pass|fail|skipped) (\d+)$/.exec(line))) {
      node[m[1] as 'pass'] += num(m[2]);
      node.any = true;
    } else if ((m = /^\d+:\d+ \+(\d+)(?: ~(\d+))?(?: -(\d+))?: /.exec(line))) dart = m;
    // Go counts packages, not tests.
    else if (/^ok\s+\S+\s+(?:[\d.]+s|\(cached\))/.test(line) && !/\[no tests to run\]/.test(line)) add(1, 0, 0);
    else if (/^FAIL\s+\S+\s+(?:[\d.]+s|\[)/.test(line)) add(0, 1, 0);
    else if (/\[no test files\]|\[no tests to run\]/.test(line)) any = true;
  }
  if (node.any) add(node.pass, node.fail, node.skipped);
  if (dart) add(num(dart[1]), num(dart[3]), num(dart[2]));
  return any ? sum : null;
}

/** A file as the project names it; null when it lies outside, or isn't one. */
function inProject(file: string, cwd: string, root: string): string | null {
  const rel = path.relative(root, path.resolve(cwd, file.trim()));
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.replaceAll('\\', '/') : null;
}

const NAME = String.raw`((?:[A-Za-z]:[\\/])?[^\s:()'"<>|*?][^:()'"<>|*?\n]*\.\w{1,10})`;
/** TypeScript, C#: "src/a.ts(3,5): error TS2322: ..." */
const BRACKETS = new RegExp(`^\\s*${NAME}\\((\\d+)(?:,\\d+)*\\): (error|warning) (.+)$`);
/** Go, mypy, ruff, tsc in colour: "a.py:3:5: error: ..." */
const COLONS = new RegExp(`^\\s*${NAME}:(\\d+)(?::\\d+)?(?::| -) (?:(error|warning|note)\\b:? ?)?(.+)$`);
/** Flutter and Dart: "error • text • lib/a.dart:3:5 • code", "error - lib/a.dart:3:5 - text - code" */
const FLUTTER = /^\s*(error|warning|info) \u2022 (.+) \u2022 (.+?):(\d+):\d+ \u2022 (\S+)$/;
/** The same on Windows, where Flutter writes a hyphen: "error - text - lib\\a.dart:3:5 - code" */
const FLUTTER_WIN = /^\s*(error|warning|info) - (.+) - (.+?):(\d+):\d+ - (\S+)$/;
const DART = /^\s*(error|warning|info) - (.+?):(\d+):\d+ - (.+)$/;
/** ESLint: the file on a line of its own, then "  3:5  error  text  rule". */
const ESLINT = /^\s+(\d+):\d+\s+(error|warning)\s+(.+)$/;
const RUST = /^(error|warning)(?:\[\w+\])?: (.+)$/;
const RUST_AT = /^\s*--> (.+?):(\d+):\d+$/;
/** Go names a test's file without its folder: "    a_test.go:12: got 3". The package comes after it. */
const GO_TEST = /^\s+(\w[\w.-]*_test\.go):(\d+): (.+)$/;
const GO_PACKAGE = /^(?:FAIL|ok)\s+(\S+)\s+(?:[\d.]+s|\(cached\)|\[)/;

/** `sure`: the program called it an error or a warning itself. */
interface Found extends VerifyProblem {
  sure: boolean;
}

function find(text: string, cwd: string, root: string, exists: (abs: string) => boolean): Found[] {
  const out: Found[] = [];
  const seen = new Set<string>();
  const there = new Map<string, boolean>();
  /** A path from another folder than this one (a workspace's, say) would point to nothing. */
  const isThere = (rel: string) => {
    if (!there.has(rel)) there.set(rel, exists(path.join(root, rel)));
    return there.get(rel)!;
  };
  const add = (kind: string | undefined, file: string, line: string, what: string) => {
    const f = inProject(file, cwd, root);
    if (!f || /(?:^|\/)node_modules\//.test(f) || !isThere(f)) return;
    const p: Found = {
      sure: kind !== undefined,
      kind: kind === 'warning' || kind === 'info' ? 'warning' : 'error',
      file: f,
      line: Number(line) || null,
      text: what.trim().slice(0, 500),
    };
    const key = `${p.file}:${p.line}:${p.text}`;
    if (!seen.has(key)) out.push(p);
    seen.add(key);
  };
  let above = '';
  let rust: RegExpExecArray | null = null;
  let go: RegExpExecArray[] = [];
  for (const line of text.split('\n')) {
    let m: RegExpExecArray | null;
    if ((m = FLUTTER.exec(line))) add(m[1], m[3]!, m[4]!, `${m[2]} (${m[5]})`);
    else if ((m = FLUTTER_WIN.exec(line))) add(m[1], m[3]!, m[4]!, `${m[2]} (${m[5]})`);
    else if ((m = GO_TEST.exec(line))) go.push(m);
    else if ((m = GO_PACKAGE.exec(line))) {
      // "example.com/x/pkg/a": the folder is what is left of it without the module's own name.
      const parts = m[1]!.split('/');
      const folders = parts.map((_, i) => parts.slice(i + 1).join('/'));
      for (const g of go) {
        const at = folders.find((dir) => {
          const f = inProject(path.join(dir, g[1]!), cwd, root);
          return f !== null && isThere(f);
        });
        if (at !== undefined) add('error', path.join(at, g[1]!), g[2]!, g[3]!);
      }
      go = [];
    } else if ((m = DART.exec(line))) add(m[1], m[2]!, m[3]!, m[4]!);
    else if ((m = BRACKETS.exec(line))) add(m[3], m[1]!, m[2]!, m[4]!.replace(/ \[[^[\]]+proj\]$/, ''));
    else if ((m = ESLINT.exec(line)) && above) add(m[2], above, m[1]!, m[3]!.replace(/\s{2,}/g, ' '));
    else if (rust && (m = RUST_AT.exec(line))) {
      add(rust[1], m[1]!, m[2]!, rust[2]!);
      rust = null;
    } else if ((m = RUST.exec(line))) rust = m;
    else if ((m = COLONS.exec(line)) && m[3] !== 'note') add(m[3], m[1]!, m[2]!, m[4]!);
    if (/^\S.*\.\w{1,10}$/.test(line)) above = line;
    else if (!line.trim()) above = '';
  }
  // What is wrong before what is only untidy, each in the order it was said.
  return [...out.filter((p) => p.kind === 'error'), ...out.filter((p) => p.kind === 'warning')];
}

const bare = ({ kind, file, line, text }: Found): VerifyProblem => ({ kind, file, line, text });

export const findProblems = (text: string, cwd: string, root: string, exists = existsSync): VerifyProblem[] =>
  find(text, cwd, root, exists).map(bare);

/** What programs write when there was nothing to test, and end well all the same. */
const NOTHING_RAN = [
  /^\s*No test files found, exiting with code 0/m,
  /^\s*No tests found, exiting with code 0/m,
  /^\s*No test is available in /m,
  /^Ran 0 tests in /m,
];
function nothingRan(text: string): boolean {
  if (NOTHING_RAN.some((r) => r.test(text))) return true;
  // Gradle, a line for each module's tests.
  const tasks = [...text.matchAll(/^> Task (?:\S*:)?test\w*(?: ([A-Z-]+))?$/gm)].map((m) => m[1]);
  return tasks.length > 0 && tasks.includes('NO-SOURCE') && tasks.every((t) => t === 'NO-SOURCE' || t === 'SKIPPED');
}

const parts = (c: Counts) =>
  [c.failed && `${c.failed} failed`, c.passed && `${c.passed} passed`, c.skipped && `${c.skipped} skipped`]
    .filter(Boolean)
    .join(', ');
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What came of it, from how it ended and what it wrote. A good ending alone doesn't make tests that ran. */
export function judge(
  kind: VerifyKind,
  code: number | null,
  text: string,
  where: { cwd: string; root: string },
): { state: VerifyState; summary: string; tests: Counts | null; problems: VerifyProblem[] } {
  const tests = kind === 'tests' ? countTests(text) : null;
  const found = find(text, where.cwd, where.root, existsSync);
  const problems = found.map(bare);
  const errors = problems.filter((p) => p.kind === 'error').length;
  const counted = tests ? parts(tests) : '';
  // pytest has an ending of its own for "nothing to run".
  const none = tests && !tests.passed && !tests.failed;
  if (
    kind === 'tests' &&
    (none || (!tests && nothingRan(text)) || (code === 5 && /no tests (?:ran|collected)/i.test(text))) &&
    (code === 0 || code === 5)
  )
    return { state: 'blocked', summary: 'It ended well, but no test ran.', tests, problems };
  if (code !== 0)
    return {
      state: 'failed',
      summary: counted || (errors ? many(errors, 'error') : `It ended with code ${code ?? 'none'}`),
      tests,
      problems,
    };
  if (tests?.failed)
    return { state: 'failed', summary: `${counted}, though it ended as if all was well`, tests, problems };
  // "tsc || true": the errors are there, whatever it ended with. Only those it called errors itself.
  const sure = found.filter((p) => p.sure && p.kind === 'error').length;
  if (kind !== 'tests' && sure)
    return {
      state: 'failed',
      summary: `${many(sure, 'error')}, though it ended as if all was well`,
      tests,
      problems,
    };
  const warnings = problems.length - errors;
  return {
    state: 'passed',
    summary:
      counted ||
      (kind === 'tests'
        ? "Passed. It doesn't say how many tests ran"
        : warnings
          ? `Passed, ${many(warnings, 'warning')}`
          : 'Passed'),
    tests,
    problems: problems.filter((p) => p.kind === 'warning'),
  };
}
