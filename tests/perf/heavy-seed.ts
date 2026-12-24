// Seeds a heavy, realistic profile straight into a fresh data folder for the perf harness:
// 15 projects with 150 chats, six of them long (2,400 messages and 1,200 tool calls each, with
// code blocks), usage rows, approved notes, handoffs, sidebar folders, project docs on disk, a
// vault of 300 linked notes, and files the chats edited (the Brain's file dots).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const HEAVY_CHATS = 6;
export const HEAVY_TURNS = 1200;
export const PROJECT_COUNT = 15;
export const CHATS_PER_PROJECT = 10;
export const VAULT_NOTES = 300;

const sqlTime = (minutesAgo: number) =>
  new Date(Date.now() - minutesAgo * 60_000).toISOString().replace('T', ' ').slice(0, 19);

const CODE_LINE = [
  'export function handle(event: ChatEvent, state: State): State {',
  '  if (event.kind === "text-delta") return { ...state, text: state.text + event.text };',
  '  const next = state.items.filter((it) => it.id !== event.id).map((it) => ({ ...it, seen: true }));',
  '  for (const row of next) total += row.tokens ?? 0; // count what the turn spent',
  '  return { ...state, items: next, total, at: Date.now() };',
  '}',
];

function codeBlock(lines: number, lang = 'ts'): string {
  const out: string[] = [];
  for (let i = 0; i < lines; i++) out.push(`${CODE_LINE[i % CODE_LINE.length]} // ${i}`);
  return '```' + lang + '\n' + out.join('\n') + '\n```';
}

function assistantText(turn: number, chat: string): string {
  const long = turn % 5 === 0;
  return [
    `Turn ${turn} of ${chat}: I looked at the handler and the store, and here is what changes.`,
    '',
    '- The **event loop** stays free while the transcript is written.',
    '- Drafts are saved in one batch, and `useChat` only re-renders the streaming reply.',
    '',
    codeBlock(long ? 120 : 24),
    '',
    `That keeps item ${turn} in order. Paragraph text follows so the message wraps over a few lines `.repeat(3),
  ].join('\n');
}

export interface HeavyIds {
  heavy: number[];
  heavyTitles: string[];
  light: number[];
  projectIds: number[];
}

/** Marker in the last message of each heavy chat, to know its newest item drew. */
export const lastMarker = (i: number) => `HEAVY-END-${i}`;

export function seedHeavy(userData: string): HeavyIds {
  const db = new DatabaseSync(path.join(userData, 'switchboard.db'));
  const ids: HeavyIds = { heavy: [], heavyTitles: [], light: [], projectIds: [] };
  try {
    db.exec('BEGIN');
    const insProject = db.prepare('INSERT INTO projects (path, name) VALUES (?, ?)');
    const insChat = db.prepare('INSERT INTO chats (project_id, title, provider, created_at) VALUES (?, ?, ?, ?)');
    const insMsg = db.prepare(
      'INSERT INTO messages (chat_id, ord, author, model, kind, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    const insTool = db.prepare(
      `INSERT INTO tool_events (chat_id, ord, provider, tool_use_id, tool, input, decision, result, ok, created_at)
       VALUES (?, ?, 'claude', ?, ?, ?, 'allowed', ?, 1, ?)`,
    );
    const insUsage = db.prepare(
      `INSERT INTO usage_events (chat_id, provider, model, input_tokens, output_tokens, cost_usd, context_used, context_max, created_at)
       VALUES (?, 'claude', 'claude-opus', ?, ?, ?, ?, 200000, ?)`,
    );
    const folder = db.prepare('INSERT INTO project_folders (name, ord, color) VALUES (?, ?, ?)');
    const lobes = ['Desktop', 'Apps', 'Games', 'Life'].map((n, i) =>
      Number(folder.run(n, i + 1, ['#38d9e8', '#ff5d8f', '#ffb347', '#7bdc65'][i]!).lastInsertRowid),
    );
    const setFolder = db.prepare('UPDATE chats SET list_folder_id = ? WHERE id = ?');
    let heavyMade = 0;
    for (let p = 0; p < PROJECT_COUNT; p++) {
      const root = path.join(userData, 'repos', `project-${p}`);
      mkdirSync(path.join(root, 'docs'), { recursive: true });
      mkdirSync(path.join(root, 'src'), { recursive: true });
      writeFileSync(path.join(root, 'README.md'), `# Project ${p}\n\nProject ${p} is a real-looking project.\n`);
      writeFileSync(path.join(root, 'CLAUDE.md'), `# Rules for project ${p}\n\nRun the tests before every commit.\n`);
      for (let d = 0; d < 6; d++)
        writeFileSync(path.join(root, 'docs', `doc-${d}.md`), `# Doc ${d}\n\n## Part\n\nDetails of ${p}/${d}.\n`);
      const projectId = Number(insProject.run(root, `Project ${p}`).lastInsertRowid);
      ids.projectIds.push(projectId);
      for (let c = 0; c < CHATS_PER_PROJECT; c++) {
        const heavy = c === 0 && heavyMade < HEAVY_CHATS;
        const title = heavy ? `Heavy chat ${heavyMade}` : `Chat ${p}-${c}`;
        const minutesAgo = heavy ? 5 + heavyMade : 60 * (p * CHATS_PER_PROJECT + c + 1);
        const chatId = Number(insChat.run(projectId, title, 'claude', sqlTime(minutesAgo + 5000)).lastInsertRowid);
        setFolder.run(lobes[p % lobes.length]!, chatId);
        const turns = heavy ? HEAVY_TURNS : 20;
        let ord = 1;
        for (let t = 0; t < turns; t++) {
          const at = sqlTime(minutesAgo + (turns - t) * 2);
          insMsg.run(chatId, ord++, 'affluent', null, 'text', `Please do step ${t} of ${title}, and check it.`, at);
          if (heavy || t % 4 === 0) {
            const file = `src/module-${(t * 7) % 60}.ts`;
            const tool = t % 3 === 0 ? 'Bash' : t % 3 === 1 ? 'Edit' : 'Read';
            const input =
              tool === 'Bash'
                ? JSON.stringify({ command: 'npm test -- --run tests/unit/some.test.ts', description: 'Run tests' })
                : JSON.stringify({ file_path: path.join(root, file), old_string: 'a', new_string: 'b' });
            insTool.run(chatId, ord++, `toolu_${chatId}_${t}`, tool, input, 'ok\n'.repeat(40), at);
          }
          const last = t === turns - 1;
          const text = assistantText(t, title) + (last && heavy ? `\n\n${lastMarker(heavyMade)}` : '');
          insMsg.run(chatId, ord++, 'claude', 'claude-opus', 'text', text, at);
          insUsage.run(chatId, 4000 + t, 900 + t, 0.02, 40_000 + t * 10, at);
        }
        if (heavy) {
          ids.heavy.push(chatId);
          ids.heavyTitles.push(title);
          heavyMade++;
        } else ids.light.push(chatId);
      }
    }
    const note = db.prepare('INSERT INTO notes (project_id, text, source, status, chat_id) VALUES (?, ?, ?, ?, ?)');
    for (let i = 0; i < 60; i++)
      note.run(ids.projectIds[i % PROJECT_COUNT]!, `Rule ${i}: keep it tidy`, 'affluent', 'approved', null);
    const handoff = db.prepare(
      `INSERT INTO handoffs (chat_id, proposer, from_tier, target_tier, summary, draft, status, target_chat_id)
       VALUES (?, 'codex', 2, 3, 'Review it', 'Please review', 'sent', ?)`,
    );
    for (let i = 0; i + 1 < ids.light.length; i += 7) handoff.run(ids.light[i]!, ids.light[i + 1]!);
    db.exec('COMMIT');
  } finally {
    db.close();
  }
  // The vault: notes linking to each other, in the library and research.
  const vault = path.join(userData, 'Nightport');
  for (const sub of ['library', 'research']) mkdirSync(path.join(vault, sub), { recursive: true });
  for (let i = 0; i < VAULT_NOTES; i++) {
    const sub = i % 3 === 0 ? 'research' : 'library';
    const links = [1, 7, 31].map((k) => `[[note-${(i + k) % VAULT_NOTES}]]`).join(', ');
    writeFileSync(
      path.join(vault, sub, `note-${i}.md`),
      `# Note ${i}\n\nAbout project ${i % PROJECT_COUNT}. See ${links}.\n\n## Detail\n\n${'Some body text. '.repeat(60)}\n`,
    );
  }
  return ids;
}
