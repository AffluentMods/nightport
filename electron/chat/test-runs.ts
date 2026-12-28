// Whether a chat ran the project's tests, and how the last run ended: read from its own commands, so it
// is what happened and not what the AI says about it. No Electron imports.
import type { DatabaseSync } from 'node:sqlite';
import type { TestRun } from '../shared/compare';
import { commandOf } from '../shared/risk';

/** What starts a command without being it: a variable, npx, "python -m", a runner that sets up the folder. */
const BEFORE =
  /^(?:\s*(?:[A-Za-z_]\w*=\S*|npx|pnpx|bunx|sudo|time|call|exec|uv run|poetry run|pipenv run|bundle exec|pnpm exec|yarn exec|python3?(?:\.\d+)? -m|py(?: -\d\S*)? -m|cross-env|--yes|-y)\s+)*/i;
const RUNNER = new RegExp(
  `^(?:${[
    String.raw`(?:npm|pnpm|yarn|bun)(?:\s+(?:-\S+|--prefix\s+\S+|--filter\s+\S+))*\s+(?:run\s+)?(?:t|test|tests|test:\S+|e2e|unit)`,
    String.raw`(?:vitest|jest|mocha|ava|pytest|py\.test|unittest|tox|nox|rspec|phpunit|pest|ctest|gotestsum)`,
    String.raw`playwright\s+test`,
    String.raw`(?:cargo|go|dotnet|flutter|dart|swift|deno|mix|zig build|bazel|mvnw?|\.\/mvnw)(?:\s+-\S+)*\s+(?:test|nextest)`,
    String.raw`(?:\.\/|\.\\)?gradlew?(?:\.bat)?(?:\s+-\S+)*\s+\S*(?:test|check)\S*`,
    String.raw`node(?:\s+--\S+)*\s+--test`,
    String.raw`xcodebuild\b.*\btest`,
    String.raw`(?:make|just|task|rake)\s+(?:test|tests|check)`,
  ].join('|')})(?=\\s|$|["')])`,
  'i',
);

/** Whether a command runs tests, in any of its parts ("cd app && npm test"). */
export function runsTests(command: string): boolean {
  return command
    .slice(0, 20_000)
    .replace(/^\s*(?:bash|sh|zsh|pwsh|powershell(?:\.exe)?|cmd(?:\.exe)?)\s+(?:-\S+\s+|\/c\s+)*["']?/i, '')
    .split(/&&|\|\||[;|\n]/)
    .some((part) => RUNNER.test(part.replace(BEFORE, '').trimStart()));
}

/** A run whose end the shell didn't report as a failure: "npm test | tail" answers for tail. */
const SAYS_FAILED = [
  /\b[1-9]\d*\s+(?:tests?\s+)?(?:failed|failing|failures?)\b/i,
  /\b(?:failed|failures?|errors)[ \t]*[:=][ \t]*[1-9]\d*\b/i,
  /^(?:FAIL|FAILED)\b/m,
  /^\W{0,3}fail [1-9]/m,
  /\btest result: FAILED\b/,
];
/** Runners sum up last; a test's own name further up can say "handles 2 failures". */
const END = 1500;

const EDITS = new Set(
  'Edit Write MultiEdit NotebookEdit apply_patch file_change edit_file write_file replace'.split(' '),
);

interface Row {
  id: number;
  tool: string;
  input: string;
  result: string | null;
  ok: number | null;
}

const kept = new WeakMap<DatabaseSync, Map<number, { last: number; run: TestRun | null }>>();

/** The last time a chat ran tests; null when it didn't. For one that isn't working: it is kept until its next step. */
export function lastTestRun(db: DatabaseSync, chatId: number): TestRun | null {
  let mine = kept.get(db);
  if (!mine) kept.set(db, (mine = new Map()));
  const { last } = db.prepare('SELECT MAX(id) AS last FROM tool_events WHERE chat_id = ?').get(chatId) as {
    last: number | null;
  };
  if (last === null) return null;
  const had = mine.get(chatId);
  if (had?.last === last) return had.run;
  const rows = db
    .prepare(
      `SELECT id, tool, CASE WHEN length(input) < 40000 THEN input ELSE '{}' END AS input, result, ok
         FROM tool_events WHERE chat_id = ? AND decision <> 'denied' ORDER BY id DESC LIMIT 400`,
    )
    .all(chatId) as unknown as Row[];
  const run = read(rows);
  // A step that still runs (or waits for a yes) gets its answer without a new one being added.
  if (rows.slice(0, 20).every((r) => r.ok !== null)) mine.set(chatId, { last, run });
  return run;
}

/** The newest first. */
function read(rows: readonly Row[]): TestRun | null {
  let changedSince = false;
  for (const r of rows) {
    if (EDITS.has(r.tool)) changedSince ||= r.ok !== 0;
    if (r.ok === null || !r.input.includes('"command"')) continue;
    let command: string;
    try {
      command = commandOf(JSON.parse(r.input));
    } catch {
      continue;
    }
    if (!runsTests(command)) continue;
    const failed = r.ok === 0 || SAYS_FAILED.some((x) => x.test((r.result ?? '').slice(-END)));
    return { passed: !failed, command: command.trim().slice(0, 200), changedSince };
  }
  return null;
}
