// When a chat's answer to one message is complete, and answers finding their way back: a chat that left
// a message for another without waiting gets what that chat said as a message of its own, instead of
// having to come back and look. No Electron imports.
import type { Chat } from '../shared/types';
import { PROVIDER_NAMES } from '../shared/types';
import { replyText } from './crew';
import { failedText } from './crew-usage';

/** How the turn that a message started ended. */
export type TurnEnd = 'done' | 'stopped' | 'error';

/** After a chat's background work ends, how long its wake-up turn may take to start. */
const WAKE_SETTLE_MS = 5_000;
/** How long an answer waits for a background command of its own (a build, a test run) to wake it. */
export const COMMAND_WAIT_MS = 3 * 60_000;

export interface AnswerDeps {
  isBusy(chatId: number): boolean;
  /** A turn, or subagents that wake the chat when they end. */
  isAnswering(chatId: number): boolean;
  /** The message the chat's latest turn is for. */
  turnItem(chatId: number): number | null;
  /** A background command the chat started since then that still runs. */
  commandSince(chatId: number, since: number): boolean;
}

/**
 * Whether a chat still works on something. Background work (a 12-minute research in subagents) counts:
 * the answer is the turn that wakes when it ends, not the "started it" before.
 */
export class AnswerWatch {
  /** When each chat was last seen with background work: its wake-up turn may take a moment. */
  private readonly background = new Map<number, number>();
  /** Since when only a background command has kept the answer to a message open. */
  private readonly command = new Map<number, { item: number; since: number }>();

  constructor(
    private readonly d: AnswerDeps,
    private readonly now: () => number = Date.now,
  ) {}

  busy(chatId: number): boolean {
    if (this.d.isBusy(chatId)) return true;
    if (this.d.isAnswering(chatId)) {
      this.background.set(chatId, this.now());
      return true;
    }
    return this.now() - (this.background.get(chatId) ?? 0) < WAKE_SETTLE_MS;
  }

  /**
   * Still on its answer to this message. Over as soon as a later message has the chat (mine, or one from
   * its queue): that turn is someone else's. A command the answer itself started may wake it (a build
   * does soon, a dev server never does), so it gets a few minutes; one that ran before doesn't count.
   */
  answering(chatId: number, item: number, sentAt: number): boolean {
    if (this.d.turnItem(chatId) !== item) return false;
    if (this.d.isBusy(chatId) || this.d.isAnswering(chatId)) {
      this.command.delete(chatId);
      return this.busy(chatId);
    }
    if (this.d.commandSince(chatId, sentAt)) {
      const known = this.command.get(chatId);
      const since = known?.item === item ? known.since : this.now();
      this.command.set(chatId, { item, since });
      if (this.now() - since >= COMMAND_WAIT_MS) return false;
      this.background.set(chatId, this.now());
      return true;
    }
    this.command.delete(chatId);
    return this.busy(chatId);
  }
}

/** An answer that needs nothing back: its last line is NOTED. It stays in its own chat. */
export function isNoted(text: string): boolean {
  const last = text.trim().split(/\r?\n/).at(-1) ?? '';
  return /^noted\.?$/i.test(last.replace(/[*_`>#]/g, '').trim());
}

/** What came of one message: the last thing its chat said, and how the turn ended. */
export interface Answer {
  text: string | null;
  model: string | null;
  end: TurnEnd;
  /** Why it failed, when it did. */
  error: string | null;
}

/** An answer in words, for the chat that asked: what was said, that I stopped it, or why it failed. */
export function answerWords(target: Chat, model: string, a: Answer): string {
  const said = a.text ? replyText(target, a.model ?? PROVIDER_NAMES[target.provider] ?? model, a.text) : null;
  if (a.end === 'stopped')
    return (
      `the user stopped "${target.title}" (chat ${target.id}) before it finished, so leave it unless they ask.` +
      (said ? ` What it had said by then:\n\n${said}` : ' It had said nothing yet.')
    );
  if (a.end === 'error')
    return failedText(target, model, a.error ?? 'its turn failed.') + (said ? `\n\nWhat it had said:\n\n${said}` : '');
  return said ?? `"${target.title}" (chat ${target.id}) finished without an answer.`;
}

/**
 * How many answers in a row may start a turn in a chat I haven't written to since. Past it they wait to be
 * read with the next thing, so two chats left alone can't keep each other going all night.
 */
export const WAKE_LIMIT = 20;

/** A chat that asked, and how its message began: an answer that comes later says what it is to. */
export interface Asker {
  chat: number;
  about: string;
}

/** How a message began, in one short line. */
export function aboutLine(text: string): string {
  const t = text.replace(/\s+/g, ' ').replace(/"/g, "'").trim();
  return t.length > 90 ? `${t.slice(0, 87)}...` : t;
}

interface Owed {
  chatId: number;
  item: number;
  sentAt: number;
  askers: Asker[];
  /** A team's task (teams.ts): the team hears how it ended, and tells its lead itself. */
  task?: boolean;
}

/** Which chats are owed an answer, by the message that asked: looked at once a second while any is. */
export class AnswersBack {
  private owed: Owed[] = [];
  private readonly wakes = new Map<number, number>();
  private readonly watch: AnswerWatch;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly d: AnswerDeps & {
      answer(chatId: number, item: number): Answer;
      /** The turn on a team's task is over. */
      team?(item: number, answer: Answer): void;
      /** Something went wrong with one answer; the others still go. */
      failed?(chatId: number, item: number, error: unknown): void;
      /** Leaves it in the asking chat's queue; `quiet` waits there without starting a turn. */
      deliver(asker: number, chatId: number, answer: Answer, quiet: boolean, about: string): void;
    },
    private readonly now: () => number = Date.now,
    private readonly everyMs = 1000,
  ) {
    this.watch = new AnswerWatch(d, now);
  }

  /** A turn has started on messages these chats left: they hear what comes of it. */
  expect(chatId: number, item: number, askers: readonly Asker[]): void {
    if (askers.length) this.owe({ chatId, item, sentAt: this.now(), askers: [...askers] });
  }

  /** The same for a turn on a team's task. */
  expectTask(chatId: number, item: number): void {
    this.owe({ chatId, item, sentAt: this.now(), askers: [], task: true });
  }

  private owe(o: Owed): void {
    this.owed.push(o);
    this.timer ??= setInterval(() => this.look(), this.everyMs);
    this.timer.unref?.();
  }

  /** I wrote to this chat: its answers may wake it again. */
  wrote(chatId: number): void {
    this.wakes.delete(chatId);
  }

  look(): void {
    const over = this.owed.filter((o) => !this.watch.answering(o.chatId, o.item, o.sentAt));
    if (over.length) {
      this.owed = this.owed.filter((o) => !over.includes(o));
      for (const o of over)
        try {
          this.pass(o);
        } catch (e) {
          this.d.failed?.(o.chatId, o.item, e);
        }
    }
    if (!this.owed.length) this.close();
  }

  private pass(o: Owed): void {
    const a = this.d.answer(o.chatId, o.item);
    if (o.task) {
      this.d.team?.(o.item, a);
      return;
    }
    if (a.end === 'done' && a.text && isNoted(a.text)) return;
    for (const { chat, about } of o.askers) {
      const n = (this.wakes.get(chat) ?? 0) + 1;
      this.wakes.set(chat, n);
      this.d.deliver(chat, o.chatId, a, n > WAKE_LIMIT, about);
    }
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
