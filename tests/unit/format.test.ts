import { describe, expect, it } from 'vitest';
import { formatWhen } from '../../src/format';

describe('formatWhen', () => {
  const now = Date.parse('2026-11-16T20:00:00Z');

  it('reads SQLite UTC times and says recent ones in words', () => {
    expect(formatWhen('2026-11-16 19:59:40', now)).toBe('Just now');
    expect(formatWhen('2026-11-16 19:59:00', now)).toBe('1 minute ago');
    expect(formatWhen('2026-11-16 19:15:00', now)).toBe('45 minutes ago');
    expect(formatWhen('2026-11-16 17:00:00', now)).toBe('3 hours ago');
  });

  it('shows older times as a local date', () => {
    const out = formatWhen('2026-11-10 08:30:00', now);
    expect(out).not.toMatch(/ago|now/);
    expect(out).toMatch(/2026/);
  });

  it('passes through anything it cannot read', () => {
    expect(formatWhen('not a date', now)).toBe('not a date');
  });
});
