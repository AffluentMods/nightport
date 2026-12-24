// Reads which files a long history's steps changed, in a thread of its own: edits.ts starts it, once, and takes
// what it finds. It only reads, and ends when it is through. add and editedPaths are the ones of edits.ts and
// build.ts once more (tests/unit/graph-edits.test.ts holds them against each other).
'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');

const { file, isEdit, jobs } = workerData;
const db = new DatabaseSync(file, { readOnly: true });
db.exec('PRAGMA busy_timeout = 5000');
const count = db.prepare('SELECT COUNT(*) AS n FROM tool_events WHERE chat_id = ? AND id <= ?');
const idsOf = db.prepare('SELECT id FROM tool_events WHERE chat_id = ? AND id > ? AND id <= ? ORDER BY id');
// One at a time: a long read would keep the journal from being copied back into the database.
const step = db.prepare(`SELECT input, created_at AS at FROM tool_events WHERE id = ? AND chat_id = ? AND ${isEdit}`);
const edits = new Set(
  JSON.parse(db.prepare(`SELECT json_group_array(id) AS ids FROM tool_events WHERE ${isEdit}`).get().ids),
);

function editedPaths(input) {
  try {
    const v = JSON.parse(input);
    const out = [];
    for (const k of ['file_path', 'notebook_path', 'path', 'absolute_path'])
      if (typeof v[k] === 'string') out.push(v[k]);
    for (const k of ['changes', 'files'])
      if (Array.isArray(v[k]))
        for (const c of v[k]) if (c && typeof c === 'object' && typeof c.path === 'string') out.push(c.path);
    return out;
  } catch {
    return [];
  }
}

for (const { chat, after, last } of jobs) {
  const files = new Map();
  for (const { id } of idsOf.all(chat, after, last)) {
    if (!edits.has(id)) continue;
    const s = step.get(id, chat);
    if (!s) continue;
    for (const f of editedPaths(s.input)) {
      const was = files.get(f);
      if (!was) files.set(f, { file: f, n: 1, first: id, last: id, at: s.at });
      else {
        was.n++;
        if (s.at >= was.at) Object.assign(was, { last: id, at: s.at });
      }
    }
  }
  parentPort.postMessage({ chat, n: count.get(chat, last).n, files: [...files.values()] });
}
db.close();
