// What a piece of work has to show before it counts as done, and how far it got. Shapes, rules and words only, with
// nothing of an engine in them, so WeldBox can use them as they are. Three kinds of yes are never mixed up: what
// Nightport measured itself, what a chat that didn't build it looked at, and what I said.

export const PROOF_WAYS = ['run', 'picture', 'speed', 'device', 'person'] as const;
/**
 * run: the project's own checks pass. picture: the thing running, looked at by somebody who didn't make it. speed:
 * a file of frame times, measured here. device: it ran on a real phone or headset. person: only I can say.
 */
export type ProofWay = (typeof PROOF_WAYS)[number];

export const PROOF_NAMES: Record<ProofWay, string> = {
  run: 'Checks',
  picture: 'Picture',
  speed: 'Speed',
  device: 'Device',
  person: 'Your word',
};

/** One thing it has to show. */
export interface ProofAsk {
  /** Its number, from 1. */
  n: number;
  what: string;
  by: ProofWay;
  /** run: the checks that have to pass, by id; empty for the quick ones. */
  checks: string[];
  /**
   * run: only these tests, as the engine takes the filter, said before they ran. Left out: every test the project has.
   * Of its checks, it narrows tests and playtests alone.
   */
  tests?: string;
  /** When those tests were named: a run from before it can't answer. */
  since?: number;
  /** speed: the frames a second it has to hold. */
  fps: number | null;
}

/**
 * missing: nothing is there yet. old: it was shown, and the work changed since. look: shown, and somebody who didn't
 * build it has to look. yours: only I can say. skipped: it can't be shown here, and `why` says so.
 */
export type ProofState = 'holds' | 'fails' | 'missing' | 'old' | 'look' | 'yours' | 'skipped';

/** Who a yes or no comes from. */
export type ProofSays = 'measured' | 'chat' | 'me';

export interface ProofPoint extends ProofAsk {
  state: ProofState;
  says: ProofSays | null;
  /** The chat whose word it is, when it is one's. */
  who: string | null;
  /** One line on how it stands. */
  why: string;
  at: number | null;
  /** What was shown for it, as the chat named the file. */
  file: string | null;
  /** That file is a picture the window can show. */
  picture: boolean;
  device: string | null;
  /** Without git nobody can tell whether the work changed since. */
  unsure: boolean;
}

/** fails: something is wrong. open: something isn't shown yet. yours: the rest waits for me, or can't be shown here. */
export type ProofVerdict = 'fails' | 'open' | 'yours' | 'holds';

export interface ProofView {
  id: number;
  projectId: number;
  title: string;
  /** Who builds it; null when that chat is gone. */
  chatId: number | null;
  builder: string | null;
  /** The team whose list it is on, ended or not; null for a chat's own. Every list counts its tasks from 1. */
  teamId: number | null;
  /** Its number on that team's work list; null for a chat's own. */
  task: number | null;
  points: ProofPoint[];
  verdict: ProofVerdict;
  /** Something that holds shows it running. Building alone never does. */
  seen: boolean;
  /** Times it went back to its builder. */
  rounds: number;
  startedAt: number;
  endedAt: number | null;
}

/** The checks a test filter narrows. A build or a package is always the whole one. */
export const NARROWED: ReadonlySet<string> = new Set(['tests', 'playtests']);

/** Things one piece of work can be asked to show. */
export const MAX_ASKS = 8;
/** What failed goes back to its builder this often, then I hear of it instead. */
export const MAX_ROUNDS = 3;

export function proofVerdict(points: readonly Pick<ProofPoint, 'state'>[]): ProofVerdict {
  const has = (...s: ProofState[]) => points.some((p) => s.includes(p.state));
  if (has('fails')) return 'fails';
  if (has('missing', 'old', 'look')) return 'open';
  return has('yours', 'skipped') ? 'yours' : 'holds';
}

/** Whether anything that holds shows it running. `running`: the checks that start it. */
export const seenRunning = (points: readonly ProofPoint[], running: ReadonlySet<string>): boolean =>
  points.some((p) => p.state === 'holds' && (p.by !== 'run' || p.checks.some((c) => running.has(c))));

/** "3 of 5 shown", and what that is worth: a good build is never called more than that. */
export function proofWords(v: Pick<ProofView, 'points' | 'verdict' | 'seen'>): string {
  const n = v.points.filter((p) => p.state === 'holds').length;
  const all = v.points.length;
  const waits = v.points.filter((p) => p.state === 'yours').length;
  const skipped = v.points.filter((p) => p.state === 'skipped').length;
  // Which ones stands at the point itself.
  const some = v.points.some((p) => p.state === 'holds' && p.tests) ? ' (some tests only)' : '';
  if (v.verdict === 'fails') return `${v.points.filter((p) => p.state === 'fails').length} of ${all} not right yet`;
  if (v.verdict === 'open') return `${n} of ${all} shown`;
  const unseen = v.seen ? '' : '. Nobody has seen it running yet';
  if (v.verdict === 'holds') return `${all === 1 ? 'What it had to show holds' : `All ${all} hold`}${some}${unseen}`;
  return (
    [
      `${n} of ${all} hold${some}`,
      waits ? `${waits} ${waits === 1 ? 'waits' : 'wait'} for you` : '',
      skipped ? `${skipped} couldn't be shown here` : '',
    ]
      .filter(Boolean)
      .join(', ') + unseen
  );
}
