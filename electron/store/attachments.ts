import type { DatabaseSync } from 'node:sqlite';
import type { AttachmentInfo } from '../shared/types';
import { UserError } from './repo';

interface Row {
  id: number;
  chat_id: number;
  message_id: number | null;
  name: string;
  path: string;
  mime: string;
  size: number;
}

const COLUMNS = 'id, chat_id, message_id, name, path, mime, size';

const toInfo = (r: Row): AttachmentInfo => ({
  id: r.id,
  chatId: r.chat_id,
  messageId: r.message_id,
  name: r.name,
  path: r.path,
  mime: r.mime,
  size: r.size,
});

/** Files attached to chats. The files themselves live in each chat folder's files\. */
export class Attachments {
  constructor(private readonly db: DatabaseSync) {}

  add(a: { chatId: number; name: string; path: string; mime: string; size: number }): AttachmentInfo {
    const row = this.db
      .prepare(`INSERT INTO attachments (chat_id, name, path, mime, size) VALUES (?, ?, ?, ?, ?) RETURNING ${COLUMNS}`)
      .get(a.chatId, a.name, a.path, a.mime, a.size) as unknown as Row;
    return toInfo(row);
  }

  get(id: number): AttachmentInfo | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM attachments WHERE id = ?`).get(id) as unknown as
      | Row
      | undefined;
    return row ? toInfo(row) : null;
  }

  /** Unsent attachments of this chat, in the order given; refuses ids that are sent or belong elsewhere. */
  unsent(chatId: number, ids: number[]): AttachmentInfo[] {
    return [...new Set(ids)].map((id) => {
      const a = this.get(id);
      if (!a || a.chatId !== chatId || a.messageId !== null) {
        throw new UserError('An attached file is missing or was already sent. Attach it again.');
      }
      return a;
    });
  }

  /** Which of these ids are still unsent in this chat (a draft kept across a restart). Never throws. */
  unsentOf(chatId: number, ids: number[]): AttachmentInfo[] {
    return [...new Set(ids)]
      .map((id) => this.get(id))
      .filter((a): a is AttachmentInfo => !!a && a.chatId === chatId && a.messageId === null);
  }

  /**
   * Pasted images a model has had, kept in each chat folder's temp folder until they are old enough to go, with the
   * time they were sent. Not one that still waits: in a draft, in a queue, or in a message held by a paused chat.
   */
  temporary(): (AttachmentInfo & { sentAt: number })[] {
    const rows = this.db
      .prepare(
        `SELECT ${COLUMNS.split(', ')
          .map((c) => `a.${c}`)
          .join(', ')}, CAST(strftime('%s', m.created_at) AS INTEGER) * 1000 AS sent_at
           FROM attachments a JOIN messages m ON m.id = a.message_id
          WHERE a.path LIKE 'temp/%' AND m.held_at IS NULL ORDER BY a.id`,
      )
      .all() as unknown as (Row & { sent_at: number })[];
    return rows.map((r) => ({ ...toInfo(r), sentAt: r.sent_at }));
  }

  link(ids: number[], messageId: number): void {
    const stmt = this.db.prepare('UPDATE attachments SET message_id = ? WHERE id = ? AND message_id IS NULL');
    for (const id of ids) stmt.run(messageId, id);
  }

  remove(id: number): AttachmentInfo {
    const a = this.get(id);
    if (!a) throw new UserError('That file is no longer attached.');
    if (a.messageId !== null) throw new UserError("A file that was already sent can't be removed from its message.");
    this.db.prepare('DELETE FROM attachments WHERE id = ?').run(id);
    return a;
  }

  sentInChat(chatId: number): AttachmentInfo[] {
    return (
      this.db
        .prepare(`SELECT ${COLUMNS} FROM attachments WHERE chat_id = ? AND message_id IS NOT NULL ORDER BY id`)
        .all(chatId) as unknown as Row[]
    ).map(toInfo);
  }
}
