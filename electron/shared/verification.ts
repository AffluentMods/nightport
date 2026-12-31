// The checks a project that is not a game brings along: its type check, lint, tests and build. Shapes and words only;
// electron/workspaces does the work. Nothing here runs by itself: a plan is shown, and I say which of it runs.

export const VERIFY_KINDS = ['types', 'lint', 'tests', 'build'] as const;
export type VerifyKind = (typeof VERIFY_KINDS)[number];

export const VERIFY_NAMES: Record<VerifyKind, string> = {
  types: 'Type check',
  lint: 'Lint',
  tests: 'Tests',
  build: 'Build',
};

/** Something of the project's own that a check runs, as it is written there. */
export interface VerifyScript {
  name: string;
  text: string;
}

export interface VerifyCheck {
  /** Stays the same while the check does: "node:apps/web:lint". */
  id: string;
  kind: VerifyKind;
  title: string;
  /** Where it runs, from the project's folder; '' is that folder itself. */
  folder: string;
  /** What is typed for it. */
  command: string;
  /** The project's own scripts behind that command, with the ones they call. */
  scripts: VerifyScript[];
  /** It is ended after this long. */
  minutes: number;
  /** What it may do besides checking: "Changes files". */
  warnings: string[];
  /** Why it can't run here yet; null when it can. */
  blocked: string | null;
  /** Ticked at first: it only looks, and nothing speaks against it. */
  selected: boolean;
}

/** What could run, for me to look at. Good for one yes, and only for a while. */
export interface VerifyPlan {
  id: string;
  projectId: number;
  /** The chat that asked; null when I opened it from the project. */
  chatId: number | null;
  asked: 'me' | 'chat';
  expiresAt: number;
  checks: VerifyCheck[];
  /** Checks found beyond the ones listed. */
  more: number;
}

export type VerifyState = 'waiting' | 'running' | 'passed' | 'failed' | 'blocked' | 'stopped';

export interface VerifyProblem {
  kind: 'error' | 'warning';
  /** From the project's folder where it can be. */
  file: string;
  line: number | null;
  text: string;
}

/** What a check left behind to go by. */
export interface VerifyResult {
  id: string;
  kind: VerifyKind;
  title: string;
  folder: string;
  command: string;
  state: VerifyState;
  startedAt: number | null;
  ms: number | null;
  exitCode: number | null;
  /** One line: "33 passed, 1 skipped". */
  summary: string;
  /** As the test program counted them; null when it didn't say. */
  tests: { passed: number; failed: number; skipped: number } | null;
  /** The first ones; `more` counts the rest. */
  problems: VerifyProblem[];
  more: number;
  /** The end of what it wrote, when it failed. Keys and passwords are taken out. */
  ending: string;
  /** Files of the project it changed itself, the first ones; null when git can't say. */
  touched: string[] | null;
  /** Those beyond them. */
  touchedMore: number;
  /**
   * Files that changed since it started, those it wrote itself among them. null: nobody can tell (no git, or a run from
   * before this was kept). Only the newest answer of each check has it.
   */
  changed?: number | null;
}

/** One yes of mine, and what came of it. */
export interface VerifyRun {
  id: string;
  projectId: number;
  chatId: number | null;
  asked: 'me' | 'chat';
  startedAt: number;
  endedAt: number | null;
  /** The commit it stood on; null without git. */
  commit: string | null;
  checks: VerifyResult[];
}

export const verifyState = (run: VerifyRun): VerifyState => {
  const s = run.checks.map((c) => c.state);
  for (const one of ['running', 'waiting', 'failed', 'stopped', 'blocked'] as const) if (s.includes(one)) return one;
  return 'passed';
};
