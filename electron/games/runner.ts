// Runs a game's checks: one run at a time on the whole computer (an engine takes all of it), each check in turn with
// the engine's own programs, below everything else's priority. What an engine wrote stays in a file for each
// check, what was found in the database. No Electron imports.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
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
import type { GameCheckId, GameCheckResult, GameInfo, GameProblem, GameRun } from '../shared/game';
import { UserError } from '../store/repo';
import { terminalEnv } from '../terminal/terminals';
import { detectGame, type FoundGame } from './detect';
import { type EngineLook, type EngineTools, findEngine } from './engines';
import { androidEnv } from './android';
import { blueprintList, busyNow, checksFor, commandFor, type Command } from './plan';
import { readCheck, type Reading } from './read';
import { lookAtFiles, parseSizes, readSizes } from './sizes';
import { changedSince, type Git, type Standing, standing, writtenSince } from './state';

/** Problems kept for each check; the rest are in its log. */
export const MAX_PROBLEMS = 60;
/** Runs kept for each project, with what the engine wrote. */
const KEEP = 40;
/** What is read of a log at most: its end, where engines sum up. */
const READ_BYTES = 24 * 1024 * 1024;
const FOUND_MS = 15_000;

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
}

interface Job {
  run: GameRun;
  dir: string;
  tests: string;
  /** The tests were a chat's pick for this run, not all the project has. */
  some: boolean;
  assets: string[] | null;
  standing: Standing | null;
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

  /** `filter`: the tests I named for this project, which then can run whether Nightport found any or not. */
  async info(dir: string, filter = ''): Promise<GameInfo | null> {
    const game = this.game(dir);
    if (!game) return null;
    const tools = await this.tools(game);
    return {
      engine: game.engine,
      name: game.name,
      folder: path.relative(dir, game.dir).replaceAll('\\', '/'),
      version: game.version,
      installed: tools !== null,
      vr: game.vr,
      android: game.android,
      checks: checksFor(game, tools, filter),
    };
  }

  /** Puts a run in line. Throws in plain words when there is nothing to run. */
  async start(i: StartInput): Promise<GameRun> {
    const game = this.game(i.dir);
    if (!game) throw new UserError("There's no Unreal, Unity or Godot game in this folder.");
    const tests = i.tests ?? this.d.testsOf(i.projectId);
    const all = checksFor(game, await this.tools(game), tests);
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
    const tools = game && (await this.tools(game));
    if (!game || !tools) {
      for (const c of run.checks)
        if (c.state === 'waiting') Object.assign(c, { state: 'blocked', summary: 'The game or its engine is gone' });
      return;
    }
    job.standing = await standing(this.d.git, game.dir);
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
      const said = await this.check(job, game, tools, c.id);
      if (c.id === 'blueprints' && job.assets && said.state === 'passed') said.summary += ', of the changed ones';
      const partly = job.some && said.state === 'passed' && (c.id === 'tests' || c.id === 'playtests');
      if (partly) said.summary += `, of ${job.tests} only`;
      const problems: GameProblem[] = said.problems.slice(0, MAX_PROBLEMS);
      Object.assign(c, {
        state: said.state,
        summary: said.summary,
        ...(partly ? { partly } : {}),
        problems,
        more: said.problems.length - problems.length,
        ms: Date.now() - from,
      });
      if (c.id === 'compile' && said.state !== 'passed')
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
        args: [this.d.fake.script, id, game.dir, cmd.report ?? ''],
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

  private program(
    job: Job,
    cmd: Command,
    logFile: string,
  ): Promise<{ code: number | null; late: boolean; error: string | null }> {
    return new Promise((resolve) => {
      const file = createWriteStream(logFile, { flags: 'a' });
      let late = false;
      let over = false;
      const end = (code: number | null, error: string | null) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        job.child = null;
        const done = () => resolve({ code, late, error: error ?? lost });
        if (file.destroyed) done();
        else file.end(done);
      };
      // Without its log nothing can be read from it: it is ended, and the next one waits until it is gone.
      let lost: string | null = null;
      file.on('error', () => {
        if (over) return;
        lost = "Nightport couldn't write its log. Is the disk full?";
        endTree(child);
      });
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
      child.stderr.pipe(file, { end: false });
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

  runs(projectId: number, limit = 20): GameRun[] {
    return this.rows(
      'SELECT * FROM game_runs WHERE project_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?',
      projectId,
      limit,
    ).map(toRun);
  }

  /** The newest answer of each check on one folder: the project's own, or a chat's copy. */
  latest(projectId: number, copyOf: number | null): { result: GameCheckResult; runId: string }[] {
    const newest = new Map<GameCheckId, { result: GameCheckResult; runId: string }>();
    for (const run of this.runs(projectId, KEEP)) {
      if (copyOf === null ? run.copy : !run.copy || run.chatId !== copyOf) continue;
      for (const result of run.checks)
        if ((result.state === 'passed' || result.state === 'failed') && !newest.has(result.id))
          newest.set(result.id, { result, runId: run.id });
    }
    return [...newest.values()];
  }

  /** The game's files changed since a run began; null when that can't be said. */
  async changedSince(runId: string, dir: string): Promise<string[] | null> {
    const game = this.game(dir);
    const row = this.rows('SELECT * FROM game_runs WHERE id = ?', runId)[0];
    return game && row ? changedSince(this.d.git, game.dir, parse<Standing | null>(row.standing, null)) : null;
  }

  /** Where the game is, from a folder it is in; '' when it is that folder itself. */
  folderIn(dir: string): string {
    const game = this.game(dir);
    return game ? path.relative(dir, game.dir).replaceAll('\\', '/') : '';
  }

  eyes(dir: string): Eyes {
    const game = this.game(dir)?.dir ?? null;
    const said = new Map<string, ReturnType<Git>>();
    const git: Git = (cwd, args) => {
      const key = JSON.stringify([cwd, args]);
      if (!said.has(key)) said.set(key, this.d.git(cwd, args));
      return said.get(key)!;
    };
    const since = async (then: Standing | null) => (game ? changedSince(git, game, then) : null);
    return {
      standing: async () => (game ? standing(git, game) : null),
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
    const now = game && (await standing(this.d.git, game.dir));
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
