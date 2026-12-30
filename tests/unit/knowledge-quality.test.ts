import { expect, test } from 'vitest';
import { evidenceSummary } from '../../electron/knowledge/quality';
test('evidence keeps unavailable checks and review decisions out of verified totals', () => {
  expect(evidenceSummary([])).toBe('No evidence requested');
  expect(evidenceSummary([{ state: 'skipped' }])).toBe('1 blocked');
  expect(
    evidenceSummary([
      { state: 'old' },
      { state: 'holds' },
      { state: 'look' },
      { state: 'yours' },
      { state: 'missing' },
      { state: 'fails' },
      { state: 'holds' },
    ]),
  ).toBe('2 verified, 1 failed, 1 missing, 1 outdated, 1 awaiting review, 1 awaiting your decision');
});
