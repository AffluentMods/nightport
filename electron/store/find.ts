// Ctrl+F in a chat: which of its messages and tool steps hold what I typed, and how often. Letters
// as they stand, also inside a word, unlike Search (its index knows whole words). No Electron.
import type { DatabaseSync } from 'node:sqlite';
import type { FindHit } from '../shared/types';
import {
  foldQuery,
  foldText,
  isMarkdown,
  placesOf,
  plainOf,
  toolPlainText,
  typedOf,
  type ToolTextRedactor,
} from '../shared/find-text';

function parseToolInput(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** Every message and tool step of a chat with the words in it, oldest first. */
export function findInChat(
  db: DatabaseSync,
  chatId: number,
  query: string,
  redactor?: ToolTextRedactor | null,
): FindHit[] {
  const q = foldQuery(query);
  if (!q) return [];
  // SQLite leaves out what can't match, so only the rest is read: a long chat holds megabytes. By plain letters and
  // digits only: its LIKE knows small and big letters of ASCII alone, and between a word and its colon there may be
  // a mark ("**Fix**:") that doesn't show.
  const words = [...new Set(q.match(/[a-z0-9]+/g) ?? [])];
  const likeParams = words.map((w) => `%${w}%`);
  const hits: FindHit[] = [];

  const msgRows = db
    .prepare(
      `SELECT id, ord, author, text FROM messages WHERE chat_id = ?${' AND text LIKE ?'.repeat(words.length)}
       ORDER BY ord, id`,
    )
    .all(chatId, ...likeParams) as { id: number; ord: number; author: string; text: string }[];
  for (const { id, ord, author, text } of msgRows) {
    const shown = author === 'affluent' && !isMarkdown(text) ? typedOf(text) : plainOf(text);
    const n = placesOf(foldText(shown), q).length;
    if (n) hits.push({ messageId: id, ord, n });
  }

  // While Recording mode is on, tool inputs/outputs are masked before matching so hidden real names
  // and paths never produce phantom matches, and stand-in words shown on screen still match.
  const redacting = Boolean(redactor?.on);
  const toolRows = redacting
    ? (db
        .prepare('SELECT id, ord, tool, input, result FROM tool_events WHERE chat_id = ? ORDER BY ord, id')
        .all(chatId) as { id: number; ord: number; tool: string; input: string; result: string | null }[])
    : (db
        .prepare(
          `SELECT id, ord, tool, input, result FROM tool_events WHERE chat_id = ?${" AND (input LIKE ? OR COALESCE(result, '') LIKE ?)".repeat(words.length)}
           ORDER BY ord, id`,
        )
        .all(chatId, ...likeParams.flatMap((p) => [p, p])) as {
        id: number;
        ord: number;
        tool: string;
        input: string;
        result: string | null;
      }[]);

  for (const { id, ord, tool, input, result } of toolRows) {
    const shown = toolPlainText(tool, parseToolInput(input), result, redactor);
    const n = placesOf(foldText(shown), q).length;
    if (n) hits.push({ kind: 'tool', messageId: id, ord, n });
  }

  hits.sort(
    (a, b) => a.ord - b.ord || (a.kind === 'tool' ? 1 : 0) - (b.kind === 'tool' ? 1 : 0) || a.messageId - b.messageId,
  );
  return hits;
}
