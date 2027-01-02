import { describe, expect, it } from 'vitest';
import { verdictOf } from '../../electron/chat/huddle';
import type { HuddleEntry, HuddleState } from '../../electron/shared/types';
import { foldedUpTo, parseHuddleReply, pointOf, standingOf } from '../../src/huddle-stand';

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

describe('parseHuddleReply', () => {
  it('hides AGREE and DISAGREE lines at the end and formats plain-word labels', () => {
    expect(parseHuddleReply('A quiet line works.\nAGREE')).toEqual({
      body: 'A quiet line works.',
      verdict: 'agree',
      point: '',
      label: 'Agrees',
      copyText: 'A quiet line works.',
    });

    expect(parseHuddleReply('People may plan a trip on old data.\nDISAGREE: show a banner after 3 hours')).toEqual({
      body: 'People may plan a trip on old data.',
      verdict: 'disagree',
      point: 'show a banner after 3 hours',
      label: 'Disagrees: show a banner after 3 hours',
      copyText: 'People may plan a trip on old data.',
    });

    expect(parseHuddleReply('Still risky.\nDISAGREE')).toEqual({
      body: 'Still risky.',
      verdict: 'disagree',
      point: '',
      label: 'Disagrees',
      copyText: 'Still risky.',
    });
  });

  it('handles trailing spaces, blank lines, and markdown wrappers around the control line', () => {
    expect(parseHuddleReply('Ship it.\n\n**AGREE**   \n   ')).toEqual({
      body: 'Ship it.',
      verdict: 'agree',
      point: '',
      label: 'Agrees',
      copyText: 'Ship it.',
    });

    expect(parseHuddleReply('Keep it.\n\n> **DISAGREE: C# build needs > 3 retries**  \n  ')).toEqual({
      body: 'Keep it.',
      verdict: 'disagree',
      point: 'C# build needs > 3 retries',
      label: 'Disagrees: C# build needs > 3 retries',
      copyText: 'Keep it.',
    });

    expect(parseHuddleReply('Not yet.\n**DISAGREE**: add a migration check')).toEqual({
      body: 'Not yet.',
      verdict: 'disagree',
      point: 'add a migration check',
      label: 'Disagrees: add a migration check',
      copyText: 'Not yet.',
    });
  });

  it('turns a bare AGREE or DISAGREE reply into plain words without raw tokens', () => {
    expect(parseHuddleReply('AGREE')).toEqual({
      body: '',
      verdict: 'agree',
      point: '',
      label: 'Agrees, nothing to add',
      copyText: 'Agrees, nothing to add',
    });

    expect(parseHuddleReply('  **AGREE**  \n')).toEqual({
      body: '',
      verdict: 'agree',
      point: '',
      label: 'Agrees, nothing to add',
      copyText: 'Agrees, nothing to add',
    });

    expect(parseHuddleReply('DISAGREE: show a banner after 3 hours')).toEqual({
      body: '',
      verdict: 'disagree',
      point: 'show a banner after 3 hours',
      label: 'Disagrees: show a banner after 3 hours',
      copyText: 'Disagrees: show a banner after 3 hours',
    });
  });

  it('hides partial control lines split across chunks while streaming', () => {
    // AGREE split across two chunks after body text.
    expect(parseHuddleReply('A quiet line works.\nAG', { streaming: true })).toEqual({
      body: 'A quiet line works.',
      verdict: null,
      point: '',
      label: null,
      copyText: 'A quiet line works.',
    });
    expect(parseHuddleReply('A quiet line works.\nAGREE', { streaming: true })).toEqual({
      body: 'A quiet line works.',
      verdict: 'agree',
      point: '',
      label: 'Agrees',
      copyText: 'A quiet line works.',
    });

    // DISAGREE: <point> split mid-keyword and mid-point.
    expect(parseHuddleReply('Old data misleads.\nDIS', { streaming: true })).toEqual({
      body: 'Old data misleads.',
      verdict: null,
      point: '',
      label: null,
      copyText: 'Old data misleads.',
    });
    expect(parseHuddleReply('Old data misleads.\nDISAGREE', { streaming: true })).toEqual({
      body: 'Old data misleads.',
      verdict: 'disagree',
      point: '',
      label: 'Disagrees',
      copyText: 'Old data misleads.',
    });
    expect(parseHuddleReply('Old data misleads.\nDISAGREE: show a ban', { streaming: true })).toEqual({
      body: 'Old data misleads.',
      verdict: 'disagree',
      point: 'show a ban',
      label: 'Disagrees: show a ban',
      copyText: 'Old data misleads.',
    });

    // Bare AGREE split across two chunks never flashes raw "AG".
    expect(parseHuddleReply('AG', { streaming: true })).toEqual({
      body: '',
      verdict: null,
      point: '',
      label: null,
      copyText: '',
    });
    expect(parseHuddleReply('AGREE', { streaming: true })).toEqual({
      body: '',
      verdict: 'agree',
      point: '',
      label: 'Agrees, nothing to add',
      copyText: 'Agrees, nothing to add',
    });

    // Markdown wrapper split across chunks.
    expect(parseHuddleReply('Fine.\n**', { streaming: true }).body).toBe('Fine.');
    expect(parseHuddleReply('Fine.\n**AG', { streaming: true })).toEqual({
      body: 'Fine.',
      verdict: null,
      point: '',
      label: null,
      copyText: 'Fine.',
    });
    expect(parseHuddleReply('Fine.\n**AGREE**', { streaming: true })).toEqual({
      body: 'Fine.',
      verdict: 'agree',
      point: '',
      label: 'Agrees',
      copyText: 'Fine.',
    });

    // Normal prose that briefly starts with a prefix restores once more text arrives.
    expect(parseHuddleReply('Note:\nAgree', { streaming: true })).toEqual({
      body: 'Note:',
      verdict: null,
      point: '',
      label: null,
      copyText: 'Note:',
    });
    expect(parseHuddleReply('Note:\nAgreement was reached yesterday.', { streaming: true })).toEqual({
      body: 'Note:\nAgreement was reached yesterday.',
      verdict: null,
      point: '',
      label: null,
      copyText: 'Note:\nAgreement was reached yesterday.',
    });

    // Once a newline terminates a short non-verdict line, streaming shows it normally.
    expect(parseHuddleReply('Note:\nAG\n', { streaming: true }).body).toBe('Note:\nAG\n');
  });

  it('hides uppercase AGREE and DISAGREE lines in every form without losing trailing words', () => {
    expect(parseHuddleReply('Good summary.\nDISAGREE because of cost')).toEqual({
      body: 'Good summary.',
      verdict: 'disagree',
      point: 'because of cost',
      label: 'Disagrees: because of cost',
      copyText: 'Good summary.',
    });
    expect(pointOf('Good summary.\nDISAGREE because of cost')).toBe('because of cost');

    expect(parseHuddleReply('Good summary.\n**DISAGREE** because of cost')).toEqual({
      body: 'Good summary.',
      verdict: 'disagree',
      point: 'because of cost',
      label: 'Disagrees: because of cost',
      copyText: 'Good summary.',
    });

    expect(parseHuddleReply('Good summary.\nAGREE with the plan')).toEqual({
      body: 'Good summary.',
      verdict: 'agree',
      point: '',
      label: 'Agrees: with the plan',
      copyText: 'Good summary.',
    });

    expect(parseHuddleReply('AGREE with the plan')).toEqual({
      body: '',
      verdict: 'agree',
      point: '',
      label: 'Agrees: with the plan',
      copyText: 'Agrees: with the plan',
    });

    expect(parseHuddleReply('DISAGREE (too expensive)')).toEqual({
      body: '',
      verdict: 'disagree',
      point: '(too expensive)',
      label: 'Disagrees: (too expensive)',
      copyText: 'Disagrees: (too expensive)',
    });
  });

  it('keeps normal writing visible when the app still counts the last line as a vote', () => {
    expect(parseHuddleReply('Agree that the cache goes first.')).toEqual({
      body: 'Agree that the cache goes first.',
      verdict: 'agree',
      point: '',
      label: 'Agrees',
      copyText: 'Agree that the cache goes first.',
    });

    expect(parseHuddleReply('Good point.\nAgree with Alice about the cache.')).toEqual({
      body: 'Good point.\nAgree with Alice about the cache.',
      verdict: 'agree',
      point: '',
      label: 'Agrees',
      copyText: 'Good point.\nAgree with Alice about the cache.',
    });

    expect(parseHuddleReply('Good point.\nDisagree with skipping tests.')).toEqual({
      body: 'Good point.\nDisagree with skipping tests.',
      verdict: 'disagree',
      point: 'with skipping tests.',
      label: 'Disagrees',
      copyText: 'Good point.\nDisagree with skipping tests.',
    });
  });

  it('leaves replies without a vote or with agree/disagree mid-sentence untouched', () => {
    const samples = [
      'A quiet line under the list is enough.',
      'I agree with most of it.\nLet us see.',
      'We agree on the cache limit.',
      'I disagree: keep the retry.',
      'Disagreeing on one detail, let us check.',
      'Agreement was reached yesterday.',
      'They will AGREE once we add tests.',
      'Example:\n```\nAGREE\n```',
    ];
    for (const text of samples) {
      expect(parseHuddleReply(text)).toEqual({
        body: text,
        verdict: null,
        point: '',
        label: null,
        copyText: text,
      });
    }
  });

  it('matches electron/chat/huddle verdictOf on every last-line form', () => {
    const cases: string[] = [
      'Body.\nAGREE',
      'Body.\nAGREE   \n  ',
      'Body.\n**AGREE**',
      'Body.\nAGREE with the plan',
      'Body.\nAGREE: ship it',
      'AGREE',
      'Body.\nDISAGREE',
      'Body.\nDISAGREE: show a banner after 3 hours',
      'Body.\nDISAGREE because of cost',
      'Body.\n**DISAGREE** because of cost',
      'Body.\n> **DISAGREE: C# build needs > 3 retries**',
      'Body.\nDISAGREE. Too slow.',
      'Body.\nAgree.',
      'Body.\nDisagree: too slow',
      'Body.\nAgree that the cache goes first.',
      'Body.\nDisagree with skipping tests.',
      'Body.\nAgree-ish, maybe',
      'Body.\nI agree with most of it.',
      'Body.\nWe disagree on the cache.',
      'Body.\nDisagreeing on one detail.',
      'Body.\nAgreement reached.',
      'Body.\nAGREE_token',
      'Body.\n```\nAGREE\n```',
      'Just a plain reply.',
    ];
    expect(cases.length).toBeGreaterThanOrEqual(15);
    for (const text of cases) {
      const appVerdict = verdictOf(text);
      const view = parseHuddleReply(text);
      expect(view.verdict, text).toBe(appVerdict);
      if (appVerdict) {
        expect(view.label, text).toBeTruthy();
      } else {
        expect(view.label, text).toBeNull();
        expect(view.body, text).toBe(text);
      }
    }
  });
});
