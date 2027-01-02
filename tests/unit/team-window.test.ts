import { describe, expect, it, vi } from 'vitest';
import type { HistoryItem, TeamTask } from '../../electron/shared/types';

vi.mock('../../src/api', () => ({ api: {}, unwrap: async (p: Promise<unknown>) => p }));

import {
  chatSeat,
  defaultTeam,
  gameTeam,
  inOrder,
  jobsOf,
  leadState,
  missingAis,
  missingWords,
  newSeat,
  planWords,
  saveTeam,
  savedTeam,
  taskWords,
  teamTally,
  toSeat,
} from '../../src/teams';
import { toolSummary } from '../../src/components/ToolCard';
import { stepsWords } from '../../src/words';

// What the window works out by itself about a team: who a new one starts with, and its list in words.

const model = (key: string, provider: 'claude' | 'codex' | 'gemini' | 'ollama', off = false) => ({
  key,
  provider,
  off,
});
const chat = (id: number, title: string, provider: 'claude' | 'codex' | 'ollama' = 'claude') => ({
  id,
  title,
  provider,
  teamRoleName: null,
});
const task = (n: number, state: TeamTask['state'], holds: string | null = null): TeamTask => ({
  n,
  title: `T${n}`,
  brief: '',
  files: [],
  after: [],
  chatId: null,
  state,
  note: null,
  report: null,
  holds,
});

describe('who a new team starts with', () => {
  it('is a Claude lead and four Claude builders, spread over my connected accounts', () => {
    const models = [
      model('claude:default', 'claude'),
      model('claude:second', 'claude'),
      model('claude:third', 'claude', true),
      model('codex', 'codex'),
      model('gemini', 'gemini'),
    ];
    expect(defaultTeam(models, [])).toEqual({
      lead: newSeat('claude:default'),
      builders: ['claude:second', 'claude:default', 'claude:second', 'claude:default'].map(newSeat),
    });
  });

  it('is whatever is connected when Claude is not', () => {
    const models = [model('claude:default', 'claude', true), model('codex', 'codex'), model('ollama', 'ollama')];
    expect(defaultTeam(models, [])).toEqual({
      lead: newSeat('codex'),
      builders: Array.from({ length: 4 }, () => newSeat('codex')),
    });
    expect(defaultTeam([], [])).toEqual({ lead: '', builders: [] });
  });

  it("is the folder's own chats when it has enough, the one called Lead leading", () => {
    const here = [chat(1, 'Builder'), chat(2, 'The lead'), chat(3, 'Local', 'ollama'), chat(4, 'Playtester', 'codex')];
    expect(defaultTeam([model('claude:default', 'claude')], here)).toEqual({
      lead: chatSeat(2),
      builders: [chatSeat(1), chatSeat(4)],
    });
    // One chat alone is no team: the usual new ones.
    expect(defaultTeam([model('claude:default', 'claude')], [chat(1, 'Builder')]).lead).toBe(newSeat('claude:default'));
  });

  it('gives a game its four jobs, the reviewer on another AI when one is connected', () => {
    const claude = model('claude:default', 'claude');
    const team = (models: Parameters<typeof defaultTeam>[0]) => gameTeam(defaultTeam(models, []), models);
    expect(team([claude, model('gemini', 'gemini', true), model('codex', 'codex')])).toEqual([
      { seat: newSeat('claude:default'), role: 'gameplay' },
      { seat: newSeat('claude:default'), role: 'world' },
      { seat: newSeat('codex'), role: 'reviewer' },
      { seat: newSeat('claude:default'), role: 'playtester' },
    ]);
    // Nobody else there, or only one that can't be on a team: it stays with the same AI.
    expect(team([claude, model('ollama', 'ollama')])[2]).toEqual({
      seat: newSeat('claude:default'),
      role: 'reviewer',
    });
    // Chats of mine keep building; I give them jobs.
    expect(gameTeam({ lead: chatSeat(1), builders: [chatSeat(2)] }, [claude])).toEqual([
      { seat: chatSeat(2), role: 'builder' },
    ]);
    expect(jobsOf(['gameplay', 'world'])[1]?.name).toBe('World builder');
  });

  it('gives each one the job I picked, and tells two testers apart', () => {
    expect(jobsOf(['builder', 'tester', 'tester', 'gone']).map((j) => j?.name ?? null)).toEqual([
      null,
      'Tester',
      'Tester 2',
      null,
    ]);
  });

  it('starts like the one I saved, unless a model on it is gone', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    });
    const team = {
      lead: newSeat('codex'),
      builders: [{ seat: newSeat('gemini'), role: 'tester' }],
      ideas: false,
      planFirst: true,
      stopAt: 75,
    };
    saveTeam(team);
    expect(savedTeam(new Set(['codex', 'gemini']))).toEqual(team);
    expect(savedTeam(new Set(['codex']))).toBeNull();
    kept.set([...kept.keys()][0]!, '{"builders":[null]}');
    expect(savedTeam(new Set(['codex']))).toBeNull();
    // A game's team is kept apart, so its jobs never turn up in a project that isn't a game.
    const both = new Set(['codex', 'gemini']);
    const game = { ...team, builders: [{ seat: newSeat('gemini'), role: 'gameplay' }] };
    saveTeam(game, true);
    saveTeam(team);
    expect(savedTeam(both)).toEqual(team);
    expect(savedTeam(both, true)).toEqual(game);
    // One kept before there were two.
    saveTeam(game);
    expect(savedTeam(both)).toBeNull();
    saveTeam(null, true);
    expect(savedTeam(both, true)).toBeNull();
    saveTeam(null);
    expect(kept.size).toBe(0);
    vi.unstubAllGlobals();
  });

  it('says what is true about a plan that is not there yet', () => {
    expect(planWords([], 'unasked')).toMatch(/^Nothing is sent yet\. Tell the lead/);
    expect(planWords([], 'writing')).toContain('writing the plan');
    expect(planWords([], 'stopped')).toMatch(/^The lead stopped/);
    expect(planWords([], 'answered')).toMatch(/^The lead answered, and there is no plan yet/);
    for (const lead of ['unasked', 'writing', 'stopped', 'answered'] as const)
      expect(planWords([task(1, 'waiting'), task(2, 'dropped')], lead)).toContain('ready: 1 part.');
  });

  it('reads from the lead’s chat whether it was asked, is writing or broke off', () => {
    const say = (author: string, text = 'x', more = {}) =>
      ({ type: 'message', author, text, kind: 'text', ...more }) as HistoryItem;
    const note = say('app', 'Now on Codex', { kind: 'note' });
    const error = say('app', 'Not signed in', { kind: 'error' });
    const step = { type: 'tool' } as HistoryItem;
    const state = (items: HistoryItem[], more = {}) => leadState({ items, busy: false, interrupted: false, ...more });
    expect(state([])).toBe('unasked');
    expect(state([note, say('affluent', 'later', { held: true })])).toBe('unasked');
    expect(state([say('affluent')], { busy: true })).toBe('writing');
    for (const end of [[], [error], [say('claude'), step], [say('claude', 'I w\n\n*(stopped)*')]])
      expect(state([say('affluent'), ...end])).toBe('stopped');
    expect(state([say('affluent'), say('claude')], { interrupted: true })).toBe('stopped');
    expect(state([say('affluent'), say('claude', 'Which engine?'), note])).toBe('answered');
  });

  it('names each place whose AI is not connected, and what to do', () => {
    const choices = [
      { key: 'claude:default', label: 'Claude' },
      { key: 'codex', label: 'ChatGPT' },
      { key: 'codex:two', label: 'ChatGPT (Two)' },
    ];
    const at = (id: number, provider: 'claude' | 'codex', codexAccount: string | null = null) => ({
      id,
      provider,
      claudeAccount: null,
      codexAccount,
    });
    const off = (connected: Record<string, boolean>, ...seats: string[]) =>
      missingWords(missingAis(seats, choices, connected, [at(7, 'claude'), at(8, 'codex', 'two')]));
    const claude = newSeat('claude:default');
    expect(off({ 'claude:default': false, codex: true }, claude, claude, newSeat('codex'), claude)).toBe(
      "Claude isn't connected. Connect it in Settings, Your AIs, or pick another AI for the lead, builder 1 and builder 3.",
    );
    // A chat I have already is no better off than a new one.
    expect(off({ 'claude:default': false, 'codex:two': false }, chatSeat(7), chatSeat(8))).toBe(
      "Claude and ChatGPT (Two) aren't connected. Connect them in Settings, Your AIs, or pick another AI for the lead (Claude) and builder 1 (ChatGPT (Two)).",
    );
    expect(off({ 'claude:default': true }, claude)).toBeNull();
    // Not known isn't the same as not there.
    expect(off({}, claude)).toBeNull();
  });

  it('turns a place into what is sent', () => {
    const specs = new Map([['codex', { provider: 'codex' as const }]]);
    expect(toSeat('chat:12', specs)).toEqual({ chatId: 12 });
    expect(toSeat('new:codex', specs)).toEqual({ provider: 'codex' });
    expect(toSeat('', specs)).toBeNull();
  });
});

describe('the list in words', () => {
  const tasks = [
    task(1, 'done'),
    task(2, 'waiting', 'after 3'),
    task(3, 'doing'),
    task(4, 'stuck'),
    task(5, 'dropped'),
  ];

  it('counts it, and puts first what needs a look', () => {
    expect(teamTally(tasks)).toBe('1 being built, 1 stuck, 1 waiting, 1 done');
    expect(inOrder(tasks).map((t) => t.n)).toEqual([4, 3, 2, 1]);
    expect(taskWords(tasks[1]!)).toBe('Waits: after 3');
    expect(taskWords(task(6, 'waiting'))).toBe('Next');
  });

  it("says what a lead's step did", () => {
    const tool = 'mcp__switchboard__team_work';
    expect(toolSummary(tool, { action: 'hand_out', tasks: [{ title: 'Map' }, { title: 'Truck' }] })).toBe(
      'hand out Map, Truck',
    );
    expect(toolSummary(tool, { action: 'send_back', task: 3, note: 'The door is missing.\nAnd a key.' })).toBe(
      'send back task 3: The door is missing.',
    );
    expect(toolSummary(tool, { action: 'accept', task: 3 })).toBe('accept task 3');
    expect(toolSummary(tool, { action: 'job', to: 12, name: 'Playtester' })).toBe('Playtester for chat 12');
    expect(stepsWords([tool, tool])).toBe("Worked on the team's list 2 times");
  });
});
