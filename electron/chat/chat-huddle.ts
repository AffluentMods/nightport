// A huddle led by a chat: the right-click Huddle on a chat, or the chat itself asking the others
// (start_huddle, after my OK on a card). Either way that chat leads, taking part as itself, and fresh
// chats on the other models join it for the huddle only. Asked from a chat, it starts once the
// chat's turn ends (the tool answers at once, so the chat can finish its turn). When I end it (its
// rounds are over and I press End huddle), the lead gets one message asking for the final handoff, its
// overall review, in its own chat: once per run, whenever the lead is free (it can be answering me
// meanwhile). No Electron imports.
import type { CrewMemberRole } from '../shared/profiles';
import type { Chat, HuddleMode, HuddleState } from '../shared/types';
import { UserError } from '../store/repo';
import { START_PLAN, START_PLAN_TEAM, cutOff, reviewRequest } from './huddle';

/** A model that joins a chat's huddle fresh (the right-click picker's choices). */
export type HuddleExtra =
  | { provider: 'claude' | 'codex' | 'gemini'; claudeAccount: string | null; teamRole?: CrewMemberRole | null }
  | { provider: 'api'; profileId: string; teamRole?: CrewMemberRole | null };

export interface ChatHuddleDeps {
  getChat(id: number): Chat;
  /** A turn, or background work (subagents, commands) that can wake it again. */
  isWorking(chatId: number): boolean;
  /** Who joins unless the chat names them: the right-click picker's defaults. */
  defaultGuests(lead: Chat): HuddleExtra[];
  /** Everything the right-click start checks, short of the chat being free, and that it is one of
   * mine, not a huddle's own (it throws UserError). */
  check(chatId: number, extras: HuddleExtra[]): void;
  /** The right-click start: the chat must be free. */
  start(chatId: number, topic: string, extras: HuddleExtra[], mode?: HuddleMode): HuddleState;
  /** Stores a message of Nightport's in the chat, without a turn yet; its id. */
  record(chatId: number, text: string): number;
  /** Gives a stored message its turn (it throws when the chat can't take it now). */
  deliver(chatId: number, messageId: number): void;
  /** A line in the chat from Nightport that no model reads. */
  note(chatId: number, text: string): void;
  /** The chat's answer after message `afterId` (its last before my next message), or null. */
  replyAfter?(chatId: number, afterId: number): string | null;
  /** The lead's review, shown in the huddle room as the final plan or handoff. */
  outcome?(huddleId: number, by: number, text: string): void;
  /** The chat leads a team, which builds what comes of its huddles (teams.ts). */
  leadsTeam?(chatId: number): boolean;
  /** A huddle this chat asks for ends by itself when its rounds are over, with no click of mine. */
  endsItself?(chatId: number): boolean;
  /** The review I asked for wasn't written: the huddle waits for me again, to retry or keep talking. */
  gaveUp?(huddleId: number): void;
  log(event: string, data: Record<string, unknown>): void;
  sleep?(ms: number): Promise<void>;
  now?(): number;
}

/** How long a chat's asked-for huddle waits for the chat to be free before it's dropped. */
export const START_WAIT_MS = 60 * 60_000;
/** How long the review waits for the lead to be free. */
export const REVIEW_WAIT_MS = 6 * 60 * 60_000;
const POLL_MS = 1000;
/** Tries at sending the review (a send can fail when the lead turns busy at that moment). */
export const REVIEW_TRIES = 5;
const RETRY_MS = 5000;

/** Where one run's review stands. */
type ReviewState = 'pending' | 'delivered' | 'failed';

export class ChatHuddles {
  /** Huddles asked for from a chat, waiting for its turn to end, by chat id. */
  private readonly waiting = new Map<number, { topic: string; mode?: HuddleMode }>();
  /** Each huddle's current run (its generation): a review for an older run is never sent. */
  private readonly runs = new Map<number, number>();
  /** Each run's review, by `<huddle id>:<run>`: once per run, and only marked done once it's sent. */
  private readonly reviews = new Map<string, ReviewState>();
  /** Each run's stored review request, by the same key: a retry reuses it, never stores another. */
  private readonly stored = new Map<string, number>();
  /** Huddles deleted meanwhile: no review. */
  private readonly dropped = new Set<number>();
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(private readonly d: ChatHuddleDeps) {
    this.sleep = d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = d.now ?? Date.now;
  }

  isWaiting(chatId: number): boolean {
    return this.waiting.has(chatId);
  }

  /**
   * start_huddle from a chat: checked now, started once the chat is free, and the answer is at
   * once. `with` names who joins (the defaults otherwise).
   */
  ask(chatId: number, topic: string, withModels?: readonly string[], mode?: HuddleMode): string {
    const lead = this.d.getChat(chatId);
    if (lead.helperOf) throw new UserError("A helper can't start a huddle; ask the main chat.");
    if (this.waiting.has(chatId)) throw new UserError('This chat already has a huddle about to start.');
    const extras = withModels?.length ? pickGuests(lead, withModels) : this.d.defaultGuests(lead);
    if (!extras.length) throw new UserError('Nobody to huddle with: name codex, gemini or claude.');
    this.d.check(chatId, extras);
    this.waiting.set(chatId, { topic, ...(mode ? { mode } : {}) });
    this.d.log('huddle_asked', { chatId, guests: extras.map((x) => x.provider), mode: mode ?? 'talk' });
    void this.startWhenFree(chatId, topic, extras, mode);
    const who = extras.map((x) => (x.provider === 'api' ? 'a model profile' : x.provider)).join(' and ');
    const itself = this.d.endsItself?.(chatId) ?? false;
    return (
      `The huddle with ${who} starts as soon as this turn ends, so finish your turn now (tell the user in a line). ` +
      'Its rounds come to you in this chat; you take part as yourself, with what you know. ' +
      (itself ? 'It is a short one and ends by itself; then Nightport ' : 'Once the user ends it, Nightport ') +
      (mode === 'plan'
        ? 'asks you here for the final plan, then tells you to start on it.'
        : itself
          ? 'asks you here what you take from it. Your team works on meanwhile.'
          : 'asks you here for the final handoff, your overall review.')
    );
  }

  private async startWhenFree(chatId: number, topic: string, extras: HuddleExtra[], mode?: HuddleMode): Promise<void> {
    const until = this.now() + START_WAIT_MS;
    try {
      // The turn that asked has to end first; a message of mine queued after it goes before the huddle.
      await this.sleep(POLL_MS);
      while (this.d.isWorking(chatId)) {
        if (this.now() > until) throw new UserError('This chat stayed busy for an hour, so the huddle never started.');
        await this.sleep(POLL_MS);
        this.d.getChat(chatId);
      }
      this.waiting.delete(chatId);
      this.d.start(chatId, topic, extras, mode);
    } catch (e) {
      this.waiting.delete(chatId);
      const why = e instanceof Error ? e.message : String(e);
      this.d.log('huddle_ask_failed', { chatId, error: why });
      try {
        this.d.note(chatId, `The huddle this chat asked for didn't start: ${why}`);
      } catch {
        // The chat is gone.
      }
    }
  }

  /** A run of a huddle starts (the first, or Carry on): reviews of its older runs are now stale. */
  began(huddleId: number, run: number): void {
    this.runs.set(huddleId, Math.max(run, this.runs.get(huddleId) ?? 0));
  }

  /** Where a run's review stands (none: not asked yet). */
  reviewOf(huddleId: number, run: number): ReviewState | undefined {
    return this.reviews.get(`${huddleId}:${run}`);
  }

  /**
   * No review for this run after all: the huddle was deleted, or a later run has begun (Carry on
   * before the lead was free; that run gets its own review, even if it has ended meanwhile too).
   */
  private superseded(huddleId: number, run: number): boolean {
    return this.dropped.has(huddleId) || (this.runs.get(huddleId) ?? 0) > run;
  }

  /** A huddle was deleted: whatever was still to come of it doesn't. */
  drop(huddleId: number): void {
    this.dropped.add(huddleId);
  }

  /**
   * I ended a chat's huddle: the lead is asked for the review once, when it's free. `run` counts the
   * huddle's runs (Carry on starts another, which gets its own review); `late` is what I wrote that no
   * round took along.
   */
  async ended(
    state: HuddleState,
    run: number,
    answers: Map<number, string>,
    note: string,
    late: readonly string[] = [],
  ): Promise<void> {
    const lead = state.chatId;
    const key = `${state.id}:${run}`;
    if (lead === null || this.superseded(state.id, run)) return;
    // Pending or sent already: once per run. A failed one may be tried again.
    const was = this.reviews.get(key);
    if (was === 'pending' || was === 'delivered') return;
    this.began(state.id, run);
    this.reviews.set(key, 'pending');
    const said = state.members
      .filter((m) => m !== lead && answers.has(m))
      .flatMap((m) => {
        try {
          return [{ from: this.d.getChat(m), text: answers.get(m)! }];
        } catch {
          return [];
        }
      });
    const team = this.d.leadsTeam?.(lead) ?? false;
    const text = reviewRequest(state, note, said, late, team);
    const until = this.now() + REVIEW_WAIT_MS;
    let why = '';
    for (let tries = 0; tries < REVIEW_TRIES; tries++) {
      if (tries) await this.sleep(RETRY_MS);
      while (this.d.isWorking(lead) && this.now() <= until) {
        if (this.superseded(state.id, run)) return void this.reviews.delete(key);
        await this.sleep(POLL_MS);
      }
      if (this.superseded(state.id, run)) return void this.reviews.delete(key);
      if (this.now() > until) {
        why = 'the chat stayed busy for 6 hours';
        break;
      }
      // The request is stored once per run; a try after a failure gives that same message its turn.
      let failed: unknown = null;
      try {
        let stored = this.stored.get(key);
        if (stored === undefined) {
          stored = this.d.record(lead, text);
          this.stored.set(key, stored);
        }
        this.d.deliver(lead, stored);
      } catch (e) {
        failed = e;
      }
      if (failed === null) {
        this.reviews.set(key, 'delivered');
        this.d.log('huddle_review_asked', { id: state.id, chatId: lead, run });
        void this.afterReview(state, run, lead, this.stored.get(key)!);
        return;
      }
      // The lead turned busy at that moment, say: try again once it's free.
      why = failed instanceof Error ? failed.message : String(failed);
      this.d.log('huddle_review_retry', { id: state.id, chatId: lead, run, try: tries + 1, error: why });
    }
    // Never silent: the lead's chat says so, and the room still has every answer and its End button.
    this.reviews.set(key, 'failed');
    this.d.log('huddle_review_failed', { id: state.id, chatId: lead, run, error: why });
    try {
      this.d.note(
        lead,
        `Nightport couldn't ask this chat for the huddle's review (${why}). The huddle room has every answer: ` +
          'open it from the sidebar to end it again, or ask this chat to review the huddle.',
      );
    } catch {
      // The chat is gone.
    }
    this.d.gaveUp?.(state.id);
  }

  /**
   * Once the lead has written its review, the room shows it as the final plan or handoff; and after
   * a plan huddle that agreed, the lead is told to start on the plan. When it wasn't written (the lead
   * was stopped, or its turn failed), the huddle waits for me again and can be ended once more.
   */
  private async afterReview(state: HuddleState, run: number, lead: number, asked: number): Promise<void> {
    if (!this.d.replyAfter || !this.d.outcome) return;
    const until = this.now() + REVIEW_WAIT_MS;
    await this.sleep(POLL_MS);
    while (this.d.isWorking(lead) && this.now() <= until) {
      if (this.superseded(state.id, run)) return;
      await this.sleep(POLL_MS);
    }
    if (this.superseded(state.id, run)) return;
    const text = this.now() > until ? null : this.d.replyAfter(lead, asked);
    if (!text || cutOff(text)) {
      // That request had its turn: ending it again asks anew.
      this.reviews.set(`${state.id}:${run}`, 'failed');
      this.stored.delete(`${state.id}:${run}`);
      this.d.log('huddle_review_unwritten', { id: state.id, chatId: lead, run });
      this.d.gaveUp?.(state.id);
      return;
    }
    this.d.outcome(state.id, lead, text);
    if (state.mode !== 'plan' || state.status !== 'agreed') return;
    try {
      this.d.deliver(lead, this.d.record(lead, this.d.leadsTeam?.(lead) ? START_PLAN_TEAM : START_PLAN));
      this.d.log('huddle_plan_started', { id: state.id, chatId: lead, run });
    } catch (e) {
      this.d.note(
        lead,
        `Nightport couldn't tell this chat to start on the huddle's plan (${e instanceof Error ? e.message : String(e)}). ` +
          'Tell it to go ahead.',
      );
    }
  }
}

/** `with: ["codex", "gemini"]` from a chat: the other models, fresh; one Claude, never its own model. */
export function pickGuests(lead: Chat, names: readonly string[]): HuddleExtra[] {
  const out: HuddleExtra[] = [];
  for (const raw of names) {
    const m = /^(claude|codex|chatgpt|gemini)(?:@([a-z0-9-]{1,40}))?$/i.exec(raw.trim());
    if (!m) throw new UserError(`"${raw}" isn't a model that can join: use codex, gemini or claude.`);
    const provider = (m[1]!.toLowerCase() === 'chatgpt' ? 'codex' : m[1]!.toLowerCase()) as
      | 'claude'
      | 'codex'
      | 'gemini';
    const account = provider === 'claude' && m[2] ? m[2].toLowerCase() : null;
    if (provider === lead.provider) throw new UserError(`This chat is ${provider} already; the others join it.`);
    if (out.some((x) => x.provider === provider)) throw new UserError('Each model joins once.');
    out.push({ provider, claudeAccount: account === 'personal' ? null : account });
  }
  return out;
}
