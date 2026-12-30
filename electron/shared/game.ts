// A project that is a game: which engine it is made with, the checks Nightport can run on it, and what a
// check found. Shapes and words only; electron/games does the work.

export type GameEngine = 'unreal' | 'unity' | 'godot' | 'roblox';

export const ENGINE_NAMES: Record<GameEngine, string> = {
  unreal: 'Unreal Engine',
  unity: 'Unity',
  godot: 'Godot',
  roblox: 'Roblox',
};

export const GAME_CHECK_IDS = [
  'compile',
  'blueprints',
  'data',
  'tests',
  'playtests',
  'start',
  'sizes',
  'package',
  // A Roblox game's, which only read its files.
  'types',
  'lint',
  'format',
  'preflight',
] as const;
export type GameCheckId = (typeof GAME_CHECK_IDS)[number];

/** One check this game can have. */
export interface GameCheck {
  id: GameCheckId;
  title: string;
  /** What it does, one line. */
  about: string;
  /** Short enough to run by itself after a turn. */
  quick: boolean;
  /** Why it can't run here yet; null when it can. */
  blocked: string | null;
}

export interface GameInfo {
  engine: GameEngine;
  /** The game's own name. */
  name: string;
  /** Its folder, from the project's; '' when it is the project's folder itself. */
  folder: string;
  /** The version it asks for: "5.9", "6000.6.9f1". */
  version: string | null;
  /** The engine was found on this computer. */
  installed: boolean;
  /** Made for a headset. */
  vr: boolean;
  /** It is built for Android too (phones, and Quest headsets). */
  android: boolean;
  checks: GameCheck[];
}

export interface GameProblem {
  kind: 'error' | 'warning';
  /** From the game's folder where it can be; null when the engine named no file. */
  file: string | null;
  line: number | null;
  text: string;
}

export type GameCheckState = 'waiting' | 'running' | 'passed' | 'failed' | 'blocked' | 'stopped';

export interface RanTests {
  /** The filter it ran with; '' for every test of the game. */
  filter: string;
  passed: number;
  /** Picked, and neither passed nor failed: skipped, or left out. */
  left: number;
  /** Names in the filter that no passed test answers to. */
  unmatched: string[];
}

export interface GameCheckResult {
  id: GameCheckId;
  title: string;
  state: GameCheckState;
  startedAt: number | null;
  ms: number | null;
  /** One line: "2 errors", "14 tests passed", "Close Unity for this project first". */
  summary: string;
  /** Only the tests a chat picked ran, so a pass says nothing about the rest. */
  partly?: true;
  /** tests and playtests: what was asked of the engine, and what its report says ran. Older results don't have it. */
  ran?: RanTests;
  /** The first ones; `more` counts the rest. */
  problems: GameProblem[];
  more: number;
}

/** One run of one or more checks, one after another. */
export interface GameRun {
  id: string;
  projectId: number;
  /** The chat it was for; null when I started it from the project's page. */
  chatId: number | null;
  asked: 'me' | 'chat' | 'auto';
  /** The chat's own copy it ran on, when it has one. */
  copy: boolean;
  startedAt: number;
  endedAt: number | null;
  /** The commit it stood on; null without git. */
  commit: string | null;
  checks: GameCheckResult[];
}

/** What the page shows for a project. */
export interface GameStatus {
  info: GameInfo | null;
  /** The newest result of each check on the project's own folder. */
  latest: GameCheckResult[];
  /** Files of the game changed since each of those, by check; null when git can't say. */
  changed: Partial<Record<GameCheckId, number | null>>;
  /** The run going on or waiting for this project, if any. */
  running: GameRun | null;
  /** What this one waits for: another project's run. */
  waitsFor: string | null;
  runs: GameRun[];
  /** Check by itself after a chat changed the game. */
  auto: boolean;
  /** Which tests to run, as the engine takes it; '' for the ones found. */
  testFilter: string;
}

export const runState = (run: GameRun): GameCheckState => {
  const s = run.checks.map((c) => c.state);
  if (s.includes('running')) return 'running';
  if (s.includes('waiting')) return 'waiting';
  if (s.includes('failed')) return 'failed';
  if (s.includes('stopped')) return 'stopped';
  if (s.includes('blocked')) return 'blocked';
  return 'passed';
};
