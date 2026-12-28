// A project's game checks, put together: the runner, the loop after a turn, what its work has to show, the tools of
// its chats, and what the project's Checks page asks for. No Electron imports: what needs a window is handed in.
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Chat } from '../shared/types';
import { ENGINE_NAMES, type GameEngine, type GameInfo, type GameStatus } from '../shared/game';
import { runGit } from '../git';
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
    this.checks = new GameChecks({
      db: d.db,
      logs: path.join(d.userData, 'game-checks'),
      look: realLook((exe) => findOnPath(process.platform === 'win32' ? `${exe}.exe` : exe)),
      git: (cwd, args) => runGit(args, { cwd, timeout: 60_000, maxBuffer: 64 * 1024 * 1024 }),
      picked: (engine) => d.store.getSetting<Partial<Record<GameEngine, string>>>(ENGINE_KEY, {})[engine] ?? null,
      testsOf: (id) => this.choice(id).tests ?? '',
      changed: d.changed,
      ended: (run) => {
        const { told, lines } = this.proofs.ended(run, runText(run));
        this.back = { runId: run.id, lines };
        this.loop.ended(run, told, lines);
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
      info: (dir, projectId) => this.checks.info(dir, this.choice(projectId).tests),
      folderIn: (dir) => this.checks.folderIn(dir),
      latest: (projectId, copyOf) => this.checks.latest(projectId, copyOf),
      eyes: (dir) => this.checks.eyes(dir),
      send: d.send,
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
      send: d.send,
      note: d.note,
      tell: d.tell,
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

  /** Only a chat in a game's project gets the two tools. Roblox games are WeldBox's. */
  isGame(chatId: number): boolean {
    const engine = this.engineOf(chatId);
    return engine !== null && engine !== 'roblox';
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
      return engine && engine !== 'roblox' ? this.proofs : null;
    } catch {
      return null;
    }
  }

  running(): number | null {
    return this.checks.running();
  }

  private async infoOf(dir: string, projectId: number): Promise<GameInfo> {
    const info = await this.checks.info(dir, this.choice(projectId).tests);
    if (!info) throw new UserError("There's no Unreal, Unity or Godot game in this folder.");
    return info;
  }

  async status(projectId: number): Promise<GameStatus> {
    const dir = this.d.store.getProject(projectId).path;
    const choice = this.choice(projectId);
    const info = await this.checks.info(dir, choice.tests);
    const latest = info ? this.checks.latest(projectId, null) : [];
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
    const latest = this.checks.latest(projectId, copy ? chatId : null);
    if (args.log) {
      const of = this.checks
        .runs(projectId, 40)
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

  /** run_game_checks. */
  async runFor(chatId: number, args: GameRunArgs): Promise<string> {
    const chat = this.d.store.getChat(chatId);
    if (chat.permissionMode === 'plan') throw new Error('This chat only plans, and a build changes files.');
    const { projectId, dir, copy } = this.where(chat);
    const going = this.checks.runningIn(dir);
    if (going) {
      this.loop.owes(going.id, chatId);
      return "This game's checks are running already. Their result comes to you as a message: end your turn.";
    }
    const run = await this.checks.start({
      projectId,
      chatId,
      dir,
      copy,
      asked: 'chat',
      ...(args.checks ? { ids: args.checks } : {}),
      ...(args.tests ? { tests: args.tests } : {}),
    });
    const done = await this.checks.wait(run.id, this.d.waitMs ?? WAIT_MS);
    if (done) {
      const lines = this.back?.runId === run.id ? this.back.lines : [];
      return [runText(done), ...lines].join('\n\n');
    }
    this.loop.owes(run.id, chatId);
    const ahead = this.checks.ahead(dir);
    return `${ahead ? "Another project's checks run first" : 'Still running'}. The result comes to you as a message: end your turn, don't poll.`;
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
