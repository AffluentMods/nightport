// A team on a folder: several chats build one project. One chat leads: it puts tasks on the team's work list, and Nightport sends each
// one to its builder as soon as that chat is free, what it comes after is accepted, and nobody else is in
// the same files. A builder needs no tool for it: the end of its turn is its report, which goes back to the
// lead to check. The list is kept in the database; nothing goes out after a restart until I say so.
// Only a tracked builder turn can use its lead's routine Auto decisions. Owner cards still need me.
// The words the models get are in team-words.ts, the tool and its arguments in team-tool.ts. No Electron imports.
import type { DatabaseSync } from 'node:sqlite';
import type { Chat, ChatWork, Team, TeamPause, TeamTask, TeamTaskState, TurnActivity } from '../shared/types';
import { UserError } from '../store/repo';
import type { Answer, TurnEnd } from './answers';
import { sharedFile, type TaskInput, type TeamArgs } from './team-tool';
import {
  type BuilderHealth,
  cap,
  healthWords,
  isStall,
  isStuck,
  listText,
  named,
  PAUSE_WORDS,
  resultText,
  stallLine,
  stallText,
  stillText,
  tally,
  taskText,
  teamReference,
} from './team-words';

import { howLong } from '../shared/activity-words';
import { MAX_BUILDERS, MAX_ACTIVE_BUILDERS } from '../shared/team-limits';
export { MAX_BUILDERS };
/** Tasks not accepted or dropped yet. */
export const MAX_OPEN_TASKS = 60;
/** Results a team brings its lead before it waits for a word from me. */
export const TEAM_LIMIT = 60;
/** Huddles for ideas a lead opens in a day without asking; past it the card shows again. */
export const IDEAS_A_DAY = 5;
/** How long nothing may move before the lead is told that nobody is working. */
export const STILL_MS = 5000;
/** Times in a row the lead is told so with nothing coming of it, before the team waits for me. */
export const MAX_NUDGES = 3;
/** How long a task may be out after its turn is over and brought no report: longer than answers.ts waits for a command. */
export const LOST_MS = 5 * 60_000;
/** Not looked for this long (the PC slept, the team was paused): what was timed before doesn't count. */
export const LOOK_GAP_MS = 30_000;
/** How often a lead hears of the same turn, when it goes on in between and stands still again. */
export const MAX_STALL_WORDS = 3;
/** How often a team with a limit on the weekly plan is held against it. */
export const PLAN_EVERY_MS = 60_000;
/** What is kept of a report on the list (the lead gets all of it). */
const REPORT_KEPT = 2000;

interface TeamRow {
  id: number;
  project_id: number;
  folder_id: number | null;
  lead_id: number | null;
  ideas: number;
  paused: TeamPause | null;
  plan_first: number;
  stop_at: number | null;
}
interface TaskRow {
  n: number;
  title: string;
  brief: string;
  files: string;
  after_tasks: string;
  chat_id: number | null;
  state: TeamTaskState;
  note: string | null;
  work: string | null;
}

const OPEN: readonly TeamTaskState[] = ['waiting', 'doing', 'check', 'stuck'];
export const isOpen = (t: Pick<TeamTask, 'state'>) => OPEN.includes(t.state);

type TaskChange = Partial<
  Pick<TeamTask, 'title' | 'brief' | 'files' | 'after' | 'chatId' | 'state' | 'note' | 'report'>
>;

/** The teams, their chats and their work lists, as they are kept. */
export class TeamStore {
  constructor(private readonly db: DatabaseSync) {}

  /**
   * The teams that are going, oldest first. A chat I archived or moved to another project isn't on it any
   * more. `everywhere` counts the ones of projects I took off the list too.
   */
  all(everywhere = false): Team[] {
    const rows = this.db
      .prepare(
        `SELECT t.id, t.project_id, t.folder_id, t.ideas, t.paused, t.plan_first, t.stop_at, c.id AS lead_id
           FROM teams t
           JOIN projects p ON p.id = t.project_id
           LEFT JOIN chats c ON c.id = t.lead_chat_id AND c.archived_at IS NULL AND c.project_id = t.project_id
          WHERE t.ended_at IS NULL AND (? OR p.archived_at IS NULL)
          ORDER BY t.id`,
      )
      .all(everywhere ? 1 : 0) as unknown as TeamRow[];
    return rows.map((r) => this.toTeam(r));
  }

  get(id: number): Team {
    const team = this.all().find((t) => t.id === id);
    if (!team) throw new UserError('That team is over.');
    return team;
  }

  /** The team a chat is on. */
  of(chatId: number): Team | null {
    return this.all().find((t) => t.leadChatId === chatId || t.builders.includes(chatId)) ?? null;
  }

  private toTeam(r: TeamRow): Team {
    const builders = this.db
      .prepare(
        `SELECT m.chat_id, m.job, m.about FROM team_members m JOIN chats c ON c.id = m.chat_id
          WHERE m.team_id = ? AND c.archived_at IS NULL AND c.project_id = ? ORDER BY m.ord`,
      )
      .all(r.id, r.project_id) as { chat_id: number; job: string | null; about: string | null }[];
    const tasks = this.db.prepare('SELECT * FROM team_tasks WHERE team_id = ? ORDER BY n').all(r.id);
    return {
      id: r.id,
      projectId: r.project_id,
      folderId: r.folder_id,
      leadChatId: r.lead_id,
      builders: builders.map((b) => b.chat_id),
      jobs: Object.fromEntries(
        builders.flatMap((b) => (b.job ? [[b.chat_id, { name: b.job, about: b.about ?? '' }]] : [])),
      ),
      ideas: r.ideas === 1,
      paused: r.plan_first === 1 ? 'plan' : r.paused,
      stopAt: r.stop_at,
      tasks: (tasks as unknown as TaskRow[]).map((t) => ({
        n: t.n,
        title: t.title,
        brief: t.brief,
        files: JSON.parse(t.files) as string[],
        after: JSON.parse(t.after_tasks) as number[],
        chatId: t.chat_id,
        state: t.state,
        note: t.note,
        report: t.work,
        holds: null,
      })),
    };
  }

  create(t: {
    projectId: number;
    folderId: number | null;
    leadChatId: number;
    builders: number[];
    ideas: boolean;
    planFirst?: boolean;
    stopAt?: number | null;
  }): Team {
    const { id } = this.db
      .prepare(
        `INSERT INTO teams (project_id, folder_id, lead_chat_id, ideas, plan_first, stop_at)
         VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .get(t.projectId, t.folderId, t.leadChatId, t.ideas ? 1 : 0, t.planFirst ? 1 : 0, t.stopAt ?? null) as {
      id: number;
    };
    for (const b of t.builders) this.addBuilder(id, b);
    return this.get(id);
  }

  addBuilder(id: number, chatId: number): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO team_members (team_id, chat_id, ord)
         VALUES (?, ?, (SELECT COALESCE(MAX(ord), 0) + 1 FROM team_members WHERE team_id = ?))`,
      )
      .run(id, chatId, id);
  }

  removeBuilder(id: number, chatId: number): void {
    this.db.prepare('DELETE FROM team_members WHERE team_id = ? AND chat_id = ?').run(id, chatId);
  }

  setJob(id: number, chatId: number, name: string, about: string): void {
    this.db
      .prepare('UPDATE team_members SET job = ?, about = ? WHERE team_id = ? AND chat_id = ?')
      .run(name, about, id, chatId);
  }

  /** When its lead opened huddles for ideas without asking me, the latest ones. */
  ideasAt(id: number): number[] {
    const row = this.db.prepare('SELECT ideas_at FROM teams WHERE id = ?').get(id) as { ideas_at: string } | undefined;
    return row ? (JSON.parse(row.ideas_at) as number[]) : [];
  }

  setIdeasAt(id: number, at: readonly number[]): void {
    this.db.prepare('UPDATE teams SET ideas_at = ? WHERE id = ?').run(JSON.stringify(at), id);
  }

  setLead(id: number, chatId: number): void {
    this.db.prepare('UPDATE teams SET lead_chat_id = ? WHERE id = ?').run(chatId, id);
  }

  setIdeas(id: number, on: boolean): void {
    this.db.prepare('UPDATE teams SET ideas = ? WHERE id = ?').run(on ? 1 : 0, id);
  }

  /** With null it goes on, and a plan that waited for my yes has it. */
  setPaused(id: number, why: Exclude<TeamPause, 'plan'> | null): void {
    this.db.prepare(`UPDATE teams SET paused = ?${why ? '' : ', plan_first = 0'} WHERE id = ?`).run(why, id);
  }

  setStopAt(id: number, percent: number | null): void {
    this.db.prepare('UPDATE teams SET stop_at = ? WHERE id = ?').run(percent, id);
  }

  end(id: number): void {
    this.db.prepare("UPDATE teams SET ended_at = datetime('now') WHERE id = ?").run(id);
  }

  addTask(id: number, t: TaskInput): number {
    const { n } = this.db
      .prepare(
        `INSERT INTO team_tasks (team_id, n, title, brief, files, after_tasks, chat_id)
         VALUES (?, (SELECT COALESCE(MAX(n), 0) + 1 FROM team_tasks WHERE team_id = ?), ?, ?, ?, ?, ?) RETURNING n`,
      )
      .get(id, id, t.title, t.brief, JSON.stringify(t.files), JSON.stringify(t.after), t.to) as { n: number };
    return n;
  }

  setTask(id: number, n: number, t: TaskChange): void {
    const set: Record<string, string | number | null> = {};
    if (t.title !== undefined) set.title = t.title;
    if (t.brief !== undefined) set.brief = t.brief;
    if (t.files !== undefined) set.files = JSON.stringify(t.files);
    if (t.after !== undefined) set.after_tasks = JSON.stringify(t.after);
    if (t.chatId !== undefined) set.chat_id = t.chatId;
    if (t.state !== undefined) set.state = t.state;
    if (t.note !== undefined) set.note = t.note;
    if (t.report !== undefined) set.work = t.report;
    const keys = Object.keys(set);
    if (!keys.length) return;
    this.db
      .prepare(
        `UPDATE team_tasks SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now')
          WHERE team_id = ? AND n = ?`,
      )
      .run(...keys.map((k) => set[k]!), id, n);
  }
}

/** What a game's tasks have to show before they are accepted (electron/games/proof.ts). */
export interface TaskProofs {
  handedOut(team: Pick<Team, 'id' | 'projectId'>, n: number, title: string, proof: TaskInput['proof']): void;
  /** For the lead, when nothing it asked for shows the game running. */
  hint(asked: readonly TaskInput['proof'][]): string;
  forBuilder(teamId: number, n: number): string;
  forLead(teamId: number, n: number): string;
  /** Null when a task may go back to its builder; what the lead hears instead when it did too often. */
  mayGoBack(teamId: number, n: number): string | null;
  /** One that was accepted already has to show it all again. */
  wentBack(teamId: number, n: number): void;
  startsOver(teamId: number, n: number): void;
  dropped(teamId: number, n: number): void;
  teamOver(teamId: number): void;
}

/** What a chat's running turn shows of itself. */
export interface TurnSigns {
  activity: TurnActivity;
  /** When it began that. */
  since: number;
  /** Cards in that chat that wait for me. */
  cards: number;
  /** Something it started and waits for still runs, such as a subagent or a command beside others. */
  tasks: boolean;
}

/** The signs of a chat's turn, from what the task board knows of it (tasks.ts) and its cards that wait. */
export function turnSigns(work: Pick<ChatWork, 'turn' | 'running'>, cards: number): TurnSigns | null {
  if (!work.turn) return null;
  return {
    activity: work.turn.activity,
    since: work.turn.activitySince,
    cards,
    // A command left running in the background (a dev server) says nothing about the turn.
    tasks: work.running.some((r) => r.kind !== 'shell' || !r.background),
  };
}

export interface TeamDeps {
  /** The chat, or null when it's gone or archived. */
  chat(id: number): Chat | null;
  /** Nothing going on in it and nothing waiting there: it can take a task. */
  free(id: number): boolean;
  /** Sends the task to the builder as the lead's message; the message it became. It throws when it can't. */
  send(lead: Chat, builder: Chat, text: string): number;
  /** Calls finished() once the chat's turn on this message is over. */
  watch(chatId: number, item: number): void;
  /** The message the chat's latest turn is for, and whether that turn still runs. */
  turn(chatId: number): { item: number | null; busy: boolean };
  /** How the turn on a message ended; null while it runs. */
  ended(item: number): TurnEnd | null;
  /** Starts a builder's next turn on the task it has, with what it waited for; the message it became. It throws when it can't. */
  resume?(builder: Chat, text: string): number;
  /** Subagents of the chat still work: they wake it when they are done. */
  helpers(chatId: number): boolean;
  /** What the chat's running turn is at; null when none runs. Left out, a running turn is never taken for stalled. */
  signs?(chatId: number): TurnSigns | null;
  /** I stopped the chat's last turn, and it has done nothing since. */
  stopped(chatId: number): boolean;
  /** Ends a turn that fell silent. False when it gives signs again: then nothing was done. */
  endSilent?(chatId: number): boolean;
  /** What a busy chat works on, and how long it has been silent, in words for its lead. */
  busyWith?(chatId: number): string;
  /** Tells the lead something, in its queue; quiet leaves it there without starting a turn. */
  tellLead(lead: Chat, from: Chat, about: string, text: string, quiet: boolean): void;
  /** A message of Nightport's own to the lead, which starts a turn. */
  nudge(lead: Chat, text: string): void;
  /** The fullest weekly plan its chats run on, and whose it is; null when none says. */
  weekUsed(team: Team): Promise<{ percent: number; whose: string } | null>;
  /** Something of the team's I should see: a line in the lead's chat and a Windows notification. */
  alert(lead: Chat, text: string): void;
  /** A builder has a new standing job from its lead: it hears of it, and its name follows. */
  jobGiven(team: Team, chatId: number, was: string | null): void;
  changed(team: Team): void;
  /** Null for a team whose project is no game. */
  proofs?(team: Pick<Team, 'projectId'>): TaskProofs | null;
  log(event: string, data: Record<string, unknown>): void;
}

const CLOSED_NOTE =
  'It was cut off halfway, when Nightport or the project was closed. Look at what is there already, then go on from it.';
const LEFT_NOTE =
  'Another chat began this and left the team before it was done. Look at what is there already, then go on from it.';
/** A note with one of these on it once, whatever it said before. */
const withNote = (note: string | null, add: string) =>
  [note?.replace(CLOSED_NOTE, '').replace(LEFT_NOTE, '').trim(), add].filter(Boolean).join('\n\n');

/** A run of the game's checks that a builder asked for, until it has the result. */
interface Check {
  run: string;
  /** The message its turn was for when it asked. */
  item: number | null;
  /** Its tool call still waits, and answers it when the run ends in that same turn. */
  tool: boolean;
  /** The result, once the run ended. */
  text: string | null;
}

/** A task that is out: which one, and the chat that has it. */
interface Out {
  team: number;
  n: number;
  chatId: number;
  /** The checks it hasn't heard the result of: until then the end of a turn is no report. */
  checks?: Check[];
  /** Its turn is over and it waits for them. The task, and its files, stay its own. */
  parked?: boolean;
  /** I stopped it on this task, rather than its turn failing. */
  stopped?: boolean;
  /** I stopped its turn to say something: how that turn ended waits here until my message has gone. */
  held?: boolean;
  answer?: Answer;
  /** That message of mine is what stopped the turn: it goes on with it, so this was no Stop. */
  steered?: boolean;
  /** The result of a run that ended in the moment between the two, once its team is over. */
  missed?: string;
}

/** A task that is out, as it was last looked at. */
interface Watched {
  /** The chat, the message its turn is for, and whether it works. A new one starts the clock again. */
  turn: string;
  works: boolean;
  since: number;
  seen: number;
  /** The lead was told that it stands still, and how often for this turn. */
  told: boolean;
  times: number;
}

/** The list as far as the lead can move it: the same twice means nothing happened in between. */
const shape = (team: Team) => JSON.stringify(team.tasks.map((t) => [t.n, t.state, t.chatId, t.after]));

/** Hands out the work of every team that's going, one task per builder at a time. */
export class Teams {
  readonly store: TeamStore;
  /** The task each message carried, for when its answer comes. */
  private readonly sent = new Map<number, Out>();
  /** Builders that get nothing more for now, and why: their last turn failed, or I stopped it. */
  private readonly resting = new Map<number, string>();
  /** The task a builder failed or was stopped on: what I say to it next goes on with that one. */
  private readonly broke = new Map<number, Out>();
  /**
   * Runs of game checks that builders wait for: who, and for which team. Each ends once. Null for one that waits
   * no more, since the task isn't its own by now: the result starts nothing there.
   */
  private readonly checking = new Map<string, Map<number, number | null>>();
  /** Results that came as Send now had a chat stopped, by chat: they follow what I sent. */
  private readonly missed = new Map<number, string>();
  /** Results since I last wrote to the team. */
  private readonly results = new Map<number, number>();
  /** The list as it stood still, since when, and whether the lead was told about it. */
  private readonly still = new Map<number, { shape: string; since: number; told: boolean }>();
  /** Times in a row the lead was told that nobody works, with no result since. */
  private readonly nudged = new Map<number, number>();
  /** The tasks that are out, by team and number: how long each has been as it is. */
  private readonly watched = new Map<string, Watched>();
  /** When a team's weekly plan was last looked at. */
  private readonly planSeen = new Map<number, number>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    db: DatabaseSync,
    private readonly d: TeamDeps,
    private readonly now: () => number = Date.now,
    private readonly everyMs = 1000,
  ) {
    this.store = new TeamStore(db);
  }

  /** At startup: what was being built when Nightport closed goes back on the list, and nothing goes out until I say so. */
  recover(): void {
    for (const team of this.store.all(true)) this.putBack(team);
  }

  /** Before I take a project off the list, which closes its chats: its team is as it is after a restart. */
  shelve(projectId: number): void {
    for (const team of this.store.all()) if (team.projectId === projectId) this.putBack(team);
  }

  private putBack(team: Team): void {
    for (const [item, s] of this.sent) if (s.team === team.id) this.sent.delete(item);
    // Nor does one I stopped go on with what it had, or hear of checks from before.
    for (const [chatId, s] of this.broke) if (s.team === team.id) this.broke.delete(chatId);
    this.unheard(team.id);
    if (!team.tasks.some(isOpen)) return;
    for (const t of team.tasks)
      if (t.state === 'doing')
        this.store.setTask(team.id, t.n, { state: 'waiting', note: withNote(t.note, CLOSED_NOTE) });
    if (!team.paused) this.store.setPaused(team.id, 'closed');
  }

  list(): Team[] {
    return this.store.all().map((t) => this.withHolds(t));
  }

  get(id: number): Team {
    return this.withHolds(this.store.get(id));
  }

  /** The team a chat is on. */
  of(chatId: number): Team | null {
    return this.store.of(chatId);
  }

  /** The other chats on a chat's team, the lead first. */
  mates(chatId: number): number[] {
    const t = this.store.of(chatId);
    return t ? [...(t.leadChatId === null ? [] : [t.leadChatId]), ...t.builders].filter((c) => c !== chatId) : [];
  }

  /** The team this chat leads. */
  ledBy(chatId: number): Team | null {
    const t = this.store.of(chatId);
    return t?.leadChatId === chatId ? t : null;
  }

  // ---------- What I do ----------

  setPaused(id: number, paused: boolean, startPlan = false): Team {
    const team = this.store.get(id);
    if (startPlan && (paused || team.paused !== 'plan'))
      throw new UserError('This team is no longer waiting for plan approval.');
    if (team.paused === 'plan' && !paused) {
      if (!startPlan) throw new UserError('Review the plan and press Start building.');
      if (!team.tasks.some(isOpen)) throw new UserError('Wait for the lead to add tasks to the plan.');
      if (team.leadChatId === null || this.d.turn(team.leadChatId).busy)
        throw new UserError('Wait for the lead to finish writing the plan, then press Start building.');
    }
    this.store.setPaused(id, paused ? 'me' : null);
    this.d.log('team_paused', { id, paused, startPlan });
    if (!paused) {
      this.fresh(team);
      this.start();
      this.look();
      // Left with work only the lead can move on: it's told now, not after a while of standing still.
      const now = this.get(id);
      if (!now.paused && now.tasks.some(isOpen) && !now.tasks.some((t) => t.state === 'doing'))
        this.wake(now, 'the user told the team to go on. ');
    }
    return this.tell(id);
  }

  /** I wrote to a chat: on a team, its limit starts over, and one that waited for me goes on. */
  wrote(chatId: number): void {
    // What I stopped is over once I ask for something else, and with its team gone nothing can go on with it.
    if (this.d.stopped(chatId))
      for (const who of this.checking.values()) {
        const id = who.get(chatId);
        if (typeof id === 'number' && this.isOver(id)) who.set(chatId, null);
      }
    const rested = this.resting.delete(chatId);
    const team = this.store.of(chatId);
    if (!team) return;
    this.results.delete(team.id);
    this.nudged.delete(team.id);
    // One I paused myself stays paused until I press Go on, and a plan waits for my yes to it.
    if (team.leadChatId !== chatId || !team.paused || team.paused === 'me' || team.paused === 'plan') {
      if (rested) this.tell(team.id);
      return;
    }
    this.store.setPaused(team.id, null);
    this.fresh(team);
    this.start();
    this.tell(team.id);
  }

  private fresh(team: Team): void {
    this.results.delete(team.id);
    this.nudged.delete(team.id);
    this.still.delete(team.id);
    for (const b of team.builders) this.resting.delete(b);
  }

  setIdeas(id: number, on: boolean): Team {
    this.store.get(id);
    this.store.setIdeas(id, on);
    return this.tell(id);
  }

  /** Another chat leads from now on. A builder that takes over stops building; the old lead leaves the team. */
  setLead(id: number, chatId: number): Team {
    this.store.get(id);
    this.store.removeBuilder(id, chatId);
    this.store.setLead(id, chatId);
    return this.membersChanged(id);
  }

  addBuilder(id: number, chatId: number): Team {
    if (this.store.get(id).builders.length >= MAX_BUILDERS)
      throw new UserError(`A team has up to ${MAX_BUILDERS} builders.`);
    this.store.addBuilder(id, chatId);
    return this.membersChanged(id);
  }

  removeBuilder(id: number, chatId: number): Team {
    this.store.removeBuilder(id, chatId);
    return this.membersChanged(id);
  }

  /**
   * The open work of a builder that left goes to whoever is free. What it is building this moment it
   * finishes first (finished() has the rest): two chats would be in the same files otherwise. One that only
   * waits for its checks builds nothing: look() lets its task go (settle).
   */
  membersChanged(id: number): Team {
    const team = this.store.get(id);
    for (const t of team.tasks) {
      if (!isOpen(t) || (t.chatId === null ? t.state !== 'doing' : team.builders.includes(t.chatId))) continue;
      if (t.state === 'check') this.store.setTask(id, t.n, { chatId: null });
      else if (t.state !== 'doing') this.store.setTask(id, t.n, { chatId: null, state: 'waiting' });
      else if (t.chatId === null || !this.d.chat(t.chatId)) this.leave(id, t);
    }
    for (const [chatId, s] of this.broke)
      if (s.team === id && !team.builders.includes(chatId)) {
        this.broke.delete(chatId);
        this.unheard(id, chatId);
      }
    this.start();
    this.look();
    return this.tell(id);
  }

  end(id: number): void {
    const team = this.store.get(id);
    this.store.end(id);
    // One I stopped can't go on with its task now, so its old result is nothing to whatever I ask it next.
    for (const [chatId, s] of this.broke)
      if (s.team === id) {
        this.broke.delete(chatId);
        if (s.stopped) this.unheard(id, chatId);
      }
    this.d.proofs?.(team)?.teamOver(id);
    this.d.log('team_ended', { id });
    this.d.changed(team);
  }

  /** A task whose chat is gone, or left the team with it unfinished. */
  private leave(id: number, t: TeamTask): void {
    this.store.setTask(id, t.n, { state: 'waiting', chatId: null, note: withNote(t.note, LEFT_NOTE) });
  }

  /** What a team's builders, or one of them, still wait for is no longer theirs to hear. */
  private unheard(id: number, chatId?: number): void {
    for (const who of this.checking.values())
      for (const [c, team] of who) if (team === id && (chatId === undefined || c === chatId)) who.set(c, null);
  }

  private isOver(id: number): boolean {
    return !this.store.all(true).some((t) => t.id === id);
  }

  /** The lead opens a huddle for ideas: without my card while I allow it and the day's number isn't used up. */
  mayAskForIdeas(chatId: number): boolean {
    const team = this.ledBy(chatId);
    if (!team?.ideas) return false;
    const day = this.now() - 24 * 3600_000;
    return this.store.ideasAt(team.id).filter((t) => t > day).length < IDEAS_A_DAY;
  }

  askedForIdeas(chatId: number): void {
    const team = this.ledBy(chatId);
    if (team) this.store.setIdeasAt(team.id, [...this.store.ideasAt(team.id), this.now()].slice(-20));
  }

  // ---------- The tool ----------

  run(chatId: number, args: TeamArgs): string {
    const team = this.store.of(chatId);
    if (!team) throw new UserError("This chat isn't on a team.");
    if (args.action === 'list')
      return listText(
        this.withHolds(team),
        chatId,
        (id) => this.d.chat(id),
        this.stateOf(team),
        team.leadChatId === chatId ? this.stalls(team).map((s) => s.line) : [],
      );
    if (team.leadChatId !== chatId)
      throw new UserError(
        `Only the team's lead${team.leadChatId === null ? '' : ` (chat ${team.leadChatId})`} changes the work list. ` +
          'Put what you found in your report, or message_chat the lead.',
      );
    if (args.action === 'hand_out') return this.handOut(team, args.tasks);
    if (args.action === 'job') {
      this.builder(team, args.to);
      this.store.setJob(team.id, args.to, args.name, args.about);
      this.d.jobGiven(this.store.get(team.id), args.to, team.jobs[args.to]?.name ?? null);
      this.tell(team.id);
      return `Chat ${args.to} is your ${args.name} now. It hears of it with its next message.`;
    }
    const t = this.task(team, args.task);
    // Its turn is over and nothing came of it, or it hangs: the lead decides about it as about any that is stuck.
    const freed = t.state === 'doing' ? this.letGo(team, t) : '';
    const doing = t.state === 'doing';
    /** What is done to the list ends no turn: the lead must know that the chat isn't free. */
    const busy =
      freed ||
      (!doing && t.chatId !== null && this.d.turn(t.chatId).busy
        ? ` Chat ${t.chatId} is still busy${this.busyWords(t.chatId)}. This doesn't stop it: it takes a new task only once ` +
          'that turn is over, and the user can stop it there.'
        : '');
    const how = doing ? healthWords(this.health(team, t)) : '';
    const proofs = this.d.proofs?.(team) ?? null;
    switch (args.action) {
      case 'accept':
        if (doing || t.state === 'waiting')
          throw new UserError(`${cap(named(t))} isn't finished: it is ${doing ? `being built${how}` : 'waiting'}.`);
        this.store.setTask(team.id, t.n, { state: 'done', note: null });
        return this.after(team, `Accepted ${named(t)}.${busy}`);
      case 'send_back':
        if (doing)
          throw new UserError(
            `${cap(named(t))} is being built right now${how}: message_chat chat ${t.chatId} instead.`,
          );
        {
          const no = proofs?.mayGoBack(team.id, t.n);
          if (no) throw new UserError(no);
        }
        // An answer to one that is stuck is no round: nothing of it was shown to be wrong.
        if (t.state === 'check' || t.state === 'done') proofs?.wentBack(team.id, t.n);
        if (t.chatId !== null) this.resting.delete(t.chatId);
        this.store.setTask(team.id, t.n, { state: 'waiting', note: args.note });
        return this.after(team, `${cap(named(t))} goes back with your note.${busy}`);
      case 'drop': {
        if (doing)
          throw new UserError(
            `${cap(named(t))} is being built right now${how}, and dropping it wouldn't stop chat ${t.chatId}, which is busy` +
              `${t.chatId === null ? '' : this.busyWords(t.chatId)}: message_chat it to stop first.`,
          );
        if (t.state === 'done') throw new UserError(`${cap(named(t))} is accepted already.`);
        const next = team.tasks.filter((o) => isOpen(o) && o.after.includes(t.n)).map((o) => o.n);
        this.store.setTask(team.id, t.n, { state: 'dropped' });
        proofs?.dropped(team.id, t.n);
        return this.after(
          team,
          `Dropped ${named(t)}.${busy}${next.length ? ` What came after it (${next.join(', ')}) no longer waits for it.` : ''}`,
        );
      }
      case 'change': {
        if (t.state !== 'waiting' && t.state !== 'stuck')
          throw new UserError(
            `${cap(named(t))} has gone out already${how}: message_chat its builder, or send it back once it reports.`,
          );
        const { to, proof, ...rest } = args.change;
        if (to) this.builder(team, to);
        if (rest.after) this.checkAfter(team.tasks, t.n, rest.after);
        const goesTo = to ?? t.chatId;
        if (goesTo !== null) this.resting.delete(goesTo);
        this.store.setTask(team.id, t.n, { ...rest, ...(to ? { chatId: to } : {}), state: 'waiting' });
        proofs?.handedOut(team, t.n, rest.title ?? t.title, proof);
        if ((to && to !== t.chatId) || rest.brief) proofs?.startsOver(team.id, t.n);
        return this.after(team, `Changed ${named({ n: t.n, title: rest.title ?? t.title })}.${busy}`);
      }
    }
  }

  private busyWords(chatId: number): string {
    const on = this.d.busyWith?.(chatId);
    return on ? ` with ${on}` : '';
  }

  private handOut(team: Team, tasks: TaskInput[]): string {
    if (!team.builders.length)
      throw new UserError('This team has no builders left. the user can add one on the Crew page.');
    if (team.tasks.filter(isOpen).length + tasks.length > MAX_OPEN_TASKS)
      throw new UserError(`The list holds ${MAX_OPEN_TASKS} open tasks. Accept or drop some first.`);
    const first = Math.max(0, ...team.tasks.map((t) => t.n)) + 1;
    // Everything is checked before the first one is written, so a slip in the last leaves no half a plan.
    tasks.forEach((t, i) => {
      if (t.to !== null) this.builder(team, t.to);
      const wrong = t.after.find((n) => n >= first + i || (n < first && !team.tasks.some((o) => o.n === n)));
      if (wrong !== undefined)
        throw new UserError(
          `"${t.title}" would be task ${first + i}, so it can't come after ${wrong}: after takes tasks before it on ` +
            `the list. New ones here start at ${first}. Nothing was handed out.`,
        );
    });
    const made = tasks.map((t) => this.store.addTask(team.id, t));
    this.d.log('team_handed_out', { id: team.id, tasks: made.length });
    const proofs = this.d.proofs?.(team) ?? null;
    made.forEach((n, i) => proofs?.handedOut(team, n, tasks[i]!.title, tasks[i]!.proof));
    const hint = proofs?.hint(tasks.map((t) => t.proof));
    const said = `On the list: ${made.map((n, i) => `${n} "${tasks[i]!.title}"`).join(', ')}.`;
    return this.after(team, hint ? `${said} ${hint}` : said);
  }

  private builder(team: Team, chatId: number): void {
    if (!team.builders.includes(chatId))
      throw new UserError(
        `Chat ${chatId} doesn't build on this team. Its builders are ${team.builders.join(', ') || 'none'}.`,
      );
  }

  private task(team: Team, n: number): TeamTask {
    const t = team.tasks.find((x) => x.n === n);
    if (!t) throw new UserError(`There is no task ${n} on the list.`);
    if (t.state === 'dropped') throw new UserError(`${cap(named(t))} was dropped.`);
    return t;
  }

  /** What a task comes after: tasks on the list, and never in a circle. */
  private checkAfter(tasks: readonly TeamTask[], n: number, after: readonly number[]): void {
    const seen = new Set<number>();
    const walk = (x: number): void => {
      if (x === n) throw new UserError(`Task ${n} can't come after itself.`);
      if (seen.has(x)) return;
      seen.add(x);
      const t = tasks.find((o) => o.n === x);
      if (!t) throw new UserError(`There is no task ${x} on the list.`);
      t.after.forEach(walk);
    };
    after.forEach(walk);
  }

  /** What the lead hears after a change: what went out because of it, and how the list stands. */
  private after(team: Team, said: string): string {
    const before = new Set(team.tasks.filter((t) => t.state === 'doing').map((t) => t.n));
    this.start();
    this.look();
    const now = this.tell(team.id);
    const out = now.tasks.filter((t) => t.state === 'doing' && !before.has(t.n));
    return [
      said,
      out.length
        ? `Sent, and being built now: ${out.map((t) => `${t.n} by ${t.chatId === null ? 'unassigned' : teamReference(now, t.chatId, (c) => this.d.chat(c))}`).join(', ')}.`
        : '',
      now.paused ? PAUSE_WORDS[now.paused] : '',
      `The list: ${tally(now.tasks)}.`,
      !now.paused && team.tasks.some(isOpen) && !now.tasks.some(isOpen)
        ? 'Check the original goal against the actual result, including any outstanding integration and verification. Continue authorized unfinished work now. If complete, report the evidence. If blocked, explain exactly what is needed. Do not invent more work.'
        : now.tasks.some((t) => t.state === 'doing')
          ? 'Reports arrive automatically. Continue independent work now. End your turn only if you need to wait for reports.'
          : '',
    ]
      .filter(Boolean)
      .join(' ');
  }

  // ---------- Handing out ----------

  /** Why a chat gets nothing for now: I paused it or stopped it, or its last turn failed. */
  private off(chatId: number): string | null {
    return this.d.chat(chatId)?.pausedAt ? 'its chat is paused' : (this.resting.get(chatId) ?? null);
  }

  /** Why a waiting task can't go out yet. `offs`: the builders that get nothing for now. */
  private holds(team: Team, t: TeamTask, offs: ReadonlyMap<number, string | null>): string | null {
    if (team.tasks.filter((o) => o.state === 'doing').length >= MAX_ACTIVE_BUILDERS)
      return `waiting for one of the ${MAX_ACTIVE_BUILDERS} active builders to finish`;
    if (team.leadChatId === null) return 'the team has no lead';
    if (this.d.chat(team.leadChatId)?.pausedAt) return 'the lead is paused';
    const open = t.after.filter((n) => team.tasks.some((o) => o.n === n && isOpen(o)));
    if (open.length) return `after ${open.join(' and ')}`;
    for (const o of team.tasks) {
      const shared = o.state === 'doing' ? sharedFile(t.files, o.files) : null;
      if (shared) return `${o.n} is in ${shared === '.' ? 'the same files' : shared}`;
    }
    // Meant for a chat that left the team meanwhile: whoever is free takes it.
    if (t.chatId === null || !offs.has(t.chatId))
      return [...offs.values()].every((why) => why !== null) ? 'no builder can take work now' : null;
    return (
      offs.get(t.chatId) ??
      (team.tasks.some((o) => o.state === 'doing' && o.chatId === t.chatId) ? 'its chat is on another task' : null)
    );
  }

  private offs(team: Team): Map<number, string | null> {
    return new Map(team.builders.map((b) => [b, this.off(b)]));
  }

  private withHolds(team: Team): Team {
    if (!team.tasks.some((t) => t.state === 'waiting')) return team;
    const offs = this.offs(team);
    return {
      ...team,
      tasks: team.tasks.map((t) => (t.state === 'waiting' ? { ...t, holds: this.holds(team, t, offs) } : t)),
    };
  }

  /** What each builder is at, for the list. */
  private stateOf(team: Team): (chatId: number) => string {
    return (id) => {
      const t = team.tasks.find((o) => o.state === 'doing' && o.chatId === id);
      if (t) return `on ${t.n}${healthWords(this.health(team, t))}`;
      return this.off(id) ?? (this.d.free(id) ? 'free' : 'busy with something else');
    };
  }

  // ---------- A builder that may stand still ----------

  /** The task's turn as it is this moment, and whether anything there works or is about to. */
  private turnOf(t: TeamTask): { turn: string; works: boolean } {
    if (t.chatId === null) return { turn: '', works: false };
    const { item, busy } = this.d.turn(t.chatId);
    const works =
      busy ||
      this.d.helpers(t.chatId) ||
      (this.d.chat(t.chatId) !== null && !this.d.free(t.chatId)) ||
      Boolean([...this.sent.values()].find((s) => s.chatId === t.chatId && (s.parked || s.held)));
    return { turn: `${t.chatId}:${item ?? ''}`, works };
  }

  /** Times what a team has out. Nothing is judged by a moment nobody looked: a PC that slept is no stall. */
  private observe(team: Team): void {
    const now = this.now();
    const out = new Set<string>();
    for (const t of team.tasks) {
      if (t.state !== 'doing') continue;
      const key = `${team.id}:${t.n}`;
      out.add(key);
      const { turn, works } = this.turnOf(t);
      const was = this.watched.get(key);
      if (was?.turn !== turn) this.watched.set(key, { turn, works, since: now, seen: now, told: false, times: 0 });
      else {
        if (was.works !== works || now - was.seen > LOOK_GAP_MS) was.since = now;
        was.works = works;
        was.seen = now;
        if (was.told && !isStall(this.health(team, t))) was.told = false;
      }
    }
    for (const key of this.watched.keys()) if (key.startsWith(`${team.id}:`) && !out.has(key)) this.watched.delete(key);
  }

  /**
   * How the builder of a task that is out stands. A card of mine, a pause, a long command, subagents and game checks
   * are no stall, however long they take: only a turn without any sign of life (silence.ts says when), or one that is
   * over and brought nothing.
   */
  health(team: Team, t: TeamTask): BuilderHealth {
    const now = this.now();
    const { turn, works } = this.turnOf(t);
    const seen = this.watched.get(`${team.id}:${t.n}`);
    const since = seen?.turn === turn && seen.works === works && now - seen.seen <= LOOK_GAP_MS ? seen.since : now;
    const id = t.chatId;
    if (id !== null) {
      const out = this.outOf(id)?.[1];
      // Parked, or its tool call waits for the result.
      if (out?.parked || out?.checks?.some((c) => c.tool && c.text === null)) return { kind: 'checks' };
      const signs = this.d.turn(id).busy ? (this.d.signs?.(id) ?? null) : null;
      if (signs && (signs.cards > 0 || signs.activity.kind === 'waiting')) return { kind: 'card' };
      if (this.d.chat(id)?.pausedAt) return { kind: 'paused' };
      if (signs?.activity.kind === 'quiet') {
        const { was, tool } = signs.activity;
        return { kind: 'quiet', was, ...(tool ? { tool } : {}), ms: Math.max(0, now - signs.activity.since) };
      }
      if (this.d.helpers(id) || signs?.tasks) return { kind: 'helpers' };
      if (signs?.activity.kind === 'tool')
        return { kind: 'step', tool: signs.activity.tool, ms: Math.max(0, now - signs.since) };
      if (this.d.turn(id).busy) return { kind: 'working' };
      if (works) return { kind: 'elsewhere' };
    }
    const ms = now - since;
    return ms >= LOST_MS ? { kind: 'lost', stopped: id !== null && this.d.stopped(id), ms } : { kind: 'working' };
  }

  /** The tasks of a team that seem to stand still, each with what its lead may do. */
  private stalls(team: Team): { key: string; line: string }[] {
    return team.tasks.flatMap((t) => {
      const h = t.state === 'doing' ? this.health(team, t) : null;
      if (!h || !isStall(h)) return [];
      const who = t.chatId === null ? 'its chat is gone' : teamReference(team, t.chatId, (c) => this.d.chat(c));
      return [{ key: `${team.id}:${t.n}`, line: stallLine(t, who, t.chatId, h) }];
    });
  }

  /** Tells a lead that is free of what seems to stand still. It only tells: no turn is stopped, no task moves. */
  private tellStalls(team: Team, lead: Chat): void {
    const fresh = this.stalls(team).filter(({ key }) => {
      const w = this.watched.get(key);
      return w && !w.told && w.times < MAX_STALL_WORDS;
    });
    if (!fresh.length || !this.d.free(lead.id) || this.d.stopped(lead.id)) return;
    for (const { key } of fresh) {
      const w = this.watched.get(key)!;
      w.told = true;
      w.times++;
    }
    this.d.nudge(
      lead,
      stallText(
        fresh.map((s) => s.line),
        team.tasks,
      ),
    );
    this.d.log('team_stall_told', { id: team.id, tasks: fresh.length });
  }

  /**
   * The lead decides about a task whose turn is over without a report, or hangs: a turn that hangs is ended now. The
   * task is stuck from here on, and a word that still comes of the old turn is no report any more. Anything that may
   * still work keeps its task. What it did about the turn, in words for the lead.
   */
  private letGo(team: Team, t: TeamTask): string {
    const h = this.health(team, t);
    if (!isStall(h)) return '';
    if (h.kind === 'quiet' && !(t.chatId !== null && this.d.endSilent?.(t.chatId))) return '';
    for (const [item, s] of this.sent) if (s.team === team.id && s.n === t.n) this.sent.delete(item);
    if (t.chatId !== null) {
      this.unheard(team.id, t.chatId);
      if (h.kind === 'lost' && h.stopped) this.resting.set(t.chatId, 'its chat was stopped');
    }
    this.watched.delete(`${team.id}:${t.n}`);
    t.state = 'stuck';
    this.store.setTask(team.id, t.n, {
      state: 'stuck',
      report:
        h.kind === 'quiet'
          ? `Nothing new came from its chat for ${howLong(h.ms)}, so its turn was stopped.`
          : 'Its turn ended and no report reached the list.',
    });
    this.d.log('team_task_let_go', { id: team.id, task: t.n, chatId: t.chatId, why: h.kind });
    this.tell(team.id);
    return h.kind === 'quiet'
      ? ` Chat ${t.chatId} had been silent for ${howLong(h.ms)}: that turn was stopped, and the chat is free.`
      : '';
  }

  private start(): void {
    this.timer ??= setInterval(() => {
      try {
        this.look();
      } catch (e) {
        // The next look tries again (a chat deleted this very moment, say).
        this.d.log('team_look_failed', { error: e instanceof Error ? e.message : String(e) });
      }
    }, this.everyMs);
    this.timer.unref?.();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Sends what can go out, and tells a lead whose team stands still. Looked at once a second while work is open. */
  look(): void {
    // Mostly the end of the run brings the result; here it goes to a chat that couldn't take it then.
    for (const s of [...this.sent.values()]) if (s.parked) this.settle(s.chatId);
    this.bringMissed();
    let going = this.missed.size > 0 || [...this.sent.values()].some((s) => s.parked);
    for (const team of this.store.all()) {
      this.observe(team);
      if (team.paused || !team.tasks.some(isOpen)) continue;
      going = true;
      const lead = team.leadChatId === null ? null : this.d.chat(team.leadChatId);
      if (!lead || lead.pausedAt) continue;
      void this.checkPlan(team, lead);
      if (this.sendWhatCan(team, lead)) this.tell(team.id);
      this.tellStalls(team, lead);
      this.checkStill(team.id, lead);
    }
    if (!going) this.close();
  }

  private bringMissed(): void {
    for (const [chatId, text] of this.missed) {
      const chat = this.d.chat(chatId);
      const off = !chat || this.d.stopped(chatId);
      if (!off && (chat.pausedAt || !this.d.free(chatId))) continue;
      this.missed.delete(chatId);
      if (off) continue;
      try {
        this.d.resume!(chat, text);
      } catch (e) {
        this.d.log('team_check_failed', { chatId, error: e instanceof Error ? e.message : String(e) });
      }
    }
  }

  /** Past the share of the weekly plan I set, the team stops: once, so Go on means that it may use more. */
  private async checkPlan(team: Team, lead: Chat): Promise<void> {
    if (team.stopAt === null || this.now() - (this.planSeen.get(team.id) ?? -Infinity) < PLAN_EVERY_MS) return;
    this.planSeen.set(team.id, this.now());
    const used = await this.d.weekUsed(team).catch(() => null);
    if (!used || used.percent < team.stopAt) return;
    // It may have ended, stopped or been told to go past it while the reading came.
    const now = this.store.all().find((t) => t.id === team.id);
    if (!now || now.paused || now.stopAt !== team.stopAt) return;
    this.store.setStopAt(team.id, null);
    this.store.setPaused(team.id, 'limit');
    this.d.log('team_plan_limit', { id: team.id, percent: used.percent, stopAt: team.stopAt });
    this.d.alert(
      lead,
      `The team stopped: ${used.whose} has used ${used.percent}% of its weekly plan, and you set the team to stop at ` +
        `${team.stopAt}%. What is being built now still finishes. Press Go on, or write to it here, to let it use more.`,
    );
    this.tell(team.id);
  }

  /** What came back to its builder goes first, then the list in its order. */
  private sendWhatCan(team: Team, lead: Chat): boolean {
    let any = false;
    const offs = this.offs(team);
    const waiting = team.tasks
      .filter((t) => t.state === 'waiting')
      .sort((a, b) => Number(b.note !== null) - Number(a.note !== null) || a.n - b.n);
    for (const t of waiting) {
      if (this.holds(team, t, offs)) continue;
      const busy = new Set(team.tasks.flatMap((o) => (o.state === 'doing' && o.chatId !== null ? [o.chatId] : [])));
      const to = (t.chatId !== null && offs.has(t.chatId) ? [t.chatId] : team.builders)
        .filter((b) => !busy.has(b) && !offs.get(b) && this.d.free(b))
        .map((b) => this.d.chat(b))
        .find((b) => b !== null);
      if (!to) continue;
      try {
        const item = this.d.send(
          lead,
          to,
          taskText(
            t,
            lead,
            team.tasks.filter((o) => o.state === 'doing'),
            this.d.proofs?.(team)?.forBuilder(team.id, t.n),
            (id) => teamReference(team, id, (c) => this.d.chat(c)),
          ),
        );
        this.broke.delete(to.id);
        this.track(to.id, item, { team: team.id, n: t.n });
        // The list in hand follows, so the next one sees who has what now.
        t.state = 'doing';
        t.chatId = to.id;
        this.store.setTask(team.id, t.n, { state: 'doing', chatId: to.id });
        this.d.log('team_task_sent', { id: team.id, task: t.n, chatId: to.id });
        any = true;
      } catch (e) {
        // A budget that is used up, a folder that is gone: the next one would run into it too.
        const why = e instanceof Error ? e.message : String(e);
        this.d.log('team_send_failed', { id: team.id, task: t.n, chatId: to.id, error: why });
        this.store.setPaused(team.id, 'error');
        this.d.alert(lead, `The team stopped: "${to.title}" couldn't be given ${named(t)}. ${why}`);
        return true;
      }
    }
    return any;
  }

  /** Which task a turn is for, and that its end is waited for. */
  private track(chatId: number, item: number, t: Pick<Out, 'team' | 'n' | 'checks'>): void {
    this.sent.set(item, { team: t.team, n: t.n, chatId, ...(t.checks ? { checks: t.checks } : {}) });
    this.d.watch(chatId, item);
  }

  /** The task a chat has out, and the message it went with. */
  private outOf(chatId: number): [number, Out] | undefined {
    return [...this.sent].find(([, s]) => s.chatId === chatId);
  }

  taskLead(chatId: number, item: number): number | null {
    const out = this.sent.get(item);
    if (!out || out.chatId !== chatId || out.parked || out.stopped || out.held) return null;
    const team = this.building(out)?.team;
    if (
      !team ||
      team.paused ||
      !team.builders.includes(chatId) ||
      team.leadChatId === null ||
      team.leadChatId === chatId
    )
      return null;
    const lead = this.d.chat(team.leadChatId);
    if (
      !lead ||
      lead.pausedAt ||
      lead.projectId !== team.projectId ||
      this.d.chat(chatId)?.projectId !== team.projectId
    )
      return null;
    return lead.id;
  }

  /** The team and the task, while that chat still builds it. */
  private building(out: Out): { team: Team; t: TeamTask } | null {
    const team = this.store.all().find((t) => t.id === out.team);
    const t = team?.tasks.find((x) => x.n === out.n);
    return team && t?.state === 'doing' && t.chatId === out.chatId ? { team, t } : null;
  }

  // ---------- A builder that waits for its game's checks ----------

  /**
   * A chat asked for a run of its game's checks (electron/games/service.ts). While it has a task, that run is
   * part of it: the turn may end meanwhile, but the task is reported only after the result was heard. `tool`: its
   * tool call waits for the result. False for a chat without a task: it hears of the run as any chat does.
   */
  checkBegan(chatId: number, runId: string, tool: boolean): boolean {
    const [item, out] = this.outOf(chatId) ?? [];
    if (item === undefined || !out || !this.d.resume || !this.building(out)) return false;
    const turn = this.d.turn(chatId);
    // It reported already, and this turn is about something else.
    if (!out.parked && turn.item !== item && this.d.ended(item) === 'done' && !this.d.helpers(chatId)) return false;
    out.checks = [
      ...(out.checks ?? []).filter((c) => c.run !== runId),
      { run: runId, item: turn.item, tool, text: null },
    ];
    this.checking.set(runId, (this.checking.get(runId) ?? new Map<number, number | null>()).set(chatId, out.team));
    this.d.log('team_check_began', { id: out.team, task: out.n, chatId, run: runId });
    return true;
  }

  /**
   * Its tool call stopped waiting, so the result comes as a message. False when that run isn't part of a task. One
   * whose team ended meanwhile stays here too: checkEnded knows whether I stopped that chat by then.
   */
  checkLeft(chatId: number, runId: string): boolean {
    if (!this.checking.get(runId)?.has(chatId)) return false;
    for (const s of [...this.sent.values(), ...this.broke.values()])
      for (const c of s.chatId === chatId ? (s.checks ?? []) : []) if (c.run === runId) c.tool = false;
    return true;
  }

  /**
   * A run ended, however it did. `told`: the chats that need no other word of it: it was part of their task, or
   * their tool call answers them. `plain`: those whose team is over meanwhile, so it reaches them as it would any
   * chat.
   */
  checkEnded(runId: string, text: string): { told: number[]; plain: number[] } {
    const waiting = this.checking.get(runId);
    // Once for each run: a second word of the same one finds nobody.
    this.checking.delete(runId);
    const told: number[] = [];
    const plain: number[] = [];
    for (const [chatId, teamId] of waiting ?? []) {
      const waits = (s: Out) => s.chatId === chatId && s.checks?.some((c) => c.run === runId);
      const [item, had] = [...this.sent].find(([, s]) => waits(s)) ?? [];
      const out = had ?? [...this.broke.values()].find(waits);
      const c = out?.checks?.find((x) => x.run === runId);
      const turn = this.d.turn(chatId);
      // Its call still waits in the turn it asked in, and brings the result, also when the team ended meanwhile.
      if (out && c?.tool && turn.busy && turn.item === c.item) {
        out.checks = out.checks!.filter((x) => x !== c);
        told.push(chatId);
        continue;
      }
      // Send now has it stopped this very moment: a turn for this would be in the way of what I send.
      if (had?.held && !turn.busy && teamId !== null && this.isOver(teamId)) {
        had.missed = text;
        told.push(chatId);
        continue;
      }
      // A chat I stopped stays stopped. The turn it asked in counts, not only the latest: finished() hears of a stop
      // up to a second late, and by then the chat can be on something else.
      const stopped =
        this.d.stopped(chatId) || (item !== undefined && !had!.steered && this.d.ended(item) === 'stopped');
      if (teamId !== null && this.isOver(teamId) && !stopped) {
        plain.push(chatId);
        continue;
      }
      told.push(chatId);
      // The task went back on the list or to someone else: a result now would set two chats on the same files.
      if (teamId === null || !c) this.d.log('team_check_dropped', { id: teamId, chatId, run: runId });
      else c.text = text;
    }
    for (const chatId of told) this.settle(chatId);
    return { told, plain };
  }

  /** Brings a builder that waits what it waited for, as soon as all of it is there and the chat is free. */
  private settle(chatId: number): void {
    const [item, out] = this.outOf(chatId) ?? [];
    if (item === undefined || !out?.parked || out.held) return;
    const has = this.building(out);
    if (!has) {
      this.sent.delete(item);
      if (this.isOver(out.team)) return;
      this.unheard(out.team, chatId);
      // Its chat was deleted with the task still out: nobody else would let the files go.
      const team = this.store.all().find((t) => t.id === out.team);
      const t = team?.tasks.find((x) => x.n === out.n);
      if (team && t?.state === 'doing' && t.chatId === null) this.release(team, t, out);
      return;
    }
    // It builds here no more (taken off, leading now, archived, in another project), so it isn't woken: the task
    // goes to the next one, once nothing of it writes in those files (a turn of mine, subagents).
    if (!has.team.builders.includes(chatId)) {
      if (this.d.chat(chatId) && (this.d.turn(chatId).busy || this.d.helpers(chatId))) {
        this.start();
        return;
      }
      this.sent.delete(item);
      this.release(has.team, has.t, out);
      return;
    }
    // I stopped what it did meanwhile: it stays stopped, and its lead hears so, as with any task.
    if (this.d.stopped(chatId)) {
      this.sent.delete(item);
      this.over(has.team, has.t, out, { text: null, model: null, end: 'stopped', error: null });
      return;
    }
    const texts = (out.checks ?? []).map((c) => c.text);
    if (texts.includes(null)) return;
    const chat = this.d.chat(chatId);
    if (!chat || chat.pausedAt || !this.d.free(chatId)) {
      this.start();
      return;
    }
    this.sent.delete(item);
    try {
      const next = this.d.resume!(
        chat,
        [
          ...texts,
          `${cap(named(has.t))} is still yours, and nobody has checked it yet: go on with it, then end your turn with your report.`,
        ].join('\n\n'),
      );
      this.track(chatId, next, { team: out.team, n: out.n });
      this.d.log('team_check_heard', { id: out.team, task: out.n, chatId });
      this.tell(out.team);
    } catch (e) {
      // A budget that is used up, a folder that is gone.
      const error = e instanceof Error ? e.message : String(e);
      this.over(has.team, has.t, out, { text: null, model: null, end: 'error', error });
    }
  }

  /** The task of a builder that is gone goes back on the list, and out to the next one that can take it. */
  private release(team: Team, t: TeamTask, out: Out): void {
    this.unheard(team.id, out.chatId);
    this.leave(team.id, t);
    this.d.log('team_task_released', { id: team.id, task: t.n, chatId: out.chatId });
    this.start();
    this.look();
    this.tell(team.id);
  }

  /**
   * Nobody builds, the lead is idle and work is left: it hears so, once until the list changes. Not one I
   * stopped (it stays stopped until I write to it), and not for ever: each time is a turn on my plan.
   */
  private checkStill(id: number, lead: Chat): void {
    const team = this.store.get(id);
    if (team.paused) return;
    const now = shape(team);
    const was = this.still.get(id);
    const told = was?.shape === now && was.told;
    if (
      !was ||
      was.shape !== now ||
      team.tasks.some((t) => t.state === 'doing') ||
      !this.d.free(lead.id) ||
      this.d.stopped(lead.id)
    ) {
      this.still.set(id, { shape: now, since: this.now(), told });
      return;
    }
    if (told || this.now() - was.since < STILL_MS) return;
    const n = (this.nudged.get(id) ?? 0) + 1;
    if (n <= MAX_NUDGES) {
      this.nudged.set(id, n);
      this.wake(this.withHolds(team), '');
      return;
    }
    this.store.setPaused(id, 'limit');
    this.d.alert(
      lead,
      `The team isn't getting on: ${MAX_NUDGES} times in a row the lead changed the list and nobody could build. It waits ` +
        'for you. Look at the list, then press Go on, or write to it here.',
    );
    this.tell(id);
  }

  private wake(team: Team, why: string): void {
    const lead = team.leadChatId === null ? null : this.d.chat(team.leadChatId);
    if (!lead) return;
    this.still.set(team.id, { shape: shape(team), since: this.now(), told: true });
    this.d.nudge(lead, stillText(team.tasks.filter(isOpen), why));
    this.d.log('team_nudged', { id: team.id });
  }

  // ---------- Results ----------

  /** What it has to show is wrong, and it waits for its lead: it goes back to its builder without a turn of the lead. */
  giveBack(id: number, n: number, note: string): void {
    const team = this.store.all().find((t) => t.id === id);
    if (team?.tasks.find((t) => t.n === n)?.state !== 'check') return;
    this.store.setTask(id, n, { state: 'waiting', note });
    this.d.log('team_task_given_back', { id, task: n });
    this.start();
    this.look();
    this.tell(id);
  }

  /** It went back too often: it stays where it is until its lead does something else about it. */
  stuck(id: number, n: number, why: string): void {
    const team = this.store.all().find((t) => t.id === id);
    if (team?.tasks.find((t) => t.n === n)?.state !== 'check') return;
    this.store.setTask(id, n, { state: 'stuck', report: why });
    this.tell(id);
  }

  /** A turn that carried a task is over: the list and the lead hear of it. */
  finished(item: number, a: Answer): void {
    const was = this.sent.get(item);
    if (!was) return;
    if (was.held) {
      was.answer = a;
      return;
    }
    this.sent.delete(item);
    const team = this.store.all().find((t) => t.id === was.team);
    const t = team?.tasks.find((x) => x.n === was.n);
    // I stopped it, and its team is over (end): the same, whatever the chat is on by now.
    if (a.end === 'stopped' && !was.steered && this.isOver(was.team)) this.unheard(was.team, was.chatId);
    // The team is over, or someone else has the task by now: what was said stays in that chat.
    if (!team || !t || t.state !== 'doing' || t.chatId !== was.chatId) return;
    const turn = this.d.turn(was.chatId);
    // Another message went in while its subagents still work on the task: what they bring back comes after it.
    if (a.end === 'done' && turn.item !== null && turn.item !== item && this.d.helpers(was.chatId)) {
      this.track(was.chatId, turn.item, was);
      return;
    }
    // Told to end its turn while the engine works: that is no report. It goes on once it has the result.
    if (a.end === 'done' && was.checks?.length) {
      for (const c of was.checks) c.tool = false;
      was.parked = true;
      this.sent.set(item, was);
      this.d.log('team_task_waits', { id: team.id, task: t.n, chatId: was.chatId });
      this.start();
      this.settle(was.chatId);
      this.tell(team.id);
      return;
    }
    this.over(team, t, was, a);
  }

  /** The report of a task, or why there is none. */
  private over(team: Team, t: TeamTask, was: Out, a: Answer): void {
    const by = this.d.chat(was.chatId);
    const on = team.builders.includes(was.chatId);
    const ok = a.end === 'done' && Boolean(a.text) && !isStuck(a.text!);
    this.d.log('team_task_over', { id: team.id, task: t.n, chatId: was.chatId, end: a.end, ok, on });
    this.nudged.delete(team.id);
    if (!by || (!on && !ok)) {
      this.release(team, t, was);
      return;
    }
    // Nothing more for a chat that failed or was stopped, or the whole list would run into the same wall.
    if (a.end === 'stopped') this.resting.set(by.id, 'its chat was stopped');
    if (a.end === 'error') this.resting.set(by.id, "its chat's last turn failed");
    // What it waits for stays with it, for when I say that it goes on.
    if (a.end !== 'done') this.broke.set(by.id, { ...was, parked: false, held: false, stopped: a.end === 'stopped' });
    const lead = team.leadChatId === null ? null : this.d.chat(team.leadChatId);
    // It leads by now, and finished what it was building before: there is nobody else to check it.
    const own = lead?.id === by.id;
    this.store.setTask(team.id, t.n, {
      state: own ? 'done' : ok ? 'check' : 'stuck',
      note: null,
      // What it said before it failed is no report: why it failed comes first.
      report:
        (a.end === 'error' && a.error && a.text
          ? `${a.error} It last said: ${a.text}`
          : (a.text ?? a.error ?? '')
        ).slice(0, REPORT_KEPT) || null,
    });
    const n = (this.results.get(team.id) ?? 0) + 1;
    this.results.set(team.id, n);
    if (n >= TEAM_LIMIT && !team.paused) {
      this.store.setPaused(team.id, 'limit');
      if (lead)
        this.d.alert(
          lead,
          `The team has brought ${n} results since you last wrote to it, so it waits for you. Press Go on, or write to it here.`,
        );
    }
    const now = this.store.get(team.id);
    if (lead && !own)
      this.d.tellLead(
        lead,
        by,
        `${t.n}. ${t.title}`,
        resultText(
          t,
          by,
          a,
          ok,
          now.tasks,
          this.d.proofs?.(team)?.forLead(team.id, t.n),
          teamReference(now, by.id, () => by),
        ),
        now.paused !== null,
      );
    this.look();
    this.tell(team.id);
  }

  /**
   * A message of mine has a chat's turn now (I steered it, tried again, or wrote after I stopped it): the task
   * it was on goes on with that message, and its report is what comes of it.
   */
  follow(chatId: number): void {
    const { item, busy } = this.d.turn(chatId);
    if (item === null || !busy || this.sent.has(item)) return;
    const old = this.outOf(chatId);
    const was = old?.[1] ?? this.broke.get(chatId);
    if (!was) return;
    // It had finished the task by itself: that report counts, and what I say now is about something new.
    if (old && this.d.ended(old[0]) === 'done') return;
    const team = this.store.all().find((t) => t.id === was.team);
    const t = team?.tasks.find((x) => x.n === was.n);
    if (!team || !t || t.chatId !== chatId || (t.state !== 'doing' && t.state !== 'stuck')) return;
    if (old) this.sent.delete(old[0]);
    this.broke.delete(chatId);
    this.resting.delete(chatId);
    if (t.state === 'stuck') this.store.setTask(team.id, t.n, { state: 'doing', report: null });
    this.track(chatId, item, was);
    this.d.log('team_task_followed', { id: team.id, task: t.n, chatId });
    this.start();
    this.tell(team.id);
  }

  /** I stop a chat to say something at once: that is no reason to take its task for stopped (follow). */
  async steered<T>(chatId: number, say: () => Promise<T>): Promise<T> {
    const [item, out] = this.outOf(chatId) ?? [];
    // One I had stopped before that stays a stop.
    const ran = item !== undefined && this.d.ended(item) === null;
    if (out) out.held = true;
    try {
      const said = await say();
      if (out && ran && this.d.ended(item) === 'stopped') {
        out.steered = true;
        if (out.missed !== undefined) this.missed.set(chatId, out.missed);
        if (this.missed.size) this.start();
      }
      return said;
    } finally {
      if (out) out.held = false;
      this.follow(chatId);
      // It never went, or it had finished by itself: how that turn ended counts after all.
      if (item !== undefined && out?.answer && this.sent.get(item) === out) this.finished(item, out.answer);
      this.settle(chatId);
    }
  }

  /** The window reads the teams of a project again: it came back on the list, or a chat of it did. */
  back(projectId: number): void {
    for (const team of this.store.all()) if (team.projectId === projectId) this.tell(team.id);
  }

  private tell(id: number): Team {
    const team = this.get(id);
    this.d.changed(team);
    return team;
  }
}
