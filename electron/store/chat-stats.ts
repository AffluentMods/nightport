// Each chat's size from its messages (how many, about how many words, when it last spoke, and what
// I asked first), for the Brain's graph and the City's work. Counting words means reading every
// message's text, which on a profile with long chats blocked the main process for a few hundred ms
// each time the Brain or Home opened. Messages are only ever added or cut, never rewritten, so a
// chat whose newest message (id and time) and message count are unchanged has the same numbers, and
// a chat that only got new messages adds just those: only what changed is read. Ids can come back
// after a cut (no AUTOINCREMENT), so whoever cuts messages also calls forgetChatStats.
import type { DatabaseSync } from 'node:sqlite';

export interface ChatStats {
  /** When its newest text or review message was written (SQL UTC), null with none. */
  lastAt: string | null;
  /** Text and review messages. */
  messages: number;
  /** Words in them, counted by spaces: near enough for a size. */
  words: number;
  /** My first message in it, null before I wrote one. */
  firstAsk: string | null;
}

interface Entry {
  /** Its newest message (id and when it was written) and how many it had, every kind, when counted. */
  last: number;
  lastWritten: string;
  n: number;
  stats: ChatStats;
}

interface Kept {
  stamp: string;
  /** The newest message of all then. While it is still there, no message's id was given out again. */
  top: { id: number; at: string } | null;
  byChat: Map<number, Entry>;
}

const cache = new WeakMap<DatabaseSync, Kept>();
function keptFor(db: DatabaseSync): Kept {
  let k = cache.get(db);
  if (!k) cache.set(db, (k = { stamp: '', top: null, byChat: new Map() }));
  return k;
}

interface Key {
  chat_id: number;
  last: number;
  n: number;
}

/** Counts a chat's messages up to `k.last`, only the new ones when all it had is still there. */
function countChat(db: DatabaseSync, k: Key, old: Entry | undefined): Entry {
  const lastWritten = writtenAt(db, k.last)!;
  if (old && old.last === k.last && old.lastWritten === lastWritten && old.n === k.n) return old;
  const upTo = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND id <= ?');
  const base = old && k.last > old.last && (upTo.get(k.chat_id, old.last) as { n: number }).n === old.n ? old : null;
  const after = base?.last ?? 0;
  const s = db
    .prepare(
      `SELECT MAX(created_at) AS last_at, COUNT(*) AS messages,
              SUM(CASE WHEN length(trim(text)) = 0 THEN 0
                       ELSE length(trim(text)) - length(replace(trim(text), ' ', '')) + 1 END) AS words
         FROM messages WHERE chat_id = ? AND id > ? AND id <= ? AND kind IN ('text', 'review')`,
    )
    .get(k.chat_id, after, k.last) as { last_at: string | null; messages: number; words: number | null };
  const firstAsk = () =>
    (
      db
        .prepare(
          `SELECT text FROM messages WHERE chat_id = ? AND id > ? AND id <= ? AND author = 'affluent' AND kind = 'text'
            ORDER BY COALESCE(ord, id), id LIMIT 1`,
        )
        .get(k.chat_id, after, k.last) as { text: string } | undefined
    )?.text ?? null;
  const lastAt = base?.stats.lastAt && (!s.last_at || base.stats.lastAt > s.last_at) ? base.stats.lastAt : s.last_at;
  return {
    last: k.last,
    lastWritten,
    n: k.n,
    stats: {
      lastAt,
      messages: (base?.stats.messages ?? 0) + s.messages,
      words: (base?.stats.words ?? 0) + (s.words ?? 0),
      firstAsk: base?.stats.firstAsk ?? firstAsk(),
    },
  };
}

const writtenAt = (db: DatabaseSync, id: number) =>
  (db.prepare('SELECT created_at FROM messages WHERE id = ?').get(id) as { created_at: string } | undefined)
    ?.created_at;

/** Every chat that has messages, by id. Callers must not change what they get. */
export function chatMessageStats(db: DatabaseSync): Map<number, ChatStats> {
  const newest = db.prepare('SELECT id, created_at AS at FROM messages ORDER BY id DESC LIMIT 1').get() as
    | { id: number; at: string }
    | undefined;
  const count = (db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n;
  const stamp = `${newest?.id ?? 0}:${newest?.at ?? ''}:${count}`;
  const had = keptFor(db);
  if (had.stamp === stamp) return toStats(had.byChat);
  const keys = db
    .prepare('SELECT chat_id, MAX(id) AS last, COUNT(*) AS n FROM messages GROUP BY chat_id')
    .all() as unknown as Key[];
  const { top } = had;
  const topThere = top !== null && writtenAt(db, top.id) === top.at;
  const byChat = new Map<number, Entry>();
  for (const k of keys) {
    const old = had.byChat.get(k.chat_id);
    const same = topThere && k.last <= top.id && old?.last === k.last && old.n === k.n;
    byChat.set(k.chat_id, same ? old : countChat(db, k, old));
  }
  cache.set(db, { stamp, top: newest ?? null, byChat });
  return toStats(byChat);
}

/** How many messages are counted ahead at a time. */
const AT_ONCE = 100;

/**
 * Counts ahead, some messages at a time, what chatMessageStats would have to the first time: every one there is.
 * After that only the new ones are left, and those it counts itself.
 */
export function* countAhead(db: DatabaseSync): Generator<void> {
  if (cache.get(db)?.stamp) return;
  const chats = db.prepare('SELECT DISTINCT chat_id AS id FROM messages').all() as { id: number }[];
  const newest = db.prepare('SELECT MAX(id) AS id FROM messages WHERE chat_id = ?');
  const ahead = db.prepare(
    `SELECT id FROM messages WHERE chat_id = ? AND id > ? ORDER BY id LIMIT 1 OFFSET ${AT_ONCE}`,
  );
  const upTo = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND id <= ?');
  for (const { id } of chats)
    for (let more = true; more; ) {
      // As it is now: messages come and go between two of these.
      const { byChat } = keptFor(db);
      const had = byChat.get(id);
      const top = (newest.get(id) as { id: number | null }).id;
      const next = (ahead.get(id, had?.last ?? 0) as { id: number } | undefined)?.id;
      const last = next ?? top;
      if (last !== null) {
        const { n } = upTo.get(id, last) as { n: number };
        byChat.set(id, countChat(db, { chat_id: id, last, n }, had));
      }
      more = next !== undefined;
      yield;
    }
}

interface Tokens {
  /** The newest usage row counted, and what tells it from another one that got its id. */
  last: number;
  row: string;
  byChat: Map<number, number>;
}
const tokens = new WeakMap<DatabaseSync, Tokens>();

/** What each chat's turns used, in and out. Usage rows are only ever added, or go with their chat. */
export function chatTokens(db: DatabaseSync): ReadonlyMap<number, number> {
  const rowOf = (id: number) =>
    JSON.stringify(
      db.prepare('SELECT chat_id, input_tokens, output_tokens, created_at FROM usage_events WHERE id = ?').get(id) ??
        null,
    );
  let t = tokens.get(db);
  if (!t || rowOf(t.last) !== t.row) t = { last: 0, row: 'null', byChat: new Map() };
  const last = (db.prepare('SELECT MAX(id) AS id FROM usage_events').get() as { id: number | null }).id ?? 0;
  if (last > t.last) {
    // "+": else SQLite goes through every row there is, in the order of the chats.
    const rows = db
      .prepare(
        `SELECT chat_id AS chat, SUM(input_tokens + output_tokens) AS n FROM usage_events
          WHERE id > ? GROUP BY +chat_id`,
      )
      .all(t.last) as { chat: number; n: number }[];
    for (const r of rows) t.byChat.set(r.chat, (t.byChat.get(r.chat) ?? 0) + r.n);
    t.last = last;
    t.row = rowOf(last);
  }
  tokens.set(db, t);
  return t.byChat;
}

/** A chat's messages were cut (a rewind, or the chat deleted): count it again next time. */
export function forgetChatStats(db: DatabaseSync, chatId: number): void {
  tokens.delete(db);
  const had = cache.get(db);
  if (!had) return;
  had.byChat.delete(chatId);
  had.stamp = '';
}

function toStats(byChat: Map<number, Entry>): Map<number, ChatStats> {
  const out = new Map<number, ChatStats>();
  for (const [id, e] of byChat) out.set(id, e.stats);
  return out;
}
