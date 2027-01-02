// A huddle's final handoff, for the members that didn't write it. Their chats show it as a line from
// Nightport, which no model reads; the text waits here and goes along with the next message that chat's
// model gets, so it knows how the huddle came out without a turn of its own (and the usage) for it.
// Kept in the settings, so a restart in between loses nothing. No Electron imports.
import type { Store } from '../store/repo';
import { ROLE_NOTE } from './roles';

const KEY = 'huddle_handoffs';
const SENT_KEY = 'huddle_handoffs_sent';
/** Messages remembered with what went along with them, for when one is edited or tried again. */
const MAX_SENT = 20;
/** Chats it's kept for at once, newest last: one I never write to again doesn't pile up for ever. */
const MAX_CHATS = 50;
/** Handoffs waiting for one chat (it can sit out several messages of mine): the latest ones. */
const MAX_PER_CHAT = 3;

type Waiting = [chatId: number, notes: string[]][];
type Sent = [chatId: number, item: number, notes: string[]][];

export class HandoffNotes {
  constructor(private readonly store: Pick<Store, 'getSetting' | 'setSetting'>) {}

  private all(): Waiting {
    return this.store.getSetting<Waiting>(KEY, []);
  }

  /** Leaves a handoff for a chat's model. */
  leave(chatId: number, note: string): void {
    const all = this.all();
    const mine = all.find(([id]) => id === chatId)?.[1] ?? [];
    const rest = all.filter(([id]) => id !== chatId);
    this.store.setSetting(KEY, [...rest, [chatId, [...mine, note].slice(-MAX_PER_CHAT)]].slice(-MAX_CHATS));
  }

  /**
   * Leaves a chat its new role. A session is only told its role when it starts, so a chat already going
   * hears of a change with its next message. Changed twice before that, only the last one counts.
   */
  leaveRole(chatId: number, note: string): void {
    this.leaveInstead(chatId, ROLE_NOTE, note);
  }

  /** Leaves a note in place of an earlier one that begins the same way and hasn't been read yet. */
  leaveInstead(chatId: number, begins: string, note: string): void {
    const all = this.all().map(([id, notes]): [number, string[]] => [
      id,
      id === chatId ? notes.filter((n) => !n.startsWith(begins)) : notes,
    ]);
    this.store.setSetting(
      KEY,
      all.filter(([, notes]) => notes.length),
    );
    this.leave(chatId, note);
  }

  /** Takes back a note that begins like this and hasn't been read yet: it was for the AI the chat had. */
  drop(chatId: number, begins: string): void {
    const all = this.all();
    if (!all.some(([id, notes]) => id === chatId && notes.some((n) => n.startsWith(begins)))) return;
    this.store.setSetting(
      KEY,
      all
        .map(([id, notes]): [number, string[]] => [
          id,
          id === chatId ? notes.filter((n) => !n.startsWith(begins)) : notes,
        ])
        .filter(([, notes]) => notes.length),
    );
  }

  /** A message ([item]) as the chat's model gets it: what was waiting for it goes first, once. */
  withMessage(chatId: number, text: string, item?: number): string {
    // A slash command must stay the first thing in its message: it waits for the next one.
    if (/^\s*\//.test(text)) return text;
    const all = this.all();
    const mine = all.find(([id]) => id === chatId)?.[1];
    if (!mine?.length) return text;
    this.store.setSetting(
      KEY,
      all.filter(([id]) => id !== chatId),
    );
    if (item !== undefined) {
      const sent = this.store.getSetting<Sent>(SENT_KEY, []);
      this.store.setSetting(SENT_KEY, [...sent, [chatId, item, mine]].slice(-MAX_SENT));
    }
    return [...mine, text].join('\n\n');
  }

  /** The chat was cut back to before a message of it: what went along with it, or a later one, waits again. */
  cut(chatId: number, messageId: number): void {
    const sent = this.store.getSetting<Sent>(SENT_KEY, []);
    const gone = sent.filter(([id, item]) => id === chatId && item >= messageId);
    if (!gone.length) return;
    this.store.setSetting(
      SENT_KEY,
      sent.filter((s) => !gone.includes(s)),
    );
    const all = this.all();
    const mine = [...gone.flatMap(([, , notes]) => notes), ...(all.find(([id]) => id === chatId)?.[1] ?? [])];
    this.store.setSetting(KEY, [...all.filter(([id]) => id !== chatId), [chatId, mine.slice(-MAX_PER_CHAT)]]);
  }
}
