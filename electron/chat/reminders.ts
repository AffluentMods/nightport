// Reminders: a chat's remind_me. In so many minutes, Nightport sends the chat's own text back into it
// as a message, so a model can check on a build or another chat later instead of waiting now. Up to
// MAX_PENDING per chat, at most a day ahead (mine can be further); gone with the chat. No Electron imports.
import type { DatabaseSync } from 'node:sqlite';
import { fromSqlUtc } from '../vault/markdown';

export const MAX_PENDING = 5;

export interface Reminder {
  id: number;
  chatId: number;
  text: string;
  dueAt: number;
  createdAt: number;
  /** Set by me on the Schedules page, not by the chat. */
  mine: boolean;
}

const sqlTime = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');

interface Row {
  id: number;
  chat_id: number;
  text: string;
  due_at: string;
  created_at: string;
  made_by: string | null;
}

const toReminder = (r: Row): Reminder => ({
  id: r.id,
  chatId: r.chat_id,
  text: r.text,
  dueAt: fromSqlUtc(r.due_at).getTime(),
  createdAt: fromSqlUtc(r.created_at).getTime(),
  mine: r.made_by === 'me',
});

export class Reminders {
  constructor(private readonly db: DatabaseSync) {}

  pending(chatId: number): Reminder[] {
    return (
      this.db.prepare('SELECT * FROM reminders WHERE chat_id = ? ORDER BY due_at, id').all(chatId) as unknown as Row[]
    ).map(toReminder);
  }

  /** A new reminder; refused past MAX_PENDING for the chat. */
  add(chatId: number, text: string, minutes: number, now = new Date(), mine = false): Reminder {
    if (this.pending(chatId).length >= MAX_PENDING)
      throw new Error(`This chat already has ${MAX_PENDING} reminders waiting.`);
    const due = new Date(now.getTime() + minutes * 60_000);
    const r = this.db
      .prepare('INSERT INTO reminders (chat_id, text, due_at, made_by) VALUES (?, ?, ?, ?) RETURNING *')
      .get(chatId, text, sqlTime(due), mine ? 'me' : null) as unknown as Row;
    return toReminder(r);
  }

  due(now = new Date()): Reminder[] {
    return (
      (
        this.db
          // An archived chat's reminders wait, and go if it comes back.
          .prepare(
            `SELECT r.* FROM reminders r JOIN chats c ON c.id = r.chat_id
           WHERE r.due_at <= ? AND c.archived_at IS NULL ORDER BY r.due_at, r.id`,
          )
          .all(sqlTime(now)) as unknown as Row[]
      ).map(toReminder)
    );
  }

  /** Every reminder waiting to go, soonest first, with its chat's name. Archived chats' wait unseen. */
  all(): (Reminder & { chatTitle: string; projectId: number })[] {
    return (
      this.db
        .prepare(
          `SELECT r.*, c.title AS chat_title, c.project_id FROM reminders r JOIN chats c ON c.id = r.chat_id
            WHERE c.archived_at IS NULL AND c.temp = 0 ORDER BY r.due_at, r.id`,
        )
        .all() as unknown as (Row & { chat_title: string; project_id: number })[]
    ).map((r) => ({ ...toReminder(r), chatTitle: r.chat_title, projectId: r.project_id }));
  }

  remove(id: number): void {
    this.db.prepare('DELETE FROM reminders WHERE id = ?').run(id);
  }
}

/** "3:40 PM". */
export const clock = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

/** What the chat gets when a reminder is due. */
export const reminderMessage = (r: Reminder) =>
  r.mine
    ? `A reminder the user set for this chat at ${clock(r.createdAt)}, on Nightport's Schedules page (Nightport sent it for them):

${r.text}`
    : `A reminder this chat set at ${clock(r.createdAt)} (Nightport sent it on its own, as the chat asked):\n\n${r.text}`;
