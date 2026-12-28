// Messages waiting for a chat's turn to end (migrations 016 and 042): the ones I queue while a model
// works, and the ones other chats leave there. Mine come first, in order; then the other chats', the
// urgent ones before the rest. The chat manager sends them (electron/chat/manager.ts). No Electron imports.
import type { DatabaseSync } from 'node:sqlite';
import type { QueuedMessage, QueuePriority } from '../shared/types';
import { UserError } from './repo';

interface Row {
  id: number;
  chat_id: number;
  text: string;
  attachment_ids: string;
  created_at: string;
  from_chat: number | null;
  priority: QueuePriority;
  topic: string | null;
  go_ahead: string | null;
  edited_at: string | null;
  read_at: string | null;
  is_answer: number;
}

/** What another chat says about the message it leaves: how soon to read it, and what it's about. */
export interface QueueFrom {
  chatId: number;
  priority: QueuePriority;
  topic: string | null;
  /** My go-ahead, as Nightport wrote it (go-ahead.ts). */
  goAhead: string | null;
  /** When it was first sent, for one I moved here from another chat's queue. */
  sentAt?: string;
  /** What that chat answered to a message this one left it (chat/answers.ts). */
  answer?: boolean;
}

const COLS =
  'id, chat_id, text, attachment_ids, created_at, from_chat, priority, topic, go_ahead, edited_at, read_at, is_answer';
/** Mine first, then the other chats': read now, normal, later; oldest first within each. */
const ORDER =
  "from_chat IS NOT NULL, CASE WHEN from_chat IS NULL THEN 0 WHEN priority = 'now' THEN 0 WHEN priority = 'normal' THEN 1 ELSE 2 END, ord, id";

const toItem = (r: Row): QueuedMessage => {
  let ids: number[] = [];
  try {
    const v = JSON.parse(r.attachment_ids) as unknown;
    if (Array.isArray(v)) ids = v.filter((n): n is number => Number.isInteger(n));
  } catch {
    // none
  }
  return {
    id: r.id,
    chatId: r.chat_id,
    text: r.text,
    fromChat: r.from_chat,
    priority: r.priority,
    topic: r.topic,
    ...(r.go_ahead ? { goAhead: true } : {}),
    ...(r.edited_at ? { editedAt: r.edited_at } : {}),
    ...(r.read_at ? { readAt: r.read_at } : {}),
    ...(r.is_answer ? { answer: true } : {}),
    attachmentIds: ids,
    createdAt: r.created_at,
  };
};

/** At most this many of mine waiting per chat, and as many from other chats: theirs never use up my room. */
export const QUEUE_MAX = 20;
/** At most this many from one chat waiting in another. */
export const FROM_ONE_MAX = 5;

const GONE = 'That queued message was already sent or removed.';

export class MessageQueue {
  /** The highest id given out: one that left the queue isn't given to another while chats may still name it. */
  private top = 0;

  constructor(private readonly db: DatabaseSync) {}

  private newId(): number {
    const { id } = this.db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM queued_messages').get() as { id: number };
    this.top = Math.max(this.top, id) + 1;
    return this.top;
  }

  list(chatId: number): QueuedMessage[] {
    return (
      this.db
        .prepare(`SELECT ${COLS} FROM queued_messages WHERE chat_id = ? ORDER BY ${ORDER}`)
        .all(chatId) as unknown as Row[]
    ).map(toItem);
  }

  /** Everything that waits, in every chat. */
  all(): QueuedMessage[] {
    return (
      this.db.prepare(`SELECT ${COLS} FROM queued_messages ORDER BY chat_id, ${ORDER}`).all() as unknown as Row[]
    ).map(toItem);
  }

  /** What a chat sent that still waits, in any chat. */
  sentBy(fromChat: number): QueuedMessage[] {
    return (
      this.db
        .prepare(`SELECT ${COLS} FROM queued_messages WHERE from_chat = ? ORDER BY chat_id, ord, id`)
        .all(fromChat) as unknown as Row[]
    ).map(toItem);
  }

  private row(id: number): Row {
    const r = this.db.prepare(`SELECT ${COLS} FROM queued_messages WHERE id = ?`).get(id) as unknown as Row | undefined;
    if (!r) throw new UserError(GONE);
    return r;
  }

  get(id: number): QueuedMessage {
    return toItem(this.row(id));
  }

  /** My go-ahead that travels with it, as Nightport wrote it. */
  goAhead(id: number): string | null {
    return this.row(id).go_ahead;
  }

  add(chatId: number, text: string, attachmentIds: number[] = [], from?: QueueFrom): QueuedMessage {
    const t = text.trim();
    if (!t && !attachmentIds.length) throw new UserError('There is nothing to queue.');
    const { n, one } = this.db
      .prepare(
        'SELECT COUNT(*) AS n, COALESCE(SUM(from_chat = ? AND is_answer = 0), 0) AS one FROM queued_messages WHERE chat_id = ? AND (from_chat IS NULL) = ?',
      )
      .get(from?.chatId ?? null, chatId, from ? 0 : 1) as { n: number; one: number };
    // An answer always has room: the chat asked for it.
    if (from && !from.answer && one >= FROM_ONE_MAX)
      throw new UserError(
        `${FROM_ONE_MAX} messages from chat ${from.chatId} already wait in chat ${chatId}. Edit or remove one of them first.`,
      );
    if (n >= QUEUE_MAX && !from?.answer)
      throw new UserError(`${QUEUE_MAX} messages ${from ? 'from other chats ' : ''}are already waiting in this chat.`);
    const { ord } = this.db
      .prepare('SELECT COALESCE(MAX(ord), 0) + 1 AS ord FROM queued_messages WHERE chat_id = ?')
      .get(chatId) as { ord: number };
    const r = this.db
      .prepare(
        `INSERT INTO queued_messages (id, chat_id, text, attachment_ids, ord, from_chat, priority, topic, go_ahead, is_answer, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now'))) RETURNING ${COLS}`,
      )
      .get(
        this.newId(),
        chatId,
        t || '(attachments)',
        JSON.stringify(attachmentIds),
        ord,
        from?.chatId ?? null,
        from?.priority ?? 'normal',
        from?.topic ?? null,
        from?.goAhead ?? null,
        from?.answer ? 1 : 0,
        from?.sentAt ?? null,
      ) as unknown as Row;
    return toItem(r);
  }

  /** The message a chat already has waiting in another on a topic, if any. */
  onTopic(chatId: number, fromChat: number, topic: string): QueuedMessage | null {
    return (
      this.list(chatId).find((q) => q.fromChat === fromChat && q.topic?.toLowerCase() === topic.toLowerCase()) ?? null
    );
  }

  /** Its sender's newer version, in the same place: unread again, with the time it was changed. */
  rewrite(id: number, text: string, from: QueueFrom): QueuedMessage {
    const t = text.trim();
    if (!t) throw new UserError('A queued message needs some text. Remove it instead.');
    const r = this.db
      .prepare(
        `UPDATE queued_messages SET text = ?, priority = ?, topic = ?, go_ahead = ?, edited_at = datetime('now'), read_at = NULL WHERE id = ? RETURNING ${COLS}`,
      )
      .get(t, from.priority, from.topic, from.goAhead, id) as unknown as Row | undefined;
    if (!r) throw new UserError(GONE);
    return toItem(r);
  }

  /** One the chat read early and wants once more, for the go-ahead it brings: back with its own id. */
  putBack(q: QueuedMessage, goAhead: string): void {
    this.db
      .prepare(
        `INSERT INTO queued_messages (id, chat_id, text, attachment_ids, ord, from_chat, priority, topic, go_ahead, created_at, edited_at, read_at)
         VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(ord), 0) + 1 FROM queued_messages WHERE chat_id = ?), ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        q.id,
        q.chatId,
        q.text,
        JSON.stringify(q.attachmentIds),
        q.chatId,
        q.fromChat,
        // Asked for, so it starts a turn even if its sender marked it read later.
        q.priority === 'later' ? 'normal' : q.priority,
        q.topic,
        goAhead,
        q.createdAt,
        q.editedAt ?? null,
        q.readAt ?? null,
      );
  }

  edit(id: number, text: string): QueuedMessage {
    const t = text.trim();
    if (!t) throw new UserError('A queued message needs some text. Remove it instead.');
    const r = this.db.prepare('UPDATE queued_messages SET text = ? WHERE id = ?').run(t, id);
    if (r.changes === 0) throw new UserError(GONE);
    return this.get(id);
  }

  /** Takes one out of the queue (to send it, or because I removed it). */
  take(id: number): QueuedMessage {
    const item = this.get(id);
    this.db.prepare('DELETE FROM queued_messages WHERE id = ?').run(id);
    return item;
  }

  /**
   * Sets the order of queued messages in `chatId` by updating their `ord` values.
   * Items in `ids` come first in the given order; any remaining items in `chatId` stay after them
   * in their previous order. Unknown ids are ignored so concurrent sends never corrupt the queue.
   */
  reorder(chatId: number, ids: readonly number[]): QueuedMessage[] {
    const current = this.list(chatId);
    if (current.length <= 1) return current;
    const valid = new Set(current.map((q) => q.id));
    const ordered: number[] = [];
    const seen = new Set<number>();
    for (const id of ids) {
      if (valid.has(id) && !seen.has(id)) {
        seen.add(id);
        ordered.push(id);
      }
    }
    for (const q of current) {
      if (!seen.has(q.id)) ordered.push(q.id);
    }
    const update = this.db.prepare('UPDATE queued_messages SET ord = ? WHERE id = ? AND chat_id = ?');
    this.db.exec('BEGIN');
    try {
      for (let i = 0; i < ordered.length; i++) update.run(i + 1, ordered[i]!, chatId);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return this.list(chatId);
  }

  /** The next one, taken out of the queue; null when it's empty. */
  next(chatId: number): QueuedMessage | null {
    const first = this.list(chatId)[0];
    return first ? this.take(first.id) : null;
  }
}
