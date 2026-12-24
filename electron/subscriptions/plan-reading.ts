// A plan's usage reading that failed (the program didn't answer this once) doesn't wipe the last good
// one: the numbers stay, with the time they were read, until their windows have reset.
import type { PlanUsage } from '../shared/types';

/** Past this, a reading says nothing about now. */
const KEEP_MS = 6 * 60 * 60_000;

/** When a plan was last asked about, whether it answered or not. */
export const askedAt = (p: PlanUsage): number => p.triedAt ?? p.checkedAt;

export function keepReading(was: PlanUsage | null, now: PlanUsage): PlanUsage {
  if (now.available || !was?.available || now.checkedAt - was.checkedAt > KEEP_MS) return now;
  const windows = was.windows.filter((w) => !w.resetsAt || Date.parse(w.resetsAt) > now.checkedAt);
  return windows.length ? { ...was, windows, triedAt: now.checkedAt } : now;
}
