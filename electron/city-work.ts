// The City's work: every chat with its project, for the renderer to draw as the skyline. Numbers,
// names and links only, never what was said: words are counted here and the text stays in the
// database.
//
// - A chat: its project, model, size (words, messages, tokens), when it began and last spoke,
//   whether it's starred, and how many of my approved notes (memories) it proposed.
// - Links between chats that are real: a handoff I sent from one chat to another, and chats that
//   ran the same prompt side by side (a comparison, one group_id).
// - Memory: approved notes, notes waiting for my OK, and how many are for every project.
import type { DatabaseSync } from 'node:sqlite';
import type { CityWork, CityWorkChat, CityWorkLink, ProviderId } from './shared/types';
import { fromSqlUtc } from './vault/markdown';
import { chatMessageStats, chatTokens } from './store/chat-stats';

const ms = (s: string | null | undefined) => (s ? fromSqlUtc(s).getTime() : 0);

interface ChatRow {
  id: number;
  project_id: number;
  title: string;
  provider: ProviderId;
  model: string | null;
  profile_id: string | null;
  created_at: string;
  starred: number;
  group_id: string | null;
  role: 'build' | 'review' | null;
  memories: number | null;
}

export function cityWork(db: DatabaseSync): CityWork {
  const projects = db
    .prepare('SELECT id, name FROM projects WHERE archived_at IS NULL ORDER BY id')
    .all() as unknown as { id: number; name: string }[];
  // Words are counted by spaces, near enough for a size, without sending text anywhere; only the
  // chats whose messages changed since the last call are read again (chatMessageStats).
  const stats = chatMessageStats(db);
  const tokens = chatTokens(db);
  const rows = db
    .prepare(
      `SELECT c.id, c.project_id, c.title, c.provider, c.model, c.profile_id, c.created_at, c.starred, c.group_id,
              c.role,
              n.memories
         FROM chats c
         JOIN projects p ON p.id = c.project_id AND p.archived_at IS NULL
         LEFT JOIN (
           SELECT chat_id, COUNT(*) AS memories FROM notes WHERE status = 'approved' AND chat_id IS NOT NULL
            GROUP BY chat_id
         ) n ON n.chat_id = c.id
        WHERE c.archived_at IS NULL AND c.temp = 0
        ORDER BY c.id`,
    )
    .all() as unknown as ChatRow[];
  const chats: CityWorkChat[] = rows.map((r) => {
    const createdAt = ms(r.created_at);
    return {
      id: r.id,
      projectId: r.project_id,
      title: r.title,
      provider: r.provider,
      model: r.model,
      profileId: r.profile_id,
      createdAt,
      lastAt: Math.max(createdAt, ms(stats.get(r.id)?.lastAt)),
      words: stats.get(r.id)?.words ?? 0,
      messages: stats.get(r.id)?.messages ?? 0,
      tokens: tokens.get(r.id) ?? 0,
      starred: r.starred === 1,
      groupId: r.group_id,
      role: r.role,
      memories: r.memories ?? 0,
    };
  });
  const shown = new Set(chats.map((c) => c.id));
  const links: CityWorkLink[] = [];
  // A handoff I sent: from the chat where it was proposed to the chat that got it.
  const handoffs = db
    .prepare(
      `SELECT DISTINCT chat_id AS "from", target_chat_id AS "to" FROM handoffs
        WHERE status = 'sent' AND target_chat_id IS NOT NULL AND target_chat_id <> chat_id
        ORDER BY chat_id, target_chat_id`,
    )
    .all() as unknown as { from: number; to: number }[];
  for (const h of handoffs) if (shown.has(h.from) && shown.has(h.to)) links.push({ ...h, kind: 'handoff' });
  // A comparison: each chat after the first in a group links back to the first.
  const groups = new Map<string, number[]>();
  for (const c of chats) if (c.groupId) groups.set(c.groupId, [...(groups.get(c.groupId) ?? []), c.id]);
  for (const ids of groups.values())
    for (const id of ids.slice(1)) links.push({ from: ids[0]!, to: id, kind: 'compare' });
  const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  return {
    projects,
    chats,
    links,
    memory: {
      approved: count("SELECT COUNT(*) AS n FROM notes WHERE status = 'approved'"),
      pending: count("SELECT COUNT(*) AS n FROM notes WHERE status = 'pending'"),
      global: count("SELECT COUNT(*) AS n FROM notes WHERE status = 'approved' AND project_id IS NULL"),
    },
  };
}
