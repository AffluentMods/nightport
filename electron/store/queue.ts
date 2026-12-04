// Messages I queue while a model is working (migration 016). The chat manager sends the first one
// when a turn ends normally; I can edit, remove or send one at once. No Electron imports.
import type { DatabaseSync } from 'node:sqlite';
import type { QueuedMessage } from '../shared/types';
import { UserError } from './repo';

interface Row {
  id: number;
  chat_id: number;
  text: string;
  attachment_ids: string;
  created_at: string;
}

const toItem = (r: Row): QueuedMessage => {
  let ids: number[] = [];
  try {
    const v = JSON.parse(r.attachment_ids) as unknown;
    if (Array.isArray(v)) ids = v.filter((n): n is number => Number.isInteger(n));
  } catch {
    // none
  }
  return { id: r.id, chatId: r.chat_id, text: r.text, attachmentIds: ids, createdAt: r.created_at };
};

/** At most this many waiting per chat. */
export const QUEUE_MAX = 20;

export class MessageQueue {
  constructor(private readonly db: DatabaseSync) {}

  list(chatId: number): QueuedMessage[] {
    return (
      this.db
        .prepare(
          'SELECT id, chat_id, text, attachment_ids, created_at FROM queued_messages WHERE chat_id = ? ORDER BY ord, id',
        )
        .all(chatId) as unknown as Row[]
    ).map(toItem);
  }

  get(id: number): QueuedMessage {
    const r = this.db
      .prepare('SELECT id, chat_id, text, attachment_ids, created_at FROM queued_messages WHERE id = ?')
      .get(id) as unknown as Row | undefined;
    if (!r) throw new UserError('That queued message was already sent or removed.');
    return toItem(r);
  }

  add(chatId: number, text: string, attachmentIds: number[] = []): QueuedMessage {
    const t = text.trim();
    if (!t && !attachmentIds.length) throw new UserError('There is nothing to queue.');
    const n = (
      this.db.prepare('SELECT COUNT(*) AS n FROM queued_messages WHERE chat_id = ?').get(chatId) as { n: number }
    ).n;
    if (n >= QUEUE_MAX) throw new UserError(`${QUEUE_MAX} messages are already waiting in this chat.`);
    const ord = (
      this.db.prepare('SELECT COALESCE(MAX(ord), 0) + 1 AS o FROM queued_messages WHERE chat_id = ?').get(chatId) as {
        o: number;
      }
    ).o;
    const r = this.db
      .prepare(
        'INSERT INTO queued_messages (chat_id, text, attachment_ids, ord) VALUES (?, ?, ?, ?) RETURNING id, chat_id, text, attachment_ids, created_at',
      )
      .get(chatId, t || '(attachments)', JSON.stringify(attachmentIds), ord) as unknown as Row;
    return toItem(r);
  }

  edit(id: number, text: string): QueuedMessage {
    const t = text.trim();
    if (!t) throw new UserError('A queued message needs some text. Remove it instead.');
    const r = this.db.prepare('UPDATE queued_messages SET text = ? WHERE id = ?').run(t, id);
    if (r.changes === 0) throw new UserError('That queued message was already sent or removed.');
    return this.get(id);
  }

  /** Takes one out of the queue (to send it, or because I removed it). */
  take(id: number): QueuedMessage {
    const item = this.get(id);
    this.db.prepare('DELETE FROM queued_messages WHERE id = ?').run(id);
    return item;
  }

  /** The next one, taken out of the queue; null when it's empty. */
  next(chatId: number): QueuedMessage | null {
    const first = this.list(chatId)[0];
    return first ? this.take(first.id) : null;
  }
}
