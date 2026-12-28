import { describe, expect, it } from 'vitest';
import type { HuddleEntry, HuddleState } from '../../electron/shared/types';
import { foldedUpTo, pointOf, standingOf } from '../../src/huddle-stand';

const said = (from: HuddleEntry['from'], round: number, text: string): HuddleEntry => ({ from, round, text, at: 0 });
const state = (more: Partial<HuddleState>) =>
  ({ members: [1, 2, 3], verdicts: {}, entries: [said('affluent', 0, 'Banner?')], ...more }) as HuddleState;

describe('where a huddle stands', () => {
  it('reads the one open point from the last line', () => {
    expect(pointOf('Old data misleads.\n\n**DISAGREE: show a banner after 3 hours**')).toBe(
      'show a banner after 3 hours',
    );
    expect(pointOf('DISAGREE')).toBe('');
    expect(pointOf('I disagree: no')).toBe('');
  });

  it('says who agrees, who does not and why, and leaves out one that is gone', () => {
    const entries = [
      said('affluent', 0, 'Banner?'),
      said(1, 1, 'A line.'),
      said(2, 1, 'A banner.\nDISAGREE: an older point'),
      said(1, 2, 'AGREE'),
      said(2, 2, 'DISAGREE: show a banner'),
    ];
    expect(standingOf(state({ entries, verdicts: { 1: 'agree', 2: 'disagree', 3: null } }))).toEqual({
      agree: [1],
      open: [{ id: 2, point: 'show a banner' }],
      quiet: [3],
      total: 3,
    });
    expect(standingOf(state({ entries, verdicts: { 1: 'agree', 2: 'disagree' }, out: { 3: 'limit' } }))).toMatchObject({
      quiet: [],
      total: 2,
    });
  });

  it('is nothing before the first vote and once it is written up, until I write again', () => {
    expect(standingOf(state({}))).toBeNull();
    const done = [said('affluent', 0, 'Banner?'), { ...said('nightport', 2, 'A line.'), kind: 'outcome' as const }];
    const verdicts = { 1: 'agree', 2: 'agree', 3: 'agree' } as const;
    expect(standingOf(state({ entries: done, verdicts }))).toBeNull();
    expect(standingOf(state({ entries: [...done, said('affluent', 2, 'And dark?')], verdicts }))).not.toBeNull();
  });

  it('folds all but the last two rounds that were answered', () => {
    const upTo = (n: number) => foldedUpTo(Array.from({ length: n }, (_, i) => said(1, i + 1, 'x')));
    expect([0, 1, 2, 3, 5].map(upTo)).toEqual([0, 0, 0, 1, 3]);
  });
});
