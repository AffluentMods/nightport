import { describe, expect, it } from 'vitest';
import { evidenceSummary } from '../../electron/knowledge/quality';
import { readSpeed } from '../../electron/games/speed';
import { runFact, speedFact } from '../../electron/quality-review/facts';
import {
  CHAT_MOVE,
  reviewPoints,
  startReview,
  stepReview,
  type EvidenceFact,
  type Facts,
  type Move,
  type ReviewPlanInput,
  type ReviewState,
} from '../../electron/quality-review/review';
import type { GameRun } from '../../electron/shared/game';
import { proofVerdict } from '../../electron/shared/proof';
import type { VerifyRun } from '../../electron/shared/verification';
import { PLAYBACKS, base, fix, gameLook, gamePlan, judge, pairsOf, say, show, tick, uiLook, uiPlan } from '../qa/quality-review/playbacks'; // prettier-ignore
import { playAtRandom } from '../qa/quality-review/random';

const MIN = 60_000;
const facts = (evidence: EvidenceFact[], minute: number, build: string, spent = 0, move: Move = tick): Facts => ({
  pairs: pairsOf(move, minute * MIN),
  now: minute * MIN,
  build,
  spent,
  evidence: new Map(evidence.map((e) => [e.id, e])),
});
/** Kept between two moves, as the app would. */
const kept = (s: ReviewState) => JSON.parse(JSON.stringify(s)) as ReviewState;

/** Several verdicts as one review. */
const words = (...l: Move[]) => ({
  type: 'review' as const,
  verdicts: l.flatMap(({ move }) => (move.type === 'review' ? move.verdicts : [])),
});

/** [minute, the project's build then, move, spent] */
type Step = [number, string, Move, number?];
function play(plan: ReviewPlanInput, evidence: EvidenceFact[], steps: Step[]) {
  let state = startReview(plan, 0);
  let refused: string | null = null;
  for (const [at, build, move, spent] of steps) {
    const was = JSON.stringify(state);
    const r = stepReview(state, move, facts(evidence, at, build, spent, move));
    expect(JSON.stringify(state)).toBe(was);
    state = kept(r.state);
    refused = r.refused;
  }
  return { state, refused, d: state.decision };
}
const end = (s: ReviewState) => s.decision.reason ?? s.decision.action;

describe('played from start to end', () => {
  it.each(PLAYBACKS)('$name', ({ plan, evidence, turns }) => {
    let state = startReview(plan, 0);
    for (const [i, t] of turns.entries()) {
      const r = stepReview(state, t.move, facts(evidence, t.at, t.build, t.spent, t.move));
      state = kept(r.state);
      const at = `move ${i + 1}: ${state.decision.why}`;
      expect([end(state), state.decision.keep], at).toEqual([t.next, t.keep ?? null]);
      if (t.refused) expect(r.refused).toContain(t.refused);
      else expect(r.refused, at).toBeNull();
    }
  });
});

const G0 = gameLook('g-0', 1, 10.4);
const G1 = gameLook('g-1', 21, 10.9);
const toRecheck: Step[] = [
  [3, 'g-0', base(['e-g-0'])],
  [20, 'g-1', fix('Contact shadows')],
];
const toReview: Step[] = [...toRecheck, [23, 'g-1', show(['e-g-1'])]];
const refusedAt = (evidence: EvidenceFact[], move: Move, build = 'g-1') => {
  const { refused, d } = play(gamePlan, evidence, [...toRecheck, [23, build, move]]);
  expect(d.action).toBe('recheck');
  return refused;
};

describe('the plan', () => {
  it('needs a check that can be answered here, setups that exist, and a target for speed', () => {
    const bad = (o: Partial<ReviewPlanInput>) => () => startReview({ ...gamePlan, ...o }, 0);
    const picture = gamePlan.asks[2]!;
    const setup = 'camera 3';
    expect(bad({ asks: [] })).toThrow('asks');
    expect(bad({ asks: gamePlan.asks.slice(3) })).toThrow('nothing here can tell');
    expect(bad({ asks: [{ ...picture, setup: 'camera 9' }] })).toThrow('names no setup');
    expect(bad({ asks: [{ what: 'Passes', about: 'task', using: 'none', by: 'run', setup }] })).toThrow('checks');
    expect(bad({ asks: [{ what: 'Fast', about: 'timing', by: 'speed', setup }] })).toThrow('target');
    expect(bad({ asks: [{ ...picture, checks: ['tests'] }] })).toThrow('only run');
    expect(bad({ asks: [picture, { ...picture, by: 'person', measure: gamePlan.asks[1]!.measure! }] })).toThrow(
      'measured',
    );
    expect(bad({ goal: ' ' })).toThrow('goal');
    const one = gamePlan.setups[0]!;
    expect(bad({ setups: [one, { ...one, name: 'again' }] })).toThrow('same under two names');
    expect(bad({ setups: [one, { ...one, scene: 'Other' }] })).toThrow('same name');
  });
});

describe('evidence that counts for nothing', () => {
  it('is not known, of something else, or made under other conditions', () => {
    expect(refusedAt([G0, G1], show(['made-up']))).toContain('no evidence');
    expect(refusedAt([G0, { ...G1, artifact: 'other-game' }], show(['e-g-1']))).toContain('something else');
    const { viewport } = G1.setup;
    const others: Partial<EvidenceFact['setup']>[] = [
      { scene: 'Arena/Camera_4' },
      { input: 'replay-07 seed 42' },
      { viewport: { ...viewport, width: 2560 } },
      { viewport: { ...viewport, height: 1081 } },
      { viewport: { ...viewport, scale: 2 } },
      { machine: 'faster PC, Shipping build' },
    ];
    for (const o of others)
      expect(refusedAt([G0, { ...G1, setup: { ...G1.setup, ...o } }], show(['e-g-1']))).toContain(
        'not made in a setup',
      );
  });

  it('is older than the fix, dated ahead, still running, or of a build that changed since', () => {
    expect(refusedAt([G0, { ...G1, at: 19 * MIN }], show(['e-g-1']))).toContain('older than the fix');
    expect(refusedAt([G0, { ...G1, at: 24 * MIN }], show(['e-g-1']))).toContain('later than now');
    const run = { id: 'r', checks: [{ id: 'start', state: 'running' as const }] };
    expect(refusedAt([G0, { ...G1, run }], show(['e-g-1']))).toContain('still running');
    expect(refusedAt([G0, G1], show(['e-g-1']), 'g-1b')).toContain('changed since the fix');
  });

  it('was used before, also under another name', () => {
    expect(refusedAt([G0, { ...G1, run: G0.run }], show(['e-g-1']))).toContain('used before');
    expect(refusedAt([G0, G1], show(['e-g-0']))).toContain('another build');
    const [w, n] = uiLook('ui-0', 1, 64) as [EvidenceFact, EvidenceFact];
    expect(play(uiPlan, [w, n], [[2, 'ui-0', base(['ui-0w', 'ui-0w'])]]).refused).toContain('named twice');
    const twin = { ...n, picture: w.picture };
    expect(play(uiPlan, [w, twin], [[2, 'ui-0', base(['ui-0w', 'ui-0n'])]]).refused).toContain('same picture');
  });

  it('of a candidate that was replaced stays used, and the replacing counts as a fix', () => {
    const steps: Step[] = [...toReview, [30, 'g-2', fix('Also the crates')], [32, 'g-2', show(['e-g-2'])]];
    const r = play(gamePlan, [G0, G1, gameLook('g-2', 31, 10.9, { run: G1.run })], steps);
    expect(r.refused).toContain('used before');
    expect(r.state.fixes).toHaveLength(2);
    expect(play(gamePlan, [G0, G1], [...steps.slice(0, 4), [33, 'g-3', fix('And')]]).refused).toContain('Only 2 fixes');
  });

  it('a fix that is no new build is none', () => {
    expect(play(gamePlan, [G0], [toRecheck[0]!, [20, 'g-0', fix('Nothing')]]).refused).toContain('one it had before');
    // The first fix undone, or shown again as the second.
    for (const build of ['g-0', 'g-1'])
      expect(play(gamePlan, [G0, G1], [...toReview, [30, build, fix('Again')]]).refused).toContain('one it had before');
  });

  it('three times in a row ends it, and a good one in between starts the count again', () => {
    const no: Step = [23, 'g-1', show(['made-up'])];
    expect(play(gamePlan, [G0, G1], [...toRecheck, no, no]).d.action).toBe('recheck');
    expect(play(gamePlan, [G0, G1], [...toRecheck, no, no, no]).d).toMatchObject({ reason: 'missing', keep: 'g-0' });
    expect(play(gamePlan, [G0, G1], [...toRecheck, no, no, toReview[2]!]).state.refused).toBe(0);
  });
});

describe('what a check has to have said', () => {
  const last = (o: Partial<EvidenceFact>) => play(gamePlan, [G0, { ...G1, ...o }], toReview).d;
  const run = (...checks: NonNullable<EvidenceFact['run']>['checks'][number][]) => ({ run: { id: 'r1', checks } });
  const start = { id: 'start', state: 'passed' } as const;

  it('a check that did not run, ran other tests or was stopped is a gap, never a pass', () => {
    const gaps: Partial<EvidenceFact>[] = [
      { run: null },
      run(start),
      run(start, { id: 'tests', state: 'passed' }),
      run(start, { id: 'tests', state: 'passed', tests: 'Menu' }),
      run(start, { id: 'tests', state: 'stopped', tests: 'Arena' }),
      { measures: {} },
      { measures: { frameP95Ms: Number.NaN } },
      { picture: null },
    ];
    for (const o of gaps) expect(last(o), JSON.stringify(o)).toMatchObject({ reason: 'missing', keep: 'g-0' });
  });

  it('a crash before anything was measured is worse, not a gap', () => {
    const crash = { ...run({ id: 'start', state: 'failed' }), measures: {}, picture: null };
    expect(last(crash)).toMatchObject({ reason: 'regression', asks: [1] });
  });

  it('small losses add up: the second fix is held against the baseline too', () => {
    const r = play(
      gamePlan,
      [G0, gameLook('g-1', 21, 11.4), gameLook('g-2', 41, 12.5)],
      [
        ...toReview,
        [26, 'g-1', judge('e-g-0', 'e-g-1', false, 'better')],
        [40, 'g-2', fix('More light')],
        [43, 'g-2', show(['e-g-2'])],
      ],
    );
    expect(r.d).toMatchObject({ reason: 'regression', asks: [2], keep: 'g-1' });
  });

  it('nothing is fixed when only checks were asked for and all of them pass', () => {
    const plan = { ...gamePlan, asks: gamePlan.asks.slice(0, 2) };
    expect(play(plan, [G0], toRecheck.slice(0, 1)).d).toMatchObject({ reason: 'already', keep: 'g-0' });
  });

  it('measured noise is no gain and no loss', () => {
    const plan = { ...gamePlan, asks: [gamePlan.asks[1]!] };
    const at = (ms: number) => end(play(plan, [gameLook('g-0', 1, 20), gameLook('g-1', 21, ms)], toReview).state);
    expect([19.6, 19.5, 13.6, 21.5, 21.6].map(at)).toEqual(['no-gain', 'fix', 'holds', 'no-gain', 'regression']);
  });
});

describe('the review', () => {
  const after = (move: Move, build = 'g-1') => play(gamePlan, [G0, G1], [...toReview, [26, build, move]]);
  const pair = (holds: boolean, compared: 'better' | 'same' | 'worse', o = {}) =>
    judge('e-g-0', 'e-g-1', holds, compared, o);

  it('is not for whoever built or fixed it', () => {
    expect(after(pair(true, 'better', { by: { kind: 'chat', id: 'builder' } })).refused).toContain('built it');
    const steps: Step[] = [
      toRecheck[0]!,
      [20, 'g-1', fix('Shadows', 'reviewer')],
      toReview[2]!,
      [26, 'g-1', pair(true, 'better')],
    ];
    expect(play(gamePlan, [G0, G1], steps).refused).toContain('built it');
  });

  it('is of the current pair and the current build, with a word on each picture and nothing else', () => {
    expect(after(pair(true, 'better'), 'g-1b').refused).toContain('changed since');
    // Checks are not a chat's to judge, and neither are comfort and real hardware.
    for (const ask of [1, 4, 5]) expect(after(pair(true, 'better', { ask })).refused).toContain('one verdict on each');
  });

  it('worse goes back to the one before, and the same is no gain even when it is called fine', () => {
    expect(after(pair(true, 'worse')).d).toMatchObject({ reason: 'regression', keep: 'g-0' });
    expect(after(pair(true, 'same')).d).toMatchObject({ reason: 'no-gain', keep: 'g-0' });
    expect(after(pair(false, 'same')).d).toMatchObject({ reason: 'no-gain', keep: 'g-0' });
  });

  it('is not asked for at all when the pictures did not change', () => {
    const same = play(gamePlan, [G0, { ...G1, picture: G0.picture }], toReview);
    expect(same.d).toMatchObject({ reason: 'no-gain', keep: 'g-0' });
  });

  it('can not find one picture better than itself', () => {
    const e = [...uiLook('ui-0', 1, 64, { picture: 'p' }), ...uiLook('ui-1', 6, 0, { picture: 'p' })];
    const r = (compared: 'better' | 'same') =>
      play(uiPlan, e, [
        [2, 'ui-0', base(['ui-0w', 'ui-0n'])],
        [5, 'ui-1', fix('Wraps')],
        [7, 'ui-1', show(['ui-1w', 'ui-1n'])],
        [9, 'ui-1', judge('ui-0n', 'ui-1n', true, compared)],
      ]);
    expect(r('better').refused).toContain('neither better nor worse');
    // A check got better, so the same picture that holds is enough.
    expect(r('same').d.reason).toBe('holds');
  });

  it('what held after the first fix may not be lost with the second', () => {
    const plan: ReviewPlanInput = {
      ...gamePlan,
      asks: [
        { what: 'On the ground', about: 'look', by: 'picture', setup: 'camera 3' },
        { what: 'Not flat', about: 'look', by: 'picture', setup: 'camera 3' },
      ],
    };
    const two = (before: string, now: string, a: boolean, b: boolean): Move => ({
      by: { kind: 'chat', id: 'reviewer' },
      move: words(judge(before, now, a, 'better', { ask: 1 }), judge(before, now, b, 'better', { ask: 2 })),
    });
    const r = play(
      plan,
      [G0, G1, gameLook('g-2', 41, 10.9)],
      [
        ...toReview,
        [26, 'g-1', two('e-g-0', 'e-g-1', true, false)],
        [40, 'g-2', fix('Light')],
        [43, 'g-2', show(['e-g-2'])],
        [46, 'g-2', two('e-g-1', 'e-g-2', false, true)],
      ],
    );
    expect(r.d).toMatchObject({ reason: 'regression', asks: [1], keep: 'g-1' });
  });
});

describe('both ways round', () => {
  const after = (move: Move, pairs = pairsOf(move, 26 * MIN)) => {
    const { state } = play(gamePlan, [G0, G1], toReview);
    return stepReview(state, move, { ...facts([G0, G1], 26, 'g-1'), pairs });
  };
  const looksOf = (m: Move) => (m.move.type === 'review' ? m.move.verdicts[0]!.looks : []);

  it('only the same answer both ways counts; anything else is no gain, and no loss', () => {
    const c = ['better', 'same', 'worse'] as const;
    for (const compared of c)
      for (const second of c)
        for (const holds of [true, false]) {
          const move = judge('e-g-0', 'e-g-1', true, compared, { again: { compared: second, holds } });
          const { decision } = after(move).state;
          const agree = { better: 'yours', same: 'no-gain', worse: 'regression' }[compared];
          const want = compared === second && holds ? agree : 'no-gain';
          expect(decision.reason, `${compared} ${second} ${holds}`).toBe(want);
          expect(decision.keep).toBe(want === 'yours' ? 'g-1' : 'g-0');
        }
  });

  it('is no gain even where a check got better', () => {
    const e = [...uiLook('ui-0', 1, 64), ...uiLook('ui-1', 6, 0)];
    const steps: Step[] = [
      [2, 'ui-0', base(['ui-0w', 'ui-0n'])],
      [5, 'ui-1', fix('Wraps')],
      [7, 'ui-1', show(['ui-1w', 'ui-1n'])],
      [9, 'ui-1', judge('ui-0n', 'ui-1n', true, 'better', { again: { compared: 'worse' } })],
    ];
    expect(play(uiPlan, e, steps).d).toMatchObject({ reason: 'no-gain', asks: [3], keep: 'ui-0' });
  });

  it('takes two looks, one each way, at pairs the app showed this chat for this build', () => {
    const one = judge('e-g-0', 'e-g-1', true, 'better');
    const [a, b] = looksOf(one) as [ReturnType<typeof looksOf>[number], ReturnType<typeof looksOf>[number]];
    const of = (...looks: (typeof a)[]): Move => ({
      by: { kind: 'chat', id: 'reviewer' },
      move: { type: 'review', verdicts: [{ ask: 3, looks }] },
    });
    expect(after(of(a, a)).refused).toContain('other way round');
    expect(after(of(a, looksOf(judge('e-g-0', 'e-g-1', true, 'better'))[0]!)).refused).toContain('other way round');
    expect(after(of(b, a)).refused).toBeNull();
    // One order missing, or one too many, also when the app forgot to parse the move.
    for (const m of [of(), of(a), of(a, b, b)]) expect(after(m).refused).toContain('two looks');
    expect(CHAT_MOVE.safeParse(of(a).move).success).toBe(false);
    expect(CHAT_MOVE.safeParse(of(a, b).move).success).toBe(true);
    expect(after(one, new Map()).refused).toContain('showed no pair');
    const shown = (o: object) => new Map([...pairsOf(one, 26 * MIN)].map(([k, p]) => [k, { ...p, ...o }]));
    expect(after(one, shown({ shownTo: 'other' })).refused).toContain('somebody else');
    expect(after(one, shown({ id: 'another' })).refused).toContain('showed no pair');
    expect(after(one, shown({ at: 22 * MIN })).refused).toContain('not shown in this review');
    expect(after(one, shown({ at: 27 * MIN })).refused).toContain('not shown in this review');
    expect(after(one, shown({})).refused).toBeNull();
  });

  it('what is kept of a split one claims nothing, for the page either', () => {
    const kept = (again: { holds?: boolean; compared?: 'worse' }) =>
      after(judge('e-g-0', 'e-g-1', true, 'better', { again })).state;
    const holds = kept({ holds: false });
    expect(holds.candidate!.says[0]).toMatchObject({ holds: false, compared: 'same' });
    expect(reviewPoints(holds)[2]!.state).toBe('fails');
    expect(kept({ compared: 'worse' }).candidate!.says[0]).toMatchObject({ holds: true, compared: 'same' });
  });

  it('one ask split and another worse both ways is a regression', () => {
    const plan = { ...gamePlan, asks: [gamePlan.asks[2]!, { ...gamePlan.asks[2]!, what: 'Not flat' }] };
    const move = words(
      judge('e-g-0', 'e-g-1', true, 'better', { ask: 1, again: { compared: 'worse' } }),
      judge('e-g-0', 'e-g-1', true, 'worse', { ask: 2 }),
    );
    const r = play(plan, [G0, G1], [...toReview, [26, 'g-1', { by: { kind: 'chat', id: 'reviewer' }, move }]]);
    expect(r.d).toMatchObject({ reason: 'regression', asks: [2], keep: 'g-0' });
  });

  it('is no loss of what held after the first fix', () => {
    const plan = { ...gamePlan, asks: [gamePlan.asks[2]!, { ...gamePlan.asks[2]!, what: 'Not flat' }] };
    const by = { kind: 'chat' as const, id: 'reviewer' };
    const first = words(
      judge('e-g-0', 'e-g-1', true, 'better', { ask: 1 }),
      judge('e-g-0', 'e-g-1', false, 'better', { ask: 2 }),
    );
    const second = words(
      judge('e-g-1', 'e-g-2', true, 'better', { ask: 1, again: { holds: false } }),
      judge('e-g-1', 'e-g-2', true, 'better', { ask: 2 }),
    );
    const steps: Step[] = [
      ...toReview,
      [26, 'g-1', { by, move: first }],
      [40, 'g-2', fix('Light')],
      [43, 'g-2', show(['e-g-2'])],
      [46, 'g-2', { by, move: second }],
    ];
    const r = play(plan, [G0, G1, gameLook('g-2', 41, 10.9)], steps);
    expect(r.d).toMatchObject({ reason: 'no-gain', asks: [1], keep: 'g-1' });
  });

  it('a chat can not say which one was the new one', () => {
    const m = { type: 'review', verdicts: [{ ask: 3, holds: true, compared: 'better', why: 'x' }] };
    expect(CHAT_MOVE.safeParse(m).success).toBe(false);
  });
});

describe('where it starts', () => {
  it('is the build in the plan, shown after the review began', () => {
    // As it was found: checks only, all of them passing, started at minute 2.
    const plan = { ...uiPlan, asks: uiPlan.asks.slice(0, 2) };
    const at = (looked: number, build: string) => {
      const e = uiLook('ui-0', looked, 0);
      return stepReview(startReview(plan, 2 * MIN), base(['ui-0w', 'ui-0n']), facts(e, 3, build));
    };
    expect(at(2, 'other').refused).toContain('not at the build');
    expect(at(1, 'ui-0').refused).toContain('older than this review');
    for (const r of [at(1, 'other'), at(2, 'other'), at(1, 'ui-0')])
      expect(r.state).toMatchObject({ looks: [], used: [], decision: { action: 'inspect', keep: null } });
    expect(at(2, 'ui-0').state.decision).toMatchObject({ reason: 'already', keep: 'ui-0' });
  });
});

describe('right at the edges', () => {
  const pages = ['ui-0w', 'ui-0n'];
  const next = ['ui-1w', 'ui-1n'];
  const ui = (e: EvidenceFact[], ...more: Step[]) =>
    play(uiPlan, e, [[2, 'ui-0', base(pages)], [5, 'ui-1', fix('Wraps')], [7, 'ui-1', show(next)], ...more]); // prettier-ignore
  const good = [...uiLook('ui-0', 1, 64), ...uiLook('ui-1', 6, 0)];

  it('half of the right pair is not the pair', () => {
    for (const [before, now] of [
      ['ui-0n', 'ui-0n'],
      ['ui-1n', 'ui-1n'],
      ['ui-0w', 'ui-1w'],
      ['ui-0w', 'ui-1n'],
      ['ui-0n', 'ui-1w'],
    ] as const)
      expect(ui(good, [9, 'ui-1', judge(before, now, true, 'better')]).refused).toContain('the pair');
  });

  it('one check still running in one setup is enough to wait', () => {
    const later = good.map((e) =>
      e.id === 'ui-1n' ? { ...e, run: { id: 'r2', checks: [...e.run!.checks, { id: 'node::lint', state: 'waiting' as const }] } } : e,
    ); // prettier-ignore
    expect(ui(later).refused).toContain('still running');
  });

  it('a check that passed once and was stopped once did not pass', () => {
    const run = { id: 'r', checks: [...G1.run!.checks, { id: 'start', state: 'stopped' as const }] };
    expect(play(gamePlan, [G0, { ...G1, run }], toReview).d.reason).toBe('missing');
  });

  it('evidence begun in the moment of the fix is new enough', () => {
    expect(play(gamePlan, [G0, { ...G1, at: 20 * MIN }], toReview).d.action).toBe('review');
  });

  it('what may be lost may be lost, and doing better than needed is no step forward by itself', () => {
    expect(play(gamePlan, [G0, gameLook('g-1', 21, 11.9)], toReview).d.action).toBe('review');
    const faster = gameLook('g-1', 21, 8.3, { picture: G0.picture });
    expect(play(gamePlan, [G0, faster], toReview).d.reason).toBe('no-gain');
    const plan = { ...gamePlan, asks: [gamePlan.asks[1]!] };
    expect(play(plan, [gameLook('g-0', 1, 20), gameLook('g-1', 21, 21.5)], toReview).d.reason).toBe('no-gain');
  });

  it('one of two pictures that changed is enough to have it looked at, and one that is better to go on', () => {
    const plan: ReviewPlanInput = {
      ...uiPlan,
      asks: ['wide', 'narrow'].map((setup) => ({
        what: `Clear, ${setup}`,
        about: 'look' as const,
        by: 'picture' as const,
        setup,
      })),
    };
    const e = good.map((x) => (x.id === 'ui-1w' ? { ...x, picture: 'picture-ui-0w' } : x));
    const steps: Step[] = [[2, 'ui-0', base(pages)], [5, 'ui-1', fix('Wraps')], [7, 'ui-1', show(next)]]; // prettier-ignore
    expect(play(plan, e, steps).d.action).toBe('review');
    const said = [
      judge('ui-0w', 'ui-1w', true, 'same', { ask: 1 }),
      judge('ui-0n', 'ui-1n', true, 'better', { ask: 2 }),
    ];
    const both: Move = { by: { kind: 'chat', id: 'reviewer' }, move: words(...said) };
    expect(play(plan, e, [...steps, [9, 'ui-1', both]]).d).toMatchObject({ reason: 'holds', keep: 'ui-1' });
  });
});

describe('what can show what', () => {
  const plan =
    (...asks: ReviewPlanInput['asks']) =>
    () =>
      startReview({ ...gamePlan, asks }, 0);
  const picture = gamePlan.asks[2]!;
  const speed = gamePlan.asks[1]!;

  it('a still picture shows how it looks, never keyboard use, timing or feel', () => {
    for (const about of ['task', 'timing', 'feel'] as const)
      expect(plan({ ...picture, what: 'Pay by keyboard; the jump feels tight', about })).toThrow("picture can't show");
    expect(plan(picture)).not.toThrow();
    // And no check feels anything.
    expect(plan(picture, { ...gamePlan.asks[0]!, about: 'feel' })).toThrow("run can't show feel");
  });

  it('a plan that asks a picture for keyboard use without saying what it is about does not start', () => {
    const asks = [{ by: 'picture', setup: 'narrow', what: 'Can finish checkout using keyboard' }];
    expect(() => startReview({ ...uiPlan, asks }, 0)).toThrow('asks.0.about');
    // Called a look it is one, and the page says so beside the ask: the words are never read for a meaning.
    const s = startReview({ ...uiPlan, asks: [{ ...asks[0], about: 'look' }] }, 0);
    expect(reviewPoints(s)[0]).toMatchObject({ about: 'look', state: 'missing' });
  });

  it('with only a picture for the keyboard check, nobody can tell, and no chat can say so', () => {
    const bare = uiLook('ui-1', 6, 0).map((e) => ({ ...e, run: null }));
    const steps: Step[] = [
      [2, 'ui-0', base(['ui-0w', 'ui-0n'])],
      [5, 'ui-1', fix('Wraps')],
      [7, 'ui-1', show(['ui-1w', 'ui-1n'])],
    ];
    expect(play(uiPlan, [...uiLook('ui-0', 1, 64), ...bare], steps).d).toMatchObject({
      reason: 'missing',
      asks: [1, 2],
    });
    const verdict = judge('ui-0n', 'ui-1n', true, 'better', { ask: 1 });
    const whole = [...uiLook('ui-0', 1, 64), ...uiLook('ui-1', 6, 0)];
    expect(play(uiPlan, whole, [...steps, [9, 'ui-1', verdict]]).refused).toContain('one verdict on each of: 3');
  });

  it('a task says what it is done with, and only a check that did it that way answers', () => {
    const { using: _using, ...bare } = uiPlan.asks[0]!;
    expect(() => startReview({ ...uiPlan, asks: [bare] }, 0)).toThrow('what it is done with');
    expect(plan({ ...picture, using: 'keyboard' })).toThrow('what it is done with');
    const only = { ...uiPlan, asks: [uiPlan.asks[0]!] };
    const passed = { id: 'node::tests', state: 'passed' as const };
    const start = (...checks: NonNullable<EvidenceFact['run']>['checks'][number][]) => {
      const e = uiLook('ui-0', 1, 0).map((x) => ({ ...x, run: { id: 'r', checks } }));
      return play(only, e, [[2, 'ui-0', base(['ui-0w', 'ui-0n'])]]).d.reason;
    };
    expect(start({ ...passed, drove: 'keyboard' })).toBe('already');
    expect(start({ ...passed, drove: 'pointer' })).toBe('missing');
    expect(start(passed)).toBe('missing');
    // Another check with the keyboard is not the one that was asked for.
    expect(start(passed, { ...passed, id: 'node::menu', drove: 'keyboard' })).toBe('missing');
  });

  it('feel is asked of me only over a playback, with a game its frame times too, before and after', () => {
    const feel = { ...gamePlan, asks: [gamePlan.asks[0]!, gamePlan.asks[3]!] };
    const at = (g0: Partial<EvidenceFact>, g1: Partial<EvidenceFact>, p: ReviewPlanInput = feel) =>
      play(
        p,
        [
          { ...G0, ...g0 },
          { ...G1, ...g1 },
        ],
        toReview,
      );
    const lacking: Partial<EvidenceFact>[] = [{ playback: null }, { measures: {} }, { spread: {} }, { measures: { fps: 120 } }]; // prettier-ignore
    for (const o of lacking) {
      expect(at({}, o).d, JSON.stringify(o)).toMatchObject({ reason: 'missing', asks: [2], keep: 'g-0' });
      expect(at(o, {}).d, JSON.stringify(o)).toMatchObject({ reason: 'missing', asks: [2] });
    }
    // The old recording handed in again.
    expect(at({}, { playback: G0.playback }).refused).toContain('used before');
    // An app has no frames to time, but it has to be played too.
    const app = { ...feel, kind: 'ui' as const };
    expect(at({}, { measures: {}, spread: {} }, app).d.reason).toBe('yours');
    expect(at({}, { playback: null }, app).d.reason).toBe('missing');
  });

  it('feel stays mine, whatever another chat saw', () => {
    const r = play(gamePlan, [G0, G1], [...toReview, [26, 'g-1', judge('e-g-0', 'e-g-1', true, 'better')]]);
    expect(r.d).toMatchObject({ reason: 'yours', asks: [4, 5] });
  });

  it('speed is frame times, and never frames a second', () => {
    for (const name of ['fps', 'fpsAverage', 'frameAverageMs'])
      expect(plan({ ...speed, measure: { ...speed.measure!, name } })).toThrow('frame times');
    expect(plan({ ...speed, measure: { ...speed.measure!, better: 'higher' } })).toThrow('shorter');
  });

  it('the same average with stutters in it is worse', () => {
    const csv = (ms: number[]) => readSpeed(['frame time (ms)', ...ms].join('\n'));
    const even: number[] = Array.from({ length: 2000 }, () => 10);
    // One frame in ten takes 37 ms, the others 7: 100 frames a second as before.
    const rough: number[] = even.map((_, i) => (i % 10 ? 7 : 37));
    expect(rough.reduce((a, b) => a + b)).toBe(even.reduce((a, b) => a + b));
    const now = (ms: number[]) => speedFact([csv(ms), csv(ms)]);
    const r = play(
      gamePlan,
      [
        { ...G0, ...now(even) },
        { ...G1, ...now(rough) },
      ],
      toReview,
    );
    expect(r.d).toMatchObject({ reason: 'regression', asks: [2], keep: 'g-0' });
    // A file of averages answers nothing.
    expect(speedFact([csv(even), readSpeed(['fps', ...even.map(() => 100)].join('\n'))])).toEqual({ measures: {}, spread: {} }); // prettier-ignore
  });

  it('several runs give the middle one and how far they lie apart, one run no spread', () => {
    const at = (p95: number) => ({
      count: 9,
      seconds: 60,
      median: 9,
      p95,
      worst: p95 * 2,
      loading: 0,
      averages: false,
    });
    expect(speedFact([at(12), at(10), at(11)])).toEqual({
      measures: { frameP95Ms: 11, frameWorstMs: 22 },
      spread: { frameP95Ms: 2, frameWorstMs: 4 },
    });
    expect(speedFact([at(12)]).spread).toEqual({});
    expect(speedFact([])).toEqual({ measures: {}, spread: {} });
  });
});

describe('a capture that would come out another way', () => {
  const p95 = (frameP95Ms: number) => ({ spread: { frameP95Ms } });
  it('is inconclusive: no better, no worse, no fix used, nothing kept of it', () => {
    const shaky: Partial<EvidenceFact>[] = [
      { steady: false },
      { steady: null },
      { spread: {} },
      p95(0.5),
      p95(Number.NaN),
      // Between the target and here is less than the noise.
      { measures: { frameP95Ms: 13.7 } },
      { measures: { frameP95Ms: 13.9 } },
      { setup: { ...G1.setup, input: 'replay-08' } },
    ];
    const was = play(gamePlan, [G0], toRecheck).state;
    for (const o of shaky) {
      const { state, refused } = play(gamePlan, [G0, { ...G1, ...o }], toReview);
      expect(refused, JSON.stringify(o)).toMatch(/^Inconclusive: /);
      expect(state).toEqual({ ...was, now: 23 * MIN, moves: 3, refused: 1 });
    }
    expect(play(gamePlan, [G0, { ...G1, ...p95(0.49) }], toReview).d.action).toBe('review');
  });

  it('nothing can start from one either, and three end it as not shown', () => {
    const no: Step = [3, 'g-0', base(['e-g-0'])];
    const r = play(gamePlan, [{ ...G0, steady: false }], [no, no, no]);
    expect(r.d).toMatchObject({ action: 'stop', reason: 'missing', keep: null });
  });

  it('a wide spread counts against what may be lost as well', () => {
    const plan = { ...gamePlan, asks: gamePlan.asks.map((a) => (a.by === 'speed' ? { ...a, measure: { ...a.measure!, slack: 0.1 } } : a)) }; // prettier-ignore
    expect(play(plan, [G0], toRecheck.slice(0, 1)).refused).toContain('too much to tell');
  });

  it('is not one for a count where every bit counts', () => {
    const plan = { ...uiPlan, asks: uiPlan.asks.map((x) => (x.measure ? { ...x, measure: { ...x.measure, gain: 0 } } : x)) }; // prettier-ignore
    expect(play(plan, uiLook('ui-0', 1, 64), [[2, 'ui-0', base(['ui-0w', 'ui-0n'])]]).d.action).toBe('fix');
  });

  it('still is one when the check was broken before', () => {
    const run = (id: string) => ({ id, checks: [{ id: 'start', state: 'failed' as const }] });
    const e = [
      { ...G0, run: run('a') },
      { ...G1, run: run('b'), steady: false },
    ];
    expect(play(gamePlan, e, toReview).refused).toContain('Inconclusive');
  });

  it('does not hide a check that broke', () => {
    const run = { id: 'r1', checks: [{ id: 'start', state: 'failed' as const }] };
    expect(play(gamePlan, [G0, { ...G1, run, steady: false, spread: {} }], toReview).d.reason).toBe('regression');
  });
});

describe('a broken check beats any number and any taste', () => {
  // Only the ask that already failed: too wide before, now it fits and the test is red.
  const plan = { ...uiPlan, asks: uiPlan.asks.slice(1) };
  const steps: Step[] = [
    [2, 'ui-0', base(['ui-0w', 'ui-0n'])],
    [5, 'ui-1', fix('Wraps')],
    [7, 'ui-1', show(['ui-1w', 'ui-1n'])],
  ];
  it('also where the ask failed before for its number', () => {
    const e = [...uiLook('ui-0', 1, 64), ...uiLook('ui-1', 6, 0, { tests: 'failed' })];
    expect(play(plan, e, steps).d).toMatchObject({ reason: 'regression', asks: [1], keep: 'ui-0' });
  });
  it('mended is better, still broken is no gain whatever it measures', () => {
    const broken = uiLook('ui-0', 1, 64, { tests: 'failed' });
    expect(play(plan, [...broken, ...uiLook('ui-1', 6, 64)], steps).d.action).toBe('fix');
    expect(play(plan, [...broken, ...uiLook('ui-1', 6, 0, { tests: 'failed' })], steps).d.reason).toBe('no-gain');
  });
});

describe('who may say what', () => {
  it("a chat's move can not be mine, carry a result, or name who sent it", () => {
    for (const m of [
      say(4, true, 'g-1').move,
      { type: 'cancel' },
      { type: 'tick' },
      { type: 'candidate', evidence: ['e-g-1'], checks: [{ id: 'tests', state: 'passed' }] },
      { type: 'candidate', evidence: [] },
      { type: 'fixed', change: 'x', by: 'owner' },
      { type: 'fixed', change: 'two\nlines' },
    ])
      expect(CHAT_MOVE.safeParse(m).success, JSON.stringify(m)).toBe(false);
    expect(CHAT_MOVE.safeParse({ type: 'candidate', evidence: ['e-g-1'] }).success).toBe(true);
    // And if the app passed one on anyway.
    const forged = { by: { kind: 'chat', id: 'builder' }, move: { type: 'cancel' } } as unknown as Move;
    expect(play(gamePlan, [G0], [[3, 'g-0', forged]]).refused).toContain('Only you');
  });

  it('my word is about the build I tried and only what is mine; a no ends it', () => {
    const good: Step[] = [...toReview, [26, 'g-1', judge('e-g-0', 'e-g-1', true, 'better')]];
    const r = (...moves: Move[]) => play(gamePlan, [G0, G1], [...good, ...moves.map((m): Step => [30, 'g-1', m])]);
    expect(r(say(4, true, 'g-0')).refused).toContain('another build');
    expect(r(say(3, true, 'g-1')).refused).toContain('not yours');
    expect(r(say(4, false, 'g-1')).d).toMatchObject({ reason: 'rejected', asks: [4] });
    expect(r(say(4, false, 'g-1'), say(4, true, 'g-1')).d.reason).toBe('rejected');
    expect(play(gamePlan, [G0, G1], [...toReview, [30, 'g-1', say(4, true, 'g-1')]]).refused).toContain(
      'Nothing waits',
    );
  });
});

describe('played again with one thing changed', () => {
  // The first playback holds. What was found to hold too, and must not.
  const { plan, evidence, turns } = PLAYBACKS[0]!;
  const replay = (e: EvidenceFact[], last: Partial<{ at: number; spent: number }> = {}) => {
    const steps = turns.map((t, i): Step => {
      const now = i === turns.length - 1 ? { ...t, ...last } : t;
      return [now.at, now.build, now.move, now.spent];
    });
    return play(plan, e, steps).d;
  };
  const counted = (state: 'passed' | 'failed', tests: { passed: number; failed: number; skipped: number }) =>
    evidence.map((e) => {
      if (e.build !== 'ui-2') return e;
      const run = { id: e.run!.id, endedAt: e.at, checks: [{ id: 'node::tests', state, tests }] };
      return { ...e, run: runFact(run as unknown as VerifyRun, { 'node::tests': 'keyboard' }) };
    });

  it('a run that skipped tests is a gap, the whole run holds, and a failure among skipped ones is one', () => {
    expect(replay(counted('passed', { passed: 1, failed: 0, skipped: 9 }))).toMatchObject({ reason: 'missing', keep: 'ui-1' }); // prettier-ignore
    expect(replay(counted('passed', { passed: 10, failed: 0, skipped: 0 }))).toMatchObject({ reason: 'holds', keep: 'ui-2' }); // prettier-ignore
    expect(replay(counted('failed', { passed: 0, failed: 1, skipped: 9 }))).toMatchObject({ reason: 'regression', keep: 'ui-1' }); // prettier-ignore
  });

  it('a yes counts up to the limit and not past it, by time and by spending', () => {
    for (const last of [{ at: 60 }, { spent: 100_000 }, { at: 60, spent: 100_000 }])
      expect(replay(evidence, last), JSON.stringify(last)).toMatchObject({ reason: 'holds', keep: 'ui-2' });
    for (const last of [{ at: 120 }, { at: 60 + 1 / MIN }, { spent: 100_001 }, { spent: Number.NaN }])
      expect(replay(evidence, last), JSON.stringify(last)).toMatchObject({ reason: 'budget', keep: 'ui-1' });
  });
});

describe('the budget', () => {
  const small = (o: Partial<ReviewPlanInput['budget']>) => ({ ...gamePlan, budget: { ...gamePlan.budget, ...o } });
  it('ends it by time, spending or moves, and never undoes the move that finished it', () => {
    expect(play(small({ moves: 2 }), [G0, G1], toRecheck).d).toMatchObject({ reason: 'budget', keep: 'g-0' });
    expect(play(gamePlan, [G0], [[3, 'g-0', base(['e-g-0']), 100_000]]).d.reason).toBe('budget');
    const last: Step = [90, 'g-1', judge('e-g-0', 'e-g-1', true, 'better'), 100_000];
    expect(play(small({ moves: 4 }), [G0, G1], [...toReview, last]).d.reason).toBe('yours');
  });

  it('past it no end speaks for a build, and what broke or got worse is still said', () => {
    const late = (move: Move, e = [G0, G1]) => play(gamePlan, e, [...toReview.slice(0, 3), [91, 'g-1', move]]).d;
    expect(late(judge('e-g-0', 'e-g-1', true, 'better'))).toMatchObject({ reason: 'budget', keep: 'g-0' });
    expect(late(judge('e-g-0', 'e-g-1', false, 'better'))).toMatchObject({ reason: 'budget', keep: 'g-0' });
    expect(late(judge('e-g-0', 'e-g-1', true, 'worse'))).toMatchObject({ reason: 'regression', keep: 'g-0' });
    const broken = { ...G1, run: { id: 'r1', checks: [{ id: 'start', state: 'failed' as const }] } };
    const shown: Step = [91, 'g-1', show(['e-g-1'])];
    expect(play(gamePlan, [G0, broken], [...toRecheck, shown]).d).toMatchObject({ reason: 'regression', keep: 'g-0' });
    // Checks alone: fine as it was, and fine after a fix.
    const checks = { ...gamePlan, asks: gamePlan.asks.slice(0, 2) };
    expect(play(checks, [G0], [[91, 'g-0', base(['e-g-0'])]]).d).toMatchObject({ reason: 'budget', keep: 'g-0' });
    expect(play(checks, [G0], [[90, 'g-0', base(['e-g-0'])]]).d.reason).toBe('already');
    const slow = gameLook('g-0', 1, 20);
    expect(play(checks, [slow, G1], [...toRecheck, shown]).d).toMatchObject({ reason: 'budget', keep: 'g-0' });
    // The second fix, better and still not there.
    const e = [G0, G1, gameLook('g-2', 41, 11.1)];
    const second = (at: number): Step[] => [
      ...toReview,
      [26, 'g-1', judge('e-g-0', 'e-g-1', false, 'better')],
      [40, 'g-2', fix('Crates')],
      [43, 'g-2', show(['e-g-2'])],
      [at, 'g-2', judge('e-g-1', 'e-g-2', false, 'better')],
    ];
    expect(play(gamePlan, e, second(90)).d).toMatchObject({ reason: 'attempts', keep: 'g-2' });
    expect(play(gamePlan, e, second(91)).d).toMatchObject({ reason: 'budget', keep: 'g-1' });
  });

  it('does not run while it waits for my word', () => {
    const good: Step[] = [...toReview, [26, 'g-1', judge('e-g-0', 'e-g-1', true, 'better')]];
    const mine: Step[] = [[500, 'g-1', say(4, true, 'g-1'), 200_000], [501, 'g-1', say(5, true, 'g-1', 'My headset'), 200_000]]; // prettier-ignore
    expect(play(gamePlan, [G0, G1], [...good, ...mine]).d.reason).toBe('holds');
  });

  it('a clock set back gives no time back', () => {
    expect(play(gamePlan, [], [[80, 'g-0', tick], [1, 'g-0', tick]]).state.now).toBe(80 * MIN); // prettier-ignore
  });

  it('a chat can say why it can not go on, and I can stop it', () => {
    const cant: Move = { by: { kind: 'chat', id: 'builder' }, move: { type: 'cant', why: 'No picture tool here' } };
    expect(play(gamePlan, [G0], [[1, 'g-0', cant]]).d).toMatchObject({ reason: 'missing', keep: null });
    const off: Move = { by: { kind: 'owner' }, move: { type: 'cancel' } };
    expect(play(gamePlan, [G0], [toRecheck[0]!, [4, 'g-0', off]]).d).toMatchObject({
      reason: 'cancelled',
      keep: 'g-0',
    });
  });
});

describe('how it stands, for the page', () => {
  it('measured, looked at and mine stay apart', () => {
    const points = (steps: Step[]) => reviewPoints(play(gamePlan, [G0, G1], steps).state);
    const at = (steps: Step[]) => points(steps).map((p) => p.state);
    expect(at([])).toEqual(['missing', 'missing', 'missing', 'yours', 'yours']);
    expect(at(toRecheck)).toEqual(['old', 'old', 'old', 'yours', 'yours']);
    expect(at(toReview)).toEqual(['holds', 'holds', 'look', 'yours', 'yours']);
    const done = points([...toReview, [26, 'g-1', judge('e-g-0', 'e-g-1', true, 'better')]]);
    expect(done.map((p) => [p.state, p.says])).toEqual([
      ['holds', 'measured'],
      ['holds', 'measured'],
      ['holds', 'chat'],
      ['yours', null],
      ['yours', null],
    ]);
    expect(done[1]).toMatchObject({ before: 10.4, after: 10.9 });
    expect(proofVerdict(done)).toBe('yours');
    expect(evidenceSummary(done)).toBe('3 verified, 2 awaiting your decision');
  });
});

describe('what each check is driven with', () => {
  it('comes from the project, and is not made up', () => {
    const checks = ['a', 'b', 'toString'].map((id) => ({ id, state: 'passed', tests: null }));
    const run = { id: 'v', endedAt: 5, checks } as unknown as VerifyRun;
    expect(runFact(run, { a: 'keyboard' })!.checks.map((c) => c.drove)).toEqual(['keyboard', undefined, undefined]);
  });
});

describe("the app's own runs as evidence", () => {
  const verify = (o: object, endedAt: number | null = 5) =>
    ({ id: 'v1', endedAt, checks: [{ id: 'node::tests', state: 'passed', tests: null, ...o }] }) as unknown as VerifyRun; // prettier-ignore
  const game = (o: object) =>
    ({ id: 'g1', endedAt: 5, checks: [{ id: 'tests', state: 'passed', problems: [], ...o }] }) as unknown as GameRun;
  const one = (r: VerifyRun | GameRun) => runFact(r)!.checks[0]!;
  it('a pass counts only when something ran, and the tests it was narrowed to go with it', () => {
    expect(runFact(verify({}, null))).toBeNull();
    expect(one(verify({}))).toEqual({ id: 'node::tests', state: 'passed' });
    expect(one(verify({ tests: { passed: 0, failed: 0, skipped: 4 } })).state).toBe('blocked');
    expect(one(verify({ tests: { passed: 3, failed: 0, skipped: 4 } })).state).toBe('blocked');
    expect(one(verify({ tests: { passed: 0, failed: 0, skipped: 0 } })).state).toBe('blocked');
    expect(one(verify({ tests: { passed: 3, failed: 0, skipped: 0 } })).state).toBe('passed');
    expect(one(verify({ state: 'failed', tests: { passed: 3, failed: 1, skipped: 4 } })).state).toBe('failed');
    expect(one(verify({ state: 'failed', tests: { passed: 0, failed: 0, skipped: 0 } })).state).toBe('failed');
    const ran = { filter: 'Arena', passed: 3, left: 0, unmatched: [] as string[] };
    expect(one(game({ partly: true, ran }))).toEqual({ id: 'tests', state: 'passed', tests: 'Arena' });
    expect(one(game({ ran: { ...ran, filter: '' } }))).toEqual({ id: 'tests', state: 'passed' });
    expect(one(game({ partly: true, ran: { ...ran, unmatched: ['Boss'] } })).state).toBe('blocked');
    expect(one(game({ ran: { ...ran, passed: 0 } })).state).toBe('blocked');
    expect(one(game({ partly: true })).state).toBe('blocked');
    for (const partly of [true, undefined])
      expect(one(game({ partly, ran: { ...ran, left: 1 } })).state, 'left some out').toBe('blocked');
    expect(one(game({ state: 'failed', partly: true, ran: { ...ran, left: 1 } })).state).toBe('failed');
  });
});

describe('any moves in any order', () => {
  it('it always ends, and never well without what that takes', () => {
    const ends: Record<string, number> = {};
    for (let seed = 1; seed <= 6000; seed++) {
      const e = playAtRandom(seed);
      ends[e] = (ends[e] ?? 0) + 1;
    }
    // It went everywhere it can go with these moves, or the rules held for nothing.
    for (const e of ['holds', 'yours', 'rejected', 'missing', 'regression', 'no-gain', 'attempts', 'budget'])
      expect(ends[e] ?? 0, `${e} of ${JSON.stringify(ends)}`).toBeGreaterThan(10);
  });
});
