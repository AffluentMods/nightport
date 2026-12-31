// The app's own check results as evidence for a review. Only finished runs, and nothing a run didn't really say.
import type { Speed } from '../games/speed';
import type { GameCheckResult, GameRun } from '../shared/game';
import type { VerifyResult, VerifyRun } from '../shared/verification';
import type { CheckFact, EvidenceFact } from './review';

/**
 * A pass over tests that were left out is no pass: nobody knows whether the one that counts was among them. A failure
 * stays one, however little ran.
 */
function fact(c: VerifyResult | GameCheckResult): CheckFact {
  const { ran, partly } = c as Partial<GameCheckResult>;
  const counted = 'tests' in c ? c.tests : null;
  const whole =
    // Green because nothing ran, or not all of it did.
    (!counted || (counted.passed > 0 && counted.skipped === 0)) &&
    // Tests asked for by name that never ran, tests the engine left out, or no word on which ones ran.
    (ran ? ran.passed > 0 && ran.left === 0 && ran.unmatched.length === 0 : !partly);
  const tests = ran?.filter || undefined;
  return { id: c.id, state: c.state === 'passed' && !whole ? 'blocked' : c.state, ...(tests ? { tests } : {}) };
}

/**
 * Null while it still runs. `drove` says for each check what it presses the app with, as the project set it up and I
 * agreed to. A check that isn't in it answers for nothing that has to be done with a keyboard, a controller or a finger.
 */
export const runFact = (
  run: VerifyRun | GameRun,
  drove: Readonly<Record<string, CheckFact['drove']>> = {},
): EvidenceFact['run'] =>
  run.endedAt === null
    ? null
    : {
        id: run.id,
        checks: run.checks.map((c) => {
          const by = Object.hasOwn(drove, c.id) ? drove[c.id] : undefined;
          return { ...fact(c), ...(by ? { drove: by } : {}) };
        }),
      };

/**
 * Frame times of one build, played the same way more than once, as readSpeed() read them. The middle run counts, and
 * how far the runs lie apart is the noise. A tool that only wrote averages can't answer for frame times.
 */
export function speedFact(runs: readonly Speed[]): Pick<EvidenceFact, 'measures' | 'spread'> {
  if (!runs.length || runs.some((r) => r.averages)) return { measures: {}, spread: {} };
  const of = (pick: (r: Speed) => number) => {
    const l = runs.map(pick).sort((a, b) => a - b);
    return { middle: l[Math.floor(l.length / 2)]!, apart: Number((l.at(-1)! - l[0]!).toFixed(9)) };
  };
  const p95 = of((r) => r.p95);
  const worst = of((r) => r.worst);
  return {
    measures: { frameP95Ms: p95.middle, frameWorstMs: worst.middle },
    spread: runs.length > 1 ? { frameP95Ms: p95.apart, frameWorstMs: worst.apart } : {},
  };
}
