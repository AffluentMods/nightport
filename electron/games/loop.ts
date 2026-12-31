// "Done" only counts once the game agrees: after a turn that changed the game, its quick checks run by themselves, and
// what failed goes back to the chat that changed it. It works the same for every model, since Nightport runs the
// checks and not the model. At most MAX_TRIES times for each message of mine: then I hear of it instead.
// A builder of a team is the exception. The end of its turn hands its task in, and its files may be somebody else's
// before the engine is done, so its lead hears what failed and nothing starts in the builder's chat.
// No Electron imports.
import type { GameCheckId, GameInfo, GameRun } from '../shared/game';
import { runState } from '../shared/game';
import type { Team } from '../shared/types';
import type { GameChecks } from './runner';
import { runText, took } from './tools';

export const MAX_TRIES = 3;

export interface LoopDeps {
  games: GameChecks;
  /** On for this chat's project, and a chat this is for (not the assistant, a huddle, or one that only plans). */
  on(chatId: number): boolean;
  where(chatId: number): { projectId: number; dir: string; copy: boolean };
  /** The tests this project's own filter names; empty without one. */
  tests(projectId: number): string;
  /** Another chat is at work in the same folder: its half-done files would fail too. */
  shared(chatId: number): boolean;
  /** A message into the chat, in its queue when it's busy. */
  send(chatId: number, text: string): void;
  /** A line in the chat that no model reads. */
  note(chatId: number, text: string): void;
  /** The same, and Windows says so. */
  tell(chatId: number, text: string): void;
  /** The team a chat is on, if any, and all that are going. */
  team?(chatId: number): Team | null;
  teams?(): Team[];
  /** A chat nothing may start a turn in: I paused it or stopped it. */
  rests?(chatId: number): boolean;
  /** 'chat 12 "Player builder"'. */
  name?(chatId: number): string;
  log(event: string, data: Record<string, unknown>): void;
}

/** The task a builder was on when a run began. `n` is null when it had none. */
interface Work {
  team: number;
  n: number | null;
}

const ASSET = /\.(uasset|umap)$/i;

/** Which of the quick checks fit what changed; none when nothing here can say anything about it. */
export function checksForChange(info: GameInfo, changed: string[]): { ids: GameCheckId[]; assets?: string[] } {
  const can = info.checks.filter((c) => !c.blocked);
  const quick = can.filter((c) => c.quick).map((c) => c.id);
  if (info.engine !== 'unreal') return { ids: quick };
  const assets = changed.filter((f) => /\.uasset$/i.test(f));
  const code = changed.some((f) => !ASSET.test(f));
  const blueprints = assets.length > 0 && can.some((c) => c.id === 'blueprints');
  return {
    // The Blueprints of the changed files alone: all of a big game's take many minutes.
    ids: [...(code ? quick : []), ...(blueprints ? (['blueprints'] as const) : [])],
    ...(blueprints ? { assets } : {}),
  };
}

export class GameLoop {
  /** Only the newest turn checking a folder can start a run after Git answers. */
  private readonly scanning = new Map<string, symbol>();
  /** How often each chat's work failed since I last wrote; a builder's by its task (key). */
  private readonly tries = new Map<string, number>();
  /** Runs that began after a builder's turn, and what it was on: the list says something else by the time they end. */
  private readonly work = new Map<string, Work>();
  /** The same for a run that is only being started: a quick one can end before its id is known here. */
  private readonly starting = new Map<number, Work>();
  /** Runs a chat's tool stopped waiting for: it is told when they end. */
  private readonly owed = new Map<string, Set<number>>();

  constructor(private readonly d: LoopDeps) {}

  /** I wrote to this chat: what it does next is something new. */
  wrote(chatId: number): void {
    // To a lead: what its builders do next is something new too.
    const team = this.d.team?.(chatId);
    const led = team?.leadChatId === chatId ? `/${team.id}/` : null;
    for (const k of this.tries.keys())
      if (k.split('/')[0] === String(chatId) || (led && k.includes(led))) this.tries.delete(k);
  }

  private key(chatId: number, work: Work | null): string {
    return work ? `${chatId}/${work.team}/${work.n ?? ''}` : String(chatId);
  }

  /** What a builder works on, or handed in last; null for a chat that builds on no team. */
  private workOf(chatId: number): Work | null {
    // One taken off its team in the middle of a turn has its files until that turn ends, and then they go on.
    for (const t of this.d.teams?.() ?? []) {
      const out = t.tasks.find((x) => x.state === 'doing' && x.chatId === chatId);
      if (out) return { team: t.id, n: out.n };
    }
    const team = this.d.team?.(chatId);
    if (!team || !team.builders.includes(chatId)) return null;
    const mine = team.tasks.filter((t) => t.chatId === chatId && t.state !== 'waiting' && t.state !== 'dropped');
    return { team: team.id, n: mine.at(-1)?.n ?? null };
  }

  owes(runId: string, chatId: number): void {
    this.owed.set(runId, (this.owed.get(runId) ?? new Set()).add(chatId));
  }

  async turnEnded(chatId: number, stopped: boolean): Promise<void> {
    if (stopped || !this.d.on(chatId)) return;
    const { projectId, dir, copy } = this.d.where(chatId);
    // Now, while its task is still its own: the team hears of this turn's end a moment later. In a copy of its own
    // nobody else gets its files.
    const work = copy ? null : this.workOf(chatId);
    const tries = this.tries.get(this.key(chatId, work)) ?? 0;
    if (tries >= MAX_TRIES || this.d.shared(chatId)) return;
    const scan = Symbol();
    this.scanning.set(dir, scan);
    try {
      const { games } = this.d;
      const info = await games.info(dir, this.d.tests(projectId), projectId);
      if (!info || this.scanning.get(dir) !== scan || games.runningIn(dir)) return;
      const last = games
        .runsNow(projectId, 40, dir)
        .find((r) => r.copy === copy && (!copy || r.chatId === chatId) && runState(r) !== 'stopped');
      const changed = last ? await games.changedSince(last.id, dir) : await games.changedNow(dir);
      if (!changed?.length || this.scanning.get(dir) !== scan) return;
      const { ids, assets } = checksForChange(info, changed);
      if (!ids.length) return;
      // Git took its time: the next builder may be in these files by now, or a run of its own going. The end of that
      // turn checks these changes along with its own.
      if (this.d.shared(chatId) || !this.d.on(chatId) || games.runningIn(dir)) return;
      if (work) this.starting.set(chatId, work);
      try {
        const run = await games.start({
          projectId,
          chatId,
          dir,
          copy,
          asked: 'auto',
          ids,
          ...(assets ? { assets } : {}),
        });
        if (work && run.endedAt === null) this.work.set(run.id, work);
      } finally {
        this.starting.delete(chatId);
      }
    } finally {
      if (this.scanning.get(dir) === scan) this.scanning.delete(dir);
    }
  }

  /** `heard`: the chats whose task went back to them with these errors; `lines`: what whoever waited hears of that. */
  ended(run: GameRun, heard: ReadonlySet<number> = new Set(), lines: readonly string[] = []): void {
    const waiting = this.owed.get(run.id);
    this.owed.delete(run.id);
    const began = this.work.get(run.id) ?? (run.asked === 'auto' ? this.starting.get(run.chatId ?? -1) : null) ?? null;
    this.work.delete(run.id);
    for (const chatId of waiting ?? [])
      this.d.send(
        chatId,
        [
          'From Nightport: the game checks you waited for have ended.',
          runText(run),
          ...lines,
          !run.copy && runState(run) === 'failed' ? this.building(this.d.team?.(chatId) ?? null, chatId) : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      );
    if (run.asked !== 'auto' || run.chatId === null) return;
    // One that waited has the result already. Its round counts all the same.
    const told = waiting?.has(run.chatId) === true || heard.has(run.chatId);
    const s = runState(run);
    if (s === 'stopped') return;
    // What it was for when it began, also when its team is over by now or the chat builds on another one.
    const key = this.key(run.chatId, began);
    const ran = run.checks.filter((c) => c.state === 'passed' || c.state === 'failed');
    if (s !== 'failed') {
      if (s === 'passed') this.tries.delete(key);
      if (told) return;
      const blocked = run.checks.find((c) => c.state === 'blocked');
      this.d.note(
        run.chatId,
        s === 'passed'
          ? `Game checks passed: ${ran.map((c) => c.title).join(', ')} (${took(ran.reduce((n, c) => n + (c.ms ?? 0), 0))}).`
          : `Game checks couldn't run. ${blocked?.summary ?? ''}`.trim(),
      );
      return;
    }
    const tries = (this.tries.get(key) ?? 0) + 1;
    this.tries.set(key, tries);
    if (began) {
      const team = this.d.teams?.().find((t) => t.id === began.team);
      if (!team) {
        // Ending a team stops nobody: another of its builders may still write in these files.
        if (!told)
          this.d.tell(
            run.chatId,
            "The game checks failed after this chat's work on a team that is over by now, so nobody was sent the errors. They are on the project's Checks page.",
          );
        return;
      }
      // A builder that heard counts only while it still builds: without a task it can't act on it.
      const { chatId } = run;
      const acts = told && team.tasks.some((t) => t.state === 'doing' && t.chatId === chatId);
      const lead = team.leadChatId ?? -1;
      this.toLead(run, team, began.n, tries, acts || heard.has(lead) || waiting?.has(lead) === true, lines);
      return;
    }
    if (tries >= MAX_TRIES) {
      this.d.tell(
        run.chatId,
        `The game checks still fail after ${MAX_TRIES} rounds, so Nightport stopped sending the errors back. They are on the project's Checks page.`,
      );
      return;
    }
    if (told) return;
    this.d.send(
      run.chatId,
      `From Nightport: this game's quick checks ran because it changed, and they failed (round ${tries} of ${MAX_TRIES}).\n\n${runText(run)}\n\n` +
        'Fix what your change caused, then end your turn: the checks run again by themselves. If an error comes from ' +
        "somebody else's change, or the check itself is wrong, say so and leave it." +
        (run.copy ? '' : `\n\n${this.building(this.d.team?.(run.chatId) ?? null, run.chatId)}`).trimEnd(),
    );
  }

  private name(chatId: number): string {
    return this.d.name?.(chatId) ?? `chat ${chatId}`;
  }

  /** What the others of a team have in their hands right now; '' when nobody builds. */
  private building(team: Team | null, but: number | null): string {
    const out = (team?.tasks ?? []).filter((t) => t.state === 'doing' && t.chatId !== null && t.chatId !== but);
    if (!out.length) return '';
    const said = out.map(
      (t) => `${t.n} "${t.title}" by ${this.name(t.chatId!)}${t.files.length ? ` (${t.files.join(', ')})` : ''}`,
    );
    return `Being built now: ${said.join('; ')}. Half-done files can cause errors too, so leave those files alone.`;
  }

  /** What failed after a builder's turn: its lead decides who fixes it, and the list keeps two out of the same files. */
  private toLead(run: GameRun, team: Team, n: number | null, tries: number, told: boolean, lines: readonly string[]) {
    const t = team.tasks.find((x) => x.n === n);
    const after = `after ${this.name(run.chatId!)} worked${t ? ` on task ${t.n}, "${t.title}"` : ''}`;
    const lead = team.leadChatId;
    this.d.log('game_check_to_lead', { run: run.id, team: team.id, task: n, chatId: run.chatId, lead, tries });
    if (tries >= MAX_TRIES) {
      this.d.tell(
        lead ?? run.chatId!,
        `The game checks failed ${MAX_TRIES} times ${after}, so Nightport stopped running them by itself for it. The errors are on the project's Checks page.`,
      );
      return;
    }
    if (told) return;
    // Nothing starts in a chat I paused or stopped, nor on a team that waits for me: I read it instead.
    if (lead === null || team.paused || this.d.rests?.(lead)) {
      this.d.tell(lead ?? run.chatId!, `The game checks failed ${after}. The errors are on the project's Checks page.`);
      return;
    }
    this.d.send(
      lead,
      [
        `From Nightport: this game's quick checks ran by themselves ${after}, and they failed. That chat wasn't told: its ` +
          "turn is over, and its files can be somebody else's now.",
        runText(run),
        ...lines,
        this.building(team, null),
        (t
          ? `If the errors come from task ${t.n}, send it back with them (team_work, send_back) once it has reported`
          : 'If they come from the work of the team, put the fix on the list (team_work, hand_out)') +
          ': it goes out when nobody else is in its files.',
      ]
        .filter(Boolean)
        .join('\n\n'),
    );
  }
}
