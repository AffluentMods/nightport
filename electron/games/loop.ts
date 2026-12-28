// "Done" only counts once the game agrees: after a turn that changed the game, its quick checks run by themselves, and
// what failed goes back to the chat that changed it. It works the same for every model, since Nightport runs the
// checks and not the model. At most MAX_TRIES times for each message of mine: then I hear of it instead.
// No Electron imports.
import type { GameCheckId, GameInfo, GameRun } from '../shared/game';
import { runState } from '../shared/game';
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
  log(event: string, data: Record<string, unknown>): void;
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
  /** How often each chat got its errors back since I last wrote. */
  private readonly tries = new Map<number, number>();
  /** Runs a chat's tool stopped waiting for: it is told when they end. */
  private readonly owed = new Map<string, Set<number>>();

  constructor(private readonly d: LoopDeps) {}

  /** I wrote to this chat: what it does next is something new. */
  wrote(chatId: number): void {
    this.tries.delete(chatId);
  }

  owes(runId: string, chatId: number): void {
    this.owed.set(runId, (this.owed.get(runId) ?? new Set()).add(chatId));
  }

  async turnEnded(chatId: number, stopped: boolean): Promise<void> {
    if (stopped || !this.d.on(chatId)) return;
    const tries = this.tries.get(chatId) ?? 0;
    if (tries >= MAX_TRIES || this.d.shared(chatId)) return;
    const { projectId, dir, copy } = this.d.where(chatId);
    const { games } = this.d;
    const info = await games.info(dir, this.d.tests(projectId));
    if (!info || games.runningIn(dir)) return;
    const last = games
      .runs(projectId, 40)
      .find((r) => r.copy === copy && (!copy || r.chatId === chatId) && runState(r) !== 'stopped');
    const changed = last ? await games.changedSince(last.id, dir) : await games.changedNow(dir);
    if (!changed?.length) return;
    const { ids, assets } = checksForChange(info, changed);
    if (!ids.length) return;
    await games.start({ projectId, chatId, dir, copy, asked: 'auto', ids, ...(assets ? { assets } : {}) });
  }

  /** `heard`: the chats whose task went back to them with these errors; `lines`: what whoever waited hears of that. */
  ended(run: GameRun, heard: ReadonlySet<number> = new Set(), lines: readonly string[] = []): void {
    const waiting = this.owed.get(run.id);
    this.owed.delete(run.id);
    for (const chatId of waiting ?? [])
      this.d.send(
        chatId,
        ['From Nightport: the game checks you waited for have ended.', runText(run), ...lines].join('\n\n'),
      );
    if (run.asked !== 'auto' || run.chatId === null) return;
    // One that waited has the result already. Its round counts all the same.
    const told = waiting?.has(run.chatId) === true || heard.has(run.chatId);
    const s = runState(run);
    if (s === 'stopped') return;
    const ran = run.checks.filter((c) => c.state === 'passed' || c.state === 'failed');
    if (s !== 'failed') {
      if (s === 'passed') this.tries.delete(run.chatId);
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
    const tries = (this.tries.get(run.chatId) ?? 0) + 1;
    this.tries.set(run.chatId, tries);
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
        "somebody else's change, or the check itself is wrong, say so and leave it.",
    );
  }
}
