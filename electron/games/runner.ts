// Runs a game's checks: one run at a time on the whole computer (an engine takes all of it), each check in turn with
// the engine's own programs, below everything else's priority. What an engine wrote stays in a file for each
// check, what was found in the database. No Electron imports.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  createWriteStream,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  closeSync,
  fstatSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { GameCheckId, GameCheckResult, GameInfo, GameProblem, GameRun, RanTests } from '../shared/game';
import { type GameStamp, type RobloxRecord, sameGame, type StillThatGame, stillThatGame } from '../roblox/capabilities';
import {
  isRobloxFile,
  lookForKit,
  robloxChecks,
  type RobloxKit,
  type RobloxStep,
  runRobloxCheck,
  type StepEnded,
} from '../roblox/checks';
import { MARKER_FILE } from '../roblox/project';
import { UserError } from '../store/repo';
import { terminalEnv } from '../terminal/terminals';
import { detectGame, type FoundGame } from './detect';
import { type EngineLook, type EngineTools, findEngine } from './engines';
import { androidEnv } from './android';
import { blueprintList, busyNow, checksFor, commandFor, type Command } from './plan';
import { readCheck, type Reading, unmatched } from './read';
import { lookAtFiles, parseSizes, readSizes } from './sizes';
import { changedSince, type Git, isGameFile, type Standing, standing, writtenSince } from './state';

/** Problems kept for each check; the rest are in its log. */
export const MAX_PROBLEMS = 60;
/** Runs kept for each project, with what the engine wrote. */
const KEEP = 40;
/** What is read of a log at most: its end, where engines sum up. */
const READ_BYTES = 24 * 1024 * 1024;
const FOUND_MS = 15_000;

/** What a run said about one check. */
export interface CheckAnswer {
  result: GameCheckResult;
  runId: string;
}

/** What is known of one check on one folder. The newest answer speaks first; the rest is for runs of only some tests. */
export interface CheckAnswers extends CheckAnswer {
  /** Of its tests, the newest for each filter they ran with, so one pick doesn't hide what another said. */
  byFilter: CheckAnswer[];
  /** The newest pass of all it covers. A later pass of some tests takes nothing from it. */
  full: CheckAnswer | null;
  /** The newest failure after that, unless the very same tests ran and passed since. */
  failed: CheckAnswer | null;
}

export interface StartInput {
  projectId: number;
  chatId: number | null;
  /** The project's folder, or the chat's own copy of it. */
  dir: string;
  copy: boolean;
  asked: GameRun['asked'];
  /** Which checks; every one that can run when left out. */
  ids?: GameCheckId[];
  /** Only these tests, as the engine takes it. */
  tests?: string;
  /** Unreal: only these changed assets' Blueprints, by their files from the game's folder. */
  assets?: string[];
}

export interface GameChecksDeps {
  db: DatabaseSync;
  /** Where the logs go: a folder for each run. */
  logs: string;
  look: EngineLook;
  git: Git;
  /** The engine program I chose myself, when Nightport can't find it. */
  picked(engine: FoundGame['engine']): string | null;
  /** The project's own test filter. */
  testsOf(projectId: number): string;
  /**
   * What the owner said yes to for a project whose Roblox game may be checked, and the folder the project has now; null
   * while that is off. Left out: never. Whether it still is that game is asked here, each time.
   */
  roblox?(projectId: number): { record: RobloxRecord; dir: string } | null;
  /** Something about this project's checks changed. */
  changed(projectId: number): void;
  ended(run: GameRun): void;
  /** Tests: a script that stands in for every engine; it hears the check, the game's folder and the report's file. */
  fake?: { node: string; script: string } | null;
  log(event: string, data: Record<string, unknown>): void;
}

/** One folder at one moment: git is asked each thing once, however many questions there are about it. */
export interface Eyes {
  standing(): Promise<Standing | null>;
  /** The game's files changed since then; null when git can't say. The next two are the same. */
  changedSince(then: Standing | null): Promise<string[] | null>;
  changedSinceRun(runId: string): Promise<string[] | null>;
  writtenSince(at: number): Promise<string[] | null>;
  /** Why something shown of this folder then says nothing of the Roblox game there now; null when it does. */
  another(then: Standing | null): string | null;
}

/** How a Roblox game's folder stood, and which game that was. */
interface Stamped extends Standing {
  roblox?: GameStamp;
}

interface Job {
  run: GameRun;
  dir: string;
  tests: string;
  /** The tests were a chat's pick for this run, not all the project has. */
  some: boolean;
  assets: string[] | null;
  standing: Standing | null;
  /** The Roblox game it was asked for. */
  stamp: GameStamp | null;
  stopped: boolean;
  child: ChildProcess | null;
  done: Promise<GameRun>;
  finish(run: GameRun): void;
}

interface Row {
  id: string;
  project_id: number;
  chat_id: number | null;
  asked: GameRun['asked'];
  copy: number;
  started_at: number;
  ended_at: number | null;
  standing: string | null;
  checks: string;
}

const parse = <T>(json: string | null, none: T): T => {
  try {
    return json ? (JSON.parse(json) as T) : none;
  } catch {
    return none;
  }
};

const toRun = (r: Row): GameRun => ({
  id: r.id,
  projectId: r.project_id,
  chatId: r.chat_id,
  asked: r.asked,
  copy: r.copy === 1,
  startedAt: r.started_at,
  endedAt: r.ended_at,
  commit: parse<Standing | null>(r.standing, null)?.head ?? null,
  checks: parse<GameCheckResult[]>(r.checks, []),
});

/** Which of its files a change in counts for the checks of this game. */
const countsFor = (game: FoundGame) => (game.engine === 'roblox' ? isRobloxFile : isGameFile);

const ROBLOX_OFF = 'Roblox support is off for this project.';
const OTHER_GAME = 'That was of another game than the one this project has now.';

/** With which game it was. Without git nothing can be said of the files since, and still of the game. */
const stamped = (stand: Standing | null, roblox: GameStamp): Stamped => ({
  ...(stand ?? { head: null, dirty: {}, cut: true }),
  roblox,
});

const stampOf = (r: Row): GameStamp | null =>
  // No file can be called this: a quote in a name is written with a backslash.
  r.standing?.includes('"roblox":{') ? (parse<Stamped | null>(r.standing, null)?.roblox ?? null) : null;

/** What a check was about to look at isn't the game it was asked for. */
class NotThatGame extends Error {}

/** The end of a file, as text. */
export function tail(file: string, bytes: number): string {
  let fd: number | null = null;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    const from = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - from);
    readSync(fd, buf, 0, buf.length, from);
    return buf.toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/**
 * Ends a program and everything it started: an engine's build is a tree of them. `leaving`: Nightport closes, so it
 * waits for that. Windows would end the one who does it along with Nightport, and leave the rest of the tree running.
 */
export function endTree(child: ChildProcess, leaving = false): void {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    const taskkill = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    if (leaving) {
      spawnSync(taskkill, ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
        timeout: 5000,
      });
      return;
    }
    spawn(taskkill, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () =>
      child.kill(),
    );
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

export class GameChecks {
  private readonly line: Job[] = [];
  private closed = false;
  private readonly found = new Map<string, { at: number; game: FoundGame | null }>();
  private readonly engines = new Map<string, { at: number; tools: EngineTools | null }>();
  private readonly kits = new Map<string, { at: number; kit: RobloxKit }>();

  constructor(private readonly d: GameChecksDeps) {
    // Nightport closed, or stopped, in the middle of these.
    for (const row of this.rows('SELECT * FROM game_runs WHERE ended_at IS NULL')) {
      const run = toRun(row);
      for (const c of run.checks)
        if (c.state === 'waiting' || c.state === 'running')
          Object.assign(c, { state: 'stopped', summary: 'Nightport was closed meanwhile' });
      run.endedAt = run.startedAt;
      this.save(run);
    }
  }

  private rows(sql: string, ...args: (string | number)[]): Row[] {
    return this.d.db.prepare(sql).all(...args) as unknown as Row[];
  }

  private save(run: GameRun): void {
    // The database is closing with the app; what is unfinished is marked so at the next start.
    if (this.closed) return;
    this.d.db
      .prepare('UPDATE game_runs SET ended_at = ?, checks = ? WHERE id = ?')
      .run(run.endedAt, JSON.stringify(run.checks), run.id);
  }

  /** The game in a folder; looked for again after a while, so a project that becomes one is noticed. */
  game(dir: string): FoundGame | null {
    const kept = this.found.get(dir);
    if (kept && Date.now() - kept.at < FOUND_MS) return kept.game;
    const game = detectGame(dir);
    this.found.set(dir, { at: Date.now(), game });
    return game;
  }

  /** Forgets what it found: a program was chosen, or an engine installed. */
  lookAgain(): void {
    this.found.clear();
    this.engines.clear();
    this.kits.clear();
  }

  private async tools(game: FoundGame): Promise<EngineTools | null> {
    const key = `${game.engine} ${game.version ?? ''}`;
    const kept = this.engines.get(key);
    if (kept && Date.now() - kept.at < FOUND_MS) return kept.tools;
    const tools = this.d.fake
      ? { root: game.dir, editor: this.d.fake.script }
      : await findEngine(game, this.d.look, this.d.picked(game.engine));
    this.engines.set(key, { at: Date.now(), tools });
    return tools;
  }

  /** Whether a folder still has the Roblox game its project was turned on for. null, before any file, while it is off. */
  private roblox(projectId: number | null, dir: string): StillThatGame | null {
    const on = projectId === null ? null : (this.d.roblox?.(projectId) ?? null);
    if (!on) return null;
    const at = (d: string) => this.game(d)?.dir ?? d;
    return stillThatGame(on.record, at(on.dir), at(dir));
  }

  /** The stamp of the game a run was asked for; throws when that isn't what is there, or it was turned off. */
  private stillFor(job: Job): GameStamp {
    const now = this.roblox(job.run.projectId, job.dir);
    if (!now) throw new NotThatGame(ROBLOX_OFF);
    if (now.why !== null) throw new NotThatGame(now.why);
    if (!sameGame(now.stamp, job.stamp)) throw new NotThatGame(OTHER_GAME);
    return now.stamp;
  }

  /** What a Roblox game is checked with. Only for one that roblox() let through. */
  private async kit(game: FoundGame, dir: string, projectId: number): Promise<RobloxKit> {
    const kept = this.kits.get(dir);
    if (kept && Date.now() - kept.at < FOUND_MS) return kept.kit;
    const own = this.d.roblox?.(projectId)?.dir ?? dir;
    const kit = await lookForKit(game, this.d.look, [own, dir, game.dir]);
    this.kits.set(dir, { at: Date.now(), kit });
    return kit;
  }

  /**
   * The checks a game has, and whether what runs them is on this computer. `refused`: a Roblox game that isn't what its
   * owner said yes to. For that one no tool was looked for, so none is called missing.
   */
  private async has(
    game: FoundGame,
    dir: string,
    filter: string,
    projectId: number | null,
  ): Promise<{ installed: boolean; checks: GameInfo['checks']; refused?: string }> {
    if (game.engine === 'roblox') {
      const now = this.roblox(projectId, dir);
      if (projectId === null || !now) return { installed: false, checks: [] };
      if (now.why !== null) return { installed: true, checks: robloxChecks(game, now.why), refused: now.why };
      const kit = await this.kit(game, dir, projectId);
      return { installed: Boolean(kit.tools.rojo.file), checks: robloxChecks(game, kit) };
    }
    const tools = await this.tools(game);
    return { installed: tools !== null, checks: checksFor(game, tools, filter) };
  }

  /**
   * `filter`: the tests I named for this project, which then can run whether Nightport found any or not. `projectId`:
   * a Roblox game has checks only with its project's yes.
   */
  async info(dir: string, filter = '', projectId: number | null = null): Promise<GameInfo | null> {
    const game = this.game(dir);
    if (!game) return null;
    const { installed, checks } = await this.has(game, dir, filter, projectId);
    return {
      engine: game.engine,
      name: game.name,
      folder: path.relative(dir, game.dir).replaceAll('\\', '/'),
      version: game.version,
      installed,
      vr: game.vr,
      android: game.android,
      checks,
    };
  }

  /** Puts a run in line. Throws in plain words when there is nothing to run. */
  async start(i: StartInput): Promise<GameRun> {
    const game = this.game(i.dir);
    if (!game) throw new UserError("There's no Unreal, Unity or Godot game in this folder.");
    const tests = i.tests ?? this.d.testsOf(i.projectId);
    const { checks: all, refused } = await this.has(game, i.dir, tests, i.projectId);
    if (refused) throw new UserError(refused);
    const stamp = game.engine === 'roblox' ? (this.roblox(i.projectId, i.dir)?.stamp ?? null) : null;
    const picked = i.ids?.length
      ? all.filter((c) => i.ids!.includes(c.id))
      : all.filter((c) => !c.blocked && c.id !== 'package');
    if (!picked.length) throw new UserError(all[0]?.blocked ?? 'This game has no check Nightport can run.');
    if (this.closed) throw new UserError('Nightport is closing.');
    const inLine = this.line.find((j) => j.dir === i.dir);
    if (inLine) throw new UserError("This game's checks are running already. Wait for them, or stop them first.");
    const run: GameRun = {
      id: randomUUID(),
      projectId: i.projectId,
      chatId: i.chatId,
      asked: i.asked,
      copy: i.copy,
      startedAt: Date.now(),
      endedAt: null,
      commit: null,
      checks: picked.map((c) => ({
        id: c.id,
        title: c.title,
        state: c.blocked ? 'blocked' : 'waiting',
        startedAt: null,
        ms: null,
        summary: c.blocked ?? '',
        problems: [],
        more: 0,
      })),
    };
    let finish: (run: GameRun) => void = () => undefined;
    const done = new Promise<GameRun>((resolve) => (finish = resolve));
    const job: Job = {
      run,
      dir: i.dir,
      tests,
      some: i.tests !== undefined && i.tests !== this.d.testsOf(i.projectId),
      assets: i.assets ?? null,
      standing: null,
      stamp,
      stopped: false,
      child: null,
      done,
      finish,
    };
    this.d.db
      .prepare(
        'INSERT INTO game_runs (id, project_id, chat_id, asked, copy, started_at, checks) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(run.id, run.projectId, run.chatId, run.asked, run.copy ? 1 : 0, run.startedAt, JSON.stringify(run.checks));
    this.line.push(job);
    this.d.changed(run.projectId);
    if (this.line.length === 1) void this.go();
    return structuredClone(run);
  }

  private async go(): Promise<void> {
    for (let job = this.line[0]; job; job = this.line[0]) {
      try {
        await this.runJob(job);
      } catch (e) {
        this.d.log('game_run_failed', { error: e instanceof Error ? e.message : String(e) });
        for (const c of job.run.checks)
          if (c.state === 'waiting' || c.state === 'running')
            Object.assign(c, { state: 'failed', summary: "Nightport couldn't run it" });
      }
      job.run.endedAt = Date.now();
      this.line.shift();
      if (!this.closed) {
        this.save(job.run);
        this.prune(job.run.projectId);
        this.d.changed(job.run.projectId);
        // The next one's page says what it waits for.
        for (const other of this.line)
          if (other.run.projectId !== job.run.projectId) this.d.changed(other.run.projectId);
        this.d.ended(structuredClone(job.run));
      }
      job.finish(structuredClone(job.run));
    }
  }

  private async runJob(job: Job): Promise<void> {
    const { run } = job;
    const game = this.game(job.dir);
    const roblox = game?.engine === 'roblox';
    const tools = game && !roblox ? await this.tools(game) : null;
    if (!game || (!tools && !roblox)) {
      for (const c of run.checks)
        if (c.state === 'waiting') Object.assign(c, { state: 'blocked', summary: 'The game or its engine is gone' });
      return;
    }
    // What it found a moment ago may have changed with the files.
    if (roblox) this.kits.delete(job.dir);
    // The marker before the files: what changes in between makes the answer old, never newer than it is.
    const stamp = roblox ? this.roblox(run.projectId, job.dir)?.stamp : null;
    const stand = await standing(this.d.git, game.dir, countsFor(game));
    job.standing = stamp && sameGame(stamp, job.stamp) ? stamped(stand, stamp) : stand;
    run.commit = job.standing?.head ?? null;
    this.d.db
      .prepare('UPDATE game_runs SET standing = ? WHERE id = ?')
      .run(job.standing ? JSON.stringify(job.standing) : null, run.id);
    let broken: string | null = null;
    for (const c of run.checks) {
      if (c.state !== 'waiting') continue;
      if (job.stopped || this.closed) {
        Object.assign(c, { state: 'stopped', summary: 'Stopped' });
        continue;
      }
      if (broken && c.id !== 'sizes') {
        Object.assign(c, { state: 'blocked', summary: broken });
        continue;
      }
      const from = Date.now();
      Object.assign(c, { state: 'running', startedAt: from });
      this.save(run);
      this.d.changed(run.projectId);
      const said = tools ? await this.check(job, game, tools, c.id) : await this.robloxCheck(job, game, c.id);
      if (c.id === 'blueprints' && job.assets && said.state === 'passed') said.summary += ', of the changed ones';
      const tests = c.id === 'tests' || c.id === 'playtests';
      const partly = job.some && said.state === 'passed' && tests;
      const filter = job.tests.trim();
      const ran: RanTests = {
        filter,
        passed: said.tests?.passed.length ?? 0,
        left: said.tests?.left ?? 0,
        unmatched: said.tests ? unmatched(filter, said.tests.passed, game.engine) : [],
      };
      if (partly) said.summary += `, of ${job.tests} only`;
      const problems: GameProblem[] = said.problems.slice(0, MAX_PROBLEMS);
      Object.assign(c, {
        state: said.state,
        summary: said.summary,
        ...(partly ? { partly } : {}),
        ...(tests && (said.state === 'passed' || said.state === 'failed') ? { ran } : {}),
        problems,
        more: said.problems.length - problems.length,
        ms: Date.now() - from,
      });
      // Roblox's scripts are read whether its place can be put together or not.
      if (c.id === 'compile' && said.state !== 'passed' && !roblox)
        broken =
          said.state === 'failed' ? "Not run: the game doesn't compile" : 'Not run: the game has to compile first';
      this.save(run);
      this.d.changed(run.projectId);
    }
  }

  private async check(
    job: Job,
    game: FoundGame,
    tools: EngineTools,
    id: GameCheckId,
  ): Promise<Omit<Reading, 'state'> & { state: Reading['state'] | 'stopped' }> {
    // Nightport reads these files itself: no engine runs, and one that is open is no hindrance.
    if (id === 'sizes' && game.engine !== 'unreal') {
      const sizes = await lookAtFiles(game.dir, () => job.stopped || this.closed);
      return job.stopped || this.closed
        ? { state: 'stopped', summary: 'Stopped', problems: [] }
        : readSizes(sizes, game);
    }
    const busy = busyNow(game);
    if (busy) return { state: 'blocked', summary: busy, problems: [] };
    const out = path.join(this.d.logs, job.run.id);
    mkdirSync(out, { recursive: true });
    let cmd: Command;
    let list: string | null = null;
    try {
      if (game.engine === 'unreal' && id === 'blueprints') {
        const assets = blueprintList(game, job.assets);
        if (assets && !assets.length)
          return {
            state: 'passed',
            summary: job.assets ? 'No changed Blueprint is left to compile' : 'This game has no assets of its own yet',
            problems: [],
          };
        if (assets) {
          // The engine reads this file only from inside the game's folder. Saved is its own scratch folder. When
          // that is a link to somewhere else nothing is written: the engine then picks the assets itself.
          const saved = path.join(game.dir, 'Saved');
          mkdirSync(saved, { recursive: true });
          if (path.dirname(realpathSync(saved)) === realpathSync(game.dir)) {
            const file = path.join(saved, `NightportBlueprints-${randomUUID().slice(0, 8)}.txt`);
            writeFileSync(file, `${assets.join('\n')}\n`, { flag: 'wx' });
            list = file;
          }
        }
      }
      cmd = commandFor(game, tools, id, {
        out,
        tests: job.tests,
        assets: list ? `Saved/${path.basename(list)}` : null,
      });
      if (game.engine === 'unreal' && id === 'package') cmd.env = androidEnv(tools.root, this.d.look);
    } catch (e) {
      return { state: 'blocked', summary: e instanceof Error ? e.message : String(e), problems: [] };
    }
    const logFile = path.join(out, `${id}.log`);
    // A report from before would be taken for this one's.
    if (cmd.report) rmSync(cmd.report, { force: true });
    if (this.d.fake)
      cmd = {
        ...cmd,
        file: this.d.fake.node,
        args: [
          this.d.fake.script,
          ...[id, game.dir, cmd.report ?? '', job.tests],
          // What the engine itself would hear. A line written for cmd.exe is no list of arguments.
          ...(cmd.verbatim ? [] : cmd.args),
        ],
        verbatim: false,
      };
    if (cmd.write) writeFileSync(cmd.write.file, cmd.write.text);
    rmSync(logFile, { force: true });
    const first = cmd.first && !this.d.fake ? await this.program(job, { ...cmd, args: cmd.first }, logFile) : null;
    const goesOn = !first || (!first.error && !first.late && !job.stopped);
    const ended = goesOn ? await this.program(job, cmd, logFile) : first;
    // The second one's good end doesn't make up for the first one's bad one.
    if (goesOn && first && first.code !== 0) ended.code = first.code ?? 1;
    if (list) rmSync(list, { force: true });
    if (job.stopped || this.closed) return { state: 'stopped', summary: 'Stopped', problems: [] };
    if (ended.error) return { state: 'failed', summary: `The engine didn't start: ${ended.error}`, problems: [] };
    if (ended.late)
      return {
        state: 'failed',
        summary: `It took longer than ${cmd.minutes} minutes, so Nightport ended it`,
        problems: [],
      };
    let report: string | null = null;
    if (cmd.report)
      try {
        report = readFileSync(cmd.report, 'utf8');
      } catch {
        // read.ts says that nothing was written.
      }
    if (id === 'sizes') return readSizes(parseSizes(report), game);
    return readCheck({
      engine: game.engine,
      check: id,
      dir: game.dir,
      code: ended.code,
      log: tail(logFile, READ_BYTES),
      report,
    });
  }

  /**
   * One check of a Roblox game, which has tools and no engine. Before each program it starts, and before its answer
   * counts, it is asked anew whether this may be checked and is still the game it was asked for.
   */
  private async robloxCheck(
    job: Job,
    game: FoundGame,
    id: GameCheckId,
  ): Promise<Omit<Reading, 'state'> & { state: Reading['state'] | 'stopped' }> {
    try {
      this.stillFor(job);
      const said = await this.robloxSays(job, game, id);
      if (said.state === 'passed' || said.state === 'failed') this.stillFor(job);
      return said;
    } catch (e) {
      if (e instanceof NotThatGame) return { state: 'blocked', summary: e.message, problems: [] };
      throw e;
    }
  }

  private async robloxSays(
    job: Job,
    game: FoundGame,
    id: GameCheckId,
  ): Promise<Omit<Reading, 'state'> & { state: Reading['state'] | 'stopped' }> {
    const kit = await this.kit(game, job.dir, job.run.projectId);
    const out = path.join(this.d.logs, job.run.id);
    mkdirSync(out, { recursive: true });
    const logFile = path.join(out, `${id}.log`);
    const stopped = () => job.stopped || this.closed;
    const run = async (step: RobloxStep): Promise<StepEnded> => {
      this.stillFor(job);
      const files = [path.join(out, `${id}.out`), path.join(out, `${id}.err`)] as const;
      const { fake } = this.d;
      const { code, late, error } = await this.program(
        job,
        {
          file: fake ? fake.node : step.file,
          args: fake ? [fake.script, id, game.dir, '', step.tool, ...step.args] : step.args,
          cwd: step.cwd,
          minutes: step.minutes,
        },
        ...files,
      );
      // Each output whole: two at once in one file can cut a line in the middle.
      const text = files.map((f) => tail(f, READ_BYTES)).join('\n');
      for (const f of files) rmSync(f, { force: true });
      appendFileSync(
        logFile,
        `> ${step.tool} ${step.args.join(' ')}\n${text.trim()}\n[ended with ${code ?? 'none'}]\n`,
      );
      return { code, late, error, text };
    };
    try {
      const said = await runRobloxCheck(id, { game, kit, out, stopped, run });
      if (!said || stopped()) return { state: 'stopped', summary: 'Stopped', problems: [] };
      const lines = said.problems.map((p) =>
        `${p.file ?? ''}${p.line ? `:${p.line}` : ''} ${p.kind}: ${p.text}`.trim(),
      );
      appendFileSync(logFile, `${said.summary}\n${lines.join('\n')}\n`);
      return said;
    } catch (e) {
      if (e instanceof NotThatGame) throw e;
      const why = e instanceof Error ? e.message : String(e);
      this.d.log('roblox_check_failed', { check: id, error: why });
      return { state: 'failed', summary: `Nightport couldn't run it: ${why}`, problems: [] };
    }
  }

  /** `errors`: where its second output goes, when not to the same file. */
  private program(
    job: Job,
    cmd: Command,
    logFile: string,
    errors?: string,
  ): Promise<{ code: number | null; late: boolean; error: string | null }> {
    return new Promise((resolve) => {
      const file = createWriteStream(logFile, { flags: 'a' });
      const second = errors ? createWriteStream(errors, { flags: 'a' }) : null;
      let late = false;
      let over = false;
      const end = (code: number | null, error: string | null) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        job.child = null;
        const done = () => resolve({ code, late, error: error ?? lost });
        const first = () => (file.destroyed ? done() : file.end(done));
        if (second && !second.destroyed) second.end(first);
        else first();
      };
      // Without its log nothing can be read from it: it is ended, and the next one waits until it is gone.
      let lost: string | null = null;
      const full = () => {
        if (over) return;
        lost = "Nightport couldn't write its log. Is the disk full?";
        endTree(child);
      };
      file.on('error', full);
      second?.on('error', full);
      const env = { ...terminalEnv(), ...cmd.env };
      const child = spawn(cmd.file, cmd.args, {
        cwd: cmd.cwd,
        env,
        windowsHide: true,
        windowsVerbatimArguments: cmd.verbatim === true,
        // Its own group, so all of it can be ended.
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      job.child = child;
      const timer = setTimeout(() => {
        late = true;
        endTree(child);
      }, cmd.minutes * 60_000);
      child.stdout.pipe(file, { end: false });
      child.stderr.pipe(second ?? file, { end: false });
      child.on('error', (e) => end(null, e.message));
      child.on('close', (code) => end(code, null));
      // A build tool's helper can outlive it and hold its output open.
      child.on('exit', (code) => setTimeout(() => end(code, null), 5000).unref());
      if (child.pid)
        try {
          os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
        } catch {
          // It has ended already, or the system won't.
        }
    });
  }

  stop(runId: string): void {
    const job = this.line.find((j) => j.run.id === runId);
    if (!job) return;
    job.stopped = true;
    if (job.child) endTree(job.child);
    if (job !== this.line[0]) {
      // It never began: it leaves the line at once.
      this.line.splice(this.line.indexOf(job), 1);
      for (const c of job.run.checks)
        if (c.state === 'waiting') Object.assign(c, { state: 'stopped', summary: 'Stopped' });
      job.run.endedAt = Date.now();
      this.save(job.run);
      this.d.ended(structuredClone(job.run));
      job.finish(structuredClone(job.run));
    }
    this.d.changed(job.run.projectId);
  }

  /** The project whose checks run now, wherever they do: only one's run at a time. */
  running(): number | null {
    return this.line[0]?.run.projectId ?? null;
  }

  /** Yield to active and queued game checks without polling the database. */
  async whenIdle(): Promise<void> {
    while (this.line.length && !this.closed) await this.line[0]!.done;
  }

  /** The run going on in this folder, or waiting for its turn. */
  runningIn(dir: string): GameRun | null {
    const job = this.line.find((j) => j.dir === dir);
    return job ? structuredClone(job.run) : null;
  }

  /** The run before this folder's in the line, or null. */
  ahead(dir: string): GameRun | null {
    const at = this.line.findIndex((j) => j.dir === dir);
    return at > 0 ? structuredClone(this.line[0]!.run) : null;
  }

  /** The run once it ended, or null when it takes longer than that. */
  async wait(runId: string, ms: number): Promise<GameRun | null> {
    const job = this.line.find((j) => j.run.id === runId);
    if (!job) return this.run(runId);
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)));
    try {
      return await Promise.race([job.done, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  run(id: string): GameRun | null {
    const row = this.rows('SELECT * FROM game_runs WHERE id = ?', id)[0];
    return row ? toRun(row) : null;
  }

  private lastRows(projectId: number, limit: number): Row[] {
    return this.rows(
      'SELECT * FROM game_runs WHERE project_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?',
      projectId,
      limit,
    );
  }

  /** Every run there was, also of a game that was in this project before. */
  runs(projectId: number, limit = 20): GameRun[] {
    return this.lastRows(projectId, limit).map(toRun);
  }

  /**
   * Only the runs that say something of the game that is there now. A Roblox project may get another folder or another
   * marker, and then nothing from before counts for it, nor what a game of another engine left.
   */
  runsNow(projectId: number, limit: number, dir?: string): GameRun[] {
    const at = dir ?? this.d.roblox?.(projectId)?.dir;
    const roblox = at !== undefined && this.game(at)?.engine === 'roblox';
    const now = roblox ? this.roblox(projectId, at) : null;
    return this.lastRows(projectId, limit)
      .filter((r) => (roblox ? sameGame(stampOf(r), now?.stamp) : stampOf(r) === null))
      .map(toRun);
  }

  /** What each check said last on one folder, `dir`: the project's own, or a chat's copy. */
  latest(projectId: number, copyOf: number | null, dir?: string): CheckAnswers[] {
    const all = new Map<GameCheckId, CheckAnswers>();
    /** Filters whose tests all ran and passed, in runs newer than the one at hand. */
    const passed = new Map<GameCheckId, Set<string>>();
    for (const run of this.runsNow(projectId, KEEP, dir)) {
      if (copyOf === null ? run.copy : !run.copy || run.chatId !== copyOf) continue;
      for (const result of run.checks) {
        const { id, state, ran, partly } = result;
        if (state !== 'passed' && state !== 'failed') continue;
        const answer = { result, runId: run.id };
        let of = all.get(id);
        if (!of) all.set(id, (of = { ...answer, byFilter: [], full: null, failed: null }));
        if (ran && !of.byFilter.some((a) => a.result.ran?.filter === ran.filter)) of.byFilter.push(answer);
        // What came before the newest full pass is settled by it.
        if (of.full) continue;
        const since = passed.get(id) ?? new Set<string>();
        passed.set(id, since);
        if (state === 'failed') {
          if (!ran || !since.has(ran.filter)) of.failed ??= answer;
        } else if (!partly) of.full = answer;
        else if (ran?.passed && !ran.left && !ran.unmatched.length) since.add(ran.filter);
      }
    }
    return [...all.values()];
  }

  /** The game's files changed since a run began; null when that can't be said. */
  async changedSince(runId: string, dir: string): Promise<string[] | null> {
    const game = this.game(dir);
    const row = this.rows('SELECT * FROM game_runs WHERE id = ?', runId)[0];
    if (!game || !row) return null;
    const then = parse<Stamped | null>(row.standing, null);
    const files = await changedSince(this.d.git, game.dir, then, countsFor(game));
    return this.withMarker(files, then, game.engine === 'roblox' ? this.roblox(row.project_id, dir) : null);
  }

  /**
   * The marker is part of what was checked. Git often doesn't know it, and WeldBox writes the same one again and again,
   * so it is what it says that counts.
   */
  private withMarker(files: string[] | null, then: Stamped | null, now: StillThatGame | null): string[] | null {
    if (!now || !then?.roblox) return files;
    if (sameGame(now.stamp, then.roblox) && now.stamp?.marker === then.roblox.marker) return files;
    return [...new Set([MARKER_FILE, ...(files ?? [])])];
  }

  /** Where the game is, from a folder it is in; '' when it is that folder itself. */
  folderIn(dir: string): string {
    const game = this.game(dir);
    return game ? path.relative(dir, game.dir).replaceAll('\\', '/') : '';
  }

  eyes(dir: string, projectId: number | null = null): Eyes {
    const at = this.game(dir);
    const game = at?.dir ?? null;
    const counts = at ? countsFor(at) : isGameFile;
    const said = new Map<string, ReturnType<Git>>();
    const git: Git = (cwd, args) => {
      const key = JSON.stringify([cwd, args]);
      if (!said.has(key)) said.set(key, this.d.git(cwd, args));
      return said.get(key)!;
    };
    // Asked at each question: a marker can be swapped between two of them.
    const roblox = () => (at?.engine === 'roblox' ? this.roblox(projectId, dir) : null);
    const since = async (then: Standing | null) =>
      game ? this.withMarker(await changedSince(git, game, then, counts), then, roblox()) : null;
    return {
      standing: async () => {
        const stamp = roblox()?.stamp;
        const stand = game ? await standing(git, game, counts) : null;
        return stamp ? stamped(stand, stamp) : stand;
      },
      another: (then: Stamped | null) => {
        const now = roblox();
        if (at?.engine === 'roblox' && !now) return then?.roblox ? ROBLOX_OFF : null;
        if (now?.why) return now.why;
        return sameGame(then?.roblox, now?.stamp) || (!then?.roblox && !now) ? null : OTHER_GAME;
      },
      changedSince: since,
      changedSinceRun: async (runId) => {
        const row = this.rows('SELECT * FROM game_runs WHERE id = ?', runId)[0];
        return row ? since(parse<Standing | null>(row.standing, null)) : null;
      },
      writtenSince: async (at) => (game ? writtenSince(git, game, at) : null),
    };
  }

  /** The game's files that aren't committed; null without git. */
  async changedNow(dir: string): Promise<string[] | null> {
    const game = this.game(dir);
    const now = game && (await standing(this.d.git, game.dir, countsFor(game)));
    return now ? Object.keys(now.dirty) : null;
  }

  /** What the engine wrote in one check: its end. */
  logOf(runId: string, id: GameCheckId, bytes = 200_000): { file: string; text: string } | null {
    const run = this.run(runId);
    if (!run?.checks.some((c) => c.id === id)) return null;
    const file = path.join(this.d.logs, run.id, `${id}.log`);
    const text = tail(file, bytes);
    return text ? { file, text } : null;
  }

  private prune(projectId: number): void {
    const old = this.rows(
      'SELECT * FROM game_runs WHERE project_id = ? AND ended_at IS NOT NULL ORDER BY started_at DESC, rowid DESC LIMIT -1 OFFSET ?',
      projectId,
      KEEP,
    );
    for (const r of old) {
      this.d.db.prepare('DELETE FROM game_runs WHERE id = ?').run(r.id);
      try {
        rmSync(path.join(this.d.logs, r.id), { recursive: true, force: true });
      } catch {
        // Open somewhere; it goes with nothing pointing at it.
      }
    }
  }

  /** On the way out of the app. */
  dispose(): void {
    this.closed = true;
    for (const job of this.line) {
      job.stopped = true;
      if (job.child) endTree(job.child, true);
    }
  }
}
