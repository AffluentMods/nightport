// A builder of a team that asks for its game's checks and is told to end its turn: its task stays its own until it
// has heard the result and reported. The teams, the games service and the runner are the real ones, an engine that
// ends when the test says so stands in for the real one, and the chats are played here.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Answer, TurnEnd } from '../../electron/chat/answers';
import { Teams } from '../../electron/chat/teams';
import { GameService } from '../../electron/games/service';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';

/** Works until a file GO is in the game's folder, then fails when there is a file BROKEN. */
const ENGINE = `
import { existsSync } from 'node:fs';
import path from 'node:path';
const [, dir] = process.argv.slice(2);
while (!existsSync(path.join(dir, 'GO'))) await new Promise((r) => setTimeout(r, 20));
if (existsSync(path.join(dir, 'BROKEN'))) {
  console.log(path.join(dir, 'Source', 'Probe', 'Player.cpp') + "(12,5): error C2065: 'Stamina': undeclared identifier");
  console.log('Result: Failed (OtherCompilationError)');
  process.exit(6);
}
console.log('Result: Succeeded');
`;

let dir: string;
let game: string;
let db: DatabaseSync;
let store: Store;
let projectId: number;
let lead: number;
let b1: number;
let b2: number;
let id: number;
let teams: Teams;
let games: GameService;
/** Every message a chat got, and the turn it began; the ones to a busy chat wait. */
let sent: { to: number; text: string; item: number }[];
let queue: { to: number; text: string }[];
let told: string[];
let busy: Set<number>;
let turn: Map<number, number>;
let ended: Map<number, TurnEnd>;
let watched: Set<number>;
let refuses: string | null;
/** Chats whose own subagents still work. */
let helped: Set<number>;
/** While this is a list, the team hears that a turn is over only when the test says so: the app looks once a second. */
let late: (() => void)[] | null;

const begin = (to: number, text: string): number => {
  if (refuses) throw new Error(refuses);
  if (busy.has(to)) throw new Error('busy');
  const item = 100 + sent.length;
  sent.push({ to, text, item });
  busy.add(to);
  turn.set(to, item);
  return item;
};
/** A chat's turn ends as the manager and answers.ts end it: the team hears, then what waited goes next. */
const endTurn = (chatId: number, text: string | null, end: TurnEnd = 'done') => {
  const item = turn.get(chatId)!;
  busy.delete(chatId);
  ended.set(item, end);
  const answer: Answer = { text, model: null, end, error: null };
  const hears = () => teams.finished(item, answer);
  if (watched.delete(item)) {
    if (late) late.push(hears);
    else hears();
  }
  const at = end === 'done' ? queue.findIndex((q) => q.to === chatId) : -1;
  if (at >= 0 && !busy.has(chatId)) begin(chatId, queue.splice(at, 1)[0]!.text);
};
const to = (chatId: number) => sent.filter((s) => s.to === chatId).map((s) => s.text);
const task = (n: number) => teams.get(id).tasks.find((t) => t.n === n)!;
const go = () => writeFileSync(path.join(game, 'GO'), '');
const over = async () => {
  await games.checks.whenIdle();
  await new Promise((r) => setTimeout(r, 0));
};
const check = (chatId: number) => games.runFor(chatId, { checks: ['compile'] });
const hand = (tasks: { title: string; files: string[]; to: number | null }[]) =>
  teams.run(lead, { action: 'hand_out', tasks: tasks.map((t) => ({ brief: 'Build it.', after: [], ...t })) } as never);

const makeTeams = () =>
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
      free: (c) => !busy.has(c) && !queue.some((q) => q.to === c),
      send: (_l, chat, text) => begin(chat.id, text),
      resume: (chat, text) => begin(chat.id, text),
      watch: (_c, item) => void watched.add(item),
      turn: (c) => ({ item: turn.get(c) ?? null, busy: busy.has(c) }),
      ended: (item) => ended.get(item) ?? null,
      helpers: (c) => helped.has(c),
      stopped: (c) => !busy.has(c) && ended.get(turn.get(c) ?? -1) === 'stopped',
      tellLead: (_l, _f, about, text) => void told.push(`${about}: ${text}`),
      nudge: () => undefined,
      weekUsed: () => Promise.resolve(null),
      alert: () => undefined,
      jobGiven: () => undefined,
      changed: () => undefined,
      log: () => undefined,
    },
    Date.now,
    3_600_000,
  );
const makeGames = (waitMs: number) =>
  new GameService({
    db,
    userData: dir,
    store,
    cwd: () => game,
    working: () => [...busy],
    leaveAlone: () => false,
    send: (c, text) => void (busy.has(c) ? queue.push({ to: c, text }) : begin(c, text)),
    note: () => undefined,
    tell: () => undefined,
    changed: () => undefined,
    team: {
      began: (c, run, tool) => teams.checkBegan(c, run, tool),
      left: (c, run) => teams.checkLeft(c, run),
      ended: (run, text) => teams.checkEnded(run, text),
    },
    proof: {
      chat: () => null,
      file: () => '',
      picture: () => null,
      teamOf: () => null,
      task: () => null,
      building: () => false,
      giveBack: () => undefined,
      stuck: () => undefined,
    },
    fake: { node: process.execPath, script: path.join(dir, 'engine.mjs') },
    waitMs,
    log: () => undefined,
  });

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-check-wait-'));
  game = path.join(dir, 'game');
  mkdirSync(path.join(game, 'Source', 'Probe'), { recursive: true });
  writeFileSync(
    path.join(game, 'Probe.uproject'),
    JSON.stringify({ EngineAssociation: '5.6', Modules: [{ Name: 'Probe' }] }),
  );
  writeFileSync(path.join(game, 'Source', 'Probe.Target.cs'), '');
  writeFileSync(path.join(game, 'Source', 'ProbeEditor.Target.cs'), '');
  writeFileSync(path.join(game, 'Source', 'Probe', 'Probe.Build.cs'), '');
  writeFileSync(path.join(dir, 'engine.mjs'), ENGINE);
  db = openDatabase(':memory:');
  store = new Store(db);
  projectId = store.addProject(game, 'Probe').id;
  lead = store.createChat(projectId, 'Probe lead', 'claude').id;
  b1 = store.createChat(projectId, 'Probe builder 1', 'claude').id;
  b2 = store.createChat(projectId, 'Probe builder 2', 'codex').id;
  sent = [];
  queue = [];
  told = [];
  busy = new Set();
  turn = new Map();
  ended = new Map();
  watched = new Set();
  refuses = null;
  helped = new Set();
  late = null;
  teams = makeTeams();
  games = makeGames(30);
  id = teams.store.create({ projectId, folderId: null, leadChatId: lead, builders: [b1, b2], ideas: false }).id;
});
afterEach(async () => {
  go();
  games.dispose();
  await games.checks.whenIdle();
  teams.close();
  db.close();
  // An engine that was just ended may hold its log for a moment more.
  await vi.waitFor(() => rmSync(dir, { recursive: true, force: true }), { timeout: 8000, interval: 50 });
});

/** Two tasks in the same files: the second goes out only once the first is no longer being built. */
const twoInOneFile = () =>
  hand([
    { title: 'Stamina', files: ['Source'], to: b1 },
    { title: 'Jump', files: ['Source'], to: b2 },
  ]);

describe('a builder that waits for its checks', () => {
  it('keeps its task and its files until it reported on the result', async () => {
    twoInOneFile();
    expect(await check(b1)).toMatch(/end your turn, don't poll.*no report/);
    endTurn(b1, 'The checks still run, so I end my turn.');
    expect(task(1).state).toBe('doing');
    expect(told).toEqual([]);
    expect(task(2)).toMatchObject({ state: 'waiting', holds: '1 is in Source' });
    expect(to(b2)).toEqual([]);
    expect(teams.run(lead, { action: 'list' })).toContain('waiting for its game checks');
    expect(() => teams.run(lead, { action: 'accept', task: 1 })).toThrow('being built');

    go();
    await over();
    expect(to(b1)).toHaveLength(2);
    expect(to(b1)[1]).toContain('The checks passed.');
    expect(to(b1)[1]).toContain('still yours');
    expect(task(1).state).toBe('doing');

    endTurn(b1, 'Stamina works, and it compiles.');
    expect(task(1)).toMatchObject({ state: 'check', report: 'Stamina works, and it compiles.' });
    expect(told).toHaveLength(1);
    expect(to(b2)).toHaveLength(1);
    expect(to(b1)).toHaveLength(2);
  });

  it('gets the errors of checks that failed, with its files still its own', async () => {
    twoInOneFile();
    writeFileSync(path.join(game, 'BROKEN'), '');
    await check(b1);
    endTurn(b1, 'Waiting.');
    go();
    await over();
    expect(to(b1)[1]).toMatch(/The checks FAILED[\s\S]*Player\.cpp:12/);
    expect(task(1).state).toBe('doing');
    expect(to(b2)).toEqual([]);
    // It runs them once more and waits again: still one task, still no report.
    rmSync(path.join(game, 'GO'));
    rmSync(path.join(game, 'BROKEN'));
    await check(b1);
    endTurn(b1, 'Fixed, waiting again.');
    expect(told).toEqual([]);
    go();
    await over();
    expect(to(b1)[2]).toContain('The checks passed.');
    endTurn(b1, 'Fixed.');
    expect(task(1).state).toBe('check');
    expect(told).toHaveLength(1);
  });

  it('gets the result once when the run ends before its turn does', async () => {
    twoInOneFile();
    await check(b1);
    go();
    await over();
    expect(to(b1)).toHaveLength(1);
    expect(queue).toEqual([]);
    endTurn(b1, 'Waiting for the checks.');
    expect(to(b1)).toHaveLength(2);
    expect(told).toEqual([]);
    endTurn(b1, 'Done.');
    expect(task(1).state).toBe('check');
    expect(to(b1)).toHaveLength(2);
  });

  it('goes on once I stopped the checks', async () => {
    twoInOneFile();
    await check(b1);
    endTurn(b1, 'Waiting.');
    games.checks.stop(games.checks.runningIn(game)!.id);
    await over();
    expect(to(b1)[1]).toContain('The checks were stopped.');
    expect(task(1).state).toBe('doing');
  });

  it('is resumed once however often the end of the run is told', async () => {
    twoInOneFile();
    await check(b1);
    const run = games.checks.runningIn(game)!.id;
    endTurn(b1, 'Waiting.');
    go();
    await over();
    expect(teams.checkEnded(run, 'again')).toEqual({ told: [], plain: [] });
    endTurn(b1, 'Done.');
    expect(teams.checkEnded(run, 'again')).toEqual({ told: [], plain: [] });
    expect(to(b1)).toHaveLength(2);
    expect(told).toHaveLength(1);
  });

  it('keeps its task when its program gave up on the call and ended the turn', async () => {
    games.dispose();
    games = makeGames(60_000);
    twoInOneFile();
    const call = check(b1);
    await vi.waitFor(() => expect(games.checks.runningIn(game)).not.toBeNull());
    await new Promise((r) => setTimeout(r, 20));
    endTurn(b1, 'The call took too long.');
    expect(task(1).state).toBe('doing');
    go();
    await call;
    await over();
    expect(to(b1)).toHaveLength(2);
    expect(to(b1)[1]).toContain('The checks passed.');
  });
});

describe('what is no wait', () => {
  it('reports at the end of its turn when the call answered it, or it ran nothing', async () => {
    games.dispose();
    games = makeGames(60_000);
    twoInOneFile();
    go();
    expect(await check(b1)).toContain('The checks passed.');
    endTurn(b1, 'Done.');
    expect(task(1).state).toBe('check');
    expect(to(b1)).toHaveLength(1);
    endTurn(b2, 'Done too.');
    expect(task(2).state).toBe('check');
  });

  it("leaves another chat's checks out of a builder's task", async () => {
    twoInOneFile();
    // The lead's own run: it hears of it as before, and the builder's report counts at once.
    busy.add(lead);
    expect(await check(lead)).not.toContain('Your task');
    endTurn(b1, 'Done.');
    expect(task(1).state).toBe('check');
    busy.delete(lead);
    go();
    await over();
    expect(to(lead)).toHaveLength(1);
    expect(to(lead)[0]).toContain('the game checks you waited for have ended');
    expect(to(b1)).toHaveLength(1);
  });

  it('tells each of two builders that wait for one run, once', async () => {
    hand([
      { title: 'Stamina', files: ['Source'], to: b1 },
      { title: 'Map', files: ['Content'], to: b2 },
    ]);
    await check(b1);
    expect(await check(b2)).toContain('running already');
    endTurn(b1, 'Waiting.');
    endTurn(b2, 'Waiting.');
    expect([task(1).state, task(2).state]).toEqual(['doing', 'doing']);
    go();
    await over();
    expect([to(b1).length, to(b2).length]).toEqual([2, 2]);
  });
});

describe('when something else happens meanwhile', () => {
  it('waits for my own message to be answered first', async () => {
    twoInOneFile();
    await check(b1);
    endTurn(b1, 'Waiting.');
    begin(b1, 'How far are you?');
    teams.follow(b1);
    go();
    await over();
    expect(to(b1)).toHaveLength(2);
    endTurn(b1, 'Nearly there.');
    expect(task(1).state).toBe('doing');
    teams.look();
    expect(to(b1)).toHaveLength(3);
    endTurn(b1, 'Done.');
    expect(task(1)).toMatchObject({ state: 'check', report: 'Done.' });
  });

  it('starts nothing in a chat I stopped, and goes on with the result when I say so', async () => {
    twoInOneFile();
    await check(b1);
    endTurn(b1, null, 'stopped');
    expect(task(1).state).toBe('stuck');
    go();
    await over();
    expect(to(b1)).toHaveLength(1);
    begin(b1, 'Go on.');
    teams.wrote(b1);
    teams.follow(b1);
    expect(task(1).state).toBe('doing');
    endTurn(b1, 'Going on.');
    expect(to(b1)).toHaveLength(3);
    expect(to(b1)[2]).toContain('The checks passed.');
    endTurn(b1, 'Done.');
    expect(task(1).state).toBe('check');
  });

  it('says so to the lead when I stop it while it waits', async () => {
    twoInOneFile();
    await check(b1);
    endTurn(b1, 'Waiting.');
    begin(b1, 'One question.');
    endTurn(b1, null, 'stopped');
    teams.look();
    expect(task(1).state).toBe('stuck');
    expect(told).toHaveLength(1);
    go();
    await over();
    expect(to(b1)).toHaveLength(2);
  });

  it('waits with the result while the chat is paused, also when the team is', async () => {
    twoInOneFile();
    await check(b1);
    endTurn(b1, 'Waiting.');
    store.setPaused(b1, true);
    teams.setPaused(id, true);
    go();
    await over();
    teams.look();
    expect(to(b1)).toHaveLength(1);
    expect(task(1).state).toBe('doing');
    store.setPaused(b1, false);
    teams.look();
    expect(to(b1)).toHaveLength(2);
  });

  it('is stuck, with the reason, when it cannot be resumed', async () => {
    twoInOneFile();
    await check(b1);
    endTurn(b1, 'Waiting.');
    refuses = 'Over its budget.';
    go();
    await over();
    expect(task(1)).toMatchObject({ state: 'stuck', report: 'Over its budget.' });
    expect(told).toHaveLength(1);
  });

  it('puts the task back after a restart, and brings no result of a run that is gone', async () => {
    twoInOneFile();
    await check(b1);
    const run = games.checks.runningIn(game)!.id;
    endTurn(b1, 'Waiting.');
    games.dispose();
    await games.checks.whenIdle();
    teams.close();
    busy.clear();
    turn.clear();
    ended.clear();
    watched.clear();
    teams = makeTeams();
    teams.recover();
    games = makeGames(30);
    expect(games.checks.run(run)!.checks[0]).toMatchObject({ state: 'stopped' });
    expect(teams.get(id).paused).toBe('closed');
    expect(task(1).state).toBe('waiting');
    expect(task(1).note).toContain('cut off halfway');
    teams.look();
    expect(to(b1)).toHaveLength(1);
    teams.setPaused(id, false);
    expect(to(b1)).toHaveLength(2);
    expect(task(1).state).toBe('doing');
    expect(to(b2)).toEqual([]);
    go();
    endTurn(b1, 'Done.');
    expect(task(1).state).toBe('check');
  });

  it('starts nothing for a project taken off the list, and tells a chat whose team is over', async () => {
    twoInOneFile();
    await check(b1);
    endTurn(b1, 'Waiting.');
    teams.shelve(projectId);
    go();
    await over();
    expect(to(b1)).toHaveLength(1);
    rmSync(path.join(game, 'GO'));

    teams.setPaused(id, false);
    await check(b1);
    endTurn(b1, 'Waiting.');
    teams.end(id);
    go();
    await over();
    expect(existsSync(game)).toBe(true);
    expect(to(b1)).toHaveLength(3);
    expect(to(b1)[2]).not.toContain('still yours');
  });
});

// How the app says it (electron/ipc/handlers.ts): teams:removeBuilder and a taken-back setup call removeBuilder,
// teams:setLead calls setLead, and chats:archive, the crew's archiving and chats:deleteForever (which archives
// first) archive the chat and then call membersChanged.
const gone: Record<string, () => void> = {
  'taken off the team': () => void teams.removeBuilder(id, b1),
  'made the lead': () => void teams.setLead(id, b1),
  archived: () => {
    store.archiveChat(b1);
    teams.membersChanged(id);
  },
  'deleted for good': () => {
    store.archiveChat(b1);
    teams.membersChanged(id);
    store.deleteChatForever(b1);
  },
};

describe('a builder that is gone while it waits', () => {
  const waiting = async () => {
    twoInOneFile();
    await check(b1);
    endTurn(b1, 'Waiting.');
    expect(task(1).state).toBe('doing');
  };

  for (const [how, leave] of Object.entries(gone))
    it(`${how}: its task goes to the next one at once, and the result wakes nobody`, async () => {
      await waiting();
      leave();
      // The first task goes on with the other builder, and the one in the same files after it.
      expect(task(1)).toMatchObject({ state: 'doing', chatId: b2 });
      expect(task(1).note).toContain('Another chat began this');
      expect(to(b2)).toHaveLength(1);
      expect(task(2)).toMatchObject({ state: 'waiting', holds: '1 is in Source' });
      go();
      await over();
      teams.look();
      expect(to(b1)).toHaveLength(1);
      expect(queue).toEqual([]);
      endTurn(b2, 'Stamina is in.');
      expect(task(1)).toMatchObject({ state: 'check', report: 'Stamina is in.' });
    });

  it('deleted without a word to the team: the next look lets its files go', async () => {
    await waiting();
    store.archiveChat(b1);
    store.deleteChatForever(b1);
    expect(task(1)).toMatchObject({ state: 'doing', chatId: null });
    teams.look();
    expect(task(1)).toMatchObject({ state: 'doing', chatId: b2 });
  });

  it('keeps the files while it still writes: a turn on my message, then its subagents', async () => {
    await waiting();
    begin(b1, 'Look at this too.');
    teams.follow(b1);
    teams.removeBuilder(id, b1);
    expect(task(1)).toMatchObject({ state: 'doing', chatId: b1 });
    go();
    await over();
    teams.look();
    expect(to(b2)).toEqual([]);
    helped.add(b1);
    endTurn(b1, 'Two subagents are at it.');
    teams.look();
    expect(to(b2)).toEqual([]);
    helped.clear();
    teams.look();
    expect(task(1)).toMatchObject({ state: 'doing', chatId: b2 });
    expect(to(b1)).toHaveLength(2);
  });

  it('taken off in the turn it asked in: that turn ends, then the task goes on elsewhere', async () => {
    twoInOneFile();
    await check(b1);
    teams.removeBuilder(id, b1);
    expect(task(1)).toMatchObject({ state: 'doing', chatId: b1 });
    expect(to(b2)).toEqual([]);
    endTurn(b1, 'Waiting for the checks.');
    expect(task(1)).toMatchObject({ state: 'doing', chatId: b2 });
    expect(told).toEqual([]);
    go();
    await over();
    expect(to(b1)).toHaveLength(1);
  });

  it('waits on the list while the team is paused, without its old builder', async () => {
    await waiting();
    store.setPaused(b1, true);
    teams.setPaused(id, true);
    teams.removeBuilder(id, b1);
    expect(task(1)).toMatchObject({ state: 'waiting', chatId: null });
    store.setPaused(b1, false);
    go();
    await over();
    teams.look();
    expect([to(b1).length, to(b2).length]).toEqual([1, 0]);
    teams.setPaused(id, false);
    expect(task(1)).toMatchObject({ state: 'doing', chatId: b2 });
  });

  it('back on the team before the run ends: the old result does not come to it', async () => {
    await waiting();
    teams.removeBuilder(id, b1);
    teams.addBuilder(id, b1);
    // Also not once that team is over: it stopped waiting when it left.
    teams.end(id);
    go();
    await over();
    expect(to(b1)).toHaveLength(1);
    expect(queue).toEqual([]);
  });

  it('stopped, then taken off, and the team ended: still nothing', async () => {
    twoInOneFile();
    await check(b1);
    endTurn(b1, null, 'stopped');
    teams.removeBuilder(id, b1);
    begin(b1, 'Something else.');
    teams.follow(b1);
    endTurn(b1, 'Done with that.');
    teams.end(id);
    go();
    await over();
    expect(to(b1)).toHaveLength(2);
    expect(queue).toEqual([]);
  });
});

describe('the team is over while its checks run', () => {
  /** b1's tool call still waits for the result, in its turn. */
  const inTurn = async (): Promise<[Promise<string>]> => {
    games.dispose();
    games = makeGames(60_000);
    twoInOneFile();
    const call = check(b1);
    await vi.waitFor(() => expect(games.checks.runningIn(game)).not.toBeNull());
    await new Promise((r) => setTimeout(r, 20));
    return [call];
  };

  it('answers the call that still waits, and sends nothing on top', async () => {
    const [call] = await inTurn();
    teams.end(id);
    go();
    expect(await call).toContain('The checks passed.');
    await over();
    expect(queue).toEqual([]);
    endTurn(b1, 'Done.');
    expect(to(b1)).toHaveLength(1);
  });

  it('still sends it when the program gave up on that call and the turn is over', async () => {
    const [call] = await inTurn();
    teams.end(id);
    endTurn(b1, 'The call took too long.');
    go();
    await call;
    await over();
    expect(to(b1)).toHaveLength(2);
    expect(to(b1)[1]).toContain('The checks passed.');
    expect(to(b1)[1]).not.toContain('still yours');
  });

  /** The team ends while b1's call waits, and only then does the call stop waiting: b1 is still in that turn. */
  const leftAfterTheEnd = async () => {
    games.dispose();
    games = makeGames(300);
    twoInOneFile();
    const call = check(b1);
    await vi.waitFor(() => expect(games.checks.runningIn(game)).not.toBeNull());
    teams.end(id);
    expect(await call).toContain("comes to you as a message: end your turn, don't poll");
  };

  it('sends it once, with no word of a task, when the call stopped waiting after the end', async () => {
    await leftAfterTheEnd();
    endTurn(b1, 'Waiting.');
    go();
    await over();
    expect(to(b1)).toHaveLength(2);
    expect(to(b1)[1]).toContain('The checks passed.');
    expect(to(b1)[1]).not.toContain('still yours');
    expect(queue).toEqual([]);
  });

  it('puts it once behind that same turn when the run ends in it', async () => {
    await leftAfterTheEnd();
    go();
    await over();
    expect(to(b1)).toHaveLength(1);
    expect(queue).toHaveLength(1);
    endTurn(b1, 'Waiting.');
    expect(to(b1)).toHaveLength(2);
    expect(to(b1)[1]).toContain('The checks passed.');
  });

  it('starts nothing when I stopped the chat after its call stopped waiting', async () => {
    await leftAfterTheEnd();
    endTurn(b1, null, 'stopped');
    go();
    await over();
    expect(to(b1)).toHaveLength(1);
    expect(queue).toEqual([]);
    // What I say next is answered, and still brings nothing of it.
    begin(b1, 'Something else.');
    teams.wrote(b1);
    teams.follow(b1);
    endTurn(b1, 'Done.');
    expect(to(b1)).toHaveLength(2);
  });

  it('puts it behind the turn the chat has by then', async () => {
    twoInOneFile();
    await check(b1);
    endTurn(b1, 'Waiting.');
    teams.end(id);
    begin(b1, 'Something else.');
    go();
    await over();
    expect(to(b1)).toHaveLength(2);
    expect(queue).toHaveLength(1);
    endTurn(b1, 'Done.');
    expect(to(b1)).toHaveLength(3);
  });

  it('starts nothing in a chat I stopped', async () => {
    twoInOneFile();
    await check(b1);
    endTurn(b1, null, 'stopped');
    teams.end(id);
    go();
    await over();
    expect(to(b1)).toHaveLength(1);
    expect(queue).toEqual([]);
  });
});

describe('a builder I stopped on a team that is over, which I use for something else by then', () => {
  /** Two builders wait for one run; then what happens to the first, the end of the team, and my new question. */
  const bothWait = async () => {
    hand([
      { title: 'Stamina', files: ['Source'], to: b1 },
      { title: 'Map', files: ['Content'], to: b2 },
    ]);
    await check(b1);
    expect(await check(b2)).toContain('running already');
    endTurn(b2, 'Waiting.');
  };
  const somethingElse = (busyStill: boolean) => {
    // In this order, as chats:send does it.
    teams.wrote(b1);
    begin(b1, 'Something else.');
    teams.follow(b1);
    if (!busyStill) endTurn(b1, 'Here it is.');
  };
  /** The other one hears it once, as any chat does. */
  const otherHeardOnce = () => {
    expect(to(b2)).toHaveLength(2);
    expect(to(b2)[1]).toContain('The checks passed.');
    expect(to(b2)[1]).not.toContain('still yours');
  };

  for (const first of ['the stop', 'the end of the team'])
    for (const busyStill of [false, true])
      it(`gets nothing of the old run: ${first} first, my new turn ${busyStill ? 'still going' : 'over'}`, async () => {
        await bothWait();
        if (first === 'the stop') endTurn(b1, null, 'stopped');
        teams.end(id);
        if (first !== 'the stop') endTurn(b1, null, 'stopped');
        somethingElse(busyStill);
        go();
        await over();
        teams.look();
        expect(queue).toEqual([]);
        if (busyStill) endTurn(b1, 'Here it is.');
        expect(to(b1)).toHaveLength(2);
        otherHeardOnce();
      });

  /** The team hears of the end of the turns only now. */
  const hear = () => {
    const all = late!;
    late = null;
    expect(all.length).toBeGreaterThan(0);
    for (const h of all) h();
  };
  const runEnds = async () => {
    go();
    await over();
    teams.look();
  };

  // Stop, and my next message at once: the team hears of the stop when that message already has the chat.
  for (const first of ['the stop', 'the end of the team'])
    for (const runFirst of [true, false])
      for (const by of ['me', 'another chat'])
        it(`gets nothing when the team hears late of the stop: ${first} first, the run ends ${runFirst ? 'before' : 'after'} that, a turn by ${by}`, async () => {
          await bothWait();
          late = [];
          if (first === 'the stop') endTurn(b1, null, 'stopped');
          teams.end(id);
          if (first !== 'the stop') endTurn(b1, null, 'stopped');
          if (by === 'me') somethingElse(true);
          else begin(b1, 'From another chat: something else.');
          if (runFirst) await runEnds();
          hear();
          if (!runFirst) await runEnds();
          expect(queue).toEqual([]);
          endTurn(b1, 'Here it is.');
          expect(to(b1)).toHaveLength(2);
          otherHeardOnce();
        });

  for (const runEndsWhen of ['before the team hears', 'after the team heard'])
    it(`Send now is no stop, also when the team hears late of it: once, the run ends ${runEndsWhen}`, async () => {
      await bothWait();
      teams.end(id);
      late = [];
      await teams.steered(b1, () => {
        endTurn(b1, null, 'stopped');
        begin(b1, 'And this.');
        return Promise.resolve();
      });
      if (runEndsWhen.startsWith('before')) await runEnds();
      hear();
      if (!runEndsWhen.startsWith('before')) await runEnds();
      expect(queue).toHaveLength(1);
      endTurn(b1, 'Done.');
      expect(to(b1)).toHaveLength(3);
      expect(to(b1)[2]).toContain('The checks passed.');
      otherHeardOnce();
    });

  for (const then of ['goes', 'fails', 'is stopped too'])
    it(`the run ends between the stop and my message of Send now, which then ${then}`, async () => {
      await bothWait();
      teams.end(id);
      const now = teams.steered(b1, async () => {
        endTurn(b1, null, 'stopped');
        // The chat is free for a moment: a result now would take the turn my message needs.
        await runEnds();
        expect(to(b1)).toHaveLength(1);
        if (then === 'fails') throw new Error("The model didn't stop in time, so nothing was sent.");
        begin(b1, 'And this.');
      });
      if (then === 'fails') await expect(now).rejects.toThrow('nothing was sent');
      else await now;
      teams.look();
      expect(queue).toEqual([]);
      if (then === 'fails') expect(to(b1)).toHaveLength(1);
      else {
        expect(to(b1)).toHaveLength(2);
        endTurn(b1, 'Done.', then === 'goes' ? 'done' : 'stopped');
      }
      teams.look();
      teams.look();
      expect(to(b1).filter((t) => t.includes('The checks passed.'))).toHaveLength(then === 'goes' ? 1 : 0);
      otherHeardOnce();
    });

  it('a Stop counts when I press Send now after it, or on something meant for another chat before it', async () => {
    await bothWait();
    teams.end(id);
    late = [];
    // Send now with words for another chat stops nothing here.
    await teams.steered(b1, () => Promise.resolve());
    endTurn(b1, null, 'stopped');
    await teams.steered(b1, () => {
      begin(b1, 'Something else.');
      return Promise.resolve();
    });
    await runEnds();
    hear();
    expect(queue).toEqual([]);
    endTurn(b1, 'Here it is.');
    expect(to(b1)).toHaveLength(2);
    otherHeardOnce();
  });

  it('a Stop of a later turn counts too, and one that simply ended does not', async () => {
    for (const end of ['stopped', 'done'] as const) {
      sent = [];
      if (end === 'done') {
        rmSync(path.join(game, 'GO'));
        id = teams.store.create({ projectId, folderId: null, leadChatId: lead, builders: [b1, b2], ideas: false }).id;
      }
      await bothWait();
      endTurn(b1, 'Waiting.');
      teams.end(id);
      somethingElse(true);
      endTurn(b1, 'Half of it.', end);
      somethingElse(true);
      await runEnds();
      expect(queue).toHaveLength(end === 'done' ? 1 : 0);
      endTurn(b1, 'Here it is.');
      expect(to(b1)).toHaveLength(end === 'done' ? 4 : 3);
      if (end === 'done') endTurn(b1, 'Good.');
      otherHeardOnce();
      endTurn(b2, 'Good.');
    }
  });

  it('a turn that failed is no stop, also when the team hears late of it', async () => {
    await bothWait();
    teams.end(id);
    late = [];
    endTurn(b1, null, 'error');
    somethingElse(true);
    hear();
    await runEnds();
    expect(queue).toHaveLength(1);
    otherHeardOnce();
  });

  it('still hears it once when its turn failed and nobody stopped it', async () => {
    await bothWait();
    endTurn(b1, null, 'error');
    teams.end(id);
    go();
    await over();
    expect(to(b1)).toHaveLength(2);
    expect(to(b1)[1]).toContain('The checks passed.');
    expect(queue).toEqual([]);
    otherHeardOnce();
  });

  it('still hears it once when I only stopped it to say something at once', async () => {
    await bothWait();
    teams.end(id);
    await teams.steered(b1, () => {
      endTurn(b1, null, 'stopped');
      begin(b1, 'And this.');
      return Promise.resolve();
    });
    go();
    await over();
    expect(to(b1)).toHaveLength(2);
    expect(queue).toHaveLength(1);
    endTurn(b1, 'Done.');
    expect(to(b1)).toHaveLength(3);
    expect(to(b1)[2]).toContain('The checks passed.');
    otherHeardOnce();
  });
});

describe('a project taken off the list after I stopped its builder', () => {
  const stoppedAndShelved = async () => {
    twoInOneFile();
    await check(b1);
    endTurn(b1, null, 'stopped');
    expect(task(1).state).toBe('stuck');
    // As projects:remove does it.
    teams.shelve(projectId);
    store.removeProject(projectId);
  };
  const reopen = () => {
    store.addProject(game, 'Probe');
    teams.back(projectId);
    expect(teams.get(id).paused).toBe('closed');
  };

  for (const when of ['before', 'after'])
    it(`brings no old result when the run ended ${when} it came back`, async () => {
      await stoppedAndShelved();
      if (when === 'before') {
        go();
        await over();
        reopen();
      } else {
        reopen();
        go();
        await over();
      }
      begin(b1, 'Where were you?');
      teams.wrote(b1);
      teams.follow(b1);
      endTurn(b1, 'Here.');
      teams.look();
      expect(to(b1)).toHaveLength(2);
      expect(queue).toEqual([]);
      // As after a restart: it is still for the lead to say what becomes of it.
      expect(teams.get(id).paused).toBe('closed');
      expect(task(1).state).toBe('stuck');
      // Only what it was sent before the project went.
      expect(to(b2)).toHaveLength(1);
    });

  it('hears the result of checks it asks for after that, also of the same run', async () => {
    await stoppedAndShelved();
    reopen();
    teams.run(lead, { action: 'send_back', task: 1, note: 'Go on.' } as never);
    teams.setPaused(id, false);
    expect(task(1)).toMatchObject({ state: 'doing', chatId: b1 });
    expect(await check(b1)).toContain('running already');
    endTurn(b1, 'Waiting.');
    go();
    await over();
    expect(to(b1)).toHaveLength(3);
    expect(to(b1)[2]).toContain('The checks passed.');
    expect(to(b1)[2]).toContain('still yours');
    endTurn(b1, 'Done.');
    expect(task(1).state).toBe('check');
  });
});
