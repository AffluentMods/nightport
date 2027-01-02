import { describe, expect, it } from 'vitest';
import type { PlanUsage } from '../../electron/shared/types';
import { goOnText, isGoOn, isPlanUsedUp, isUsageLimit, planBackAt } from '../../electron/shared/trouble';

const NOW = Date.UTC(2026, 11, 25, 12);
const hours = (h: number) => new Date(NOW + h * 3_600_000).toISOString();
const plan = (...w: [number, string | null][]): PlanUsage => ({
  available: true,
  plan: 'max',
  windows: w.map(([usedPercent, resetsAt], i) => ({ id: `w${i}`, label: `Window ${i}`, usedPercent, resetsAt })),
  note: null,
  checkedAt: NOW,
});

describe('when a used-up plan is back', () => {
  it('is when the window that is used up resets, not the others', () => {
    expect(planBackAt(plan([100, hours(3)], [40, hours(90)]), NOW)).toBe(NOW + 3 * 3_600_000);
  });
  it('is the later one when two are used up', () => {
    expect(planBackAt(plan([100, hours(3)], [100, hours(90)]), NOW)).toBe(NOW + 90 * 3_600_000);
  });
  it('is not guessed: nothing used up, already reset, or no time given', () => {
    expect(planBackAt(plan([92, hours(3)]), NOW)).toBeNull();
    expect(planBackAt(plan([100, hours(-1)]), NOW)).toBeNull();
    expect(planBackAt(plan([100, hours(3)], [100, null]), NOW)).toBeNull();
    expect(planBackAt(null, NOW)).toBeNull();
    expect(planBackAt({ ...plan([100, hours(3)]), available: false }, NOW)).toBeNull();
  });
});

it('knows a used-up plan from another error, and its own message from others', () => {
  expect(isUsageLimit("You've hit your usage limit")).toBe(true);
  expect(isUsageLimit('The process closed unexpectedly')).toBe(false);
  expect(isGoOn(goOnText('Fix the login'))).toBe(true);
  expect(goOnText('Fix the login')).toContain('Fix the login');
  expect(goOnText(null)).not.toContain('last message');
  expect(goOnText('x'.repeat(5000)).length).toBeLessThan(2000);
  expect(isGoOn('Check the build')).toBe(false);
});

it('a used-up plan is one of mine, not the limit of a key or any other error', () => {
  for (const p of ['claude', 'codex', 'gemini'] as const)
    expect(isPlanUsedUp(p, "You've hit your usage limit"), p).toBe(true);
  expect(isPlanUsedUp('api', '429 Too many requests')).toBe(false);
  expect(isPlanUsedUp('claude', 'The connection was closed')).toBe(false);
});
