// The two tools a chat gets in a game's project, and in no other: game_state looks, run_game_checks runs. Their
// definitions for each kind of chat, their arguments checked, and what they answer: short, since a model pays
// for every word. No Electron imports.
import { z } from 'zod';
import {
  ENGINE_NAMES,
  GAME_CHECK_IDS,
  type GameCheckId,
  type GameCheckResult,
  type GameInfo,
  type GameRun,
  runState,
} from '../shared/game';
import { TEST_FILTER } from './plan';

export const GAME_STATE_TOOL = 'game_state';
export const GAME_RUN_TOOL = 'run_game_checks';

export const GAME_STATE_DESCRIPTION =
  "This project's game: its engine, the checks Nightport can run, and what each found last, with files and lines, and " +
  'whether the game changed since. Read only. log (a check) with find (words) gives the matching lines of what the ' +
  'engine wrote.';

export const GAME_RUN_DESCRIPTION =
  "Runs this game's checks with its real engine and answers with the errors by file and line. checks: any of " +
  `${GAME_CHECK_IDS.join(', ')} (left out: every one but package). tests: only these tests, as the engine names them. ` +
  'Use it before you say something works, instead of starting the engine yourself. One run at a time on this ' +
  "computer; if it takes long, the result comes as a message, so end your turn then and don't poll.";

const checkEnum = { type: 'string', enum: [...GAME_CHECK_IDS] } as const;

export const GAME_TOOL_DEFS = [
  {
    name: GAME_STATE_TOOL,
    description: GAME_STATE_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: { log: checkEnum, find: { type: 'string', maxLength: 200 } },
      additionalProperties: false,
    },
  },
  {
    name: GAME_RUN_TOOL,
    description: GAME_RUN_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        checks: { type: 'array', maxItems: GAME_CHECK_IDS.length, items: checkEnum },
        tests: { type: 'string', maxLength: 200 },
      },
      additionalProperties: false,
    },
  },
];

export const gameStateShape = () => ({
  log: z.enum(GAME_CHECK_IDS).optional(),
  find: z.string().max(200).optional(),
});
export const gameRunShape = () => ({
  checks: z.array(z.enum(GAME_CHECK_IDS)).max(GAME_CHECK_IDS.length).optional(),
  tests: z.string().max(200).optional(),
});

export interface GameStateArgs {
  log?: GameCheckId;
  find?: string;
}
export interface GameRunArgs {
  checks?: GameCheckId[];
  tests?: string;
}

const isCheck = (v: unknown): v is GameCheckId => GAME_CHECK_IDS.includes(v as GameCheckId);
const NO_CHECK = `A check is one of ${GAME_CHECK_IDS.join(', ')}.`;

export function gameStateArgs(a: Record<string, unknown>): GameStateArgs {
  if (a.log !== undefined && !isCheck(a.log)) throw new Error(NO_CHECK);
  if (a.find !== undefined && (typeof a.find !== 'string' || a.find.length > 200))
    throw new Error('find must be up to 200 characters.');
  return { ...(a.log ? { log: a.log as GameCheckId } : {}), ...(a.find ? { find: a.find as string } : {}) };
}

export function gameRunArgs(a: Record<string, unknown>): GameRunArgs {
  if (a.checks !== undefined && (!Array.isArray(a.checks) || !a.checks.every(isCheck))) throw new Error(NO_CHECK);
  if (a.tests !== undefined && (typeof a.tests !== 'string' || !TEST_FILTER.test(a.tests)))
    throw new Error('tests: names, dots and + between several.');
  return {
    ...(Array.isArray(a.checks) && a.checks.length ? { checks: [...new Set(a.checks as GameCheckId[])] } : {}),
    ...(typeof a.tests === 'string' && a.tests.trim() ? { tests: a.tests.trim() } : {}),
  };
}

export const took = (ms: number | null) =>
  ms === null ? '' : ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`;

/** Problems a chat reads at once; more are in game_state's log. */
const IN_TEXT = 15;

export function resultText(r: GameCheckResult): string {
  const errors = r.problems.filter((p) => p.kind === 'error');
  // Warnings only matter to a model when nothing worse is there, and then a few will do.
  const shown = errors.length ? errors.slice(0, IN_TEXT) : r.problems.slice(0, 5);
  const left = r.problems.length + r.more - shown.length;
  return [
    `${r.title}: ${r.state === 'passed' ? 'passed' : r.state === 'failed' ? 'FAILED' : r.state}. ${r.summary}${r.ms !== null ? ` (${took(r.ms)})` : ''}`,
    ...shown.map(
      (p) => `  ${p.file ? `${p.file}${p.line ? `:${p.line}` : ''} ` : ''}${p.kind}: ${p.text.slice(0, 400)}`,
    ),
    ...(left > 0 ? [`  and ${left} more (game_state, log: ${r.id})`] : []),
  ].join('\n');
}

export function runText(run: GameRun): string {
  const s = runState(run);
  const head =
    s === 'passed'
      ? 'The checks passed.'
      : s === 'failed'
        ? 'The checks FAILED.'
        : s === 'stopped'
          ? 'The checks were stopped.'
          : "Some checks couldn't run.";
  return [head, ...run.checks.map(resultText)].join('\n');
}

/** What game_state says. `changed`: the game's files changed since each check, null when git can't say. */
export function stateText(
  info: GameInfo,
  latest: { result: GameCheckResult; changed: string[] | null }[],
  running: GameRun | null,
): string {
  const lines = [
    `${info.name}: ${ENGINE_NAMES[info.engine]}${info.version ? ` ${info.version}` : ''}${info.vr ? ', VR' : ''}${info.android ? ', Android' : ''}` +
      `${info.folder ? `, in ${info.folder}` : ''}. Files below are named from the game's folder.`,
  ];
  if (running)
    lines.push(`Running now: ${running.checks.find((c) => c.state === 'running')?.title ?? 'waiting its turn'}.`);
  for (const c of info.checks) {
    const last = latest.find((l) => l.result.id === c.id);
    if (!last) {
      lines.push(`${c.title} (${c.id}): ${c.blocked ? `can't run. ${c.blocked}` : `never run. ${c.about}`}`);
      continue;
    }
    lines.push(resultText(last.result));
    if (last.changed?.length)
      lines.push(
        `  The game changed since: ${last.changed.slice(0, 5).join(', ')}${last.changed.length > 5 ? ` and ${last.changed.length - 5} more` : ''}.`,
      );
  }
  return lines.join('\n');
}

/** The lines of a log that have the words in them, or its end. */
export function logText(text: string, find: string | undefined): string {
  const lines = text.split(/\r?\n/);
  if (!find) return lines.slice(-40).join('\n').slice(-6000);
  const want = find.toLowerCase();
  const hits = lines.filter((l) => l.toLowerCase().includes(want));
  if (!hits.length) return `No line of it has "${find}".`;
  return `${hits.length > 30 ? `The last 30 of ${hits.length} lines:\n` : ''}${hits
    .slice(-30)
    .map((l) => l.slice(0, 400))
    .join('\n')}`;
}
