// The order of a chat's messages, written so that its index (chat_id, ord, id) gives it: with COALESCE in
// it, SQLite reads the text of every message there is to sort them.
import type { DatabaseSync } from 'node:sqlite';

/** What to sort a chat's messages by, before the id. Only a row written past History has no ord. */
export function orderOf(db: DatabaseSync, chatId: number): string {
  const without = db.prepare('SELECT 1 FROM messages WHERE chat_id = ? AND ord IS NULL LIMIT 1').get(chatId);
  return without ? 'COALESCE(ord, id)' : 'ord';
}
