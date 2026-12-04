import { describe, expect, it } from 'vitest';
import { matchesAll, searchWords } from '../../src/settingsSearch';

describe('settings search', () => {
  it('looks for every word, ignoring one-letter ones unless that is all there is', () => {
    expect(searchWords('  Pair a Phone ')).toEqual(['pair', 'phone']);
    expect(searchWords('a')).toEqual(['a']);
    expect(searchWords('')).toEqual([]);
  });

  it('a section matches only with every word in it, in any case and order', () => {
    expect(matchesAll('Phone access: Pair a phone', ['phone', 'pair'])).toBe(true);
    expect(matchesAll('Phone access', ['phone', 'claude'])).toBe(false);
  });
});
