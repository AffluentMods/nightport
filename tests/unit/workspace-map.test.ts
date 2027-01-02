import { describe, expect, it, vi } from 'vitest';
import { answersGoBack, relayText, replyText, taskRelay } from '../../electron/chat/crew';
import { waitingRelay, type Waiting } from '../../electron/chat/crew-queue';
import type { Chat, HistoryItem, QueuedMessage, Team, TeamTask } from '../../electron/shared/types';

vi.mock('../../src/api', () => ({ api: {}, unwrap: async (p: Promise<unknown>) => p }));

import {
  buildComputer,
  buildTeams,
  computerThere,
  goingOn,
  messagesIn,
  messagesWaiting,
  newestFirst,
  nodesOf,
  projectLeads,
  stateOf,
  treeLines,
  type Box,
  type ChatMessage,
  type MapChat,
} from '../../src/components/WorkspaceMap';
import { sourceLine } from '../../src/components/WorkspaceComputers';
import { homeAgo } from '../../src/components/HomePane';
import type { WorkspaceSnapshot } from '../../electron/computers/snapshot';

// The Workspace page shows only what is really there: the teams as they are kept, and the messages as the
// chats got them (put together here by the code that sends them).

const AT = '2026-12-22 11:15:00';
const NOW = Date.parse('2026-12-22T12:00:00Z');
const item = (text: string, o: object = {}) =>
  ({ type: 'message', id: 40, ord: 7, author: 'affluent', kind: 'text', text, createdAt: AT, ...o }) as HistoryItem;
const from = (id: number, title: string, provider: Chat['provider'] = 'claude') => ({ id, title, provider });

const queued = (id: number, o: Partial<QueuedMessage> = {}): QueuedMessage =>
  ({ id, chatId: 1, text: 'Look at the parser.', fromChat: 7, priority: 'normal', topic: null, attachmentIds: [], createdAt: AT, ...o }) as QueuedMessage; // prettier-ignore

describe('messages between chats', () => {
  it('a task that was handed out, and a message sent on its own', () => {
    expect(messagesIn(2, item(taskRelay(from(1, 'Harbor lead'), 'Task 1: the map')))).toEqual([
      {
        key: '2:40:0',
        from: 1,
        to: 2,
        text: 'Task 1: the map',
        at: Date.parse('2026-12-22T11:15:00Z'),
        waiting: false,
        answer: false,
        messageId: 40,
        ord: 7,
      },
    ]);
    const [m] = messagesIn(2, item(relayText(from(9, 'Docks "old" (chat 3)', 'codex'), 'Which tide?', 'back')));
    expect(m).toMatchObject({ from: 9, to: 2, text: 'Which tide?', answer: false });
    expect(answersGoBack([9])).toBeTruthy();
  });

  it('several that were read together each count, and an answer loses its wrapper', () => {
    const one = (id: number, text: string, sender: number, o: Partial<QueuedMessage> = {}): Waiting => ({
      item: queued(id, { text, fromChat: sender, ...o }),
      from: from(sender, `Chat ${sender}`),
      goAhead: null,
    });
    const answer = `To your message "Which tide?":\n\n${replyText({ id: 9, title: 'Chat 9' } as Chat, 'Codex', 'The high one.')}`;
    const got = messagesIn(
      2,
      item(waitingRelay([one(1, 'Use v2.', 7), one(2, answer, 9, { answer: true })], NOW, 'abc123')),
    );
    expect(got.map((m) => [m.key, m.from, m.text, m.answer])).toEqual([
      ['2:40:0', 7, 'Use v2.', false],
      ['2:40:1', 9, 'The high one.', true],
    ]);
  });

  it('what I wrote, what a model wrote and what a chat sent itself are none', () => {
    const relayed = taskRelay(from(1, 'Harbor lead'), 'Task 1');
    expect(messagesIn(2, item('Go on, please.'))).toEqual([]);
    expect(messagesIn(2, item(`Look at this: ${relayed}`))).toEqual([]);
    expect(messagesIn(2, item(relayed, { author: 'claude' }))).toEqual([]);
    expect(messagesIn(1, item(relayed))).toEqual([]);
  });

  it('a queue gives what waits: not mine, and not what was read early', () => {
    const list = messagesWaiting(2, [
      queued(1, { editedAt: '2026-12-22 11:58:00' }),
      queued(2, { fromChat: null }),
      queued(3, { readAt: AT }),
    ]);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ key: 'queue:1', from: 7, to: 2, waiting: true, messageId: null });
    expect(list[0]!.at).toBe(Date.parse('2026-12-22T11:58:00Z'));
  });

  it('what waits comes first, then the newest', () => {
    const m = (key: string, at: number, waiting = false) => ({ key, at, waiting }) as ChatMessage;
    const sorted = newestFirst([m('a', 1), m('b', 3), m('c', 2, true)]);
    expect(sorted.map((x) => x.key)).toEqual(['c', 'b', 'a']);
  });
});

const chat = (id: number, title: string, o: Partial<MapChat> = {}): MapChat =>
  ({ id, projectId: 1, title, provider: 'claude', helperOf: null, teamRoleName: null, ...o }) as MapChat;
const task = (n: number, title: string, o: Partial<TeamTask> = {}): TeamTask =>
  ({ n, title, brief: '', files: [], after: [], chatId: null, state: 'waiting', note: null, report: null, holds: null, ...o }) as TeamTask; // prettier-ignore
const team = (o: Partial<Team> = {}): Team =>
  ({ id: 5, projectId: 1, folderId: null, leadChatId: 1, builders: [2, 3], jobs: {}, ideas: false, paused: null, stopAt: null, tasks: [], ...o }) as Team; // prettier-ignore
const known = {
  projects: [{ id: 1, name: 'harbor-game' }],
  folders: [{ id: 8, name: 'Harbor' }],
};

const thisPc = (
  o: Omit<Parameters<typeof buildComputer>[0], 'leading' | 'projects'> & Parameters<typeof projectLeads>[0],
) => buildComputer({ ...o, leading: projectLeads(o) });

describe('the teams', () => {
  const chats = [
    chat(1, 'Lead'),
    chat(2, 'Harbor'),
    chat(3, 'Harbor'),
    chat(4, 'Crane notes', { helperOf: 3 }),
    chat(6, 'Alone'),
  ];

  it('the lead over its builders by their jobs, each with its helpers, and what they are on', () => {
    const [t] = buildTeams({
      ...known,
      chats,
      teams: [
        team({
          folderId: 8,
          jobs: { 2: { name: 'World builder', about: '' } },
          tasks: [
            task(1, 'the map', { state: 'doing', chatId: 2 }),
            task(2, 'the crane', { state: 'stuck', chatId: 3 }),
            task(3, 'the pier', { state: 'check', chatId: 2 }),
          ],
        }),
      ],
    });
    expect(t).toMatchObject({ key: 'team-5', name: 'Harbor', project: 'harbor-game', paused: false });
    expect(nodesOf(t!).map((n) => [n.chat.id, n.name, n.also, n.lead, n.helps, n.task, n.about])).toEqual([
      [1, 'Lead', null, true, null, '1 task to check', null],
      [2, 'World builder', 'Harbor', false, null, 'Task 1', 'the map'],
      [3, 'Harbor', null, false, null, 'Stuck on task 2', 'the crane'],
      [4, 'Crane notes', null, false, 'Harbor', null, null],
    ]);
  });

  it('a team whose lead is gone still shows its builders; one with nobody left does not', () => {
    const [t, none] = buildTeams({
      ...known,
      chats,
      teams: [team({ leadChatId: null }), team({ id: 6, leadChatId: 90, builders: [91] })],
    });
    expect(t!.lead).toBeNull();
    expect(t!.members.map((n) => n.chat.id)).toEqual([2, 3, 4]);
    expect(none).toBeUndefined();
  });

  it('a place without a job goes by its title, unless two there have the same', () => {
    const at = [
      chat(1, 'Lead', { teamRoleName: 'Lead' }),
      chat(2, 'Harbor', { teamRoleName: 'Builder 1' }),
      chat(3, 'Harbor', { teamRoleName: 'Quality engineer' }),
      chat(4, 'Docks', { teamRoleName: 'Builder 3' }),
    ];
    const [t] = buildTeams({ ...known, chats: at, teams: [team({ builders: [2, 3, 4] })] });
    expect(nodesOf(t!).map((n) => [n.name, n.also])).toEqual([
      ['Lead', null],
      ['Builder 1', 'Harbor'],
      ['Quality engineer', 'Harbor'],
      ['Docks', 'Builder 3'],
    ]);
  });

  it('two teams of one name are told apart by their leads', () => {
    const out = buildTeams({ ...known, chats, teams: [team(), team({ id: 6, leadChatId: 6, builders: [2] })] });
    expect(out.map((t) => [t.name, t.ledBy])).toEqual([
      ['harbor-game', 'Lead'],
      ['harbor-game', 'Alone'],
    ]);
  });

  it('a chat with helpers and no team leads them', () => {
    const out = buildTeams({ ...known, chats, teams: [] });
    expect(out.map((t) => [t.key, nodesOf(t).map((n) => n.chat.id)])).toEqual([['chat-3', [3, 4]]]);
  });

  it('beside its teams only the chats that do something', () => {
    const o = { ...known, chats, teams: [team()], studios: {}, messages: [] as ChatMessage[] };
    expect(thisPc({ ...o, activity: {} }).others).toEqual([]);
    const at = (activity: Parameters<typeof buildComputer>[0]['activity'], messages = o.messages) =>
      thisPc({ ...o, activity, messages }).others.map((n) => n.chat.id);
    expect(at({ 6: { busy: true, waiting: 0 } })).toEqual([6]);
    expect(at({}, messagesIn(2, item(taskRelay(from(6, 'Alone'), 'Hello'))))).toEqual([6]);
  });
});

describe('who leads a project', () => {
  const two = [chat(1, 'Plans'), chat(2, 'Docks')];
  const at = (o: Partial<Parameters<typeof thisPc>[0]>) =>
    thisPc({ ...known, chats: two, teams: [], studios: {}, activity: {}, messages: [], ...o });
  const picked = [{ id: 1, name: 'harbor-game', leadChatId: 1 }];
  const ids = (list: { chat: MapChat }[]) => list.map((n) => n.chat.id);
  const every = (pc: ReturnType<typeof at>) => ids([...pc.teams.flatMap(nodesOf), ...pc.leads, ...pc.others]);

  it('the chat I picked is there at rest, as the lead of its project, and nobody is put under it', () => {
    const pc = at({ projects: picked });
    expect(pc.leads).toMatchObject([{ name: 'Plans', lead: true, project: 'harbor-game' }]);
    expect(every(pc)).toEqual([1]);
  });

  it('at work it stays the lead; only the other chat is on no team', () => {
    const busy = { busy: true, waiting: 0 };
    const pc = at({ projects: picked, activity: { 1: busy, 2: busy } });
    expect([ids(pc.leads), ids(pc.others)]).toEqual([[1], [2]]);
  });

  it('the lead a workspace setup made counts, until I pick another', () => {
    const studios = { 1: { members: [{ roleId: 'studio-lead', chatId: 2 }] } } as never;
    expect(ids(at({ studios }).leads)).toEqual([2]);
    expect(ids(at({ studios, projects: picked }).leads)).toEqual([1]);
  });

  it('a project with one chat has that one; with two and no pick, or in Chats, nobody leads', () => {
    expect(ids(at({ chats: [chat(1, 'Plans')] }).leads)).toEqual([1]);
    // A helper is no second chat, and then its tree has the lead already.
    expect(every(at({ chats: [chat(1, 'Plans'), chat(2, 'Help', { helperOf: 1 })] }))).toEqual([1, 2]);
    expect(at({}).leads).toEqual([]);
    expect(at({ chats: [chat(1, 'Plans')], projects: [{ id: 1, name: 'Chats', general: true }] }).leads).toEqual([]);
  });

  it("a team's lead is not there twice, and two teams that lead differently name nobody more", () => {
    const chats = [1, 2, 3, 4].map((id) => chat(id, `Chat ${id}`));
    const one = team({ builders: [2] });
    expect(every(at({ chats, teams: [one] }))).toEqual([1, 2]);
    const pc = at({ chats, teams: [one, team({ id: 6, leadChatId: 3, builders: [4] })] });
    expect(every(pc)).toEqual([1, 2, 3, 4]);
    expect(pc.leads).toEqual([]);
    expect(pc.teams.flatMap(nodesOf).some((n) => n.leadsProject)).toBe(false);
  });

  it('a lead I picked that is not the lead of the team keeps its own place', () => {
    const chats = [1, 2, 3].map((id) => chat(id, `Chat ${id}`));
    const teams = [team({ builders: [2] })];
    // Beside the team.
    const beside = at({ chats, teams, projects: [{ id: 1, name: 'harbor-game', leadChatId: 3 }] });
    expect([beside.teams[0]!.lead!.chat.id, ids(beside.leads), every(beside)]).toEqual([1, [3], [1, 2, 3]]);
    // On the team, as one of its builders.
    const on = at({ chats, teams, projects: [{ id: 1, name: 'harbor-game', leadChatId: 2 }] });
    expect(every(on)).toEqual([1, 2]);
    expect(nodesOf(on.teams[0]!).map((n) => [n.lead, n.leadsProject])).toEqual([
      [true, false],
      [false, true],
    ]);
  });
});

describe('what goes on', () => {
  it('says who works and who waits', () => {
    expect(stateOf(undefined)).toBe('idle');
    expect(stateOf({ busy: true, waiting: 1 })).toBe('waiting');
    expect(stateOf({ busy: false, waiting: 0, background: 1 })).toBe('working');
    expect(goingOn(['working', 'waiting', 'working', 'idle'], 1)).toBe(
      '2 working, 1 waiting for your OK, 1 message not read yet',
    );
    expect(goingOn(['idle'], 0)).toBe('');
  });
});

describe('another PC', () => {
  const seen = (o: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot => {
    const c = (id: number, x: Partial<WorkspaceSnapshot['chats'][number]> = {}) =>
      ({ id, projectId: 1, title: null, role: null, provider: 'claude', helperOf: null, state: 'idle', activeAt: null, ...x }) as const; // prettier-ignore
    return {
      v: 1,
      pcName: 'Lighthouse',
      appVersion: '1.7.0',
      at: 1,
      recording: false,
      projects: [
        { id: 1, name: 'harbor-game', leadChatId: null },
        { id: 2, name: 'tide-site', leadChatId: 7 },
      ],
      chats: [
        c(1, { title: 'Harbor lead' }),
        c(2, { title: 'Cranes', state: 'working' }),
        c(3, { provider: 'codex', role: 'Builder 2', state: 'waiting' }),
        c(4, { helperOf: 2 }),
        c(7, { projectId: 2, title: 'Tide lead' }),
        c(8, { projectId: 2, title: 'Quiet one' }),
        c(9, { projectId: 2, provider: 'newer-model', state: 'working' }),
      ],
      teams: [
        {
          id: 5,
          projectId: 1,
          folder: 'Night shift',
          leadChatId: 1,
          paused: false,
          builders: [
            { chatId: 2, job: 'Crane builder', task: 4, stuck: false },
            { chatId: 3, job: null, task: 6, stuck: true },
          ],
          tasks: { waiting: 2, doing: 1, check: 1, stuck: 1, done: 3 },
        },
      ],
      more: false,
      ...o,
    };
  };

  it('is the same tree: its teams, who is on which task, its leads and who works', () => {
    const { map, states } = computerThere(seen(), false);
    const [t] = map.teams;
    expect(t).toMatchObject({
      name: 'Night shift',
      project: 'harbor-game',
      tally: '1 being built, 1 to check, 1 stuck, 2 waiting, 3 done',
      lead: { name: 'Harbor lead', task: '1 task to check' },
    });
    expect(t!.members.map((n) => [n.name, n.task])).toEqual([
      ['Crane builder', 'Task 4'],
      ['Claude chat', null],
      ['ChatGPT chat', 'Stuck on task 6'],
    ]);
    expect(map.leads.map((n) => [n.name, n.project])).toEqual([['Tide lead', 'tide-site']]);
    // A model this Nightport doesn't know yet still has a name and a mark.
    expect(map.others.map((n) => [n.name, n.chat.provider])).toEqual([['Model chat', 'api']]);
    expect([states.get(2), states.get(3), states.get(8)]).toEqual(['working', 'waiting', 'idle']);
  });

  it('names no lead that PC did not name', () => {
    // One chat in the project: here it would lead, but that PC said nobody does.
    const s = seen({ teams: [], projects: [{ id: 1, name: 'harbor-game', leadChatId: null }] });
    const one = { ...s, chats: s.chats.slice(1, 2) };
    expect(computerThere(one, false).map).toMatchObject({ leads: [], others: [{ name: 'Cranes', lead: false }] });
  });

  it('while one of the two records, none of its names is there', () => {
    const { map } = computerThere(seen(), true);
    const said = JSON.stringify(map);
    for (const word of ['Harbor', 'harbor', 'Crane', 'Night', 'tide', 'Tide', 'Quiet'])
      expect(said).not.toContain(word);
    expect(map.teams[0]!.name).toBe('Project 1');
    expect(map.teams[0]!.members.map((n) => n.task)).toEqual(['Task 4', null, 'Stuck on task 6']);
  });

  it('says how it stands in words', () => {
    const now = 1_790_000_000_000;
    const at = (o: Partial<Parameters<typeof sourceLine>[0]>) =>
      sourceLine({ state: 'offline', problem: null, readAt: null, ...o }, now);
    expect(at({ state: 'online' })).toBe('Online');
    expect(at({})).toBe('Offline, nothing recent to show');
    expect(at({ readAt: now - 3 * 3_600_000, problem: "It can't be reached." })).toBe(
      `Offline, last read ${homeAgo(now - 3 * 3_600_000, now)}. It can't be reached.`,
    );
    expect(at({ state: 'waiting' })).toBe('Waiting for a yes there');
    expect(at({ state: 'removed', problem: 'Taken back.' })).toBe('Taken back.');
  });
});

describe('the lines', () => {
  const box = (left: number, top: number): Box => ({ left, top, width: 100, height: 40 });
  const lead = box(0, 0);

  it('hang under the lead, run over a row and drop to each card', () => {
    const lines = treeLines(lead, new Map([[2, box(36, 70)], [3, box(148, 70)], [4, box(36, 140)]]), 1); // prettier-ignore
    expect(lines.tree).toBe('M16 40L16 56L86 56L86 70M16 40L16 56L198 56L198 70M16 40L16 126L86 126L86 140');
    expect(lines.way(1, 3)).toBe('M16 40L16 56L198 56L198 70');
    expect(lines.way(3, 1)).toBe('M198 70L198 56L16 56L16 40');
    // Beside each other: not by the trunk. In another row: by it.
    expect(lines.way(2, 3)).toBe('M86 70L86 56L198 56L198 70');
    expect(lines.way(3, 4)).toBe('M198 70L198 56L16 56L16 126L86 126L86 140');
  });

  it('go into the side of cards in one column, and lead nowhere for a chat that is not there', () => {
    const lines = treeLines(lead, new Map([[2, box(36, 60)], [3, box(36, 110)]]), 1); // prettier-ignore
    expect(lines.way(1, 3)).toBe('M16 40L16 130L36 130');
    expect(lines.way(1, 9)).toBeNull();
    expect(lines.way(9, 2)).toBeNull();
    expect(treeLines(null, new Map([[2, box(36, 60)]]), null).way(1, 2)).toBeNull();
  });
});
