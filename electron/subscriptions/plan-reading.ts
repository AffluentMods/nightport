// A plan's usage reading that failed (the program didn't answer this once) doesn't wipe the last good
// one: the numbers stay, with the time they were read, until their windows have reset.
import type { PlanUsage } from '../shared/types';

/** Past this, a reading says nothing about now. */
const KEEP_MS = 6 * 60 * 60_000;

/** When a plan was last asked about, whether it answered or not. */
export const askedAt = (p: PlanUsage): number => p.triedAt ?? p.checkedAt;

/**
 * How full a plan is, for the budget check, which counts from it: the week's limit, else the fullest.
 * Null when nothing new was read; a reading that was only kept would wipe what was counted since.
 */
export function freshPercent(plan: PlanUsage): number | null {
  if (!plan.available || !plan.windows.length || plan.triedAt !== undefined) return null;
  const week = plan.windows.find((w) => /week/i.test(`${w.id} ${w.label}`));
  return (week ?? plan.windows.reduce((a, b) => (b.usedPercent > a.usedPercent ? b : a))).usedPercent;
}

export function keepReading(was: PlanUsage | null, now: PlanUsage): PlanUsage {
  if (now.available || !was?.available || now.checkedAt - was.checkedAt > KEEP_MS) return now;
  const windows = was.windows.filter((w) => !w.resetsAt || Date.parse(w.resetsAt) > now.checkedAt);
  return windows.length ? { ...was, windows, triedAt: now.checkedAt } : now;
}
