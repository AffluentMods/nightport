// Times the heavy read queries against a seeded perf database: node tests/perf/queries.mjs <switchboard.db>
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync(process.argv[2], { readOnly: true });
const time = (label, sql, ...args) => {
  const st = db.prepare(sql);
  st.all(...args);
  const t = performance.now();
  const rows = st.all(...args);
  console.log(
    `${(performance.now() - t).toFixed(1).padStart(8)} ms  ${String(rows.length).padStart(6)} rows  ${label}`,
  );
};
time(
  'words per chat (graph, city)',
  `SELECT chat_id, MAX(created_at) AS last_at, COUNT(*) AS messages,
          SUM(CASE WHEN length(trim(text)) = 0 THEN 0
                   ELSE length(trim(text)) - length(replace(trim(text), ' ', '')) + 1 END) AS words
     FROM messages WHERE kind IN ('text', 'review') GROUP BY chat_id`,
);
time(
  'first ask per chat (graph)',
  `SELECT c.id, (SELECT text FROM messages WHERE chat_id = c.id AND author = 'affluent' AND kind = 'text'
                ORDER BY COALESCE(ord, id), id LIMIT 1) AS first_ask FROM chats c`,
);
time('fingerprint per chat', `SELECT chat_id, MAX(id) AS last_id, COUNT(*) AS n FROM messages GROUP BY chat_id`);
time('fingerprint all', `SELECT MAX(id) AS last_id, COUNT(*) AS n FROM messages`);
time(
  'brain activity',
  `SELECT c.project_id AS p, CAST(julianday('now', 'start of day') - julianday(m.created_at, 'start of day') AS INTEGER) AS d,
          COUNT(*) AS n
     FROM messages m JOIN chats c ON c.id = m.chat_id
    WHERE m.created_at >= datetime('now', 'start of day', '-13 days') AND m.kind IN ('text', 'review')
    GROUP BY p, d`,
);
time(
  'tokens per chat',
  'SELECT chat_id, SUM(input_tokens + output_tokens) AS tokens FROM usage_events GROUP BY chat_id',
);
