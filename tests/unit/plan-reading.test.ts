import { describe, expect, it } from 'vitest';
import type { PlanUsage } from '../../electron/shared/types';
import { askedAt, freshPercent, keepReading } from '../../electron/subscriptions/plan-reading';

const T = Date.parse('2026-12-22T12:00:00Z');
const good: PlanUsage = {
  available: true,
  plan: 'max',
  windows: [
    { id: '5h', label: '5-hour window', usedPercent: 40, resetsAt: '2026-12-22T14:00:00Z' },
    { id: 'w', label: 'Weekly', usedPercent: 70, resetsAt: '2026-12-25T00:00:00Z' },
  ],
  note: null,
  checkedAt: T,
};
const none = (at: number): PlanUsage => ({
  available: false,
  plan: null,
  windows: [],
  note: 'No answer.',
  checkedAt: at,
});

describe('a usage reading that failed', () => {
  it('keeps the last good numbers, says when they are from, and is not asked again at once', () => {
    const kept = keepReading(good, none(T + 60_000));
    expect(kept).toMatchObject({ available: true, checkedAt: T, triedAt: T + 60_000 });
    expect(askedAt(kept)).toBe(T + 60_000);
    const fresh = { ...good, checkedAt: T + 120_000 };
    expect(keepReading(kept, fresh)).toBe(fresh);
  });

  it('drops a window that has reset since, and numbers too old to mean anything', () => {
    expect(keepReading(good, none(T + 3 * 3600_000)).windows.map((w) => w.id)).toEqual(['w']);
    expect(keepReading(good, none(T + 7 * 3600_000)).available).toBe(false);
    expect(keepReading(null, none(T)).available).toBe(false);
  });

  it('is nothing new for the budget check, which counts from the last one that was really read', () => {
    expect(freshPercent(good)).toBe(70);
    expect(freshPercent({ ...good, windows: good.windows.slice(0, 1) })).toBe(40);
    expect(freshPercent(keepReading(good, none(T + 60_000)))).toBeNull();
    expect(freshPercent(none(T))).toBeNull();
  });
});
