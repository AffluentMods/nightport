import { describe, expect, it } from 'vitest';
import { commandRank } from '../../src/fuzzy';

const best = (query: string, labels: string[]) =>
  labels
    .map((label) => ({ label, s: commandRank(query, { label }) }))
    .filter((x): x is { label: string; s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s)
    .map((x) => x.label);

describe('what Ctrl+K puts first', () => {
  it('the words as typed, before letters scattered over a longer row', () => {
    expect(best('shop', ['New worktree chat in Social hopper', 'Fix the shop page', 'Shop', 'Workshop notes'])).toEqual(
      ['Shop', 'Fix the shop page', 'Workshop notes', 'New worktree chat in Social hopper'],
    );
  });

  it('words in any order, and rows that match as well keep their order', () => {
    expect(best('page shop', ['Newer: shop page', 'Older: shop page', 'Settings'])).toEqual([
      'Newer: shop page',
      'Older: shop page',
    ]);
  });
});
