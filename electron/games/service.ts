// A project's game checks, put together: the runner, the loop after a turn, what its work has to show, the tools of
// its chats, and what the project's Checks page asks for. No Electron imports: what needs a window is handed in.
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Chat, Team } from '../shared/types';
import { ENGINE_NAMES, type GameEngine, type GameInfo, type GameRun, type GameStatus } from '../shared/game';
import { gitLook } from '../git-look';
import { robloxCan, robloxOn } from '../roblox/capabilities';
import { findOnPath } from '../providers/find';
import { UserError } from '../store/repo';
import { GameLoop } from './loop';
import { type ProofDeps, GameProofs } from './proof';
import type { ProofArgs } from './proof-tool';
import { TEST_FILTER } from './plan';
import { realLook } from './engines';
import { GameChecks } from './runner';
import { filesFor } from './sizes';
import { type GameRunArgs, type GameStateArgs, logText, runText, stateText } from './tools';

/** Per project: its checks run after each change, and which tests. */
const PROJECT_KEY = 'gameChecks';
/** Per engine: the program I chose. */
const ENGINE_KEY = 'gameEngines';
/** How long a chat's tool waits before the result goes to it as a message instead. */
const WAIT_MS = 9 * 60_000;

interface ProjectChoice {
  auto?: boolean;
  tests?: string;
}

export interface GamesDeps {
  db: DatabaseSync;
  userData: string;
  store: {
    getSetting<T>(key: string, fallback: T): T;
    setSetting(key: string, value: unknown): void;
    getChat(id: number): Chat;
    getProject(id: number): { path: string; name: string };
  };
  cwd(chat: Chat): string;
  /** Chats at work now. */
  working(): number[];
  /** One that no check is run after: the assistant's, or in a huddle. */
  leaveAlone(chatId: number): boolean;
  send(chatId: number, text: string): void;
  note(chatId: number, text: string): void;
  tell(chatId: number, text: string): void;
  changed(projectId: number): void;
  /** A team's builder that waits for a run (Teams in electron/chat/teams.ts): its task stays its own until it has the result. */
  team?: {
    /** False when the chat has no task: it hears of the run as any chat does. `tool`: its tool call still waits. */
    began(chatId: number, runId: string, tool: boolean): boolean;
    left(chatId: number, runId: string): boolean;
    ended(runId: string, text: string): { told: number[]; plain: number[] };
    /** The team a chat is on, if any, and all that are going. */
    of?(chatId: number): Team | null;
    all?(): Team[];
  };
  /** A chat nothing may start a turn in: I paused it or stopped it. */
  rests?(chatId: number): boolean;
  /** What a task or a chat's work has to show (proof.ts): the parts only the app knows. */
  proof: Pick<ProofDeps, 'chat' | 'file' | 'picture' | 'teamOf' | 'task' | 'building' | 'giveBack' | 'stuck'>;
  fake: { node: string; script: string } | null;
  waitMs?: number;
  log(event: string, data: Record<string, unknown>): void;
}

export class GameService {
  readonly checks: GameChecks;
  readonly proofs: GameProofs;
  private readonly loop: GameLoop;
  /** The last run that sent a task back, and what the chat that waits for its result hears of that. */
  private back: { runId: string; lines: string[] } | null = null;

  constructor(private readonly d: GamesDeps) {
    // A result can come long after it was asked for. In a chat I stopped or paused meanwhile it starts nothing.
    let late = false;
    const send = (chatId: number, text: string) => {
      if (!d.rests?.(chatId)) return d.send(chatId, text);
      d.log('game_result_held', { to: chatId });
      d.note(
        chatId,
        "The result of its game checks came while this chat was stopped or paused, so it wasn't sent. It is on the project's Checks page.",
      );
    };
    this.checks = new GameChecks({
      db: d.db,
      logs: path.join(d.userData, 'game-checks'),
      look: realLook((exe) => findOnPath(process.platform === 'win32' ? `${exe}.exe` : exe)),
      git: (cwd, args) => gitLook(args, { cwd, timeout: 60_000, maxBuffer: 64 * 1024 * 1024 }),
      picked: (engine) => d.store.getSetting<Partial<Record<GameEngine, string>>>(ENGINE_KEY, {})[engine] ?? null,
      testsOf: (id) => this.choice(id).tests ?? '',
      roblox: (projectId) => {
        const record = this.checkable('roblox', projectId) ? robloxOn(d.store, projectId) : null;
        return record && { record, dir: d.store.getProject(projectId).path };
      },
      changed: d.changed,
      ended: (run) => {
        late = true;
        const { told, lines } = this.proofs.ended(run, runText(run));
        late = false;
        this.back = { runId: run.id, lines };
        const words = ['From Nightport: the game checks you waited for have ended.', this.said(run, lines)].join(
          '\n\n',
        );
        const builders = d.team?.ended(run.id, words);
        for (const chatId of builders?.plain ?? []) send(chatId, words);
        this.loop.ended(run, new Set([...told, ...(builders?.told ?? []), ...(builders?.plain ?? [])]), lines);
      },
      fake: d.fake,
      log: d.log,
    });
    this.proofs = new GameProofs({
      ...d.proof,
      db: d.db,
      keep: path.join(d.userData, 'game-proofs'),
      where: (chatId) => this.where(d.store.getChat(chatId)),
      projectDir: (projectId) => d.store.getProject(projectId).path,
      info: (dir, projectId) => this.checks.info(dir, this.choice(projectId).tests, projectId),
      folderIn: (dir) => this.checks.folderIn(dir),
      latest: (projectId, copyOf) =>
        this.checks.latest(
          projectId,
          copyOf,
          copyOf === null ? d.store.getProject(projectId).path : this.where(d.store.getChat(copyOf)).dir,
        ),
      eyes: (dir, projectId) => this.checks.eyes(dir, projectId),
      // What I or another chat says of a proof goes on as before.
      send: (chatId, text) => (late ? send(chatId, text) : d.send(chatId, text)),
      tell: d.tell,
      changed: d.changed,
      log: d.log,
    });
    this.loop = new GameLoop({
      games: this.checks,
      on: (chatId) => {
        const chat = d.store.getChat(chatId);
        return (
          this.choice(chat.projectId).auto === true &&
          chat.permissionMode !== 'plan' &&
          !chat.pausedAt &&
          !d.leaveAlone(chatId)
        );
      },
      where: (chatId) => this.where(d.store.getChat(chatId)),
      tests: (projectId) => this.choice(projectId).tests ?? '',
      shared: (chatId) => {
        const dir = d.cwd(d.store.getChat(chatId));
        return d.working().some((id) => id !== chatId && d.cwd(d.store.getChat(id)) === dir);
      },
      send,
      note: d.note,
      tell: d.tell,
      team: (chatId) => d.team?.of?.(chatId) ?? null,
      teams: () => d.team?.all?.() ?? [],
      rests: (chatId) => d.rests?.(chatId) ?? false,
      name: (chatId) => {
        try {
          return `chat ${chatId} "${d.store.getChat(chatId).title}"`;
        } catch {
          return `chat ${chatId}`;
        }
      },
      log: d.log,
    });
  }

  private choice(projectId: number): ProjectChoice {
    return this.d.store.getSetting<Record<string, ProjectChoice>>(PROJECT_KEY, {})[String(projectId)] ?? {};
  }

  private choose(projectId: number, change: ProjectChoice): void {
    const all = this.d.store.getSetting<Record<string, ProjectChoice>>(PROJECT_KEY, {});
    this.d.store.setSetting(PROJECT_KEY, { ...all, [projectId]: { ...all[String(projectId)], ...change } });
    this.d.changed(projectId);
  }

  private where(chat: Chat): { projectId: number; dir: string; copy: boolean } {
    return { projectId: chat.projectId, dir: this.d.cwd(chat), copy: Boolean(chat.worktreePath) };
  }

  /** The engine of the game a chat works on; null when its folder has none. */
  engineOf(chatId: number): GameEngine | null {
    try {
      return this.checks.game(this.d.cwd(this.d.store.getChat(chatId)))?.engine ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Nightport can check this game. A Roblox one only once its owner turned that on for the project. Whether it still is
   * the game that was turned on is the runner's to ask: were the tools and the proofs gone too, a chat wouldn't hear
   * why nothing runs, and its lead could take a task without the proof it asked for.
   */
  private checkable(engine: GameEngine | null | undefined, projectId: number): boolean {
    return engine === 'roblox' ? robloxCan(this.d.store, projectId, 'checks') : Boolean(engine);
  }

  /** Only a chat in a game's project gets the two tools. */
  isGame(chatId: number): boolean {
    const engine = this.engineOf(chatId);
    return engine !== null && this.checkable(engine, this.d.store.getChat(chatId).projectId);
  }

  /** Whether a project's own folder has a game in it. */
  isGameProject(projectId: number): boolean {
    try {
      return this.checks.game(this.d.store.getProject(projectId).path) !== null;
    } catch {
      return false;
    }
  }

  /** What the tasks of a team on this project have to show; null when it is no game Nightport can check. */
  proofsOf(projectId: number): GameProofs | null {
    try {
      const engine = this.checks.game(this.d.store.getProject(projectId).path)?.engine;
      return this.checkable(engine, projectId) ? this.proofs : null;
    } catch {
      return null;
    }
  }

  running(): number | null {
    return this.checks.running();
  }

  private async infoOf(dir: string, projectId: number): Promise<GameInfo> {
    const info = await this.checks.info(dir, this.choice(projectId).tests, projectId);
    if (!info) throw new UserError("There's no Unreal, Unity or Godot game in this folder.");
    return info;
  }

  async status(projectId: number): Promise<GameStatus> {
    const dir = this.d.store.getProject(projectId).path;
    const choice = this.choice(projectId);
    const info = await this.checks.info(dir, choice.tests, projectId);
    const latest = info ? this.checks.latest(projectId, null, dir) : [];
    const changed: GameStatus['changed'] = {};
    // Each run's folder is compared once, however many checks it had.
    const by = new Map<string, Promise<string[] | null>>();
    for (const { result, runId } of latest) {
      if (!by.has(runId)) by.set(runId, this.checks.changedSince(runId, dir));
      changed[result.id] = filesFor(result.id, await by.get(runId)!)?.length ?? null;
    }
    const ahead = this.checks.ahead(dir);
    return {
      info,
      latest: latest.map((l) => l.result),
      changed,
      running: this.checks.runningIn(dir),
      waitsFor: ahead ? this.d.store.getProject(ahead.projectId).name : null,
      runs: info ? this.checks.runs(projectId, 12) : [],
      auto: choice.auto === true,
      testFilter: choice.tests ?? '',
    };
  }

  async run(projectId: number, checks?: Parameters<GameChecks['start']>[0]['ids']): Promise<GameStatus> {
    const dir = this.d.store.getProject(projectId).path;
    await this.checks.start({
      projectId,
      chatId: null,
      dir,
      copy: false,
      asked: 'me',
      ...(checks ? { ids: checks } : {}),
    });
    return this.status(projectId);
  }

  /** Whether a project's checks run after each change. */
  isAuto(projectId: number): boolean {
    return this.choice(projectId).auto === true;
  }

  switchAuto(projectId: number, on: boolean): void {
    this.choose(projectId, { auto: on });
  }

  setAuto(projectId: number, on: boolean): Promise<GameStatus> {
    this.switchAuto(projectId, on);
    return this.status(projectId);
  }

  setTests(projectId: number, tests: string): Promise<GameStatus> {
    if (!TEST_FILTER.test(tests)) throw new UserError('A test filter is made of names, dots and + between several.');
    this.choose(projectId, { tests });
    return this.status(projectId);
  }

  /** The program I picked for this project's engine. */
  async setEngine(projectId: number, file: string): Promise<GameStatus> {
    const info = await this.infoOf(this.d.store.getProject(projectId).path, projectId);
    const all = this.d.store.getSetting<Partial<Record<GameEngine, string>>>(ENGINE_KEY, {});
    this.d.store.setSetting(ENGINE_KEY, { ...all, [info.engine]: file });
    this.checks.lookAgain();
    const after = await this.status(projectId);
    if (after.info?.installed) return after;
    this.d.store.setSetting(ENGINE_KEY, all);
    this.checks.lookAgain();
    throw new UserError(
      info.engine === 'unreal'
        ? "That isn't Unreal Engine. Choose UnrealEditor in the engine's Engine, Binaries folder."
        : `That isn't ${ENGINE_NAMES[info.engine]}'s program.`,
    );
  }

  words(runId: string): string {
    const run = this.checks.run(runId);
    if (!run) throw new UserError('Those results are gone.');
    return runText(run);
  }

  /** game_state. */
  async state(chatId: number, args: GameStateArgs): Promise<string> {
    const chat = this.d.store.getChat(chatId);
    const { projectId, dir, copy } = this.where(chat);
    const info = await this.infoOf(dir, projectId);
    const latest = this.checks.latest(projectId, copy ? chatId : null, dir);
    if (args.log) {
      const of = this.checks
        .runsNow(projectId, 40, dir)
        .find(
          (r) =>
            r.checks.some((c) => c.id === args.log && (c.state === 'passed' || c.state === 'failed')) &&
            r.copy === copy &&
            (!copy || r.chatId === chatId),
        );
      // A search goes through much more of it than is ever shown.
      const log = of && this.checks.logOf(of.id, args.log, args.find ? 20_000_000 : 200_000);
      return log ? logText(log.text, args.find) : 'That check has no log yet.';
    }
    const withChanges = [];
    for (const l of latest)
      withChanges.push({
        result: l.result,
        changed: filesFor(l.result.id, await this.checks.changedSince(l.runId, dir)),
      });
    return [stateText(info, withChanges, this.checks.runningIn(dir)), this.others(chatId, dir)]
      .filter(Boolean)
      .join('\n');
  }

  /** Who else works in this folder right now: two versions of a level or a prefab can't be put together again. */
  private others(chatId: number, dir: string): string {
    const here = this.d.working().flatMap((id) => {
      if (id === chatId) return [];
      const c = this.d.store.getChat(id);
      return this.d.cwd(c) === dir ? [`chat ${id} "${c.title}"`] : [];
    });
    return here.length
      ? `Working in this folder right now too: ${here.join(', ')}. Levels, Blueprints, scenes, prefabs and models can't be merged: ask them before you change one.`
      : '';
  }

  private said(run: GameRun, lines: readonly string[]): string {
    return [runText(run), ...lines].join('\n\n');
  }

  /** This chat waits for a run that goes on without its tool call. */
  private owes(runId: string, chatId: number, isTasks: boolean): string {
    if (!isTasks) this.loop.owes(runId, chatId);
    // Its team can have ended while the call waited: then there is no task to keep.
    const of = this.d.team?.of;
    const keeps = isTasks && (!of || of(chatId)?.tasks.some((t) => t.state === 'doing' && t.chatId === chatId));
    return `comes to you as a message: end your turn, don't poll.${keeps ? ' Your task stays yours until then, so that end is no report.' : ''}`;
  }

  /** run_game_checks. */
  async runFor(chatId: number, args: GameRunArgs): Promise<string> {
    const chat = this.d.store.getChat(chatId);
    if (chat.permissionMode === 'plan') throw new Error('This chat only plans, and a build changes files.');
    const { projectId, dir, copy } = this.where(chat);
    const joins = (going: GameRun) =>
      `This game's checks are running already. Their result ${this.owes(going.id, chatId, this.d.team?.began(chatId, going.id, false) ?? false)}`;
    const going = this.checks.runningIn(dir);
    if (going) return joins(going);
    let run: GameRun;
    try {
      run = await this.checks.start({
        projectId,
        chatId,
        dir,
        copy,
        asked: 'chat',
        ...(args.checks ? { ids: args.checks } : {}),
        ...(args.tests ? { tests: args.tests } : {}),
      });
    } catch (e) {
      // Another chat's began while this one was made ready.
      const first = this.checks.runningIn(dir);
      if (first) return joins(first);
      throw e;
    }
    const runs = () => this.checks.runningIn(dir)?.id === run.id;
    // Before anything can end this chat's turn: a program that gives up on the call, say.
    if (runs()) this.d.team?.began(chatId, run.id, true);
    const waited = await this.checks.wait(run.id, this.d.waitMs ?? WAIT_MS);
    // It may have ended in the very moment the wait did.
    const done = waited ?? (runs() ? null : this.checks.run(run.id));
    if (done) return this.said(done, this.back?.runId === run.id ? this.back.lines : []);
    const comes = this.owes(run.id, chatId, this.d.team?.left(chatId, run.id) ?? false);
    return `${this.checks.ahead(dir) ? "Another project's checks run first" : 'Still running'}. The result ${comes}`;
  }

  /** game_proof. */
  proof(chatId: number, args: ProofArgs): Promise<string> {
    return this.proofs.run(chatId, args);
  }

  /** A turn of a chat ended. */
  turnEnded(chatId: number, stopped: boolean): void {
    if (!stopped)
      this.proofs
        .turnEnded(chatId)
        .catch((e: unknown) =>
          this.d.log('game_proof_after_turn_failed', { chatId, error: e instanceof Error ? e.message : String(e) }),
        );
    this.loop
      .turnEnded(chatId, stopped)
      .catch((e: unknown) =>
        this.d.log('game_check_after_turn_failed', { chatId, error: e instanceof Error ? e.message : String(e) }),
      );
  }

  wrote(chatId: number): void {
    this.loop.wrote(chatId);
    this.proofs.wrote(chatId);
  }

  dispose(): void {
    this.checks.dispose();
  }
}
