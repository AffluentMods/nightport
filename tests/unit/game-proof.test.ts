// What a piece of a game has to show before it counts as done: who may say so, what makes it old, what goes back to
// whoever built it and how often, and what a team's lead can accept. Real git, a real list and a script as the engine.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Answer } from '../../electron/chat/answers';
import { TEAM_GAME_DEF, teamArgs, teamZodShape } from '../../electron/chat/team-tool';
import { teamNote } from '../../electron/chat/team-words';
import { Teams } from '../../electron/chat/teams';
import { oneColor } from '../../electron/games/picture';
import { GameProofs } from '../../electron/games/proof';
import { GAME_PROOF_DEF, gameProofShape, proofArgs } from '../../electron/games/proof-tool';
import { GameChecks } from '../../electron/games/runner';
import { runText } from '../../electron/games/tools';
import { runGit } from '../../electron/git';
import type { GameCheckId } from '../../electron/shared/game';
import { MAX_ROUNDS, type ProofState, proofVerdict, proofWords } from '../../electron/shared/proof';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';

let root: string;
let repo: string;
let db: DatabaseSync;
let store: Store;
let checks: GameChecks;
let proofs: GameProofs;
let teams: Teams;
let projectId: number;
let lead: number;
let builder: number;
let other: number;
/** Messages to chats and tasks that went out, what I was told, and what the lead was. */
let sent: { to: number; text: string }[];
let tells: { to: number; text: string }[];
let told: string[];
let went: { told: number[]; lines: string[] };
let busy: Set<number>;
let items: Map<number, number>;
/** The game's folder in the project. */
const AT = 'Game';
/** Seconds: when what the game began with was made. */
const LONG_AGO = 3600;

const put = (file: string, text = 'x', secondsAgo = 0) => {
  const full = path.join(repo, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text);
  // Set here, not left to the disk: Linux stamps a new file with a clock that runs a few milliseconds late, so a file
  // made right after the work was asked for would look older than it.
  const at = new Date(Date.now() - secondsAgo * 1000 + 1);
  utimesSync(full, at, at);
};
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, stdio: 'pipe' });

const makeProofs = (now: () => number = Date.now) =>
  new GameProofs(
    {
      db,
      keep: path.join(root, 'kept'),
      chat: (id) => {
        try {
          const c = store.getChat(id);
          return { id, title: c.title, model: c.provider === 'codex' ? 'Codex' : 'Claude', projectId: c.projectId };
        } catch {
          return null;
        }
      },
      where: () => ({ dir: repo, copy: false }),
      projectDir: () => repo,
      info: (dir) => checks.info(dir),
      folderIn: (dir) => checks.folderIn(dir),
      latest: (id, copyOf) => checks.latest(id, copyOf),
      eyes: (dir) => checks.eyes(dir),
      file: (_, given) => {
        const full = path.resolve(repo, given);
        if (!existsSync(full)) throw new Error(`${given} isn't a file on disk.`);
        return full;
      },
      // The tests' pictures say in words what is on them: "1280x720", or "1280x720 flat".
      picture: (file) => {
        const m = /^(\d+)x(\d+)( flat)?/.exec(readFileSync(file, 'utf8'));
        return m && { width: Number(m[1]), height: Number(m[2]), flat: Boolean(m[3]) };
      },
      teamOf: (id) => {
        const t = teams.of(id);
        return t && { id: t.id, lead: t.leadChatId === id };
      },
      task: (teamId, n) => {
        const team = teams.store.all().find((t) => t.id === teamId);
        const t = team?.tasks.find((x) => x.n === n);
        return t && t.state !== 'dropped'
          ? { state: t.state, chatId: t.chatId, files: t.files, leadChatId: team!.leadChatId }
          : null;
      },
      building: (teamId) => teams.store.get(teamId).tasks.some((t) => t.state === 'doing'),
      giveBack: (...a) => teams.giveBack(...a),
      stuck: (...a) => teams.stuck(...a),
      send: (to, text) => void sent.push({ to, text }),
      tell: (to, text) => void tells.push({ to, text }),
      changed: () => undefined,
      log: () => undefined,
    },
    now,
  );

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'np-proof-'));
  repo = path.join(root, 'Harbor');
  put(
    `${AT}/Probe.uproject`,
    JSON.stringify({
      EngineAssociation: '5.9',
      Modules: [{ Name: 'Probe' }],
      Plugins: [{ Name: 'OpenXR', Enabled: true }],
      TargetPlatforms: ['Android'],
    }),
    LONG_AGO,
  );
  put(`${AT}/Source/Probe/ProbeTests.cpp`, 'IMPLEMENT_SIMPLE_AUTOMATION_TEST(FAdds, "Probe.Math.Adds", 0)', LONG_AGO);
  put(`${AT}/Source/Probe/Player.cpp`, 'one', LONG_AGO);
  put(`${AT}/Content/BP_Door.uasset`, 'x', LONG_AGO);
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'one');
  db = openDatabase(':memory:');
  store = new Store(db);
  projectId = store.addProject(repo, 'Harbor').id;
  lead = store.createChat(projectId, 'Lead', 'claude').id;
  builder = store.createChat(projectId, 'Player builder', 'claude').id;
  other = store.createChat(projectId, 'Reviewer', 'codex').id;
  [sent, tells, told] = [[], [], []];
  went = { told: [], lines: [] };
  busy = new Set();
  items = new Map();
  let item = 100;
  checks = new GameChecks({
    db,
    logs: path.join(root, 'logs'),
    look: {
      platform: process.platform,
      env: {},
      there: () => false,
      read: () => '',
      list: () => [],
      registry: async () => ({}),
      onPath: () => null,
    },
    git: (cwd, args) => runGit(args, { cwd }),
    picked: () => null,
    testsOf: () => '',
    changed: () => undefined,
    ended: (r) => {
      const said = proofs.ended(r, runText(r));
      went = { told: [...said.told], lines: said.lines };
    },
    fake: { node: process.execPath, script: path.resolve('tests/fixtures/fake-engine.mjs') },
    log: () => undefined,
  });
  teams = new Teams(
    db,
    {
      chat: (id) => store.getChat(id),
      free: (id) => !busy.has(id),
      send: (_lead, to, text) => {
        sent.push({ to: to.id, text });
        busy.add(to.id);
        items.set(to.id, ++item);
        return item;
      },
      watch: () => undefined,
      turn: () => ({ item: null, busy: false }),
      ended: () => null,
      helpers: () => false,
      stopped: () => false,
      tellLead: (_lead, _from, _about, text) => void told.push(text),
      nudge: () => undefined,
      weekUsed: () => Promise.resolve(null),
      alert: () => undefined,
      jobGiven: () => undefined,
      changed: () => undefined,
      proofs: () => proofs,
      log: () => undefined,
    },
    Date.now,
    3_600_000,
  );
  proofs = makeProofs();
});
afterEach(() => {
  teams.close();
  checks.dispose();
  db.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

const check = async (ids: GameCheckId[], more: { tests?: string } = {}) => {
  const r = await checks.start({ projectId, chatId: null, dir: repo, copy: false, asked: 'me', ids, ...more });
  return (await checks.wait(r.id, 30_000))!;
};
const use = (chatId: number, args: Record<string, unknown>) => proofs.run(chatId, proofArgs(args));
const only = async () => (await proofs.views(projectId))[0]!;
const point = async (n = 1) => (await only()).points.find((p) => p.n === n)!;
const ask = (...asks: Record<string, unknown>[]) => use(builder, { action: 'ask', title: 'Sprint', asks });
const PICTURE = { what: 'The stamina bar empties', by: 'picture' };
const frames = (ms: number) => `FrameTime\n${Array.from({ length: 1200 }, () => ms).join('\n')}\n`;

describe("a chat's own work", () => {
  it('counts only what the engine said since it began, of the checks it names', async () => {
    await check(['compile']);
    await new Promise((r) => setTimeout(r, 5));
    await ask({ what: 'It builds', by: 'run', checks: ['compile'] });
    expect(await point()).toMatchObject({ state: 'missing', why: "Compile hasn't run since this began" });
    await check(['compile']);
    expect(await point()).toMatchObject({ state: 'holds', says: 'measured', unsure: false });
    put(`${AT}/Source/Probe/Player.cpp`, 'two!');
    expect(await point()).toMatchObject({ state: 'old', why: expect.stringContaining('Source/Probe/Player.cpp') });
    put(`${AT}/Source/Probe/BROKEN`);
    await check(['compile']);
    expect(await point()).toMatchObject({ state: 'fails', says: 'measured' });
    expect((await only()).verdict).toBe('fails');
  });

  it('never says more of a build than that it builds', async () => {
    expect(await ask({ what: 'It builds', by: 'run', checks: ['compile'] })).toContain(
      'None of it shows the game running',
    );
    await check(['compile']);
    const v = await only();
    expect(v).toMatchObject({ verdict: 'holds', seen: false });
    expect(proofWords(v)).toContain('Nobody has seen it running yet');
  });

  it('takes a run of only some tests for no answer', async () => {
    await ask({ what: 'Its tests pass', by: 'run', checks: ['tests'] });
    const r = await check(['tests'], { tests: 'Probe.Math' });
    expect(r.checks[0]).toMatchObject({ state: 'passed', partly: true, summary: '1 test passed, of Probe.Math only' });
    expect(await point()).toMatchObject({ state: 'missing', why: expect.stringContaining('All of them have to run') });
    await check(['tests']);
    expect(await point()).toMatchObject({ state: 'holds' });
  });

  it("names what can't run here, and never counts it", async () => {
    await ask({ what: 'It plays through', by: 'run', checks: ['playtests'] });
    const v = await only();
    expect(v.points[0]!.state).toBe('skipped');
    expect(v.points[0]!.why).toBeTruthy();
    expect(v.verdict).toBe('yours');
  });

  it('has a picture judged by a chat that did not build it', async () => {
    await ask(PICTURE);
    put(`${AT}/Screenshots/bar.png`, '1280x720');
    expect(await use(builder, { action: 'show', ask: 1, file: `${AT}/Screenshots/bar.png` })).toContain('has to look');
    expect(await point()).toMatchObject({ state: 'look', picture: true, says: null });
    await expect(use(builder, { action: 'judge', proof: 1, ask: 1, holds: true, why: 'Looks right' })).rejects.toThrow(
      "can't judge it",
    );
    expect(await use(other, { action: 'list' })).toContain(path.join(repo, AT, 'Screenshots', 'bar.png'));
    await use(other, { action: 'judge', ask: 1, holds: true, why: 'The bar is empty and red' });
    expect(await point()).toMatchObject({ state: 'holds', says: 'chat', who: `chat ${other} (Codex)` });
    expect(await only()).toMatchObject({ verdict: 'holds', seen: true });
    // The picture itself, another one beside it, or the engine's own files are no change to the game.
    put(`${AT}/Screenshots/second.png`, '1280x720');
    put(`${AT}/Saved/x.log`);
    expect((await point()).state).toBe('holds');
    put(`${AT}/Source/Probe/Player.cpp`, 'three');
    expect(await point()).toMatchObject({ state: 'old' });
    await expect(use(other, { action: 'judge', ask: 1, holds: true, why: 'Still fine' })).rejects.toThrow(
      'shown again',
    );
  });

  it("gives Nightport's own copy to look at once the chat's file is written over", async () => {
    await ask(PICTURE);
    put(`${AT}/Screenshots/bar.png`, '1280x720');
    await use(builder, { action: 'show', ask: 1, file: `${AT}/Screenshots/bar.png` });
    put(`${AT}/Screenshots/bar.png`, '1280x720 of something else');
    expect(await use(other, { action: 'list' })).toContain(proofs.pictureOf(1, 1)!);
    expect(readFileSync(proofs.pictureOf(1, 1)!, 'utf8')).toBe('1280x720');
  });

  it('refuses a picture that shows nothing, or not the game as it is now', async () => {
    proofs = makeProofs(() => Date.now() - 60_000);
    await ask(PICTURE);
    const show = (text: string, ago = 0, name = 'a.png') => {
      put(`${AT}/Screenshots/${name}`, text, ago);
      return use(builder, { action: 'show', ask: 1, file: `${AT}/Screenshots/${name}` });
    };
    await expect(show('1280x720', 90)).rejects.toThrow('older than this work');
    await expect(show('1280x720 flat')).rejects.toThrow('all one color');
    await expect(show('64x64')).rejects.toThrow('too small');
    await expect(show('nothing')).rejects.toThrow("can't read that picture");
    await expect(show('1280x720', 0, 'a.bmp')).rejects.toThrow('PNG or a JPEG');
    put(`${AT}/Source/Probe/Player.cpp`, 'after it');
    await expect(show('1280x720', 30)).rejects.toThrow('Player.cpp changed after that file was made');
    // Committing what was changed before it is no change.
    put(`${AT}/Source/Probe/Player.cpp`, 'before it', 40);
    git('add', '.');
    git('commit', '-qm', 'two');
    await expect(show('1280x720', 30)).resolves.toContain('Kept for 1');
    put(`${AT}/Source/Probe/Player.cpp`, 'committed since', 10);
    git('commit', '-qam', 'three');
    await expect(show('1280x721', 30)).rejects.toThrow('Player.cpp changed after');
  });

  it("measures the speed itself, and asks for the device of a headset's game", async () => {
    await ask({ what: 'Smooth in the harbor', by: 'speed', fps: 72 });
    put('frames.csv', frames(18));
    await expect(use(builder, { action: 'show', ask: 1, file: 'frames.csv' })).rejects.toThrow('made for a headset');
    const show = () => use(builder, { action: 'show', ask: 1, file: 'frames.csv', device: 'Quest 3' });
    expect(await show()).toContain("DOESN'T HOLD");
    expect(await point()).toMatchObject({ state: 'fails', says: 'measured', device: 'Quest 3' });
    await expect(use(other, { action: 'judge', ask: 1, holds: true, why: 'Felt fine' })).rejects.toThrow('measures');
    await expect(proofs.say(1, 1, true, '')).rejects.toThrow('measures');
    put('frames.csv', frames(13.5));
    expect(await show()).toContain('holds');
    expect(await point()).toMatchObject({ state: 'holds', says: 'measured' });
    put('frames.csv', 'It runs well');
    await expect(show()).rejects.toThrow('finds no frame times');
  });

  it("keeps what couldn't be shown apart from what holds", async () => {
    await ask({ what: 'It runs on the headset', by: 'device' });
    put('log.txt', 'started');
    await expect(use(builder, { action: 'show', ask: 1, file: 'log.txt' })).rejects.toThrow('which device');
    await use(builder, { action: 'show', ask: 1, cant: 'No headset is connected' });
    expect(await point()).toMatchObject({ state: 'skipped', why: 'No headset is connected' });
    expect(proofWords(await only())).toBe("0 of 1 hold, 1 couldn't be shown here. Nobody has seen it running yet");
    await expect(use(other, { action: 'judge', ask: 1, holds: true, why: 'Sure' })).rejects.toThrow('nothing to judge');
    // I tried it myself.
    await proofs.say(1, 1, true, 'Ran on mine');
    expect(await point()).toMatchObject({ state: 'holds', says: 'me' });
  });

  it('leaves what only I can say to me, and asks again when it changed', async () => {
    await ask({ what: 'It feels good', by: 'person' });
    await expect(use(builder, { action: 'show', ask: 1, file: 'x' })).rejects.toThrow('Only the user can say');
    await expect(use(other, { action: 'judge', ask: 1, holds: true, why: 'It does' })).rejects.toThrow('Only the user');
    await proofs.turnEnded(builder);
    await proofs.turnEnded(builder);
    expect(tells).toEqual([{ to: builder, text: expect.stringContaining('It feels good') }]);
    await proofs.say(1, 1, true, '');
    expect(await point()).toMatchObject({ state: 'holds', says: 'me' });
    put(`${AT}/Source/Probe/Player.cpp`, 'faster');
    expect(await point()).toMatchObject({ state: 'yours', why: expect.stringContaining('You said yes') });
  });

  it('sends a no back to whoever built it, a few times, then tells me instead', async () => {
    await ask(PICTURE);
    const round = async (i: number) => {
      put(`${AT}/Screenshots/${i}.png`, `1280x${700 + i}`);
      await use(builder, { action: 'show', ask: 1, file: `${AT}/Screenshots/${i}.png` });
      return use(other, { action: 'judge', ask: 1, holds: false, why: `The bar is still blue ${i}` });
    };
    for (let i = 1; i <= MAX_ROUNDS; i++) expect(await round(i)).toContain(`round ${i} of ${MAX_ROUNDS}`);
    expect(sent.map((s) => s.to)).toEqual([builder, builder, builder]);
    expect(sent[0]!.text).toContain('The bar is still blue 1');
    // The same picture again is no answer to a no.
    await expect(use(builder, { action: 'show', ask: 1, file: `${AT}/Screenshots/3.png` })).rejects.toThrow('said no');
    expect(await round(4)).toContain("wasn't sent back again");
    expect(await round(5)).toContain("wasn't sent back again");
    expect(sent).toHaveLength(MAX_ROUNDS);
    expect(tells).toHaveLength(1);
    expect((await only()).rounds).toBe(MAX_ROUNDS);
    // A word of mine starts the rounds over, and my own no always goes back.
    proofs.wrote(builder);
    expect(await round(6)).toContain('round 1 of');
    await expect(proofs.say(1, 1, false, ' ')).rejects.toThrow("what isn't right");
    await proofs.say(1, 1, false, 'Too bright');
    expect(sent.at(-1)!.text).toContain('Too bright');
    expect(await point()).toMatchObject({ state: 'fails', says: 'me', why: 'Too bright' });
  });

  it('keeps a finished one as it was, with its picture', async () => {
    await ask(PICTURE);
    put(`${AT}/Screenshots/a.png`, '1280x720');
    await use(builder, { action: 'show', ask: 1, file: `${AT}/Screenshots/a.png` });
    await use(other, { action: 'judge', ask: 1, holds: true, why: 'Yes' });
    rmSync(path.join(repo, AT, 'Screenshots/a.png'));
    await ask({ what: 'The next thing', by: 'person' });
    put(`${AT}/Source/Probe/Player.cpp`, 'the next thing');
    const [now, was] = await proofs.views(projectId);
    expect(now).toMatchObject({ id: 2, endedAt: null });
    expect(was).toMatchObject({ id: 1, verdict: 'holds', points: [{ state: 'holds' }] });
    expect(existsSync(proofs.pictureOf(1, 1)!)).toBe(true);
    expect(proofs.pictureOf(2, 1)).toBeNull();
    await expect(use(builder, { action: 'show', proof: 1, ask: 1, cant: 'x' })).rejects.toThrow('finished');
    expect(await proofs.close(2)).toMatchObject([{ id: 2 }, { id: 1 }]);
  });

  it('leaves no copies behind of a project that is gone', async () => {
    await ask(PICTURE);
    put(`${AT}/Screenshots/a.png`, '1280x720');
    await use(builder, { action: 'show', ask: 1, file: `${AT}/Screenshots/a.png` });
    const kept = path.join(root, 'kept');
    makeProofs();
    expect(readdirSync(kept)).toEqual(['1']);
    db.prepare('DELETE FROM game_proofs').run();
    makeProofs();
    expect(readdirSync(kept)).toEqual([]);
  });

  it("says it can't tell without git, and stays inside its own project", async () => {
    rmSync(path.join(repo, '.git'), { recursive: true, force: true });
    await ask(PICTURE);
    put(`${AT}/Screenshots/a.png`, '1280x720');
    await use(builder, { action: 'show', ask: 1, file: `${AT}/Screenshots/a.png` });
    expect(await point()).toMatchObject({ state: 'look', unsure: true });
    const far = store.createChat(store.addProject(root, 'Elsewhere').id, 'Far', 'claude').id;
    await expect(use(far, { action: 'judge', proof: 1, ask: 1, holds: true, why: 'Nice' })).rejects.toThrow(
      'another project',
    );
  });
});

describe("a team's task", () => {
  let id: number;
  let player: Record<string, unknown>;
  let door: Record<string, unknown>;
  const BUILDS = { what: 'It builds', by: 'run', checks: ['compile'] };
  beforeEach(() => {
    id = teams.store.create({
      projectId,
      folderId: null,
      leadChatId: lead,
      builders: [builder, other],
      ideas: false,
    }).id;
    player = { to: builder, files: [`${AT}/Source/Probe`] };
    door = { to: other, files: [`${AT}/Content`] };
  });
  const run = (args: Record<string, unknown>) => teams.run(lead, teamArgs(args));
  const task = (title: string, proof: Record<string, unknown>[] | undefined, more: Record<string, unknown> = {}) => ({
    title,
    brief: `Build ${title}.`,
    ...(proof ? { proof } : {}),
    ...more,
  });
  const state = (n = 1) => teams.get(id).tasks.find((t) => t.n === n)!;
  const report = (from: number, text = 'Built it.') => {
    busy.delete(from);
    const answer: Answer = { text, model: null, end: 'done', error: null };
    teams.finished(items.get(from)!, answer);
  };

  it('tells its builder what to show, and its lead what is missing', async () => {
    expect(run({ action: 'hand_out', tasks: [task('Sprint', [BUILDS, PICTURE], player)] })).not.toContain(
      'has to show',
    );
    expect(sent[0]!.text).toContain(
      'What it has to show before it counts as done (proof 1):\n1. checks (compile): It builds',
    );
    report(builder);
    expect(told[0]).toContain('2. picture: The stamina bar empties (NOT SHOWN)');
    await expect(proofs.gate(id, 1)).rejects.toThrow(/1\. checks.*hasn't run[\s\S]*2\. picture.*not shown yet/);
    // One that is still being built, or that nothing was asked of, is the list's own business.
    run({ action: 'hand_out', tasks: [task('Door', undefined, door)] });
    await expect(proofs.gate(id, 2)).resolves.toBeUndefined();
  });

  it('is told when nothing it asked for shows the game running', () => {
    expect(run({ action: 'hand_out', tasks: [task('Sprint', [BUILDS])] })).toContain('has to show the game running');
    const starts = task('Door', [{ what: 'It starts', by: 'run', checks: ['start'] }]);
    expect(run({ action: 'hand_out', tasks: [starts] })).not.toContain('has to show the game running');
  });

  it('is accepted on what it shows, and what is left for me is said to me', async () => {
    const feels = { what: 'It feels good', by: 'person' };
    run({ action: 'hand_out', tasks: [task('Sprint', [BUILDS, PICTURE, feels], player)] });
    put(`${AT}/Source/Probe/Player.cpp`, 'sprint');
    await check(['compile']);
    put(`${AT}/Screenshots/a.png`, '1280x720');
    await use(builder, { action: 'show', ask: 2, file: `${AT}/Screenshots/a.png` });
    report(builder);
    await expect(proofs.gate(id, 1)).rejects.toThrow('nobody looked at it yet');
    await use(lead, { action: 'judge', ask: 2, holds: true, why: 'It empties' });
    // Another task's files are no reason to look at this one again.
    put(`${AT}/Content/BP_Door.uasset`, 'new door');
    await proofs.gate(id, 1);
    run({ action: 'accept', task: 1 });
    expect(await proofs.accepted(id, 1, lead)).toBe('Its proof: 2 of 3 hold, 1 waits for the user.');
    expect(tells).toEqual([{ to: lead, text: expect.stringContaining('waits for your word: It feels good') }]);
    // It stays on the page until I said it, however much is built after it.
    put(`${AT}/Source/Probe/Player.cpp`, 'something else');
    expect((await only()).points.map((p) => p.state)).toEqual(['holds', 'holds', 'yours']);
    const after = await proofs.say(1, 3, false, 'Too slow');
    expect(after[0]).toMatchObject({ verdict: 'fails' });
    expect(after[0]!.points[2]).toMatchObject({ state: 'fails', says: 'me', why: 'Too slow' });
    expect(sent.at(-1)).toMatchObject({ to: lead, text: expect.stringContaining('Too slow') });
  });

  it('goes back by itself to the one whose files the errors are in', async () => {
    run({ action: 'hand_out', tasks: [task('Sprint', [BUILDS], player), task('Door', [BUILDS], door)] });
    report(builder);
    report(other);
    put(`${AT}/Source/Probe/BROKEN`);
    await check(['compile']);
    expect(went.told).toEqual([builder]);
    expect(went.lines).toEqual([`Task 1 goes back to chat ${builder} with that (round 1 of 3).`]);
    expect([state(1).state, state(2).state]).toEqual(['doing', 'check']);
    expect(sent.at(-1)).toMatchObject({ to: builder, text: expect.stringContaining('Player.cpp:12 error') });
  });

  it('sends nobody back for errors that could be anybody', async () => {
    const menu = task('Menu', [BUILDS], { to: builder, files: ['Menu'] });
    run({ action: 'hand_out', tasks: [menu, task('Door', [BUILDS], door)] });
    report(builder);
    report(other);
    put(`${AT}/Source/Probe/BROKEN`);
    await check(['compile']);
    expect(went).toEqual({ told: [], lines: [expect.stringContaining("can't be told from their files")] });
    expect([state(1).state, state(2).state]).toEqual(['check', 'check']);
  });

  it('is held as stuck after three rounds, until another builder has it', async () => {
    run({ action: 'hand_out', tasks: [task('Sprint', [BUILDS], player)] });
    put(`${AT}/Source/Probe/BROKEN`);
    report(builder);
    await check(['compile']);
    report(builder);
    // The lead's own rounds count the same.
    run({ action: 'send_back', task: 1, note: 'Still broken' });
    report(builder);
    await check(['compile']);
    report(builder);
    const before = sent.length;
    expect(() => run({ action: 'send_back', task: 1, note: 'Again' })).toThrow("doesn't go back again");
    expect(state()).toMatchObject({ state: 'stuck', report: expect.stringContaining('went back 3 times') });
    await check(['compile']);
    expect(sent).toHaveLength(before);
    expect(tells).toEqual([{ to: lead, text: expect.stringContaining('Task 1, "Sprint", went back 3 times') }]);
    run({ action: 'change', task: 1, to: other });
    expect(state()).toMatchObject({ state: 'doing', chatId: other });
    expect((await only()).rounds).toBe(0);
  });

  it('does not count an answer to a builder that was stuck as a round', async () => {
    run({ action: 'hand_out', tasks: [task('Sprint', [BUILDS], player)] });
    report(builder, 'STUCK: how fast?');
    run({ action: 'send_back', task: 1, note: 'Six meters a second' });
    expect((await only()).rounds).toBe(0);
  });

  it('has to show it again when it is sent back after it was accepted', async () => {
    run({ action: 'hand_out', tasks: [task('Sprint', [BUILDS], player)] });
    await check(['compile']);
    report(builder);
    await proofs.gate(id, 1);
    run({ action: 'accept', task: 1 });
    await proofs.accepted(id, 1, lead);
    run({ action: 'send_back', task: 1, note: 'The bar is gone' });
    expect(sent.at(-1)!.text).toContain('What it has to show before it counts as done (proof 1)');
    put(`${AT}/Source/Probe/Player.cpp`, 'the bar is back');
    report(builder);
    await expect(proofs.gate(id, 1)).rejects.toThrow('it changed since');
    expect(await proofs.views(projectId)).toMatchObject([{ id: 1, endedAt: null, rounds: 0 }]);
    // Stuck on it, it can be asked for something else.
    run({ action: 'send_back', task: 1, note: 'Once more' });
    report(builder, 'STUCK: which bar?');
    run({ action: 'change', task: 1, proof: [PICTURE] });
    expect((await only()).points).toMatchObject([{ by: 'picture', state: 'missing' }]);
  });

  it('asks for something else when it is changed, and is forgotten when it is dropped', async () => {
    run({ action: 'hand_out', tasks: [task('Sprint', [PICTURE], player), task('Jump', [PICTURE], player)] });
    run({ action: 'change', task: 2, proof: [{ what: 'It is fun', by: 'person' }] });
    // Nobody began the second, so the page doesn't show it yet.
    expect((await proofs.views(projectId)).map((v) => v.task)).toEqual([1]);
    report(builder);
    expect(sent.at(-1)!.text).toContain('1. person: It is fun');
    run({ action: 'drop', task: 1 });
    expect((await proofs.views(projectId)).map((v) => v.task)).toEqual([2]);
    teams.end(id);
    expect(await proofs.views(projectId)).toEqual([]);
    const kept = path.join(root, 'kept');
    expect(existsSync(kept) ? readdirSync(kept) : []).toEqual([]);
  });

  it('leaves what is asked to its lead', async () => {
    await expect(use(builder, { action: 'ask', title: 'x', asks: [PICTURE] })).rejects.toThrow("team's lead says");
    await expect(use(lead, { action: 'ask', title: 'x', asks: [PICTURE] })).rejects.toThrow('hand_out or change');
  });

  it("is spoken of in its lead's note only in a game", () => {
    const note = (game: boolean) => teamNote(teams.get(id), { id: lead }, (c) => store.getChat(c), game);
    expect(note(true)).toContain('what it has to show');
    expect(note(false)).not.toContain('what it has to show');
  });
});

describe('the tool', () => {
  it('offers the same fields to every kind of chat', () => {
    expect(Object.keys(gameProofShape()).sort()).toEqual(Object.keys(GAME_PROOF_DEF.inputSchema.properties).sort());
    expect(Object.keys(teamZodShape(true)).sort()).toEqual(Object.keys(TEAM_GAME_DEF.inputSchema.properties).sort());
    expect(TEAM_GAME_DEF.inputSchema.properties.tasks.items.properties).toHaveProperty('proof');
    expect(Object.keys(teamZodShape())).not.toContain('proof');
  });

  it('says what is missing', () => {
    const asks = (a: Record<string, unknown>) => () => proofArgs({ action: 'ask', title: 'x', asks: [a] });
    expect(() => proofArgs({ action: 'ask', title: 'x', asks: [] })).toThrow('what it has to show');
    expect(asks({ what: 'Fast', by: 'speed' })).toThrow('needs fps');
    expect(asks({ what: 'Fast', by: 'magic' })).toThrow('by is one of');
    expect(() => proofArgs({ action: 'show', ask: 1 })).toThrow('needs a file');
    expect(() => proofArgs({ action: 'judge', ask: 1, holds: true })).toThrow('what you saw');
    expect(() => proofArgs({ action: 'accept' })).toThrow('action must be');
    expect(proofArgs({ action: 'show', ask: 2, file: ' a.png ', device: ' Quest  3 ' })).toEqual({
      action: 'show',
      ask: 2,
      file: 'a.png',
      device: 'Quest 3',
    });
  });

  it('tells a picture of one color from one of something', () => {
    expect(oneColor(new Uint8Array([9, 9, 9, 255, 11, 10, 9, 255]))).toBe(true);
    expect(oneColor(new Uint8Array([9, 9, 9, 255, 9, 9, 40, 255]))).toBe(false);
  });

  it('lets the worst point speak for all of them', () => {
    const v = (...states: ProofState[]) => proofVerdict(states.map((state) => ({ state })));
    expect(v('holds', 'yours', 'fails')).toBe('fails');
    expect(v('holds', 'yours', 'look')).toBe('open');
    expect(v('holds', 'skipped')).toBe('yours');
    expect(v('holds')).toBe('holds');
  });
});
