// A running turn that gives no sign of life any more: its AI hangs, and the chat would say "working" for days. Looked at
// every few seconds while any turn runs, from what the task board noted (tasks.ts). No Electron imports.
//
// What counts as a sign is anything at all from the AI: text, thinking, a step, its output, a subagent's news. Time alone
// never calls a step dead: a long build says nothing for an hour. So for a step, and for subagents, the system is asked
// whether a program it started still runs, or whether the AI itself uses the processor.
import type { ProviderId } from '../shared/types';
import type { Row } from '../process-tree';
import type { Beat } from './tasks';

/** So long without any sign, and a turn says "Nothing new for 20 min" in place of working. */
export const SILENT_MS = 20 * 60_000;
export const SILENCE_EVERY_MS = 10_000;
/** Not looked for this long: the PC slept, so what was timed before doesn't count. */
const GAP_MS = 30_000;
/** How often the system is asked again about a step that still runs, and how soon for a second reading of the processor. */
const PROGRAMS_EVERY_MS = 5 * 60_000;
const SECOND_LOOK_MS = 60_000;
/** A program may start a moment before its step is told of. Short: the AI's own helpers start just before a first step. */
const STEP_SLACK_MS = 2000;
/** The share of one processor core that counts as work: an idle program uses next to none. */
const WORKS_FROM = 0.02;
/** The words with minutes in them are told again this often, for the phone. */
const TELL_EVERY_MS = 5 * 60_000;
/**
 * The AIs that show their thinking as it comes, so that a turn of theirs without any sign never began. ChatGPT says
 * nothing until a thought is over, and a model on this PC nothing until it has read a long message: theirs is only shown.
 */
const TELLS_ALL: ReadonlySet<ProviderId> = new Set(['gemini', 'claude']);

export interface SilenceDeps {
  beats(): Beat[];
  /** Questions of that chat wait for me. */
  cards(chatId: number): boolean;
  online(): boolean;
  /** Every program that runs now, or null when the system didn't say. */
  programs(): Promise<Row[] | null>;
  /** Those of them that belong to this chat's AI. */
  members(chatId: number, rows: readonly Row[]): Row[];
  /** The process ids of the AI itself, which is no step's program. */
  itself(chatId: number): number[];
  /** The time starts again: what went by was no silence of the AI. */
  rest(chatId: number): void;
  quiet(chatId: number): void;
  /** The same as before, with more minutes. */
  tell(chatId: number): void;
  /** A turn that never began: it may be sent once more by itself. False when it can't be. */
  neverBegan(chatId: number): boolean;
}

/** What the system said of a chat's programs, for the step that was open then. */
interface Seen {
  from: number;
  at: number;
  cpu: number;
  next: number;
}

export class SilenceWatch {
  private last: number | null = null;
  private asking = false;
  private readonly seen = new Map<number, Seen>();
  private readonly told = new Map<number, number>();

  constructor(
    private readonly d: SilenceDeps,
    private readonly now: () => number = Date.now,
    private readonly silentMs = SILENT_MS,
  ) {}

  /** Nothing runs: the next look is the first one again. */
  pause(): void {
    this.last = null;
    this.seen.clear();
    this.told.clear();
  }

  look(): void {
    const now = this.now();
    const away = (this.last !== null && now - this.last > GAP_MS) || !this.d.online();
    this.last = now;
    const beats = this.d.beats();
    const ask: Beat[] = [];
    for (const b of beats) {
      if (this.d.cards(b.chatId)) {
        this.d.rest(b.chatId);
        continue;
      }
      if (b.quiet) {
        if (now - (this.told.get(b.chatId) ?? 0) >= TELL_EVERY_MS) {
          if (this.told.has(b.chatId)) this.d.tell(b.chatId);
          this.told.set(b.chatId, now);
        }
        continue;
      }
      this.told.delete(b.chatId);
      if (away) {
        this.d.rest(b.chatId);
        this.seen.delete(b.chatId);
        continue;
      }
      if (now - b.heard < this.silentMs) continue;
      if (b.openSince !== null) {
        const seen = this.seen.get(b.chatId);
        if (!seen || seen.from !== b.heard || now >= seen.next) ask.push(b);
      } else if (!b.worked && !b.resent && TELLS_ALL.has(b.provider) && this.d.neverBegan(b.chatId)) continue;
      else this.d.quiet(b.chatId);
    }
    for (const id of this.seen.keys()) if (!beats.some((b) => b.chatId === id)) this.seen.delete(id);
    for (const id of this.told.keys()) if (!beats.some((b) => b.chatId === id)) this.told.delete(id);
    if (ask.length && !this.asking) void this.askSystem(ask);
  }

  /** One list of the system's for every chat that needs it: it takes a second or two, beside everything else. */
  private async askSystem(which: readonly Beat[]): Promise<void> {
    this.asking = true;
    try {
      const rows = await this.d.programs().catch(() => null);
      const now = this.now();
      const beats = this.d.beats();
      for (const { chatId, heard } of which) {
        const b = beats.find((x) => x.chatId === chatId);
        // It went on, ended, or has a question for me meanwhile.
        if (!b || b.heard !== heard || b.openSince === null || b.quiet || this.d.cards(chatId)) continue;
        const note = (next: number, cpu: number) => this.seen.set(chatId, { from: heard, at: now, cpu, next });
        if (!rows) {
          note(now + PROGRAMS_EVERY_MS, Number.NaN);
          continue;
        }
        const mine = this.d.members(chatId, rows);
        const cpu = mine.reduce((n, r) => n + (r.cpu ?? 0), 0);
        const ai = this.d.itself(chatId);
        if (mine.some((r) => !ai.includes(r.pid) && r.started >= b.openSince! - STEP_SLACK_MS)) {
          note(now + PROGRAMS_EVERY_MS, cpu);
          continue;
        }
        const was = this.seen.get(chatId);
        if (!was || was.from !== heard || Number.isNaN(was.cpu) || now <= was.at) {
          note(now + SECOND_LOOK_MS, cpu);
          continue;
        }
        if (cpu - was.cpu >= (now - was.at) * WORKS_FROM) note(now + PROGRAMS_EVERY_MS, cpu);
        else this.d.quiet(chatId);
      }
    } finally {
      this.asking = false;
    }
  }
}
