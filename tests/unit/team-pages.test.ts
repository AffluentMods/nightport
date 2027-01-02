// The words and choices of the Team up pages: only what is true, no vote lines, no percentages for results.
import { describe, expect, it, vi } from 'vitest';
import type { HuddleState, TeamTask } from '../../electron/shared/types';
import {
  clip,
  headlineOf,
  lastSaid,
  noteWords,
  openWords,
  plainLine,
  stanceOf,
  talkSub,
  titleOf,
} from '../../src/pages/team/talk-words';
import { notKeptWords, oneLine, sideSub, testWords } from '../../src/pages/team/side-words';
import { partWords, partsOf, workSub } from '../../src/pages/team/work-words';
import { startTeam } from '../../src/teams';

// The pages call the app only once something is pressed.
vi.mock('../../src/api', () => ({ api: {}, unwrap: () => new Promise(() => undefined) }));

const entry = (from: number, text: string) => ({ from, text, at: '2026-12-31T10:00:00Z' });
const talk = (over: Partial<HuddleState>): HuddleState =>
  ({
    id: 1,
    status: 'running',
    members: [1, 2],
    topic: 'How do we show old data?',
    entries: [],
    verdicts: {},
    round: 2,
    paused: false,
    startedAt: 0,
    runAt: 0,
    endsAt: 30 * 60_000,
    ...over,
  }) as unknown as HuddleState;

describe('a talk', () => {
  it('has its question as the title, without Markdown', () => {
    expect(titleOf('\n## Where do we **keep** it?\nmore')).toBe('Where do we keep it?');
    expect(titleOf('  ')).toBe('Talk it over');
    expect(plainLine('- see [the page](https://example.com)')).toBe('see the page');
    expect(clip('one two three four', 9)).toBe('one two...');
  });

  it("takes the answer's own first sentence as the headline and adds nothing", () => {
    expect(headlineOf('A quiet line wins. The banner shouts.\n\nWhy: it is calmer.')).toEqual({
      headline: 'A quiet line wins',
      rest: 'The banner shouts.\n\nWhy: it is calmer.',
    });
    // A list or a paragraph stays whole.
    expect(headlineOf('- one\n- two')).toEqual({ headline: null, rest: '- one\n- two' });
    expect(headlineOf('word '.repeat(60)).headline).toBeNull();
    expect(headlineOf('')).toEqual({ headline: null, rest: '' });
  });

  it('never shows the vote line', () => {
    const s = talk({
      entries: [entry(1, 'Keep it quiet. It is old data.\n\nAGREE')] as never,
      verdicts: { 1: 'agree' },
    });
    expect(lastSaid(s.entries, 1)).toBe('Keep it quiet.');
    expect(lastSaid(s.entries, 1)).not.toMatch(/AGREE/);
    expect(lastSaid(s.entries, 2)).toBe('');
    // One that only agreed: what it said before, marked as earlier, and never the vote line.
    const later = [...s.entries, entry(1, 'AGREE'), entry(3, 'AGREE')] as never;
    expect(lastSaid(later, 1)).toBe('Earlier: Keep it quiet.');
    expect(lastSaid(later, 3)).toBe('Nothing to add');
  });

  it('says who agrees, who changed its mind and who does not', () => {
    const entries = [entry(1, 'No.\nDISAGREE: show a banner'), entry(1, 'Fine then.\nAGREE'), entry(2, 'Yes.\nAGREE')];
    const s = talk({ entries: entries as never, verdicts: { 1: 'agree', 2: 'agree' } });
    expect(stanceOf(s, 1)).toBe('changed');
    expect(stanceOf(s, 2)).toBe('agrees');
    expect(stanceOf({ ...s, verdicts: { 1: 'disagree' } }, 1)).toBe('against');
    expect(stanceOf({ ...s, verdicts: {} }, 2)).toBeNull();
    expect(openWords({ agree: [1, 2], open: [{}] } as never)).toBe('Two agree, one point is open');
  });

  it('says what happens now, for how long, and when it stops', () => {
    expect(talkSub(talk({}), 4 * 60_000, ['Claude', 'ChatGPT'])).toMatch(
      /^They are talking\. Round 2, .+ so far\. It stops by itself after 30 minutes\.$/,
    );
    expect(talkSub(talk({ paused: true }), 0, [])).toBe('Paused after round 2. The clock is stopped.');
    expect(talkSub(talk({ status: 'agreed' }), 0, ['Claude', 'ChatGPT'])).toBe(
      'Claude and ChatGPT agreed after 2 rounds.',
    );
    expect(talkSub(talk({ status: 'timeout' }), 0, [])).toContain("didn't all agree");
    expect(noteWords('Codex used up its plan.')).toBe('ChatGPT used up its plan.');
  });
});

const part = (over: Partial<TeamTask>): TeamTask => ({
  n: 1,
  title: 'The sign-in page',
  brief: '',
  files: [],
  after: [],
  chatId: 2,
  state: 'waiting',
  note: null,
  report: null,
  holds: null,
  ...over,
});

describe('a team at work', () => {
  it('counts parts, never percentages', () => {
    const tasks = [
      part({ state: 'done' }),
      part({ n: 2, state: 'stuck' }),
      part({ n: 3 }),
      part({ n: 4, state: 'dropped' }),
    ];
    expect(partsOf(tasks)).toEqual({ done: 1, all: 3 });
    expect(workSub('Skylark', tasks, 1)).toBe('Skylark. 1 of 3 parts done, 1 needs you, 1 is stuck.');
    expect(workSub('Skylark', [], 0)).toBe('Skylark. No parts yet.');
  });

  it('says who has a part and where it stands', () => {
    expect(partWords(part({ state: 'done' }), 'ChatGPT', 'Claude')).toBe('ChatGPT. Checked by Claude');
    expect(partWords(part({ state: 'stuck', report: '**No** network here.\nmore' }), 'Gemini', 'Claude')).toBe(
      'Gemini got stuck: No network here.',
    );
    expect(partWords(part({ chatId: null }), null, null)).toBe('Next, for whoever is free');
    expect(partWords(part({ holds: 'task 1 first' }), 'Gemini', null)).toBe('Waits: task 1 first');
  });
});

describe('who a job is split between', () => {
  const model = (key: string, provider: string, off = false) => ({ key, provider: provider as never, off });

  it('puts each place on another AI that is connected, Claude leading', () => {
    const all = [model('gemini', 'gemini'), model('codex', 'codex'), model('claude:default', 'claude')];
    expect(startTeam(all, [])).toEqual({
      lead: 'new:claude:default',
      builders: [
        { seat: 'new:codex', role: 'builder' },
        { seat: 'new:gemini', role: 'tester' },
      ],
    });
  });

  it('works with only one AI, and never picks one that is not connected', () => {
    const t = startTeam(
      [model('claude:default', 'claude', true), model('codex', 'codex'), model('ollama', 'ollama')],
      [],
    );
    expect([t.lead, ...t.builders.map((b) => b.seat)]).toEqual(['new:codex', 'new:codex', 'new:codex']);
    expect(startTeam([], [])).toEqual({ lead: '', builders: [] });
  });

  it("starts with a folder's own chats when it has them", () => {
    const chat = (id: number, title: string) => ({ id, provider: 'claude' as const, title, teamRoleName: null });
    expect(startTeam([model('codex', 'codex')], [chat(4, 'Map'), chat(5, 'Lead')])).toEqual({
      lead: 'chat:5',
      builders: [{ seat: 'chat:4', role: 'builder' }],
    });
  });
});

describe('side by side', () => {
  it('says only what its own tests showed', () => {
    const ran = (passed: boolean, changedSince = false) => ({ tests: { passed, changedSince, command: 'npm test' } });
    expect(testWords({ tests: null }).words).toBe('No tests run');
    expect(testWords(ran(true))).toEqual({ tone: 'ok', words: 'Its tests passed' });
    expect(testWords(ran(false)).tone).toBe('warn');
    expect(testWords(ran(true, true))).toEqual({ tone: 'neutral', words: 'Tests passed, then it changed files' });
  });

  it('has one sentence of each, and plain names', () => {
    expect(oneLine('\n**A calm sky.** With large numbers.')).toBe('A calm sky.');
    expect(oneLine(null)).toBeNull();
    expect(sideSub(2)).toBe('Same job, two versions. Your project stays as it is until you pick.');
  });

  it('says in plain words why one could not be kept', () => {
    expect(notKeptWords('The main checkout has uncommitted changes. Commit or stash them, then merge.')).toMatch(
      /^Not kept yet, and nothing of yours was touched/,
    );
    expect(notKeptWords("Can't fast-forward main: it has new commits")).toContain('bring its copy up to date');
    expect(notKeptWords('Something else.')).toBe('Something else.');
  });
});
