import { describe, expect, it, test } from 'vitest';
import {
  evidenceSummary,
  type FinishFacts,
  finishLine,
  finishReview,
  type FinishState,
  finishWords,
} from '../../electron/knowledge/quality';
import type { GameCheck, GameCheckResult, GameRun } from '../../electron/shared/game';
import type { ProofPoint, ProofView } from '../../electron/shared/proof';
import type { VerifyCheck, VerifyResult, VerifyRun } from '../../electron/shared/verification';
import { judge } from '../../electron/workspaces/verification-read';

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

const point = (n: number, more: Partial<ProofPoint> = {}): ProofPoint => ({
  n,
  what: `Point ${n}`,
  by: 'picture',
  checks: [],
  fps: null,
  state: 'holds',
  says: null,
  who: null,
  why: '',
  at: 1,
  file: null,
  picture: false,
  device: null,
  unsure: false,
  ...more,
});
const work = (points: ProofPoint[], more: Partial<ProofView> = {}): ProofView => ({
  id: 7,
  projectId: 1,
  title: 'The harbor at dusk',
  chatId: 2,
  builder: 'Player builder',
  teamId: null,
  task: null,
  points,
  verdict: 'open',
  seen: false,
  rounds: 0,
  startedAt: 1,
  endedAt: null,
  ...more,
});

const verify = (more: Partial<VerifyCheck> = {}): VerifyCheck => ({
  id: 'node::test',
  kind: 'tests',
  title: 'Tests',
  folder: '',
  command: 'npm test',
  scripts: [],
  minutes: 10,
  warnings: [],
  blocked: null,
  selected: true,
  ...more,
});
const found = (more: Partial<VerifyResult> = {}): VerifyResult => ({
  id: 'node::test',
  kind: 'tests',
  title: 'Tests',
  folder: '',
  command: 'npm test',
  state: 'passed',
  startedAt: 1,
  ms: 1,
  exitCode: 0,
  summary: '3 passed',
  tests: null,
  problems: [],
  more: 0,
  ending: '',
  touched: [],
  touchedMore: 0,
  changed: 0,
  ...more,
});
const ran = (startedAt: number, ...checks: VerifyResult[]): VerifyRun => ({
  id: `run-${startedAt}`,
  projectId: 1,
  chatId: null,
  asked: 'me',
  startedAt,
  endedAt: startedAt + 1,
  commit: null,
  checks,
});
const app = (more: Partial<NonNullable<FinishFacts['own']>> = {}, rest: Partial<FinishFacts> = {}) =>
  finishReview({
    proofs: [],
    game: null,
    own: { checks: [verify()], more: 0, runs: [], ...more },
    workspaces: ['desktop'],
    ...rest,
  })!;
const states = (r: { open: { state: FinishState }[] }) => r.open.map((i) => i.state);

describe('a project that is no game', () => {
  it('a pass that still stands is shown, and the rest is left to a person', () => {
    const r = app({ runs: [ran(1, found())] });
    expect(r).toMatchObject({ open: [], verified: 1 });
    expect(finishLine(r)).toBe('1 shown and still current, nothing else open. The rest is for a person to judge');
    expect(r.prompts.map((p) => p.id)).toEqual(['look', 'usability', 'criteria']);
  });

  it('one that never ran is missing, with where to run it', () => {
    const r = app();
    expect(r.open).toMatchObject([{ state: 'missing', what: 'Tests', next: 'Run it under Project checks below.' }]);
    expect(finishLine(r)).toBe('1 still open. Nothing is shown yet');
  });

  it('a tool that is missing is no pass, even after an old one', () => {
    const blocked = "npm isn't on this computer";
    const r = app({ checks: [verify({ blocked })], runs: [ran(1, found())] });
    expect(r).toMatchObject({ verified: 0, open: [{ state: 'blocked', why: blocked }] });
  });

  it.each(['blocked', 'stopped'] as const)('a newer try that was %s takes the pass before it away', (state) => {
    const r = app({ runs: [ran(1, found()), ran(2, found({ state, summary: 'It was cut off' }))] });
    expect(r).toMatchObject({ verified: 0, open: [{ state: 'blocked', why: 'It was cut off' }] });
  });

  it('one that is running now keeps what the last one said', () => {
    const r = app({ runs: [ran(2, found({ state: 'running', summary: '' })), ran(1, found())] });
    expect(r).toMatchObject({ open: [], verified: 1 });
  });

  it('files that changed since, or another command, make it outdated', () => {
    const stale = app({ runs: [ran(1, found({ changed: 2 }))] });
    expect(stale.open).toMatchObject([
      { state: 'outdated', why: 'It passed, and 2 files changed since it ran', next: 'Run it again below.' },
    ]);
    expect(stale.verified).toBe(0);
    const own = app({ runs: [ran(1, found({ changed: 1, touched: ['dist/app.js'] }))] });
    expect(own.open[0]).toMatchObject({ state: 'outdated', next: expect.stringContaining('keep them out of git') });
    expect(states(app({ runs: [ran(1, found({ command: 'npm run old' }))] }))).toEqual(['outdated']);
  });

  it.each([null, undefined])('changes that nobody can tell (%s) are never called current', (changed) => {
    const { changed: _, ...old } = found();
    const r = app({ runs: [ran(1, changed === undefined ? old : { ...old, changed })] });
    expect(r).toMatchObject({ verified: 0, open: [{ state: 'unknown' }] });
  });

  it('a failure stays one, and says when files changed since', () => {
    const failed = { state: 'failed', summary: '1 failed' } as const;
    expect(app({ runs: [ran(1, found(failed))] }).open).toMatchObject([{ state: 'failed', why: '1 failed' }]);
    expect(app({ runs: [ran(1, found({ ...failed, changed: 1 }))] }).open).toMatchObject([
      { state: 'failed', why: '1 failed. 1 file changed since it ran', next: 'Run it again first: it may be fixed.' },
    ]);
  });

  describe('what the test program wrote, judged and then reviewed', () => {
    const told = (text: string, more: Partial<VerifyResult> = {}, code = 0) => {
      const j = judge('tests', code, text, { cwd: import.meta.dirname, root: import.meta.dirname });
      return { j, r: app({ runs: [ran(1, found({ ...j, exitCode: code, ...more }))] }) };
    };
    const SOME = 'Tests  1 passed | 9 skipped (10)';

    it('all of them passed: shown', () => {
      const { j, r } = told('Tests  10 passed (10)');
      expect(j.state).toBe('passed');
      expect(r).toMatchObject({ verified: 1, open: [] });
    });

    it.each([
      ['Vitest', SOME, '1 passed. 9 of 10 tests were skipped'],
      ['Jest', 'Tests: 1 skipped, 1 todo, 3 passed, 5 total', '3 passed. 2 of 5 tests were skipped'],
      ['pytest', '==== 4 passed, 1 skipped in 0.10s ====', '4 passed. 1 of 5 tests was skipped'],
      ['Playwright', '  2 skipped\n  6 passed (3.1s)', '6 passed. 2 of 8 tests were skipped'],
    ])('%s skipped some: still a pass for its run, and open here with the counts', (_, text, why) => {
      const { j, r } = told(text);
      expect(j.state).toBe('passed');
      expect(r).toMatchObject({ verified: 0, open: [{ state: 'partial', why }] });
      expect(r.open[0]!.next).toContain('Find out why they were skipped');
      expect(finishLine(r)).toBe('1 still open. Nothing is shown yet');
      expect(finishWords(r.open)).toContain(`- Tests (only partly run). ${why}.`);
    });

    it('stale, unknown, failed and blocked keep their own warning', () => {
      expect(told(SOME, { changed: 2 }).r.open).toMatchObject([
        { state: 'outdated', why: 'It passed, and 2 files changed since it ran. 9 of 10 tests were skipped' },
      ]);
      expect(told(SOME, { command: 'npm run old' }).r.open).toMatchObject([
        { state: 'outdated', why: expect.stringContaining('9 of 10 tests were skipped') },
      ]);
      expect(told(SOME, { changed: null }).r.open).toMatchObject([
        { state: 'partial', why: expect.stringContaining('Nobody can tell whether files changed since') },
      ]);
      expect(told('Tests  1 failed | 9 skipped (10)', {}, 1).r.open).toMatchObject([
        { state: 'failed', why: expect.stringContaining('9 skipped') },
      ]);
      expect(told('Tests  10 skipped (10)').r).toMatchObject({
        verified: 0,
        open: [{ state: 'blocked', why: 'It ended well, but no test ran.' }],
      });
    });
  });

  it('asks for one of each kind, and for more only when it is ticked', () => {
    const r = app({
      checks: [
        verify(),
        verify({ id: 'node::test:e2e', title: 'Tests, test:e2e', selected: false }),
        verify({ id: 'node::build', kind: 'build', title: 'Build', selected: false, warnings: ['Changes files'] }),
      ],
    });
    expect(r.open.map((i) => i.what)).toEqual(['Tests', 'Build']);
    expect(r.open[1]!.next).toContain('look first');
  });

  it('no checks at all, and ones that could not be read, are said and not passed over', () => {
    expect(app({ checks: [] })).toMatchObject({ verified: 0, open: [{ why: 'Nightport found none in this project' }] });
    expect(app({ checks: null }).open).toMatchObject([{ why: "Nightport couldn't look for them" }]);
    expect(app({ more: 3, runs: [ran(1, found())] }).open).toMatchObject([{ what: '3 more checks of this project' }]);
  });

  it('asks a person what fits the kind of project, and never by a word in a title', () => {
    const ids = (...workspaces: FinishFacts['workspaces'][number][]) =>
      app({}, { workspaces, proofs: [work([point(1)], { title: 'Mobile VR usability design' })] }).prompts.map(
        (p) => p.id,
      );
    expect(ids('backend')).toEqual(['criteria']);
    expect(ids('tools')).toEqual(['usability', 'criteria']);
    expect(ids('desktop')).toEqual(['look', 'usability', 'criteria']);
    expect(ids('mobile')).toEqual(['look', 'device', 'usability', 'criteria']);
    expect(app({}, { workspaces: ['desktop'] }).prompts.at(-1)!.ask).toContain(
      'Window restore, Upgrade with existing data. Nightport has no result for these',
    );
  });

  it('nothing for one that is set up as nothing, or as Roblox without its game', () => {
    expect(app({}, { workspaces: [] })).toBeNull();
    expect(app({}, { workspaces: ['roblox'] })).toBeNull();
    expect(app({}, { workspaces: ['roblox', 'web'] }).prompts.at(-1)!.ask).not.toContain('Rojo');
  });
});

describe('what the work has to show', () => {
  const all = work([
    point(1, { state: 'yours', by: 'person' }),
    point(2, { state: 'look' }),
    point(3, { state: 'old' }),
    point(4, { state: 'missing', by: 'speed' }),
    point(5, { state: 'skipped', by: 'device', why: 'No headset is connected' }),
    point(6, { state: 'fails', why: 'The oars lag' }),
    point(7),
    point(8, { unsure: true }),
  ]);
  const none = { checks: [verify()], more: 0, runs: [ran(1, found())] };

  it('each state keeps its own name, worst first, and only what holds is shown', () => {
    const r = app(none, { proofs: [all] });
    expect(states(r)).toEqual(['failed', 'blocked', 'missing', 'outdated', 'unknown', 'review', 'owner']);
    expect(r.verified).toBe(2);
    expect(r.open.every((i) => i.next && i.work === 'The harbor at dusk')).toBe(true);
  });

  it('changes nothing it was given', () => {
    const before = structuredClone(all);
    app(none, { proofs: [all] });
    expect(all).toEqual(before);
  });

  it('finished work is over, and an accepted task keeps only what waits for my word', () => {
    expect(app(none, { proofs: [{ ...all, endedAt: 5 }] }).open).toEqual([]);
    expect(states(app(none, { proofs: [{ ...all, endedAt: 5, task: 3 }] }))).toEqual(['owner']);
  });

  it('asks for the look against the work itself, and for the device unless its task does', () => {
    const phone = { workspaces: ['mobile'] } as const;
    const plain = app(none, { ...phone, proofs: [work([point(1)])] });
    expect(plain.prompts[0]!.ask).toContain('what you asked for in "The harbor at dusk"');
    expect(plain.prompts.map((p) => p.id)).toContain('device');
    expect(app(none, { ...phone, proofs: [all] }).prompts.map((p) => p.id)).not.toContain('device');
  });

  it('a chat is handed what is open, but not my own word, and is told that blocked is not passed', () => {
    const words = finishWords(app(none, { proofs: [all] }).open);
    expect(words).toContain('- The harbor at dusk: Point 6 (failed). The oars lag. Fix it first.');
    expect(words).toContain("One that can't run here isn't passed");
    expect(words).not.toContain('Point 1 ');
  });
});

describe('a game', () => {
  const check = (id: GameCheck['id'], more: Partial<GameCheck> = {}): GameCheck => ({
    id,
    title: id,
    about: '',
    quick: true,
    blocked: null,
    ...more,
  });
  const result = (id: GameCheck['id'], more: Partial<GameCheckResult> = {}): GameCheckResult => ({
    id,
    title: id,
    state: 'passed',
    startedAt: 1,
    ms: 1,
    summary: 'Fine',
    problems: [],
    more: 0,
    ...more,
  });
  const run = (startedAt: number, checks: GameCheckResult[], copy = false): GameRun => ({
    id: `g${startedAt}`,
    projectId: 1,
    chatId: null,
    asked: 'me',
    copy,
    startedAt,
    endedAt: startedAt + 1,
    commit: null,
    checks,
  });
  type Game = NonNullable<FinishFacts['game']>;
  const game = (more: Partial<Game> = {}, info: Partial<NonNullable<Game['info']>> = {}): Game => ({
    info: {
      engine: 'unreal',
      name: 'Lantern Keep',
      folder: '',
      version: '5.9',
      installed: true,
      vr: false,
      android: false,
      checks: [check('compile'), check('tests'), check('package', { quick: false })],
      ...info,
    },
    latest: [],
    changed: {},
    runs: [],
    ...more,
  });
  const look = (g: Game, more: Partial<FinishFacts> = {}) =>
    finishReview({ proofs: [], game: g, own: null, workspaces: [], ...more });
  const good = { latest: [result('compile'), result('tests')], changed: { compile: 0, tests: 0 } };

  it('a full pass, a missing one, a stale one and one without git', () => {
    expect(look(game(good))).toMatchObject({ open: [], verified: 2 });
    // The long package check counts once somebody ran it.
    expect(look(game())!.open.map((i) => [i.what, i.state])).toEqual([
      ['compile', 'missing'],
      ['tests', 'missing'],
    ]);
    expect(states(look(game({ ...good, changed: { compile: 3, tests: 0 } }))!)).toEqual(['outdated']);
    expect(states(look(game({ ...good, changed: { compile: null, tests: 0 } }))!)).toEqual(['unknown']);
  });

  it('some of the tests are not all of them, and a blocked try is no pass', () => {
    const some = [result('compile'), result('tests', { partly: true, summary: '2 passed' })];
    expect(look(game({ ...good, latest: some }))).toMatchObject({ verified: 1, open: [{ state: 'partial' }] });
    const tried = run(5, [result('tests', { state: 'blocked', summary: "Not run: the game doesn't compile" })]);
    expect(look(game({ ...good, runs: [tried, run(1, good.latest)] }))).toMatchObject({
      verified: 1,
      open: [{ what: 'tests', state: 'blocked' }],
    });
    // A chat's own copy says nothing about this folder.
    expect(look(game({ ...good, runs: [{ ...tried, copy: true }, run(1, good.latest)] }))!.open).toEqual([]);
  });

  it('tests its engine skipped are not run, though the check passed; a full one is the control', () => {
    const tests = (left: number) => [
      result('compile'),
      result('tests', { ran: { filter: '', passed: 3, left, unmatched: [] } }),
    ];
    expect(look(game({ ...good, latest: tests(0) }))).toMatchObject({ verified: 2, open: [] });
    expect(look(game({ ...good, latest: tests(2) }))).toMatchObject({
      verified: 1,
      open: [{ what: 'tests', state: 'partial', why: "3 passed, and 2 of 5 tests didn't run" }],
    });
    // Its files changed as well: that comes first, and both are said.
    expect(look(game({ ...good, latest: tests(2), changed: { compile: 0, tests: 1 } }))!.open).toMatchObject([
      { state: 'outdated', why: "It passed, and 1 file changed since it ran. 3 passed, and 2 of 5 tests didn't run" },
    ]);
  });

  it('an engine that is not here blocks its checks', () => {
    const blocked = "Unreal isn't on this computer";
    const r = look(game(good, { installed: false, checks: [check('compile', { blocked })] }))!;
    expect(r).toMatchObject({ verified: 0, open: [{ state: 'blocked', why: blocked }] });
  });

  it('a check its task names already is there once', () => {
    const failed = { ...good, latest: [result('compile', { state: 'failed', summary: '2 errors' }), result('tests')] };
    const asks = work([point(1, { by: 'run', checks: ['compile'], state: 'fails', why: '2 errors' })]);
    expect(look(game(failed), { proofs: [asks] })!.open.map((i) => i.id)).toEqual(['proof:7:1']);
  });

  it('a headset and a phone have to be held', () => {
    expect(look(game(good, { vr: true }))!.prompts.find((p) => p.id === 'device')!.ask).toContain('Wear the headset');
    expect(look(game(good, { android: true }))!.prompts.map((p) => p.id)).toContain('device');
    expect(look(game(good))!.prompts.map((p) => p.id)).not.toContain('device');
  });

  describe('Roblox', () => {
    const studio = 'Only Roblox Studio can play it';
    const roblox = (blocked: string | null, more: Partial<Game> = {}) =>
      game(more, {
        engine: 'roblox',
        checks: [
          check('lint', { blocked }),
          check('start', { quick: false, blocked: studio }),
          check('tests', { blocked: studio }),
        ],
      });

    it('off, or another game in its place: not a word, whatever else is there', () => {
      const facts = { workspaces: ['roblox', 'game'], proofs: [work([point(1, { state: 'missing' })])] } as const;
      expect(look(roblox('Turn the checks on first'), facts)).toBeNull();
      expect(look(game({}, { engine: 'roblox', checks: [] }), facts)).toBeNull();
    });

    it('on: its files are measured, and playing it is asked of a person', () => {
      const r = look(roblox(null, { latest: [result('lint')], changed: { lint: 0 } }))!;
      expect(r).toMatchObject({ open: [], verified: 1 });
      expect(r.prompts.map((p) => p.id)).toEqual(['look', 'usability', 'criteria']);
      expect(r.prompts.at(-1)!.ask).toContain('Two-player reset');
    });
  });
});
