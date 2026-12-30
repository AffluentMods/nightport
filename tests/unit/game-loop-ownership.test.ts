// The checks that run by themselves after a turn, when files change hands on a team: the end of a builder's turn hands
// its task in, the next builder gets the same files, and only then the engine is done. The teams, the games service and
// the runner are the real ones, an engine that ends when the test says so stands in, and the chats are played here.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TurnEnd } from '../../electron/chat/answers';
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
let notes: { to: number; text: string }[];
let tells: { to: number; text: string }[];
let paused: Set<number>;

const begin = (to: number, text: string): number => {
  if (paused.has(to)) throw new Error('paused');
  if (busy.has(to)) throw new Error('busy');
  const item = 100 + sent.length;
  sent.push({ to, text, item });
  busy.add(to);
  turn.set(to, item);
  return item;
};
/** A chat's turn ends as the manager ends it: the games hear at once, the team only when it looks (report). */
const endTurn = (chatId: number, end: TurnEnd = 'done') => {
  busy.delete(chatId);
  ended.set(turn.get(chatId)!, end);
  games.turnEnded(chatId, end === 'stopped');
  const at = end === 'done' ? queue.findIndex((q) => q.to === chatId) : -1;
  if (at >= 0) begin(chatId, queue.splice(at, 1)[0]!.text);
};
/** Up to a second after its turn: the answer is complete, so the task is handed in. */
const report = (chatId: number, text = 'Done.') => {
  const item = turn.get(chatId)!;
  if (watched.delete(item)) teams.finished(item, { text, model: null, end: ended.get(item)!, error: null });
};
/** The checks that start by themselves are on their way in the engine. */
const running = async (): Promise<string> => {
  await vi.waitFor(() => expect(games.checks.runningIn(game)).not.toBeNull(), { timeout: 10_000 });
  return games.checks.runningIn(game)!.id;
};
/** Time enough for a run that must not start. */
const none = async () => {
  await new Promise((r) => setTimeout(r, 700));
  expect(games.checks.runningIn(game)).toBeNull();
};
const to = (chatId: number) => sent.filter((s) => s.to === chatId).map((s) => s.text);
const task = (n: number) => teams.get(id).tasks.find((t) => t.n === n)!;
const go = () => writeFileSync(path.join(game, 'GO'), '');
const over = async () => {
  await games.checks.whenIdle();
  await new Promise((r) => setTimeout(r, 0));
};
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
      helpers: () => false,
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
const write = (file: string, text = 'x') => writeFileSync(path.join(game, file), text);
const makeGames = (waitMs: number) =>
  new GameService({
    db,
    userData: dir,
    store,
    cwd: () => game,
    working: () => [...busy],
    leaveAlone: () => false,
    send: (c, text) => void (busy.has(c) ? queue.push({ to: c, text }) : begin(c, text)),
    note: (c, text) => void notes.push({ to: c, text }),
    tell: (c, text) => void tells.push({ to: c, text }),
    rests: (c) => paused.has(c) || (!busy.has(c) && ended.get(turn.get(c) ?? -1) === 'stopped'),
    changed: () => undefined,
    team: {
      began: (c, run, tool) => teams.checkBegan(c, run, tool),
      left: (c, run) => teams.checkLeft(c, run),
      ended: (run, text) => teams.checkEnded(run, text),
      of: (c) => teams.of(c),
      all: () => teams.store.all(),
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
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-loop-owner-'));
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
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: game });
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  write('.gitignore', 'GO\nSaved/\nIntermediate/\nBinaries/\n');
  git('add', '-A');
  git('commit', '-qm', 'start');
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
  notes = [];
  tells = [];
  paused = new Set();
  teams = makeTeams();
  games = makeGames(30);
  id = teams.store.create({ projectId, folderId: null, leadChatId: lead, builders: [b1, b2], ideas: false }).id;
  games.switchAuto(projectId, true);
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
    { title: 'Stamina', files: ['Source/Probe/Player.cpp'], to: b1 },
    { title: 'Jump', files: ['Source/Probe/Player.cpp'], to: b2 },
  ]);

describe('checks after the turn of a builder on a team', () => {
  it("tells the lead when they fail, and starts nothing in the chat whose files are somebody else's by then", async () => {
    twoInOneFile();
    write('Source/Probe/Player.cpp');
    write('BROKEN');
    endTurn(b1);
    await running();
    report(b1);
    expect(task(1).state).toBe('check');
    expect(task(2)).toMatchObject({ state: 'doing', chatId: b2 });
    go();
    await over();
    expect(to(b1)).toHaveLength(1);
    expect(to(b2)).toHaveLength(1);
    expect(queue).toEqual([]);
    expect(to(lead)).toHaveLength(1);
    expect(to(lead)[0]).toMatch(/after chat \d+ "Probe builder 1" worked on task 1, "Stamina", and they failed/);
    expect(to(lead)[0]).toContain('Player.cpp:12');
    expect(to(lead)[0]).toMatch(
      /Being built now: 2 "Jump" by chat \d+ "Probe builder 2" \(Source\/Probe\/Player\.cpp\)/,
    );
  });

  it('only notes in that chat that they passed', async () => {
    twoInOneFile();
    write('Source/Probe/Player.cpp');
    endTurn(b1);
    await running();
    report(b1);
    go();
    await over();
    expect(to(b1)).toHaveLength(1);
    expect(to(lead)).toEqual([]);
    expect(notes).toEqual([{ to: b1, text: expect.stringContaining('Game checks passed') }]);
  });

  it('tells the lead too when the run is over before the team heard of the turn', async () => {
    twoInOneFile();
    write('Source/Probe/Player.cpp');
    write('BROKEN');
    go();
    endTurn(b1);
    await vi.waitFor(() => expect(to(lead)).toHaveLength(1), { timeout: 10_000 });
    expect(task(1).state).toBe('doing');
    expect(busy.has(b1)).toBe(false);
    report(b1);
    expect(task(1).state).toBe('check');
    expect(to(b1)).toHaveLength(1);
  });

  it('starts none when the next builder is in the folder before git answered, and checks both after its turn', async () => {
    twoInOneFile();
    write('Source/Probe/Player.cpp');
    endTurn(b1);
    report(b1);
    expect(busy.has(b2)).toBe(true);
    await none();
    write('BROKEN');
    endTurn(b2);
    await running();
    report(b2);
    go();
    await over();
    expect(to(b1)).toHaveLength(1);
    expect(to(b2)).toHaveLength(1);
    expect(to(lead)).toHaveLength(1);
    expect(to(lead)[0]).toContain('worked on task 2, "Jump"');
  });

  it("goes by the task the turn was for when its builder has the next one by the run's end", async () => {
    hand([
      { title: 'Stamina', files: ['Source/Probe/Player.cpp'], to: b1 },
      { title: 'Map', files: ['Content'], to: b1 },
    ]);
    write('Source/Probe/Player.cpp');
    write('BROKEN');
    endTurn(b1);
    await running();
    report(b1);
    expect(task(2)).toMatchObject({ state: 'doing', chatId: b1 });
    go();
    await over();
    expect(to(b1)).toHaveLength(2);
    expect(queue).toEqual([]);
    expect(to(lead)[0]).toContain('worked on task 1, "Stamina"');
  });

  it('leaves the result to a parked builder that waits for the same run', async () => {
    twoInOneFile();
    write('Source/Probe/Player.cpp');
    write('BROKEN');
    endTurn(b1);
    await running();
    // I write to it, and it asks for the checks that run already.
    begin(b1, 'How far is it?');
    expect(await games.runFor(b1, { checks: ['compile'] })).toMatch(/running already/);
    endTurn(b1);
    report(b1);
    go();
    await over();
    expect([...to(b1), ...queue.map((q) => q.text)].filter((t) => t.includes('Player.cpp:12'))).toHaveLength(1);
    expect(to(lead)).toEqual([]);
  });

  /** The first builder's work fails after `meanwhile` happened, with the second one in the same file. */
  const fails = async (meanwhile: () => void) => {
    twoInOneFile();
    write('Source/Probe/Player.cpp');
    write('BROKEN');
    endTurn(b1);
    await running();
    report(b1);
    expect(task(2)).toMatchObject({ state: 'doing', chatId: b2 });
    meanwhile();
    go();
    await over();
    expect(busy.has(b2)).toBe(true);
    expect(to(b1)).toHaveLength(1);
    expect(to(b2)).toHaveLength(1);
    expect(to(lead)).toEqual([]);
    expect(queue).toEqual([]);
    expect(tells).toHaveLength(1);
    expect(tells[0]!.text).toContain('Checks page');
    return tells[0]!.to;
  };

  it('tells me instead when the lead is paused', async () => {
    expect(await fails(() => paused.add(lead))).toBe(lead);
  });

  it('tells me instead when I stopped the lead', async () => {
    const stop = () => {
      turn.set(lead, 1);
      ended.set(1, 'stopped');
    };
    expect(await fails(stop)).toBe(lead);
  });

  it('tells me instead when the team is paused', async () => {
    expect(await fails(() => teams.setPaused(id, true))).toBe(lead);
  });

  it('tells me in the chat of the run when the team has no lead any more', async () => {
    expect(await fails(() => store.archiveChat(lead))).toBe(b1);
  });

  it('wakes nobody when the team is over and the next builder still writes', async () => {
    expect(await fails(() => teams.end(id))).toBe(b1);
  });

  it("doesn't take the failure to the next team its builder is on", async () => {
    const lead2 = store.createChat(projectId, 'Second lead', 'claude').id;
    const next = () => {
      teams.end(id);
      teams.store.create({ projectId, folderId: null, leadChatId: lead2, builders: [b1], ideas: false });
    };
    expect(await fails(next)).toBe(b1);
    expect(to(lead2)).toEqual([]);
  });

  it('wakes no builder that was taken off the team in the middle of its turn', async () => {
    twoInOneFile();
    write('Source/Probe/Player.cpp');
    write('BROKEN');
    teams.removeBuilder(id, b1);
    expect(teams.of(b1)).toBeNull();
    endTurn(b1);
    await running();
    report(b1);
    go();
    await over();
    expect(to(b1)).toHaveLength(1);
    expect(to(lead)).toHaveLength(1);
    expect(to(lead)[0]).toContain('worked on task 1, "Stamina"');
  });

  it('stops after three failures of one task, tells me, and starts again once I write', async () => {
    hand([{ title: 'Stamina', files: ['Source/Probe/Player.cpp'], to: b1 }]);
    write('BROKEN');
    const round = async (n: number) => {
      write('Source/Probe/Player.cpp', `round ${n}`);
      endTurn(b1);
      await running();
      report(b1);
      go();
      await over();
      rmSync(path.join(game, 'GO'));
      busy.delete(lead);
    };
    const again = () => teams.run(lead, { action: 'send_back', task: 1, note: 'Fix it.' } as never);
    await round(1);
    again();
    await round(2);
    expect(to(lead)).toHaveLength(2);
    expect(tells).toEqual([]);
    again();
    await round(3);
    expect(to(lead)).toHaveLength(2);
    expect(tells).toEqual([{ to: lead, text: expect.stringContaining('failed 3 times') }]);
    again();
    write('Source/Probe/Player.cpp', 'round 4');
    endTurn(b1);
    await none();
    report(b1);
    // My word to the lead counts for what its builders do next.
    games.wrote(lead);
    again();
    await round(5);
    expect(to(lead)).toHaveLength(3);
    // The first task and four times back: the checks started none of its turns.
    expect(to(b1)).toHaveLength(5);
    expect(tells).toHaveLength(1);
  });
});

describe('checks after the turn of a chat on no team', () => {
  let solo: number;
  beforeEach(() => {
    solo = store.createChat(projectId, 'Solo', 'claude').id;
  });
  const works = async () => {
    begin(solo, 'Build it.');
    write('Source/Probe/Player.cpp');
    write('BROKEN');
    endTurn(solo);
    await running();
  };

  it('gives it the errors back, as before', async () => {
    await works();
    go();
    await over();
    expect(to(solo)).toHaveLength(2);
    expect(to(solo)[1]).toMatch(/round 1 of \d[\s\S]*Player\.cpp:12[\s\S]*Fix what your change caused/);
    expect(to(lead)).toEqual([]);
  });

  it('starts nothing in it once I stopped it, and says so there', async () => {
    await works();
    begin(solo, 'Wait.');
    endTurn(solo, 'stopped');
    go();
    await over();
    expect(to(solo)).toHaveLength(2);
    expect(queue).toEqual([]);
    expect(notes).toEqual([{ to: solo, text: expect.stringMatching(/stopped or paused[\s\S]*Checks page/) }]);
  });
});

describe('checks a chat asked for itself', () => {
  it('starts nothing in a chat I stopped while they ran', async () => {
    const solo = store.createChat(projectId, 'Solo', 'claude').id;
    begin(solo, 'Check it.');
    expect(await games.runFor(solo, { checks: ['compile'] })).toContain('comes to you as a message');
    endTurn(solo, 'stopped');
    go();
    await over();
    expect(to(solo)).toHaveLength(1);
    expect(notes).toEqual([{ to: solo, text: expect.stringContaining('stopped or paused') }]);
  });

  it('promises a builder its task only while its team goes on', async () => {
    twoInOneFile();
    expect(await games.runFor(b1, { checks: ['compile'] })).toContain('stays yours');
    go();
    await over();
    rmSync(path.join(game, 'GO'));
    games.dispose();
    games = makeGames(1500);
    const call = games.runFor(b1, { checks: ['compile'] });
    await running();
    teams.end(id);
    const said = await call;
    expect(said).toContain('comes to you as a message');
    expect(said).not.toContain('stays yours');
  });
});
