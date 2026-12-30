// What a piece of a game has to show before it counts as done: kept from when it is asked for, and read anew each time
// somebody looks. Nightport reads the engine's results and the frame times itself; a picture needs the eyes of a chat
// that didn't build it, or mine; whether it feels right is mine alone to say. What fails goes back to whoever built it,
// a few times at most. Nothing here starts an engine or a program. No Electron imports.
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { sharedFile } from '../chat/team-tool';
import type { GameCheckId, GameCheckResult, GameInfo, GameRun } from '../shared/game';
import {
  MAX_ROUNDS,
  NARROWED,
  type ProofAsk,
  type ProofPoint,
  type ProofState,
  type ProofView,
  proofVerdict,
  proofWords,
  seenRunning,
} from '../shared/proof';
import type { TeamTaskState } from '../shared/types';
import { UserError } from '../store/repo';
import { NO_TESTS_FOUND } from './plan';
import type { ProofArgs, ProofInput } from './proof-tool';
import type { Eyes, GameChecks } from './runner';
import { filesFor } from './sizes';
import { holdsSpeed, readSpeed, type Speed, speedWords } from './speed';
import type { Standing } from './state';

/** The checks that start the game. The others only say that it builds. */
export const STARTS_IT: ReadonlySet<string> = new Set<GameCheckId>(['start', 'playtests']);
/** Finished ones on the page, and those kept at all. */
const SHOWN = 6;
const KEEP = 40;
/** Open ones a chat reads at once. */
const IN_TEXT = 12;
const PICTURE_BYTES = 24 * 1024 * 1024;
const TEXT_BYTES = 64 * 1024 * 1024;
/** Smaller than this nothing can be seen on it. */
const LEAST_PIXELS = 200;

/** The newest thing shown for one ask. */
interface Shown {
  ask: number;
  at: number;
  chatId: number;
  /** As the chat named it, and where that is. */
  file: string | null;
  full: string | null;
  /** The same from the game's folder, when it is in there: no part of the game's work. */
  own: string | null;
  /** Nightport's copy, by its name in this proof's folder. */
  kept: string | null;
  hash: string | null;
  picture: { width: number; height: number } | null;
  speed: Speed | null;
  device: string | null;
  /** Why it can't be shown here. */
  cant: string | null;
  stand: Standing | null;
}

interface Word {
  ask: number;
  at: number;
  /** The chat that said it; null for me. */
  by: number | null;
  who: string;
  holds: boolean;
  why: string;
  stand: Standing | null;
}

interface Proof {
  id: number;
  projectId: number;
  chatId: number | null;
  teamId: number | null;
  task: number | null;
  title: string;
  asks: ProofAsk[];
  shown: Shown[];
  words: Word[];
  rounds: number;
  createdAt: number;
  endedAt: number | null;
  /** How it stood when it was finished: what is built after it says nothing about it. */
  sealed: ProofPoint[] | null;
}

interface Row {
  id: number;
  project_id: number;
  chat_id: number | null;
  team_id: number | null;
  task: number | null;
  title: string;
  asks: string;
  shown: string;
  words: string;
  rounds: number;
  created_at: number;
  ended_at: number | null;
  sealed: string | null;
}

type Latest = ReturnType<GameChecks['latest']>;

/** A game's folder as it is right now, for every proof that is built in it. */
interface Sight {
  info: GameInfo | null;
  latest: Latest;
  eyes: Eyes;
  folder: string;
  /** Pictures and recordings that were shown: they lie in the folder, and are no change to the game. */
  evidence: ReadonlySet<string>;
}
type Look = (p: Proof) => Promise<Sight>;

export interface ProofChat {
  id: number;
  title: string;
  /** "Codex", for whose word it is. */
  model: string;
  projectId: number;
}

export interface ProofTask {
  state: TeamTaskState;
  chatId: number | null;
  files: string[];
  leadChatId: number | null;
}

export interface ProofDeps {
  db: DatabaseSync;
  /** Where Nightport's copies of what was shown go: a folder for each proof. */
  keep: string;
  chat(id: number): ProofChat | null;
  /** The folder a chat works in, and whether that is its own copy. */
  where(chatId: number): { dir: string; copy: boolean };
  projectDir(projectId: number): string;
  /** The engine's side (runner.ts). */
  info(dir: string, projectId: number): Promise<GameInfo | null>;
  folderIn(dir: string): string;
  latest(projectId: number, copyOf: number | null): Latest;
  eyes(dir: string, projectId: number): Eyes;
  /** The file a chat names, on disk and among what it may use. It throws in plain words otherwise. */
  file(chatId: number, given: string): string;
  /** A picture's size, and whether it is all one color; null when it is no picture. */
  picture(file: string): { width: number; height: number; flat: boolean } | null;
  teamOf(chatId: number): { id: number; lead: boolean } | null;
  task(teamId: number, n: number): ProofTask | null;
  /** Some team of this project builds something right now, whether or not it has to show anything. */
  building(projectId: number): boolean;
  /** The task goes back to its builder with this note. */
  giveBack(teamId: number, n: number, note: string): void;
  /** It came back too often: it waits for its lead, marked stuck. */
  stuck(teamId: number, n: number, why: string): void;
  /** A message of Nightport's own into a chat, in its queue when it is busy. */
  send(chatId: number, text: string): void;
  /** A line in the chat for me, and Windows says so. */
  tell(chatId: number, text: string): void;
  changed(projectId: number): void;
  log(event: string, data: Record<string, unknown>): void;
}

const parse = <T>(json: string | null, none: T): T => {
  try {
    return json ? (JSON.parse(json) as T) : none;
  } catch {
    return none;
  }
};

const toProof = (r: Row): Proof => ({
  id: r.id,
  projectId: r.project_id,
  chatId: r.chat_id,
  teamId: r.team_id,
  task: r.task,
  title: r.title,
  asks: parse<ProofAsk[]>(r.asks, []),
  shown: parse<Shown[]>(r.shown, []),
  words: parse<Word[]>(r.words, []),
  rounds: r.rounds,
  createdAt: r.created_at,
  endedAt: r.ended_at,
  sealed: parse<ProofPoint[] | null>(r.sealed, null),
});

/** `was`: what was asked before. The same tests of the same checks were named then, not now. */
const toAsks = (given: readonly ProofInput[], now: number, was: readonly ProofAsk[] = []): ProofAsk[] =>
  given.map((a, i) => {
    const checks = a.checks ?? [];
    const before = was.find((b) => b.tests === a.tests && b.checks.join() === checks.join());
    return {
      n: i + 1,
      what: a.what,
      by: a.by,
      checks,
      ...(a.tests ? { tests: a.tests, since: before?.since ?? now } : {}),
      fps: a.fps ?? null,
    };
  });

const wayWords = (a: Pick<ProofAsk, 'by' | 'checks' | 'tests' | 'fps'>): string =>
  a.by === 'run'
    ? `checks${a.checks.length ? ` (${a.checks.join(', ')}${a.tests ? `, only the tests ${a.tests}` : ''})` : ''}`
    : a.by === 'speed'
      ? `speed, ${a.fps} frames a second`
      : a.by;

const askLines = (asks: readonly ProofAsk[]): string => asks.map((a) => `${a.n}. ${wayWords(a)}: ${a.what}`).join('\n');

/** Whether anything asked could show the game running. */
const runsIt = (asks: readonly Pick<ProofInput, 'by' | 'checks'>[]): boolean =>
  asks.some((a) => a.by !== 'run' || a.checks?.some((c) => STARTS_IT.has(c)));

/** Whether what one check said is about what was asked: another pick of the tests is not. */
const inScope = (a: ProofAsk, c: GameCheckResult): boolean =>
  !a.tests || !NARROWED.has(c.id) || c.ran?.filter === a.tests;

/** Whether one of its asks is about this check. */
const asksFor = (p: Proof, c: GameCheckResult, fits: (a: ProofAsk) => boolean = () => true): boolean =>
  p.asks.some((a) => a.by === 'run' && (!a.checks.length || a.checks.includes(c.id)) && fits(a));

const hashOf = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
const files = (l: readonly string[]) => `${l.slice(0, 3).join(', ')}${l.length > 3 ? ` and ${l.length - 3} more` : ''}`;
const end = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const STATE_WORDS: Record<ProofState, string> = {
  holds: 'holds',
  fails: "DOESN'T HOLD",
  missing: 'not shown yet',
  old: 'the game changed since',
  look: 'shown, and nobody looked at it yet',
  yours: 'for the user to say',
  skipped: "couldn't be shown here",
};
/** What keeps a task from being accepted. */
const BLOCKS: readonly ProofState[] = ['fails', 'missing', 'old', 'look'];

const NOT_GAME = /(?:^|\/)(?:screenshots?|captures?|recordings?|profiling)\//i;

export class GameProofs {
  /** What I was last told waits for me, for each chat's own proof: the same thing once. */
  private readonly toldMe = new Map<number, string>();

  constructor(
    private readonly d: ProofDeps,
    private readonly now: () => number = Date.now,
  ) {
    this.sweep();
  }

  /** Copies whose proof went with its project or its team. */
  private sweep(): void {
    try {
      const has = new Set(this.rows('1 = 1').map((p) => String(p.id)));
      for (const f of readdirSync(this.d.keep))
        if (/^\d+$/.test(f) && !has.has(f)) rmSync(path.join(this.d.keep, f), { recursive: true, force: true });
    } catch {
      // Nothing was ever shown, or a file is open: at the next start then.
    }
  }

  // ---------- Kept ----------

  private rows(where: string, ...args: (number | string)[]): Proof[] {
    const rows = this.d.db.prepare(`SELECT * FROM game_proofs WHERE ${where}`).all(...args);
    return (rows as unknown as Row[]).map(toProof);
  }

  private get(id: number): Proof {
    const p = this.rows('id = ?', id)[0];
    if (!p) throw new UserError(`There is no proof ${id}.`);
    return p;
  }

  /** The open one of a team's task. */
  private ofTask(teamId: number, n: number): Proof | null {
    return this.rows('team_id = ? AND task = ? AND ended_at IS NULL', teamId, n)[0] ?? null;
  }

  private add(p: Pick<Proof, 'projectId' | 'chatId' | 'teamId' | 'task' | 'title' | 'asks'>): Proof {
    const { id } = this.d.db
      .prepare(
        `INSERT INTO game_proofs (project_id, chat_id, team_id, task, title, asks, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .get(p.projectId, p.chatId, p.teamId, p.task, p.title, JSON.stringify(p.asks), this.now()) as { id: number };
    this.d.changed(p.projectId);
    return this.get(id);
  }

  private save(p: Proof): Proof {
    this.d.db
      .prepare(
        `UPDATE game_proofs SET title = ?, asks = ?, shown = ?, words = ?, rounds = ?, ended_at = ?, sealed = ?
          WHERE id = ?`,
      )
      .run(
        p.title,
        JSON.stringify(p.asks),
        JSON.stringify(p.shown),
        JSON.stringify(p.words),
        p.rounds,
        p.endedAt,
        p.sealed && JSON.stringify(p.sealed),
        p.id,
      );
    this.d.changed(p.projectId);
    return p;
  }

  private remove(p: Proof): void {
    this.d.db.prepare('DELETE FROM game_proofs WHERE id = ?').run(p.id);
    rmSync(this.folder(p), { recursive: true, force: true });
  }

  private folder(p: Pick<Proof, 'id'>): string {
    return path.join(this.d.keep, String(p.id));
  }

  /** Finished: how it stands now is how it stays, but for what I still say. */
  private seal(p: Proof, points: ProofPoint[]): void {
    // It may have been changed while its state was read.
    this.save({ ...this.get(p.id), endedAt: this.now(), sealed: points });
    const old = this.rows(
      'project_id = ? AND ended_at IS NOT NULL ORDER BY ended_at DESC, id DESC LIMIT -1 OFFSET ?',
      p.projectId,
      KEEP,
    );
    for (const o of old) this.remove(o);
  }

  // ---------- What a team's list says and hears (chat/teams.ts) ----------

  /** A task was put on the list or changed: what it has to show, when that was said. */
  handedOut(team: { id: number; projectId: number }, n: number, title: string, proof: ProofInput[] | undefined): void {
    const was = this.ofTask(team.id, n);
    if (!proof) {
      if (was && was.title !== title) this.save({ ...was, title });
      return;
    }
    const asks = toAsks(proof, this.now(), was?.asks);
    if (!was) {
      if (asks.length) this.add({ projectId: team.projectId, chatId: null, teamId: team.id, task: n, title, asks });
      return;
    }
    // Something else is asked now: what was shown and said for the old ones answers none of it.
    if (asks.length) this.save({ ...was, title, asks, shown: [], words: [] });
    else {
      this.remove(was);
      this.d.changed(was.projectId);
    }
  }

  /** Said to a lead when nothing it asked for would show the game running; '' otherwise. */
  hint(asked: readonly (ProofInput[] | undefined)[]): string {
    const all = asked.flatMap((a) => a ?? []);
    return [
      asked.some((a) => a && runsIt(a))
        ? ''
        : 'None of these has to show the game running (proof), so all you will know is that it builds.',
      all.some((a) => a.tests)
        ? "A proof with only some tests says nothing about the rest: run the whole suite, and the package, once it's all together."
        : '',
    ]
      .filter(Boolean)
      .join(' ');
  }

  /** Under a task's words, for whoever builds it; '' when nothing was asked. */
  forBuilder(teamId: number, n: number): string {
    const p = this.ofTask(teamId, n);
    if (!p) return '';
    return (
      `What it has to show before it counts as done (proof ${p.id}):\n${askLines(p.asks)}\n` +
      (p.asks.some((a) => a.tests)
        ? 'Where it names the tests, run exactly those (run_game_checks, tests): another pick, or all of them, is no answer. '
        : '') +
      "Run the checks it names, and show the rest with game_proof (show) before you end your turn. What can't be shown " +
      "here, say so there (cant). You don't judge your own work, and a build that works was not played."
    );
  }

  /** Under a report, for the lead that checks it. It is read without git, so at once. */
  forLead(teamId: number, n: number): string {
    const p = this.ofTask(teamId, n);
    if (!p) return '';
    const how = (a: ProofAsk) => {
      if (a.by === 'run') return 'Nightport reads the last run';
      if (a.by === 'person') return 'only the user can say';
      const s = p.shown.find((x) => x.ask === a.n);
      return !s ? 'NOT SHOWN' : s.cant ? `couldn't be shown: ${s.cant}` : 'shown';
    };
    return (
      `What it has to show (proof ${p.id}):\n${p.asks.map((a) => `${a.n}. ${wayWords(a)}: ${a.what} (${how(a)})`).join('\n')}\n` +
      "game_proof (list) says how each stands and where the pictures are. Judge what is shown, or have a chat that didn't " +
      'build it do that: the task can be accepted once nothing is missing, old or wrong.'
    );
  }

  /** Before a lead accepts a task. Throws with what is still wrong or missing. */
  async gate(teamId: number, n: number): Promise<void> {
    const p = this.ofTask(teamId, n);
    const state = p && this.d.task(teamId, n)?.state;
    // Not built yet: the list itself says so.
    if (!p || (state !== 'check' && state !== 'stuck')) return;
    const open = (await this.view(p)).points.filter((x) => BLOCKS.includes(x.state));
    if (!open.length) return;
    throw new UserError(
      `Task ${n} can't be accepted yet (proof ${p.id}):\n${open.map(line).join('\n')}\n` +
        "Run the checks, judge what is shown (game_proof, judge), or send it back with what is missing. What can't be " +
        'shown here is noted with show and cant.',
    );
  }

  /** The lead accepted it. What waits for me is said to me; what it showed, to the lead. */
  async accepted(teamId: number, n: number, leadChatId: number): Promise<string> {
    const p = this.ofTask(teamId, n);
    if (!p) return '';
    const v = await this.view(p);
    this.seal(p, v.points);
    const mine = v.points.filter((x) => x.state === 'yours');
    if (mine.length)
      this.d.tell(
        leadChatId,
        `Task ${n}, "${p.title}", is built and checked, and waits for your word: ${mine.map((x) => x.what).join('; ')}. ` +
          "Answer on the project's Checks page.",
      );
    return `Its proof: ${toModel(v)}.`;
  }

  /** The lead wants to send it back. Null when it may; what it hears instead when that was tried often enough. */
  mayGoBack(teamId: number, n: number): string | null {
    const p = this.ofTask(teamId, n);
    return p && p.rounds >= MAX_ROUNDS ? this.tooOften(p) : null;
  }

  wentBack(teamId: number, n: number): void {
    const p = this.ofTask(teamId, n);
    if (p) return void this.save({ ...p, rounds: p.rounds + 1 });
    // It was accepted before: it has to show the same again, and nothing that was shown is lost.
    const done = this.rows('team_id = ? AND task = ?', teamId, n)[0];
    if (done) this.save({ ...done, endedAt: null, sealed: null, rounds: 0 });
  }

  /** Another builder has it, or it was made something else: its rounds start over. */
  startsOver(teamId: number, n: number): void {
    const p = this.ofTask(teamId, n);
    if (p?.rounds) this.save({ ...p, rounds: 0 });
  }

  dropped(teamId: number, n: number): void {
    const p = this.ofTask(teamId, n);
    if (!p) return;
    this.remove(p);
    this.d.changed(p.projectId);
  }

  /** The team is over: nobody will show or accept what is still open. */
  teamOver(teamId: number): void {
    for (const p of this.rows('team_id = ? AND ended_at IS NULL', teamId)) {
      this.remove(p);
      this.d.changed(p.projectId);
    }
  }

  /** I wrote to a chat: what it builds, and what the team it leads builds, has its rounds again. */
  wrote(chatId: number): void {
    const team = this.d.teamOf(chatId);
    for (const p of this.rows('ended_at IS NULL AND rounds > 0'))
      if (this.builder(p) === chatId || (team?.lead && p.teamId === team.id)) this.save({ ...p, rounds: 0 });
  }

  // ---------- The tool ----------

  async run(chatId: number, args: ProofArgs): Promise<string> {
    const chat = this.d.chat(chatId);
    if (!chat) throw new UserError('This chat is gone.');
    switch (args.action) {
      case 'list':
        return this.listText(chat);
      case 'ask':
        return this.ask(chat, args.title, args.asks);
      case 'show':
        return this.show(chat, args);
      case 'judge':
        return this.judge(chat, args);
    }
  }

  private async ask(chat: ProofChat, title: string, given: ProofInput[]): Promise<string> {
    const team = this.d.teamOf(chat.id);
    if (team)
      throw new UserError(
        team.lead
          ? 'On a team a task says what it has to show: team_work (hand_out or change), with proof.'
          : "Your team's lead says what a task has to show.",
      );
    // The one before it is over: a chat works on one thing at a time.
    for (const p of this.rows('chat_id = ? AND team_id IS NULL AND ended_at IS NULL', chat.id))
      this.seal(p, (await this.view(p)).points);
    const asks = toAsks(given, this.now());
    const p = this.add({ projectId: chat.projectId, chatId: chat.id, teamId: null, task: null, title, asks });
    return (
      `Kept as proof ${p.id}, "${title}":\n${askLines(asks)}\nBuild it, run the checks, and show the rest.` +
      (runsIt(given)
        ? ''
        : ' None of it shows the game running, so all it can say is that it builds: ask for a picture or a play test too.')
    );
  }

  /** The one a chat means: by its number, or the only one it can be. */
  private meant(chat: ProofChat, id: number | undefined, mine: boolean): Proof {
    if (id !== undefined) {
      const p = this.get(id);
      if (p.projectId !== chat.projectId) throw new UserError(`Proof ${id} belongs to another project.`);
      if (p.endedAt !== null) throw new UserError(`Proof ${id} is finished.`);
      return p;
    }
    const open = this.begun(chat.projectId).filter((p) => (this.builder(p) === chat.id) === mine);
    if (open.length === 1) return open[0]!;
    throw new UserError(
      open.length
        ? `Say which proof: ${open.map((p) => `${p.id} "${p.title}"`).join(', ')}.`
        : mine
          ? 'Nothing of yours has to be shown right now. ask sets what your own work has to show.'
          : 'No other chat has to show anything right now.',
    );
  }

  /** The open ones somebody is on, or was. A task nobody began has nothing to show yet. */
  private begun(projectId: number): Proof[] {
    return this.rows('project_id = ? AND ended_at IS NULL ORDER BY id DESC', projectId).filter((p) => {
      const state = p.teamId === null ? null : this.d.task(p.teamId, p.task!)?.state;
      return state !== undefined && (state !== 'waiting' || p.rounds > 0 || p.shown.length > 0);
    });
  }

  private askOf(p: Proof, n: number): ProofAsk {
    const a = p.asks.find((x) => x.n === n);
    if (!a) throw new UserError(`Proof ${p.id} has no ${n}. It goes from 1 to ${p.asks.length}.`);
    return a;
  }

  /** Who builds it: for a team's task, whoever has it now. */
  private builder(p: Proof): number | null {
    return p.teamId === null ? p.chatId : (this.d.task(p.teamId, p.task!)?.chatId ?? null);
  }

  private taskFiles(p: Proof): string[] {
    return p.teamId === null ? [] : (this.d.task(p.teamId, p.task!)?.files ?? []);
  }

  private async show(chat: ProofChat, a: Extract<ProofArgs, { action: 'show' }>): Promise<string> {
    const p = this.meant(chat, a.proof, true);
    const ask = this.askOf(p, a.ask);
    if (ask.by === 'run')
      throw new UserError('Run those checks (run_game_checks): Nightport reads what the engine said itself.');
    if (ask.by === 'person')
      throw new UserError(
        "Only the user can say that one, on the project's Checks page. Say in your report how to try it.",
      );
    const base: Shown = {
      ask: ask.n,
      at: this.now(),
      chatId: chat.id,
      file: null,
      full: null,
      own: null,
      kept: null,
      hash: null,
      picture: null,
      speed: null,
      device: a.device ?? null,
      cant: null,
      stand: null,
    };
    if (a.cant) {
      this.put(p, { ...base, cant: a.cant });
      return `Noted for ${ask.n}: it couldn't be shown here. It never counts as shown, and the user sees that.`;
    }
    const full = this.d.file(chat.id, a.file!);
    const { size, mtimeMs } = statSync(full);
    if (mtimeMs < p.createdAt)
      throw new UserError('That file is older than this work. Make a new one of the game as it is now.');
    const { info, eyes, folder } = await this.looks()(p);
    if (ask.by === 'device' && !a.device) throw new UserError('Say which device it ran on (device).');
    if (ask.by === 'speed' && !a.device && info?.android)
      throw new UserError(
        `Say which device it was measured on (device): this game is made for ${info.vr ? 'a headset' : 'phones'}, and ` +
          "this computer's speed says nothing about that.",
      );
    const from = path.relative(path.join(this.place(p).dir, folder), full).replaceAll('\\', '/');
    const own = from.startsWith('../') || path.isAbsolute(from) ? null : from;
    // A file's own time is that of its last byte, so what was written a moment before it still counts as before.
    const written = await eyes.writtenSince(mtimeMs + 1000);
    const later = written && this.about(p, folder, new Set(own ? [own] : []), written);
    if (later?.length)
      throw new UserError(
        `${files(later)} changed after that file was made, so it doesn't show the game as it is now. Make a new one.`,
      );
    const seen = this.read(ask, full, size);
    const hash = hashOf(full);
    const no = p.words.find((w) => w.ask === ask.n && !w.holds);
    if (no && p.shown.some((s) => s.ask === ask.n && s.hash === hash))
      throw new UserError(`${cap(no.who)} said no to that very file: "${no.why}". Fix it and make a new one.`);
    const kept = `${ask.n}-${base.at}${path.extname(full).toLowerCase()}`;
    mkdirSync(this.folder(p), { recursive: true });
    copyFileSync(full, path.join(this.folder(p), kept));
    this.put(p, {
      ...base,
      ...seen,
      file: a.file!.replaceAll('\\', '/'),
      full,
      own,
      kept,
      hash,
      stand: await eyes.standing(),
    });
    if (seen.speed)
      return `${ask.n} ${holdsSpeed(seen.speed, ask.fps!) ? 'holds' : "DOESN'T HOLD"}. ${speedWords(seen.speed, ask.fps)}`;
    return (
      `Kept for ${ask.n}. Now somebody who didn't build it has to look: ` +
      `${p.teamId === null ? 'another chat of this project, or the user on the Checks page' : 'your lead, or a chat it asks'}.`
    );
  }

  /** What a shown file says, or why it says nothing. */
  private read(ask: ProofAsk, full: string, size: number): Pick<Shown, 'picture' | 'speed'> {
    const isPicture = /\.(png|jpe?g)$/i.test(full);
    if (ask.by === 'picture' && !isPicture) throw new UserError('A picture is a PNG or a JPEG.');
    if (ask.by !== 'speed' && isPicture) {
      if (size > PICTURE_BYTES) throw new UserError('That picture is over 24 MB.');
      const seen = this.d.picture(full);
      if (!seen) throw new UserError("Nightport can't read that picture.");
      if (Math.min(seen.width, seen.height) < LEAST_PIXELS)
        throw new UserError(`It is ${seen.width} x ${seen.height}: too small to see anything on.`);
      if (seen.flat)
        throw new UserError(
          'That picture is all one color, as when a game runs without graphics. Take it with the game drawing for real.',
        );
      return { picture: { width: seen.width, height: seen.height }, speed: null };
    }
    if (size > TEXT_BYTES) throw new UserError('That file is over 64 MB. Record a shorter part.');
    const text = readFileSync(full, 'utf8');
    if (ask.by === 'device') {
      if (!text.trim() || text.includes('\0'))
        throw new UserError('A device is shown by a picture from it, or its log as text.');
      return { picture: null, speed: null };
    }
    try {
      return { picture: null, speed: readSpeed(text) };
    } catch (e) {
      throw new UserError(e instanceof Error ? e.message : String(e));
    }
  }

  /** The newest thing shown takes the place of the one before, and nobody has judged it yet. */
  private put(p: Proof, s: Shown): void {
    const old = p.shown.find((x) => x.ask === s.ask);
    if (old?.kept) rmSync(path.join(this.folder(p), old.kept), { force: true });
    this.save({
      ...p,
      shown: [...p.shown.filter((x) => x.ask !== s.ask), s],
      words: p.words.filter((w) => w.ask !== s.ask),
    });
    this.d.log('game_proof_shown', { id: p.id, ask: s.ask, chatId: s.chatId, cant: s.cant !== null });
  }

  private async judge(chat: ProofChat, a: Extract<ProofArgs, { action: 'judge' }>): Promise<string> {
    const p = this.meant(chat, a.proof, false);
    const ask = this.askOf(p, a.ask);
    if (ask.by === 'run' || ask.by === 'speed')
      throw new UserError("Nightport measures that one itself, so nobody's word changes it.");
    if (ask.by === 'person') throw new UserError('Only the user can say that one.');
    const s = p.shown.find((x) => x.ask === ask.n);
    if (!s || s.cant) throw new UserError(`Nothing is shown for ${ask.n}, so there is nothing to judge.`);
    if (this.builder(p) === chat.id || s.chatId === chat.id)
      throw new UserError(
        "You built it or showed it, so you can't judge it. Another chat of this project can, or the user.",
      );
    const point = (await this.view(p)).points.find((x) => x.n === ask.n)!;
    if (point.state === 'old') throw new UserError(`${end(point.why)} It has to be shown again first.`);
    if (point.says === 'me') throw new UserError("That one has the user's own word already.");
    const word: Word = {
      ask: ask.n,
      at: this.now(),
      by: chat.id,
      who: `chat ${chat.id} (${chat.model})`,
      holds: a.holds,
      why: a.why,
      stand: s.stand,
    };
    const now = this.save({ ...p, words: [...p.words.filter((w) => w.ask !== ask.n), word] });
    this.d.log('game_proof_judged', { id: p.id, ask: ask.n, by: chat.id, holds: a.holds });
    if (a.holds) return `Noted: ${ask.n} holds. ${cap(toModel(await this.view(now)))}.`;
    const what = `${cap(word.who)} looked at ${ask.n}, "${ask.what}", and it doesn't hold: ${a.why}`;
    return `Noted: ${ask.n} doesn't hold. ${this.back(now, what)}`.trim();
  }

  // ---------- What fails goes back ----------

  /** To whoever built it, and only so often. Answers with what happened. */
  private back(p: Proof, what: string): string {
    const by = this.builder(p);
    const t = p.teamId === null ? null : this.d.task(p.teamId, p.task!);
    // Still being built: its builder sees the same in the list.
    if (p.teamId !== null && t?.state !== 'check') return t?.state === 'doing' ? 'Its builder is still on it.' : '';
    if (p.teamId === null && (by === null || !this.d.chat(by))) return 'The chat that built it is gone.';
    if (p.rounds >= MAX_ROUNDS) return this.tooOften(p);
    const round = `round ${p.rounds + 1} of ${MAX_ROUNDS}`;
    this.save({ ...p, rounds: p.rounds + 1 });
    if (p.teamId !== null) {
      this.d.giveBack(p.teamId, p.task!, `${what}\n\nFix that and show it again (${round}).`);
      return `Task ${p.task} goes back to ${by === null ? 'its builder' : `chat ${by}`} with that (${round}).`;
    }
    this.d.send(
      by!,
      `From Nightport: proof ${p.id}, "${p.title}", isn't there yet (${round}).\n\n${what}\n\n` +
        'Fix it, check it, and show it again (game_proof, show).',
    );
    return `Chat ${by} has it back with that (${round}).`;
  }

  /** Round after round costs, and the same builder won't find it by itself: somebody else decides from here. */
  private tooOften(p: Proof): string {
    const why = `It went back ${MAX_ROUNDS} times and still isn't right`;
    // One past the last round: I heard of it.
    if (p.rounds === MAX_ROUNDS) {
      this.save({ ...p, rounds: MAX_ROUNDS + 1 });
      this.d.log('game_proof_too_often', { id: p.id });
      const to = p.teamId === null ? p.chatId : (this.d.task(p.teamId, p.task!)?.leadChatId ?? null);
      if (p.teamId !== null) this.d.stuck(p.teamId, p.task!, why);
      if (to !== null && this.d.chat(to))
        this.d.tell(
          to,
          `${p.task === null ? '' : `Task ${p.task}, `}"${p.title}"${p.task === null ? '' : ','} went back ${MAX_ROUNDS} times ` +
            "and still isn't right, so Nightport stopped sending it back. The project's Checks page says what is wrong.",
        );
    }
    return p.teamId === null
      ? `${why}, so it wasn't sent back again, and the user was told.`
      : `${why}, so it doesn't go back again. Give it to another builder (team_work, change, with to), change its brief ` +
          'to something smaller, or ask the user.';
  }

  /**
   * A run of the engine's checks ended. A task that waits for its lead, and that a failed check of it is about, goes
   * back to its builder with the errors. Answers with the chats that heard so, and what the one who ran it hears.
   */
  ended(run: GameRun, words: string): { told: ReadonlySet<number>; lines: string[] } {
    const told = new Set<number>();
    const failed = run.checks.filter((c) => c.state === 'failed');
    // In a chat's own copy it is about that chat's work alone, and it has the result.
    if (!failed.length || run.copy) return { told, lines: [] };
    const open = this.rows('project_id = ? AND ended_at IS NULL', run.projectId);
    const waits = open.filter(
      (p) =>
        p.teamId !== null && this.d.task(p.teamId, p.task!)?.state === 'check' && failed.some((c) => asksFor(p, c)),
    );
    if (!waits.length) return { told, lines: [] };
    // The engine names files from the game's folder, a task from the project's.
    const folder = this.d.folderIn(this.d.projectDir(run.projectId));
    /** The files of its errors; '' for one that names none. */
    const errors = (c: GameCheckResult): string[] =>
      c.problems.flatMap((x) => (x.kind === 'error' ? [!x.file ? '' : folder ? `${folder}/${x.file}` : x.file] : []));
    const at = failed.flatMap((c) => errors(c).filter((f) => f !== ''));
    const direct = waits.filter((p) => sharedFile(this.taskFiles(p), at) !== null);
    const theirs = new Set([...direct, ...this.onlyOne(run, open, waits, failed, errors)]);
    if (!theirs.size)
      return {
        told,
        lines: [
          `Whose errors these are can't be told from their files, so no task went back (${waits.map((p) => p.task).join(', ')} ` +
            `${waits.length === 1 ? 'waits' : 'wait'} for the lead).`,
        ],
      };
    const lines = [...theirs].flatMap((p) => {
      const by = this.builder(p);
      if (by !== null) told.add(by);
      const said = this.back(
        p,
        `The game's checks failed, and the errors look like this task's. If they come from somebody else's change, say so ` +
          `in your report and leave them.\n\n${words}`,
      );
      return said ? [said] : [];
    });
    return { told, lines };
  }

  /**
   * For errors whose files say nothing: the one piece of work each failed check can be about. Nobody when two could be
   * meant, somebody still builds, or whoever ran it is of no team or another one and may have caused it.
   */
  private onlyOne(
    run: GameRun,
    open: readonly Proof[],
    waits: readonly Proof[],
    failed: readonly GameCheckResult[],
    errors: (c: GameCheckResult) => string[],
  ): Proof[] {
    const by = run.chatId === null ? null : this.d.teamOf(run.chatId);
    if (this.d.building(run.projectId)) return [];
    // Work a chat does by itself in the project's folder can be meant as well.
    const could = [...waits, ...open.filter((p) => p.teamId === null && this.place(p).copyOf === null)];
    return failed.flatMap((c) => {
      const [p, more] = could.filter((x) => asksFor(x, c, (a) => inScope(a, c)));
      if (!p || more || p.teamId === null || (run.chatId !== null && by?.id !== p.teamId)) return [];
      // A file of no task tells nothing against it, unless it has files of its own and no tests by name.
      const named = asksFor(p, c, (a) => Boolean(a.tests) && NARROWED.has(c.id) && inScope(a, c));
      const all = errors(c);
      const loose = all.some(
        (f) =>
          !f ||
          ((named || !this.taskFiles(p).length) && !open.some((o) => sharedFile(this.taskFiles(o), [f]) !== null)),
      );
      return loose || !all.length ? [p] : [];
    });
  }

  /** A chat that works by itself ended its turn. When the rest waits for me, I hear so, once. */
  async turnEnded(chatId: number): Promise<void> {
    const p = this.rows('chat_id = ? AND team_id IS NULL AND ended_at IS NULL', chatId)[0];
    if (!p) return;
    const { points } = await this.view(p);
    if (points.some((x) => x.state === 'fails' || x.state === 'missing' || x.state === 'old')) return;
    const mine = points.filter((x) => x.state === 'yours' || x.state === 'look');
    const key = mine.map((x) => `${x.n}:${x.at}`).join();
    if (!mine.length || this.toldMe.get(p.id) === key) return;
    this.toldMe.set(p.id, key);
    this.d.tell(
      chatId,
      `"${p.title}" waits for your eyes: ${mine.map((x) => x.what).join('; ')}. Answer on the project's Checks page.`,
    );
  }

  // ---------- My side ----------

  /** My word. It counts over any chat's, and a no goes back however often it went before. */
  async say(id: number, n: number, holds: boolean, given: string): Promise<ProofView[]> {
    const before = this.get(id);
    const ask = this.askOf(before, n);
    if (ask.by === 'run' || ask.by === 'speed') throw new UserError('Nightport measures that one itself.');
    const why = given.trim();
    if (!holds && !why) throw new UserError("Say in a few words what isn't right, so it can be fixed.");
    const stand = await this.d.eyes(this.place(before).dir, before.projectId).standing();
    const p = this.get(id);
    const word: Word = { ask: n, at: this.now(), by: null, who: 'affluent', holds, why, stand };
    const now = this.save({
      ...p,
      rounds: holds ? p.rounds : 0,
      words: [...p.words.filter((w) => w.ask !== n), word],
      sealed:
        p.sealed?.map((x) =>
          x.n === n
            ? { ...x, state: holds ? 'holds' : 'fails', says: 'me', who: null, why: why || 'You said so', at: word.at }
            : x,
        ) ?? null,
    });
    this.d.log('game_proof_mine', { id, ask: n, holds });
    if (!holds) {
      const what = `Number ${n}, "${ask.what}", isn't right yet, says the user: ${why}`;
      const t = p.teamId === null ? null : this.d.task(p.teamId, p.task!);
      // Accepted already, or not reported yet: its lead decides who fixes it.
      const to =
        p.teamId === null ? (p.endedAt === null ? null : p.chatId) : t?.state === 'check' ? null : t?.leadChatId;
      if (to && this.d.chat(to))
        this.d.send(
          to,
          `From Nightport: about ${p.task === null ? '' : `task ${p.task}, `}"${p.title}". ${what}\n\n` +
            (p.task === null ? 'Fix it, and say how to try it again.' : 'Put the fix on the list, or fix it yourself.'),
        );
      else if (p.endedAt === null) this.back(now, what);
    }
    return this.views(p.projectId);
  }

  /** I'm done with one of a chat's own: it moves to the finished ones. */
  async close(id: number): Promise<ProofView[]> {
    const p = this.get(id);
    if (p.teamId !== null) throw new UserError('Its lead accepts it, or drops it from the list.');
    if (p.endedAt === null) this.seal(p, (await this.view(p)).points);
    return this.views(p.projectId);
  }

  /** Nightport's copy of a picture that was shown; null when there is none. */
  pictureOf(id: number, n: number): string | null {
    const s = this.get(id).shown.find((x) => x.ask === n && x.picture && x.kept);
    return s ? path.join(this.folder({ id }), s.kept!) : null;
  }

  /** The open ones, newest first, then finished ones that still wait for my word, then the last few finished. */
  async views(projectId: number): Promise<ProofView[]> {
    const done = this.rows('project_id = ? AND ended_at IS NOT NULL ORDER BY ended_at DESC, id DESC', projectId);
    const waits = (p: Proof) => p.teamId !== null && Boolean(p.sealed?.some((x) => x.state === 'yours'));
    const look = this.looks();
    return Promise.all(
      [...this.begun(projectId), ...done.filter(waits), ...done.filter((p) => !waits(p)).slice(0, SHOWN)].map((p) =>
        this.view(p, look),
      ),
    );
  }

  // ---------- How it stands ----------

  /** The folder it is built in, and whose copy that is. */
  private place(p: Proof): { dir: string; copyOf: number | null } {
    const by = this.builder(p);
    if (by === null || !this.d.chat(by)) return { dir: this.d.projectDir(p.projectId), copyOf: null };
    const { dir, copy } = this.d.where(by);
    return { dir, copyOf: copy ? by : null };
  }

  /** Each folder is looked at once for one answer, however many proofs are in it. */
  private looks(): Look {
    const kept = new Map<string, Promise<Sight>>();
    return (p) => {
      const { dir, copyOf } = this.place(p);
      const key = `${copyOf ?? ''} ${dir}`;
      const had = kept.get(key);
      if (had) return had;
      const sight = this.d.info(dir, p.projectId).then((info): Sight => {
        const shown = this.rows('project_id = ? AND ended_at IS NULL', p.projectId).flatMap((o) => o.shown);
        return {
          info,
          latest: this.d.latest(p.projectId, copyOf),
          eyes: this.d.eyes(dir, p.projectId),
          folder: info?.folder ?? '',
          evidence: new Set(shown.flatMap((s) => (s.own ? [s.own] : []))),
        };
      });
      kept.set(key, sight);
      return sight;
    };
  }

  /** Of the game's changed files, the ones this work is about: its task's own, or all of them when it named none. */
  private about<T extends string[] | null>(p: Proof, folder: string, evidence: ReadonlySet<string>, changed: T): T {
    if (!changed) return changed;
    const own = this.taskFiles(p);
    return changed.filter(
      (f) =>
        !evidence.has(f) &&
        !NOT_GAME.test(f) &&
        (!own.length || sharedFile(own, [folder ? `${folder}/${f}` : f]) !== null),
    ) as T;
  }

  private async view(p: Proof, look: Look = this.looks()): Promise<ProofView> {
    const by = this.builder(p);
    const sight = p.sealed ? null : await look(p);
    const points = sight ? await Promise.all(p.asks.map((a) => this.point(p, a, sight))) : p.sealed!;
    return {
      id: p.id,
      projectId: p.projectId,
      title: p.title,
      chatId: by,
      builder: by === null ? null : (this.d.chat(by)?.title ?? null),
      teamId: p.teamId,
      task: p.task,
      points,
      verdict: proofVerdict(points),
      seen: seenRunning(points, STARTS_IT),
      rounds: Math.min(p.rounds, MAX_ROUNDS),
      startedAt: p.createdAt,
      endedAt: p.endedAt,
    };
  }

  private async point(p: Proof, a: ProofAsk, sight: Sight): Promise<ProofPoint> {
    const s = p.shown.find((x) => x.ask === a.n) ?? null;
    const w = p.words.find((x) => x.ask === a.n) ?? null;
    const base: ProofPoint = {
      ...a,
      state: 'missing',
      says: null,
      who: null,
      why: '',
      at: w?.at ?? s?.at ?? null,
      file: s?.file ?? null,
      picture: Boolean(s?.picture),
      device: s?.device ?? null,
      unsure: false,
    };
    if (a.by === 'run') return this.runPoint(p, base, sight);
    const since = async (then: Standing | null) =>
      this.about(p, sight.folder, sight.evidence, await sight.eyes.changedSince(then));

    const { another } = sight.eyes;
    const mine = w && w.by === null ? another(w.stand) : null;
    if (mine && a.by === 'person')
      return { ...base, state: 'yours', why: `You said ${w!.holds ? 'yes' : `no ("${w!.why}")`} before. ${mine}` };
    if (w && w.by === null && !mine) {
      const changed = await since(w.stand);
      if (!changed?.length)
        return {
          ...base,
          state: w.holds ? 'holds' : 'fails',
          says: 'me',
          why: w.why || 'You said so',
          unsure: changed === null,
        };
      if (a.by === 'person')
        return {
          ...base,
          state: 'yours',
          why: `You said ${w.holds ? 'yes' : `no ("${w.why}")`}, and it changed since: ${files(changed)}`,
        };
      // For the rest a no stays until something new is shown, and a yes is as old as what was shown.
      if (!w.holds) return { ...base, state: 'fails', says: 'me', why: w.why };
    }
    if (a.by === 'person') return { ...base, state: 'yours', why: 'Only you can say this one' };
    if (!s) return { ...base, why: a.by === 'speed' ? 'No frame times yet' : 'Nothing shown yet' };
    if (s.cant) return { ...base, state: 'skipped', why: s.cant };
    const other = another(s.stand);
    if (other) return { ...base, state: 'old', why: other };
    const said = w && w.by !== null ? w : null;
    if (said && !said.holds) return { ...base, state: 'fails', says: 'chat', who: said.who, why: said.why };
    const changed = await since(s.stand);
    if (changed?.length) return { ...base, state: 'old', why: `It changed since it was shown: ${files(changed)}` };
    const unsure = changed === null;
    if (s.speed)
      return {
        ...base,
        state: holdsSpeed(s.speed, a.fps!) ? 'holds' : 'fails',
        says: 'measured',
        why: speedWords(s.speed, a.fps),
        unsure,
      };
    if (said) return { ...base, state: 'holds', says: 'chat', who: said.who, why: said.why, unsure };
    return { ...base, state: 'look', why: "Somebody who didn't build it has to look at it", unsure };
  }

  /** What the engine said since this began, about each check it names. The worst one speaks for all. */
  private async runPoint(
    p: Proof,
    base: ProofPoint,
    { info, latest, eyes, folder, evidence }: Sight,
  ): Promise<ProofPoint> {
    if (!info) return { ...base, state: 'skipped', why: 'Nightport finds no game in this folder it can check' };
    const ids = base.checks.length ? base.checks : info.checks.filter((c) => c.quick && !c.blocked).map((c) => c.id);
    if (!ids.length)
      return { ...base, state: 'skipped', why: info.checks[0]?.blocked ?? 'This game has no check that can run here' };
    type Found = Pick<ProofPoint, 'state' | 'why' | 'at' | 'unsure'>;
    const found = await Promise.all(
      ids.map(async (id): Promise<Found> => {
        const none = { at: null, unsure: false };
        const check = info.checks.find((c) => c.id === id);
        if (!check) return { ...none, state: 'skipped', why: `This game has no check called ${id}` };
        const newest = latest.find((l) => l.result.id === id);
        const only = NARROWED.has(id) ? base.tests : undefined;
        const from = Math.max(p.createdAt, (only && base.since) || 0);
        // Each task can name its own tests, so another one's run in between takes nothing from this one's.
        // For all of them, a pass of some takes nothing from a full one, and hides no failure that came after it.
        const last = (
          only ? [newest?.byFilter.find((l) => l.result.ran?.filter === only)] : [newest?.failed, newest?.full, newest]
        ).find((l) => l && (l.result.startedAt ?? 0) >= from);
        // Tests that are named can run in a game whose own ones Nightport doesn't find.
        const blocked = only && check.blocked === NO_TESTS_FOUND ? null : check.blocked;
        if (!last && only && !blocked) {
          const ran = newest && (newest.result.startedAt ?? 0) >= from ? newest.result : null;
          return {
            ...none,
            state: 'missing',
            why:
              `${check.title} hasn't run with only ${only} since that was asked` +
              (ran?.ran ? `. Its last run was of ${ran.ran.filter || 'all of them'}` : ''),
          };
        }
        if (!last)
          return blocked
            ? { ...none, state: 'skipped', why: `${check.title} can't run here: ${blocked}` }
            : { ...none, state: 'missing', why: `${check.title} hasn't run since this began` };
        const { startedAt: at, state, summary, partly } = last.result;
        const changed = this.about(p, folder, evidence, filesFor(check.id, await eyes.changedSinceRun(last.runId)));
        const said = `${check.title}: ${summary}`;
        if (changed?.length)
          return {
            at,
            unsure: false,
            state: 'old',
            why: `${check.title} ${state === 'failed' ? 'failed' : 'passed'}, and it changed since: ${files(changed)}`,
          };
        if (state === 'failed')
          return {
            at,
            unsure: false,
            state: 'fails',
            why: only || last.runId === newest?.runId ? said : `${said}. Those tests haven't all passed since`,
          };
        if (only) {
          const lacks = scopeLacks(last.result, changed);
          const words = partly ? said : `${said}, of ${only} only`;
          return lacks
            ? { at, unsure: false, state: 'missing', why: `${words}. ${lacks}` }
            : { at, unsure: false, state: 'holds', why: words };
        }
        if (partly) return { at, unsure: false, state: 'missing', why: `${said}. All of them have to run` };
        return { at, unsure: changed === null, state: 'holds', why: said };
      }),
    );
    const worst = (['fails', 'missing', 'old', 'skipped', 'holds'] as const).find((s) =>
      found.some((f) => f.state === s),
    )!;
    const of = found.filter((f) => f.state === worst);
    return {
      ...base,
      checks: ids,
      state: worst,
      says: worst === 'holds' || worst === 'fails' ? 'measured' : null,
      why: of.map((f) => f.why).join('. '),
      at: Math.max(0, ...found.map((f) => f.at ?? 0)) || null,
      unsure: of.some((f) => f.unsure),
    };
  }

  /** The chat's own file, which the others here can open, or Nightport's copy when that was written over since. */
  private whereIs(p: Proof, s: Shown): string {
    try {
      if (hashOf(s.full!) === s.hash) return s.full!;
    } catch {
      // It is gone.
    }
    return path.join(this.folder(p), s.kept!);
  }

  private async listText(chat: ProofChat): Promise<string> {
    const open = this.begun(chat.projectId);
    if (!open.length)
      return `Nothing has to be shown right now.${this.d.teamOf(chat.id) ? '' : ' ask sets what your own work has to show.'}`;
    const look = this.looks();
    // Its own first, then what waits for somebody's eyes or hands.
    const mine = (p: Proof) => Number(this.builder(p) === chat.id);
    const some = [...open].sort((a, b) => mine(b) - mine(a)).slice(0, IN_TEXT);
    const texts = await Promise.all(
      some.map(async (p) => {
        const v = await this.view(p, look);
        const who = v.chatId === chat.id ? 'yours' : v.chatId === null ? 'nobody has it' : `built by chat ${v.chatId}`;
        return [
          `Proof ${v.id}${v.task === null ? '' : `, task ${v.task}`}, "${v.title}" (${who}): ${toModel(v)}.`,
          ...v.points.map((x) => {
            const s = x.state === 'look' && p.shown.find((y) => y.ask === x.n && y.kept);
            return s ? `${line(x)} Look at ${this.whereIs(p, s)}` : line(x);
          }),
        ].join('\n');
      }),
    );
    if (open.length > some.length) texts.push(`And ${open.length - some.length} more.`);
    return texts.join('\n\n');
  }
}

/** Why a run of just the named tests that passed is still no answer; '' when it is one. */
function scopeLacks({ ran }: GameCheckResult, changed: string[] | null): string {
  if (!ran?.passed) return 'No test ran';
  if (ran.unmatched.length) return `Nothing ran for ${ran.unmatched.join(', ')}`;
  if (ran.left) return `${ran.left} of them didn't run`;
  return changed === null ? 'Without git, nobody can tell which version of the game they ran on' : '';
}

/** The page says "you" to me. A model reads whom that is, or it takes itself for it. */
const toModel = (v: ProofView) => proofWords(v).replace(/\b(waits?) for you\b/, '$1 for the user');

/** One point, for a model. */
function line(x: ProofPoint): string {
  const who = x.says === 'measured' ? 'measured by Nightport' : x.says === 'me' ? "the user's word" : x.who;
  return (
    `${x.n}. ${wayWords(x)}: ${x.what}: ${STATE_WORDS[x.state]}${who ? ` (${who})` : ''}. ` +
    // The page says "you" to me; a model reads whom that is.
    end(x.why.replace(/^You said/, 'the user said').replace(/^Only you/, 'Only the user')) +
    (x.device ? ` On ${x.device}, as the chat that showed it says.` : '') +
    (x.unsure ? " Without git, whether it changed since can't be told." : '')
  );
}
