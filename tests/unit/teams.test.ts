import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { Answer } from '../../electron/chat/answers';
import { cleanFile, sharedFile, TEAM_TOOL_DEF, teamArgs, teamZodShape } from '../../electron/chat/team-tool';
import { howLong, isStuck, listText, tally, taskText, teamNote, teamReference } from '../../electron/chat/team-words';
import {
  IDEAS_A_DAY,
  LOOK_GAP_MS,
  LOST_MS,
  MAX_BUILDERS,
  MAX_NUDGES,
  MAX_OPEN_TASKS,
  MAX_STALL_WORDS,
  PLAN_EVERY_MS,
  STILL_MS,
  TEAM_LIMIT,
  Teams,
  turnSigns,
  type TurnSigns,
} from '../../electron/chat/teams';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';

// A team on a folder: the lead's work list, what goes out to whom and when, and what comes back.

let db: DatabaseSync;
let store: Store;
let lead: number;
let b1: number;
let b2: number;
let projectId: number;

/** The world the teams see: who is busy, and what was sent, told and shown. */
let w: {
  now: number;
  busy: Set<number>;
  fail: string | null;
  sent: { to: number; text: string; item: number }[];
  told: { about: string; text: string; quiet: boolean }[];
  nudges: string[];
  alerts: string[];
  jobs: { chatId: number; name: string; was: string | null }[];
  watched: number[];
  /** The message each chat's latest turn is for, and how the turns ended. */
  turn: Map<number, number>;
  ended: Map<number, 'done' | 'stopped' | 'error'>;
  /** Chats whose subagents still work, and ones I stopped. */
  helpers: Set<number>;
  stopped: Set<number>;
  changed: number;
  /** What each running turn shows of itself. */
  signs: Map<number, TurnSigns>;
  /** Silent turns that were ended, chats that give signs again just then, and what each busy chat is on. */
  endedSilent: number[];
  alive: Set<number>;
  doing: Map<number, string>;
  /** How full the weekly plan is; null when nobody says. */
  week: number | null;
};
let teams: Teams;
let id: number;

const make = () =>
  new Teams(
    db,
    {
      chat: (c) => {
        try {
          return store.getChat(c);
        } catch {
          return null;
        }
      },
      free: (c) => !w.busy.has(c),
      watch: (_c, item) => void w.watched.push(item),
      turn: (c) => ({ item: w.turn.get(c) ?? null, busy: w.busy.has(c) }),
      ended: (item) => w.ended.get(item) ?? null,
      helpers: (c) => w.helpers.has(c),
      signs: (c) => w.signs.get(c) ?? null,
      endSilent: (c) => {
        if (w.alive.has(c)) return false;
        w.endedSilent.push(c);
        w.signs.delete(c);
        w.busy.delete(c);
        return true;
      },
      busyWith: (c) => w.doing.get(c) ?? '',
      stopped: (c) => w.stopped.has(c),
      send: (_lead, to, text) => {
        if (w.fail) throw new Error(w.fail);
        const item = 100 + w.sent.length;
        w.sent.push({ to: to.id, text, item });
        w.busy.add(to.id);
        w.turn.set(to.id, item);
        return item;
      },
      tellLead: (_l, _f, about, text, quiet) => void w.told.push({ about, text, quiet }),
      nudge: (_l, text) => void w.nudges.push(text),
      weekUsed: () => Promise.resolve(w.week === null ? null : { percent: w.week, whose: 'Claude (Work)' }),
      alert: (_l, text) => void w.alerts.push(text),
      jobGiven: (t, chatId, was) => void w.jobs.push({ chatId, name: t.jobs[chatId]!.name, was }),
      changed: () => void w.changed++,
      log: () => undefined,
    },
    () => w.now,
    3_600_000,
  );

beforeEach(() => {
  db = openDatabase(':memory:');
  store = new Store(db);
  projectId = store.addProject('C:\\repo', 'Harbor Game').id;
  lead = store.createChat(projectId, 'Harbor Game lead', 'claude').id;
  b1 = store.createChat(projectId, 'Harbor Game builder 1', 'claude').id;
  b2 = store.createChat(projectId, 'Harbor Game builder 2', 'codex').id;
  w = {
    now: 1_000_000,
    busy: new Set(),
    fail: null,
    sent: [],
    told: [],
    nudges: [],
    alerts: [],
    jobs: [],
    watched: [],
    turn: new Map(),
    ended: new Map(),
    helpers: new Set(),
    stopped: new Set(),
    changed: 0,
    signs: new Map(),
    endedSilent: [],
    alive: new Set(),
    doing: new Map(),
    week: null,
  };
  teams = make();
  id = teams.store.create({ projectId, folderId: null, leadChatId: lead, builders: [b1, b2], ideas: true }).id;
});

it('only links the assigned turn to its active lead', () => {
  run({ action: 'hand_out', tasks: [task('Map', { to: b1 })] });
  const item = w.sent[0]!.item;
  expect(teams.taskLead(b1, item)).toBe(lead);
  expect(teams.taskLead(b2, item)).toBeNull();
  expect(teams.taskLead(b1, item + 1)).toBeNull();
  teams.setPaused(id, true);
  expect(teams.taskLead(b1, item)).toBeNull();
  teams.setPaused(id, false);
  teams.store.end(id);
  expect(teams.taskLead(b1, item)).toBeNull();
});

describe('before and while it builds', () => {
  const start = (more: { planFirst?: boolean; stopAt?: number }) => {
    teams.store.end(id);
    id = teams.store.create({
      projectId,
      folderId: null,
      leadChatId: lead,
      builders: [b1, b2],
      ideas: true,
      ...more,
    }).id;
  };

  it('sends nothing of a plan until I say yes, whatever I write, also after a restart', () => {
    start({ planFirst: true });
    expect(run({ action: 'hand_out', tasks: [task('Map'), task('Boat')] })).toContain('press Start building');
    teams.wrote(lead);
    teams.recover();
    teams.look();
    expect(w.sent).toEqual([]);
    expect(teams.get(id).paused).toBe('plan');
    expect(() => teams.setPaused(id, false)).toThrow('Start building');
    w.busy.add(lead);
    expect(() => teams.setPaused(id, false, true)).toThrow('finish writing');
    run({ action: 'change', task: 1, brief: 'Build the map with a test.' });
    expect(w.sent).toEqual([]);
    w.busy.delete(lead);
    teams.setPaused(id, false, true);
    expect(() => teams.setPaused(id, false, true)).toThrow('no longer');
    expect(teams.get(id).paused).toBeNull();
    expect(w.sent.map((s) => s.to)).toEqual([b1, b2]);
    expect(w.nudges).toEqual([]);
    // Once said, it holds: a pause and a go on later is only that.
    teams.setPaused(id, true);
    expect(teams.get(id).paused).toBe('me');
  });

  it('keeps an empty plan gated', () => {
    start({ planFirst: true });
    expect(teamNote(teams.get(id), { id: lead }, (c) => store.getChat(c), false)).toContain('see the plan first');
    expect(() => teams.setPaused(id, false, true)).toThrow('add tasks');
    expect(teams.get(id).paused).toBe('plan');
    expect(w.nudges).toEqual([]);
  });

  it('stops once when a weekly plan is as full as I said, and Go on lets it use more', async () => {
    start({ stopAt: 75 });
    w.week = 74;
    run({ action: 'hand_out', tasks: [task('Map', { to: b1 }), task('Boat', { to: b1 })] });
    await Promise.resolve();
    expect(teams.get(id).paused).toBeNull();
    w.week = 75;
    // Not asked again within the minute.
    teams.look();
    await new Promise((done) => setTimeout(done));
    expect(teams.get(id).paused).toBeNull();
    w.now += PLAN_EVERY_MS;
    teams.look();
    await new Promise((done) => setTimeout(done));
    expect(teams.get(id).paused).toBe('limit');
    expect(w.alerts).toEqual([expect.stringContaining('Claude (Work) has used 75% of its weekly plan')]);
    teams.setPaused(id, false);
    w.now += PLAN_EVERY_MS;
    teams.look();
    await new Promise((done) => setTimeout(done));
    expect(teams.get(id).paused).toBeNull();
    expect(w.alerts).toHaveLength(1);
  });
});

afterEach(() => {
  teams.close();
  db.close();
});

const run = (args: Record<string, unknown>, from = lead) => teams.run(from, teamArgs(args));
const task = (title: string, more: Record<string, unknown> = {}) => ({ title, brief: `Build ${title}.`, ...more });
const state = (n: number) => teams.get(id).tasks.find((t) => t.n === n)!;
const said = (text: string | null, end: Answer['end'] = 'done', error: string | null = null): Answer => ({
  text,
  model: null,
  end,
  error,
});
/** The builder's turn on its last message is over. */
const report = (to: number, a: Answer) => {
  const s = w.sent.filter((x) => x.to === to).at(-1)!;
  w.busy.delete(to);
  w.ended.set(s.item, a.end);
  teams.finished(s.item, a);
};

describe('what the tool takes', () => {
  it('reads a list of tasks, or one written straight into the call', () => {
    expect(
      teamArgs({ action: 'hand_out', tasks: [task('Map', { files: ['.\\maps\\**', 'maps'], after: [1, 1] })] }),
    ).toEqual({
      action: 'hand_out',
      tasks: [{ title: 'Map', brief: 'Build Map.', to: null, files: ['maps'], after: [1] }],
    });
    expect(teamArgs({ action: 'hand_out', title: 'Map', brief: 'x', to: 3 })).toMatchObject({
      tasks: [{ title: 'Map', to: 3 }],
    });
  });

  it('says what is missing', () => {
    expect(() => teamArgs({ action: 'hand_out' })).toThrow('needs tasks');
    expect(() => teamArgs({ action: 'hand_out', tasks: [{ title: 'Map' }] })).toThrow('title and a brief');
    expect(() => teamArgs({ action: 'send_back', task: 1 })).toThrow('note (what to fix)');
    expect(() => teamArgs({ action: 'accept' })).toThrow('task must be a whole number');
    expect(() => teamArgs({ action: 'change', task: 1 })).toThrow('change needs');
    expect(() => teamArgs({ action: 'publish' })).toThrow('action must be list, hand_out');
  });

  it('offers the same actions and fields to every kind of chat', () => {
    expect(Object.keys(teamZodShape()).sort()).toEqual(Object.keys(TEAM_TOOL_DEF.inputSchema.properties).sort());
  });

  it('knows when two tasks are in the same files', () => {
    expect(cleanFile('.\\src\\ui\\**')).toBe('src/ui');
    expect(cleanFile('./')).toBe('.');
    expect(cleanFile('**')).toBe('.');
    expect(sharedFile(['src/ui'], ['src/UI/menu.lua'])).toBe('src/UI/menu.lua');
    expect(sharedFile(['src/ui'], ['src/ui-kit'])).toBeNull();
    expect(sharedFile(['.'], ['maps/a'])).toBe('maps/a');
    expect(sharedFile([], ['maps'])).toBeNull();
  });
});

describe('handing out', () => {
  it('sends each builder one task at once, and the next when it is free', () => {
    const out = run({ action: 'hand_out', tasks: [task('Map'), task('Truck'), task('Sound')] });
    expect(w.sent.map((s) => s.to)).toEqual([b1, b2]);
    expect(out).toContain(
      `Sent, and being built now: 1 by Chat ${b1} - Harbor Game builder 1, 2 by Chat ${b2} - Harbor Game builder 2.`,
    );
    expect(out).toContain('2 being built, 1 waiting');
    expect(state(3)).toMatchObject({ state: 'waiting', chatId: null });

    report(b1, said('Done. Played it.'));
    expect(state(1).state).toBe('check');
    // It went to whoever was free, without the lead having to do anything.
    expect(state(3)).toMatchObject({ state: 'doing', chatId: b1 });
  });

  it('checks the objective only when the last open task is accepted', () => {
    run({ action: 'hand_out', tasks: [task('Map'), task('Lights')] });
    report(b1, said('Map ready.'));
    report(b2, said('Lights ready.'));
    expect(run({ action: 'accept', task: 1 })).not.toContain('Check the original goal');
    const end = run({ action: 'accept', task: 2 });
    expect(end).toContain('Check the original goal');
    expect(end).toContain('integration');
    expect(w.sent).toHaveLength(2);
  });

  it('never gives a task to a chat that is busy with something else', () => {
    w.busy.add(b1);
    run({ action: 'hand_out', tasks: [task('Map', { to: b1 }), task('Truck')] });
    expect(w.sent.map((s) => s.to)).toEqual([b2]);
    w.busy.delete(b1);
    teams.look();
    expect(w.sent.map((s) => s.to)).toEqual([b2, b1]);
  });

  it('keeps the order the lead gave, until it has accepted what comes first', () => {
    run({ action: 'hand_out', tasks: [task('Map'), task('Lights', { after: [1] })] });
    expect(w.sent).toHaveLength(1);
    expect(state(2).holds).toBe('after 1');
    report(b1, said('Map is in.'));
    teams.look();
    // Reported isn't accepted.
    expect(state(2).state).toBe('waiting');
    expect(run({ action: 'accept', task: 1 })).toContain('Sent, and being built now: 2');
    expect(state(2).state).toBe('doing');
  });

  it('keeps two builders out of the same files', () => {
    run({
      action: 'hand_out',
      tasks: [task('Menu', { files: ['src/ui'] }), task('Shop', { files: ['src/ui/shop.lua'] })],
    });
    expect(w.sent).toHaveLength(1);
    expect(state(2).holds).toBe('1 is in src/ui/shop.lua');
    report(b1, said('Menu is in.'));
    expect(state(2).state).toBe('doing');
  });

  it('tells a builder what is its own and what others are on', () => {
    run({ action: 'hand_out', tasks: [task('Menu', { files: ['src/ui'] }), task('Truck', { files: ['src/truck'] })] });
    expect(w.sent[1]!.text).toContain("Task 2 on the team's work list: Truck");
    expect(w.sent[1]!.text).toContain('Yours to change for this task: src/truck.');
    expect(w.sent[1]!.text).toContain(`1 "Menu" (Chat ${b1} - Harbor Game builder 1, in src/ui)`);
    expect(w.sent[1]!.text).toContain(`It goes to chat ${lead} by itself`);
  });

  it('writes nothing when one task of a plan is wrong', () => {
    expect(() => run({ action: 'hand_out', tasks: [task('Map'), task('Lights', { after: [3] })] })).toThrow(
      "can't come after 3",
    );
    expect(() => run({ action: 'hand_out', tasks: [task('Map'), task('Truck', { to: lead })] })).toThrow(
      "doesn't build on this team",
    );
    expect(teams.get(id).tasks).toEqual([]);
  });

  it('is only the lead’s to do, and a builder can read the list', () => {
    run({ action: 'hand_out', tasks: [task('Map')] });
    expect(() => run({ action: 'accept', task: 1 }, b1)).toThrow("Only the team's lead");
    expect(run({ action: 'list' }, b1)).toContain(`1. being built: "Map" (Chat ${b1} - Harbor Game builder 1)`);
    const other = store.createChat(projectId, 'Not on it', 'claude').id;
    expect(() => run({ action: 'list' }, other)).toThrow("isn't on a team");
  });

  it('holds a bounded list', () => {
    const many = Array.from({ length: 20 }, (_, i) => task(`T${i}`));
    for (let i = 0; i < MAX_OPEN_TASKS / 20; i++) run({ action: 'hand_out', tasks: many });
    expect(() => run({ action: 'hand_out', tasks: [task('One more')] })).toThrow(`holds ${MAX_OPEN_TASKS} open tasks`);
  });

  it('refuses an order that goes in a circle', () => {
    w.busy.add(b1).add(b2);
    run({ action: 'hand_out', tasks: [task('A'), task('B', { after: [1] }), task('C', { after: [2] })] });
    expect(() => run({ action: 'change', task: 1, after: [3] })).toThrow("Task 1 can't come after itself");
  });

  it('uses a specific role, falls back to the title for generic builders and preserves unknown IDs', () => {
    const c = store.getChat(b1);
    const current = teams.get(id);
    const ref = (teamRoleName: string) =>
      teamReference(current, b1, () => ({ ...c, title: 'Environment Art', teamRoleName }));
    expect(ref('World Builder')).toBe(`Chat ${b1} - World Builder`);
    expect(ref('Builder 2')).toBe(`Chat ${b1} - Environment Art`);
    expect(teamReference(current, 999, () => null)).toBe('Chat 999');
  });

  it('keeps the current job beside its chat number through assignment, list and review', () => {
    run({ action: 'job', to: b1, name: 'World Builder' });
    const ref = `Chat ${b1} - World Builder`;
    expect(run({ action: 'hand_out', tasks: [task('Map', { to: b1 })] })).toContain(ref);
    expect(run({ action: 'list' }, b2)).toContain(`"Map" (${ref})`);
    for (const idOfChat of [lead, b1])
      expect(teamNote(teams.get(id), { id: idOfChat }, (c) => store.getChat(c), false)).toContain(
        'Task 92 (Chat 123 - World Builder)',
      );
    run({ action: 'job', to: b1, name: 'Level Artist' });
    report(b1, said('Map done.'));
    expect(w.told[0]!.text).toContain(`Chat ${b1} - Level Artist`);
    expect(run({ action: 'list' })).toContain(`"Map" (Chat ${b1} - Level Artist; says: Map done.)`);
  });

  it('gives a builder its job', () => {
    expect(run({ action: 'job', to: b2, name: 'Playtester', about: 'Plays every build' })).toContain('Playtester');
    expect(w.jobs).toEqual([{ chatId: b2, name: 'Playtester', was: null }]);
    expect(teams.get(id).jobs).toEqual({ [b2]: { name: 'Playtester', about: 'Plays every build' } });
    run({ action: 'job', to: b2, name: 'Sound' });
    expect(w.jobs[1]).toEqual({ chatId: b2, name: 'Sound', was: 'Playtester' });
    // It is the lead's word, and is told as that.
    run({ action: 'job', to: b2, name: 'Playtester', about: 'Plays every build' });
    const note = teamNote(teams.get(id), { id: b2 }, (c) => store.getChat(c), false);
    expect(note).toContain('You have a standing job on the team: "Playtester", which means: "Plays every build"');
    expect(note).toContain('allows nothing new');
    expect(run({ action: 'list' })).toContain('ChatGPT, Playtester: free');
    expect(() => run({ action: 'job', to: lead, name: 'Playtester' })).toThrow("doesn't build on this team");
  });
});

describe('what comes back', () => {
  beforeEach(() => void run({ action: 'hand_out', tasks: [task('Map')] }));

  it('goes to the lead to check, and is accepted or sent back with a note', () => {
    report(b1, said('Map is in. Walked it.'));
    expect(w.told).toHaveLength(1);
    expect(w.told[0]).toMatchObject({ about: '1. Map', quiet: false });
    expect(w.told[0]!.text).toContain('Task 1 "Map" is ready for you to check.');
    expect(w.told[0]!.text).toContain('Map is in. Walked it.');
    expect(state(1)).toMatchObject({ state: 'check', report: 'Map is in. Walked it.' });

    run({ action: 'send_back', task: 1, note: 'The door is missing.' });
    expect(w.sent).toHaveLength(2);
    expect(w.sent[1]!.to).toBe(b1);
    expect(w.sent[1]!.text).toContain('What to fix, or to know first: The door is missing.');
    report(b1, said('Door added.'));
    run({ action: 'accept', task: 1 });
    expect(state(1)).toMatchObject({ state: 'done', note: null });
    expect(() => run({ action: 'drop', task: 1 })).toThrow('accepted already');
  });

  it('can be accepted only once it is back', () => {
    expect(() => run({ action: 'accept', task: 1 })).toThrow("isn't finished: it is being built");
    expect(() => run({ action: 'send_back', task: 1, note: 'x' })).toThrow('being built right now');
    expect(() => run({ action: 'accept', task: 9 })).toThrow('no task 9');
  });

  it('counts a report that starts with STUCK, or none at all, as not done', () => {
    report(b1, said('**STUCK:** I need the map size.'));
    expect(state(1).state).toBe('stuck');
    expect(w.told[0]!.text).toContain('is stuck');
    // The answer to what it needs goes out like any note.
    run({ action: 'send_back', task: 1, note: '200 by 200.' });
    report(b1, said(null));
    expect(state(1).state).toBe('stuck');
    expect(w.told[1]!.text).toContain('without a report');
  });

  it('gives a chat that failed nothing more until the lead sends it something', () => {
    report(b1, said(null, 'error', 'You have hit your limit.'));
    expect(w.told[0]!.text).toContain('You have hit your limit.');
    run({ action: 'hand_out', tasks: [task('Truck', { to: b1 }), task('Sound')] });
    expect(state(2).holds).toBe("its chat's last turn failed");
    // The other builder takes what is for anyone.
    expect(state(3).chatId).toBe(b2);
    run({ action: 'change', task: 1, to: b1 });
    expect(state(1)).toMatchObject({ state: 'doing', chatId: b1 });
  });

  it('leaves a chat I stopped alone until I write to it', () => {
    report(b1, said('Half of it', 'stopped'));
    expect(w.told[0]!.text).toContain('leave that chat alone');
    run({ action: 'hand_out', tasks: [task('Truck', { to: b1 })] });
    expect(state(2).holds).toBe('its chat was stopped');
    teams.wrote(b1);
    teams.look();
    expect(state(2).state).toBe('doing');
  });

  it('knows only the messages that carried a task', () => {
    teams.finished(9999, said('hello'));
    expect(state(1).state).toBe('doing');
    teams.end(id);
    // The team is over: the report stays in its builder's chat.
    report(b1, said('Map is in.'));
    expect(w.told).toEqual([]);
  });

  /** My own message has the chat's turn now. */
  const iSay = (to: number, item: number) => {
    w.busy.add(to);
    w.turn.set(to, item);
  };

  it('goes on with what I say when I stop a builder to say it', async () => {
    await teams.steered(b1, async () => {
      // The stop, seen before my message went.
      w.ended.set(w.sent[0]!.item, 'stopped');
      teams.finished(w.sent[0]!.item, said('Half of it', 'stopped'));
      iSay(b1, 501);
    });
    expect(state(1)).toMatchObject({ state: 'doing', chatId: b1 });
    expect(w.told).toEqual([]);
    expect(w.watched.at(-1)).toBe(501);
    // The stop, seen late, is about a message that has nothing to do with it any more.
    teams.finished(w.sent[0]!.item, said('Half of it', 'stopped'));
    expect(state(1).state).toBe('doing');
    w.busy.delete(b1);
    teams.finished(501, said('Map is in, with two doors.'));
    expect(state(1)).toMatchObject({ state: 'check', report: 'Map is in, with two doors.' });
    expect(w.told).toHaveLength(1);
  });

  it('counts the stop after all when what I wanted to say never went', async () => {
    await expect(
      teams.steered(b1, async () => {
        w.busy.delete(b1);
        w.ended.set(w.sent[0]!.item, 'stopped');
        teams.finished(w.sent[0]!.item, said(null, 'stopped'));
        throw new Error('The folder is gone.');
      }),
    ).rejects.toThrow('The folder is gone.');
    expect(state(1).state).toBe('stuck');
    expect(w.told[0]!.text).toContain('leave that chat alone');
  });

  it('is taken up again by Retry, or by what I write after a stop', () => {
    report(b1, said(null, 'error', 'Overloaded.'));
    expect(state(1).state).toBe('stuck');
    iSay(b1, 502);
    teams.follow(b1);
    expect(state(1)).toMatchObject({ state: 'doing', chatId: b1, report: null });
    w.busy.delete(b1);
    teams.finished(502, said('Map is in.'));
    expect(state(1).state).toBe('check');
    // Not once the lead gave it to someone else.
    run({ action: 'send_back', task: 1, note: 'No door.' });
    report(b1, said(null, 'error', 'Overloaded.'));
    run({ action: 'change', task: 1, to: b2 });
    iSay(b1, 503);
    teams.follow(b1);
    expect(state(1)).toMatchObject({ state: 'doing', chatId: b2 });
    expect(w.watched).not.toContain(503);
  });

  it('keeps the report of a task that was over before I wrote', () => {
    w.ended.set(w.sent[0]!.item, 'done');
    iSay(b1, 504);
    teams.follow(b1);
    teams.finished(w.sent[0]!.item, said('Map is in.'));
    expect(state(1)).toMatchObject({ state: 'check', report: 'Map is in.' });
  });

  it('waits for what its subagents bring back, past a message from another chat', () => {
    w.ended.set(w.sent[0]!.item, 'done');
    w.helpers.add(b1);
    iSay(b1, 505);
    teams.finished(w.sent[0]!.item, said('Three agents are on it.'));
    expect(state(1).state).toBe('doing');
    w.helpers.clear();
    w.busy.delete(b1);
    teams.finished(505, said('Map is in.'));
    expect(state(1)).toMatchObject({ state: 'check', report: 'Map is in.' });
  });
});

describe('when it waits', () => {
  it('hands nothing out while I paused it, and goes on when I say so', () => {
    teams.setPaused(id, true);
    expect(run({ action: 'hand_out', tasks: [task('Map')] })).toContain('The team is paused');
    expect(w.sent).toEqual([]);
    // My own pause stays while I talk to the lead.
    teams.wrote(lead);
    expect(teams.get(id).paused).toBe('me');
    teams.setPaused(id, false);
    expect(w.sent).toHaveLength(1);
    expect(w.nudges).toEqual([]);
  });

  it('puts what was going back on the list after a restart, and waits for me', () => {
    run({ action: 'hand_out', tasks: [task('Map'), task('Truck'), task('Sound')] });
    teams.close();
    w.busy.clear();
    teams = make();
    teams.recover();
    expect(teams.get(id).paused).toBe('closed');
    expect(state(1)).toMatchObject({ state: 'waiting', chatId: b1 });
    expect(state(1).note).toContain('It was cut off halfway');
    teams.look();
    expect(w.sent).toHaveLength(2);
    // A word to the lead is enough.
    teams.wrote(lead);
    teams.look();
    expect(teams.get(id).paused).toBeNull();
    expect(w.sent.slice(2).map((s) => s.to)).toEqual([b1, b2]);
    expect(w.sent[2]!.text).toContain('Look at what is there already');
  });

  it('is left alone after a restart when its list was finished', () => {
    teams.recover();
    expect(teams.get(id).paused).toBeNull();
  });

  it('stops and says so when a task can not be sent', () => {
    w.fail = 'The budget for today is used up.';
    run({ action: 'hand_out', tasks: [task('Map'), task('Truck')] });
    expect(teams.get(id).paused).toBe('error');
    expect(w.alerts).toHaveLength(1);
    expect(w.alerts[0]).toContain('The budget for today is used up.');
    expect(state(1).state).toBe('waiting');
  });

  it(`waits for me after ${TEAM_LIMIT} results without a word`, () => {
    for (let i = 0; i < TEAM_LIMIT; i++) {
      run({ action: 'hand_out', tasks: [task(`T${i}`)] });
      report(w.sent.at(-1)!.to, said('ok'));
      if (i < TEAM_LIMIT - 1) run({ action: 'accept', task: i + 1 });
    }
    expect(teams.get(id).paused).toBe('limit');
    expect(w.alerts[0]).toContain(`${TEAM_LIMIT} results`);
    // The last result waits in the lead's queue instead of starting a turn.
    expect(w.told.at(-1)!.quiet).toBe(true);
    teams.wrote(lead);
    expect(teams.get(id).paused).toBeNull();
  });

  it('tells the lead once when nobody works and the list is not finished', () => {
    run({ action: 'hand_out', tasks: [task('Map'), task('Lights', { after: [1] })] });
    report(b1, said('Map is in.'));
    w.busy.add(lead);
    teams.look();
    w.now += STILL_MS * 3;
    teams.look();
    // It is still at work on what came back.
    expect(w.nudges).toEqual([]);
    w.busy.delete(lead);
    teams.look();
    w.now += STILL_MS;
    teams.look();
    expect(w.nudges).toHaveLength(1);
    expect(w.nudges[0]).toContain('1 "Map" is for you to check; 2 "Lights" waits (after 1)');
    w.now += STILL_MS * 20;
    teams.look();
    expect(w.nudges).toHaveLength(1);
  });

  it('leaves a lead I stopped alone until I write to it', () => {
    run({ action: 'hand_out', tasks: [task('Map')] });
    report(b1, said('Map is in.'));
    w.stopped.add(lead);
    teams.look();
    w.now += STILL_MS * 5;
    teams.look();
    expect(w.nudges).toEqual([]);
    w.stopped.clear();
    teams.look();
    w.now += STILL_MS;
    teams.look();
    expect(w.nudges).toHaveLength(1);
  });

  it(`waits for me when telling the lead ${MAX_NUDGES} times came to nothing`, () => {
    store.setPaused(b1, true);
    store.setPaused(b2, true);
    run({ action: 'hand_out', tasks: [task('Map')] });
    expect(state(1).holds).toBe('no builder can take work now');
    expect(run({ action: 'list' })).toContain('its chat is paused');
    for (let i = 0; i < 20; i++) {
      // The lead moves the task about each time it is told.
      run({ action: 'change', task: 1, to: i % 2 ? b1 : b2 });
      teams.look();
      w.now += STILL_MS;
      teams.look();
    }
    expect(state(1).holds).toBe('its chat is paused');
    expect(w.nudges).toHaveLength(MAX_NUDGES);
    expect(teams.get(id).paused).toBe('limit');
    expect(w.alerts).toHaveLength(1);
    // A word from me starts the count again.
    store.setPaused(b1, false);
    teams.wrote(lead);
    run({ action: 'change', task: 1, to: b1 });
    expect(state(1).state).toBe('doing');
  });

  it('is as after a restart when I take its project off the list and add it again', () => {
    run({ action: 'hand_out', tasks: [task('Map')] });
    teams.shelve(projectId);
    store.removeProject(projectId);
    teams.finished(w.sent[0]!.item, said(null, 'stopped'));
    expect(teams.list()).toEqual([]);
    w.busy.clear();
    store.addProject('C:\\repo', 'Harbor Game');
    expect(teams.get(id).paused).toBe('closed');
    expect(state(1)).toMatchObject({ state: 'waiting', chatId: b1 });
    teams.wrote(lead);
    teams.look();
    expect(state(1).state).toBe('doing');
  });

  it('recovers the teams of projects that are off the list too', () => {
    run({ action: 'hand_out', tasks: [task('Map')] });
    store.removeProject(projectId);
    teams.close();
    teams = make();
    teams.recover();
    store.addProject('C:\\repo', 'Harbor Game');
    expect(state(1).state).toBe('waiting');
  });

  it('tells the lead at once when I press Go on and only it can move the list', () => {
    run({ action: 'hand_out', tasks: [task('Map')] });
    report(b1, said('Map is in.'));
    teams.setPaused(id, true);
    teams.setPaused(id, false);
    expect(w.nudges[0]).toContain('the user told the team to go on.');
  });
});

describe('a builder that may stand still', () => {
  const MIN = 60_000;
  beforeEach(() => {
    run({ action: 'hand_out', tasks: [task('Map', { to: b1, files: ['maps'] })] });
    teams.look();
  });

  /** Time goes by, looked at every ten seconds as the timer does every second. */
  const pass = (ms: number) => {
    for (const end = w.now + ms; w.now < end; ) {
      w.now = Math.min(end, w.now + 10_000);
      teams.look();
    }
  };
  const shows = (activity: TurnSigns['activity'], more: Partial<TurnSigns> = {}) =>
    void w.signs.set(b1, { activity, since: w.now, cards: 0, tasks: false, ...more });
  const QUIET = 20 * MIN;
  /** What the silence watch (silence.ts) makes of a turn without any sign. */
  const silent = (was: 'thinking' | 'writing' | 'tool' = 'thinking', tool?: string) =>
    shows({ kind: 'quiet', since: w.now - QUIET, was, ...(tool ? { tool } : {}), again: true });
  const list = (who = lead) => run({ action: 'list' }, who);
  /** Its turn ended, and the word of it never came. */
  const lose = (end: 'done' | 'stopped' = 'done') => {
    w.busy.delete(b1);
    w.signs.delete(b1);
    w.ended.set(w.sent[0]!.item, end);
  };
  /** Nothing was stopped, given on or taken back. */
  const untouched = () => {
    expect(state(1)).toMatchObject({ state: 'doing', chatId: b1 });
    expect(w.sent).toHaveLength(1);
    expect(teams.get(id).paused).toBeNull();
  };

  it('tells the lead once when a turn fell silent, and leaves the work alone', () => {
    shows({ kind: 'thinking' });
    pass(QUIET * 3);
    expect(w.nudges).toEqual([]);
    silent();
    teams.look();
    expect(w.nudges).toHaveLength(1);
    expect(w.nudges[0]).toContain('nothing at all came from it for 20 min; it was last thinking');
    expect(w.nudges[0]).toContain('send_back 1');
    expect(w.nudges[0]).toContain('stops the silent turn when you do');
    expect(list()).toContain('silent: nothing new for 20 min, last thinking');
    pass(QUIET * 3);
    expect(w.nudges).toHaveLength(1);
    expect(w.endedSilent).toEqual([]);
    untouched();
  });

  it('refuses to give work on that gives signs, and says with what its chat is busy', () => {
    shows({ kind: 'writing' });
    pass(QUIET);
    w.doing.set(b1, 'task 1, writing');
    for (const args of [
      { action: 'accept', task: 1 },
      { action: 'send_back', task: 1, note: 'x' },
    ])
      expect(() => run(args)).toThrow('being built');
    expect(() => run({ action: 'change', task: 1, to: b2 })).toThrow('has gone out already');
    expect(() => run({ action: 'drop', task: 1 })).toThrow(
      `dropping it wouldn't stop chat ${b1}, which is busy with task 1, writing`,
    );
    expect(w.endedSilent).toEqual([]);
    untouched();
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['send_back', { note: 'Go on.' }, 'doing'],
    ['drop', {}, 'dropped'],
    ['change', { to: 0 }, 'doing'],
  ])('ends the silent turn when the lead decides to %s', (action, more, then) => {
    silent('tool', 'Bash');
    teams.look();
    expect(list()).toContain('on a step (Bash) that no program of its own runs any more');
    const said = run({ action, task: 1, ...more, ...('to' in more ? { to: b2 } : {}) });
    expect(w.endedSilent).toEqual([b1]);
    expect(said).toContain(`Chat ${b1} had been silent for 20 min: that turn was stopped, and the chat is free.`);
    expect(state(1).state).toBe(then);
  });

  it('leaves a turn alone that gives signs again just as the lead decides', () => {
    silent();
    teams.look();
    w.alive.add(b1);
    expect(() => run({ action: 'drop', task: 1 })).toThrow('being built');
    untouched();
  });

  it('tells the lead that a chat goes on with its turn when its task is dropped', () => {
    lose();
    pass(LOST_MS + 10_000);
    w.ended.set(w.sent[0]!.item, 'done');
    teams.finished(w.sent[0]!.item, said('Map is in.'));
    w.busy.add(b1);
    w.turn.set(b1, 900);
    w.doing.set(b1, 'a message of the user, writing');
    expect(run({ action: 'drop', task: 1 })).toContain(
      `Chat ${b1} is still busy with a message of the user, writing. This doesn't stop it`,
    );
  });

  it.each<[string, TurnSigns['activity'], Partial<TurnSigns>, string]>([
    [
      'a card that waits for me',
      { kind: 'waiting', tool: 'Bash' },
      { cards: 1 },
      'waiting for the user to answer a card',
    ],
    // Another tool of the same step ended meanwhile, so the turn says it thinks.
    ['a card beside other steps', { kind: 'thinking' }, { cards: 1 }, 'waiting for the user to answer a card'],
    ['a long command', { kind: 'tool', tool: 'Bash' }, {}, 'working: Bash has run for 5 h'],
    ['a command beside others', { kind: 'thinking' }, { tasks: true }, 'something it started still runs'],
  ])('never takes %s for a stall', (_what, activity, more, words) => {
    shows(activity, more);
    pass(300 * MIN);
    expect(list()).toContain(words);
    expect(list()).not.toContain('stand still');
    expect(w.nudges).toEqual([]);
    untouched();
  });

  it('never takes subagents, or a turn it can not see into, for a stall', () => {
    pass(300 * MIN);
    expect(w.nudges).toEqual([]);
    w.busy.delete(b1);
    w.helpers.add(b1);
    pass(300 * MIN);
    expect(list()).toContain('something it started still runs');
    expect(w.nudges).toEqual([]);
    untouched();
  });

  it('leaves a chat I paused alone, and says nothing while the team is paused', () => {
    store.setPaused(b1, true);
    lose();
    pass(60 * MIN);
    expect(list()).toContain('the user paused its chat');
    expect(() => run({ action: 'change', task: 1, to: b2 })).toThrow('the user paused its chat');
    store.setPaused(b1, false);
    teams.setPaused(id, true);
    pass(60 * MIN);
    expect(w.nudges).toEqual([]);
    expect(state(1)).toMatchObject({ state: 'doing', chatId: b1 });
  });

  it('starts the clock again after the PC slept', () => {
    shows({ kind: 'thinking' });
    pass(MIN);
    w.now += 9 * 60 * MIN;
    teams.look();
    expect(w.nudges).toEqual([]);
    lose();
    teams.look();
    w.now += LOOK_GAP_MS + LOST_MS;
    teams.look();
    expect(w.nudges).toEqual([]);
    expect(() => run({ action: 'accept', task: 1 })).toThrow("isn't finished");
  });

  it('counts what a turn waits for, and no server left running in the background', () => {
    const turn = {
      chatId: b1,
      provider: 'claude' as const,
      startedAt: 1,
      activity: { kind: 'thinking' as const },
      activitySince: 2,
      toolUses: 0,
    };
    const ran = (kind: 'shell' | 'agent', background: boolean) => [
      { chatId: b1, taskId: 'x', kind, description: '', background, startedAt: 1, lastTool: null, summary: null },
    ];
    const tasks = (running: ReturnType<typeof ran>) => turnSigns({ turn, running }, 0)?.tasks;
    expect(tasks([])).toBe(false);
    expect(tasks(ran('shell', true))).toBe(false);
    expect(tasks(ran('shell', false))).toBe(true);
    expect(tasks(ran('agent', true))).toBe(true);
    expect(turnSigns({ turn: null, running: ran('agent', true) }, 1)).toBeNull();
  });

  it('judges a command by what is so that moment, not by the last look', () => {
    // Its turn ended a second ago, after an hour of work.
    shows({ kind: 'tool', tool: 'Bash' });
    pass(60 * MIN);
    lose();
    expect(() => run({ action: 'accept', task: 1 })).toThrow("isn't finished");
    // And the PC has just woken, before the first look.
    teams.look();
    pass(MIN);
    w.now += 9 * 60 * MIN;
    expect(() => run({ action: 'accept', task: 1 })).toThrow("isn't finished");
    untouched();
  });

  it('is told again when it went on and stands still once more, a few times at most', () => {
    for (let i = 0; i < MAX_STALL_WORDS + 2; i++) {
      shows({ kind: 'tool', tool: 'Bash' });
      pass(MIN);
      shows({ kind: 'thinking' });
      silent();
      pass(MIN);
    }
    expect(w.nudges).toHaveLength(MAX_STALL_WORDS);
  });

  it('waits until the lead is free, and leaves one I stopped or paused alone', () => {
    silent();
    w.busy.add(lead);
    pass(MIN);
    w.busy.delete(lead);
    w.stopped.add(lead);
    pass(MIN);
    w.stopped.clear();
    store.setPaused(lead, true);
    pass(MIN);
    expect(w.nudges).toEqual([]);
    store.setPaused(lead, false);
    pass(10_000);
    expect(w.nudges).toHaveLength(1);
  });

  it('sees a turn that ended without a word, and waits for the lead to decide', () => {
    run({ action: 'hand_out', tasks: [task('Lights', { to: b2, files: ['maps/lights'] })] });
    lose();
    teams.look();
    pass(LOST_MS - 10_000);
    expect(w.nudges).toEqual([]);
    expect(() => run({ action: 'send_back', task: 1, note: 'x' })).toThrow('being built right now');
    pass(10_000);
    expect(w.nudges[0]).toContain('no report reached the list');
    expect(w.nudges[0]).toContain('send_back 1');
    // Its files are still its own: nobody was let in.
    expect(state(2).holds).toBe('1 is in maps/lights');
    untouched();
  });

  it('goes on with the same builder when the lead sends it back, and hears nothing of the old turn', () => {
    lose();
    pass(LOST_MS + 10_000);
    run({ action: 'send_back', task: 1, note: 'Go on from the door.' });
    expect(w.sent.map((s) => s.to)).toEqual([b1, b1]);
    expect(w.sent[1]!.text).toContain('Go on from the door.');
    teams.finished(w.sent[0]!.item, said('Late word of the old turn.'));
    expect(state(1)).toMatchObject({ state: 'doing', chatId: b1 });
    expect(w.told).toEqual([]);
    report(b1, said('Map is in.'));
    expect(state(1)).toMatchObject({ state: 'check', report: 'Map is in.' });
    expect(w.told).toHaveLength(1);
  });

  it('goes to another builder once, and what I write to the old one does not bring it back', () => {
    lose();
    pass(LOST_MS + 10_000);
    run({ action: 'change', task: 1, to: b2 });
    expect(state(1)).toMatchObject({ state: 'doing', chatId: b2 });
    w.busy.add(b1);
    w.turn.set(b1, 900);
    teams.follow(b1);
    teams.finished(w.sent[0]!.item, said('Late.'));
    teams.finished(900, said('Late too.'));
    expect(state(1)).toMatchObject({ state: 'doing', chatId: b2 });
    expect(w.sent.map((s) => s.to)).toEqual([b1, b2]);
  });

  it('can be accepted as it is, and keeps its task when it works again just before', () => {
    lose();
    pass(LOST_MS + 10_000);
    w.busy.add(b1);
    expect(() => run({ action: 'accept', task: 1 })).toThrow('being built');
    w.busy.delete(b1);
    expect(run({ action: 'accept', task: 1 })).toContain('Accepted task 1');
    expect(w.sent).toHaveLength(1);
  });

  it('says that I stopped it, and gives that chat nothing new by itself', () => {
    lose('stopped');
    w.stopped.add(b1);
    pass(LOST_MS + 10_000);
    expect(w.nudges[0]).toContain('That chat was stopped by the user, so leave it alone');
    expect(w.nudges[0]).not.toContain('send_back 1');
    run({ action: 'drop', task: 1 });
    run({ action: 'hand_out', tasks: [task('Truck', { to: b1 })] });
    expect(state(2).holds).toBe('its chat was stopped');
  });

  it('can be let go when its chat was deleted', () => {
    lose();
    store.archiveChat(b1);
    store.deleteChatForever(b1);
    pass(LOST_MS + 10_000);
    expect(w.nudges[0]).toContain('its chat is gone');
    run({ action: 'change', task: 1, to: b2 });
    expect(state(1)).toMatchObject({ state: 'doing', chatId: b2 });
  });

  it('is shown to the lead with what to do, and to a builder without', () => {
    silent();
    pass(10_000);
    expect(list()).toContain('Seems to stand still:');
    expect(list(b2)).toContain('silent: nothing new for');
    expect(list(b2)).not.toContain('Seems to stand still:');
    expect([59_000, 5 * MIN, 60 * MIN, 125 * MIN].map(howLong)).toEqual([
      'under a minute',
      '5 min',
      '1 h',
      '2 h 5 min',
    ]);
  });
});

describe('who is on it', () => {
  it('hands the work of a builder that left to the others', () => {
    run({ action: 'hand_out', tasks: [task('Map', { to: b1 }), task('Truck', { to: b2 }), task('Sound', { to: b1 })] });
    store.archiveChat(b1);
    teams.membersChanged(id);
    expect(teams.get(id).builders).toEqual([b2]);
    expect(state(1)).toMatchObject({ state: 'waiting', chatId: null });
    report(b2, said('Truck is in.'));
    expect(state(1)).toMatchObject({ state: 'doing', chatId: b2 });
  });

  it('lets a builder I take off finish what it is on, and nobody else starts on it', () => {
    run({ action: 'hand_out', tasks: [task('Map', { to: b1, files: ['maps'] })] });
    teams.removeBuilder(id, b1);
    teams.look();
    expect(w.sent).toHaveLength(1);
    expect(state(1)).toMatchObject({ state: 'doing', chatId: b1 });
    run({ action: 'hand_out', tasks: [task('Lights', { files: ['maps/lights'] })] });
    expect(state(2).holds).toBe('1 is in maps/lights');
    report(b1, said('Map is in.'));
    expect(state(1)).toMatchObject({ state: 'check', chatId: b1, report: 'Map is in.' });
    expect(w.told[0]!.text).toContain('Map is in.');
    // Sent back, it goes to one that is still on the team.
    report(b2, said('Lights are in.'));
    run({ action: 'send_back', task: 1, note: 'No door.' });
    expect(state(1)).toMatchObject({ state: 'doing', chatId: b2 });
  });

  it('gives what a chat left unfinished to the next one, with a word on it', () => {
    run({ action: 'hand_out', tasks: [task('Map', { to: b1 })] });
    teams.removeBuilder(id, b1);
    report(b1, said('Half of it', 'stopped'));
    expect(state(1)).toMatchObject({ state: 'doing', chatId: b2 });
    expect(w.sent[1]!.text).toContain('Another chat began this');
    expect(w.told).toEqual([]);
  });

  it('counts what a new lead was still building as done', () => {
    run({ action: 'hand_out', tasks: [task('Map', { to: b1 })] });
    teams.setLead(id, b1);
    expect(state(1)).toMatchObject({ state: 'doing', chatId: b1 });
    report(b1, said('Map is in.'));
    expect(state(1).state).toBe('done');
    expect(w.told).toEqual([]);
  });

  it('goes on under another lead', () => {
    run({ action: 'hand_out', tasks: [task('Map', { to: b2 })] });
    teams.setLead(id, b1);
    expect(teams.get(id)).toMatchObject({ leadChatId: b1, builders: [b2] });
    expect(teams.ledBy(b1)?.id).toBe(id);
    expect(teams.of(lead)).toBeNull();
    report(b2, said('Map is in.'));
    expect(run({ action: 'accept', task: 1 }, b1)).toContain('Accepted task 1');
  });

  it('has no lead while its chat is archived, and hands nothing out', () => {
    w.busy.add(b1).add(b2);
    run({ action: 'hand_out', tasks: [task('Map')] });
    store.archiveChat(lead);
    w.busy.clear();
    teams.look();
    expect(teams.get(id).leadChatId).toBeNull();
    expect(w.sent).toEqual([]);
    teams.setLead(id, b2);
    expect(w.sent.map((s) => s.to)).toEqual([b1]);
  });

  it('seats all eleven studio specialists and fills a free slot after a report', () => {
    for (let i = 2; i < 11; i++) teams.addBuilder(id, store.createChat(projectId, `B${i}`, 'claude').id);
    const ids = teams.get(id).builders;
    run({ action: 'hand_out', tasks: ids.map((to) => task(`Task ${to}`, { to })) });
    expect(w.sent).toHaveLength(8);
    report(w.sent[0]!.to, said('Built'));
    teams.look();
    expect(w.sent.map((s) => s.to)).toEqual(ids.slice(0, 9));
  });

  it(`takes up to ${MAX_BUILDERS} builders`, () => {
    for (let i = 2; i < MAX_BUILDERS; i++) teams.addBuilder(id, store.createChat(projectId, `B${i}`, 'claude').id);
    expect(() => teams.addBuilder(id, store.createChat(projectId, 'One more', 'claude').id)).toThrow(
      `up to ${MAX_BUILDERS} builders`,
    );
  });

  it('is gone with its project, and its rows with its chats', () => {
    run({ action: 'hand_out', tasks: [task('Map')] });
    store.archiveChat(b1);
    store.deleteChatForever(b1);
    expect(teams.get(id).builders).toEqual([b2]);
    expect(state(1).chatId).toBeNull();
    store.removeProject(projectId);
    expect(teams.list()).toEqual([]);
  });
});

describe('huddles for ideas', () => {
  it('need no card while I allow them, a few times a day, and only for the lead', () => {
    expect(teams.mayAskForIdeas(b1)).toBe(false);
    for (let i = 0; i < IDEAS_A_DAY; i++) {
      expect(teams.mayAskForIdeas(lead)).toBe(true);
      teams.askedForIdeas(lead);
    }
    expect(teams.mayAskForIdeas(lead)).toBe(false);
    // A restart doesn't give it five more.
    teams.close();
    teams = make();
    expect(teams.mayAskForIdeas(lead)).toBe(false);
    w.now += 24 * 3600_000 + 1;
    expect(teams.mayAskForIdeas(lead)).toBe(true);
    teams.setIdeas(id, false);
    expect(teams.mayAskForIdeas(lead)).toBe(false);
  });
});

describe('the words', () => {
  it('tell the lead and the builders apart, and add the playtests for a game', () => {
    const chat = (c: number) => store.getChat(c);
    const team = teams.get(id);
    const forLead = teamNote(team, { id: lead }, chat, true);
    expect(forLead).toContain('You lead a team the user set up on this folder. Its builders are');
    expect(forLead).toContain('keep it playable');
    expect(teamNote(team, { id: lead }, chat, false)).not.toContain('playable');
    const forBuilder = teamNote(team, { id: b2 }, chat, true);
    expect(forBuilder).toContain(`Chat ${lead} "Harbor Game lead" (Claude) leads`);
    expect(forBuilder).toContain(`The other builders: chat ${b1}`);
    // Being on a team grants nothing, and both are told.
    for (const s of [forLead, forBuilder]) expect(s).toContain('publishing, spending, deleting');
  });

  it('tell a lead that starts again how the work stands, and what waits for it', () => {
    const chat = (c: number) => store.getChat(c);
    const note = () => teamNote(teams.get(id), { id: lead }, chat, false);
    expect(note()).not.toContain('The work as you start here');
    run({ action: 'hand_out', tasks: [task('Map', { files: ['maps'] }), task('Lights', { after: [1] })] });
    expect(note()).toContain('- The work as you start here: 1 being built, 1 waiting. It moves on while you talk');
    const on = teams.get(id).tasks[0]!.chatId!;
    report(on, said('Map is in. Walked it.'));
    expect(note()).toMatch(new RegExp(`For you: task 1 [^.]*\\(Chat ${on} - Harbor Game builder [12]\\)\\.`));
  });

  it('count the list, and say why nothing goes out', () => {
    run({ action: 'hand_out', tasks: [task('Map', { files: ['maps'] }), task('Lights', { after: [1] })] });
    expect(tally(teams.get(id).tasks)).toBe('1 being built, 1 waiting');
    teams.setPaused(id, true);
    const text = listText(
      teams.get(id),
      lead,
      (c) => store.getChat(c),
      () => 'free',
    );
    expect(text).toContain('The team is paused');
    expect(text).toContain('2. waiting: "Lights" (whoever is free; after 1)');
    expect(text).toContain('files: maps');
  });

  it('take STUCK for stuck only at the start', () => {
    expect(isStuck('STUCK: no key')).toBe(true);
    expect(isStuck('# Stuck\nNo key')).toBe(true);
    expect(isStuck('The door was stuck, now it opens.')).toBe(false);
    expect(isStuck('STUCK on the map size.')).toBe(true);
    // What small models write when they aren't.
    expect(isStuck('STUCK is not needed: `game.js` is written and checked.')).toBe(false);
    expect(isStuck('**STUCK:** no\n\nDone and checked.')).toBe(false);
    expect(isStuck('STUCK: none.')).toBe(false);
  });

  it('send a task without files with a word of care', () => {
    const t = {
      ...task('Map'),
      n: 1,
      files: [],
      after: [],
      chatId: b1,
      state: 'doing' as const,
      note: null,
      report: null,
      holds: null,
    };
    expect(taskText(t, { id: lead }, [])).toContain('No files were named for it');
  });
});
