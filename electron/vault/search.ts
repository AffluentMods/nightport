// Search over the vault index (vault_files and vault_fts, kept current by the indexer). Used by the
// app's search screen and by the search_vault and read_note tools, including in the stdio server,
// which runs under plain Node with a read-only connection. No Electron imports.
import type { DatabaseSync } from 'node:sqlite';
import type { NoteKind, VaultHit } from '../shared/types';
import { ftsQuery } from '../memory/fts';
import { atOnce } from '../slices';

export interface VaultSearch {
  query: string;
  /** Only notes that belong to (or link back to) a chat in this project. */
  projectId?: number | null;
  limit?: number;
}

interface Match {
  id: number;
  path: string;
  kind: NoteKind;
  title: string;
  chatId: number | null;
  chatTitle: string | null;
  projectId: number | null;
  projectName: string | null;
  mtime: number;
}

/**
 * A snippet as plain text: Markdown syntax (headings, tables, emphasis, links, callouts) stripped,
 * matches wrapped in [[ and ]]. FTS marks them with control characters first, so a [[wikilink]]
 * in the note can't pass for a match.
 */
export function plainSnippet(s: string): string {
  return (
    s
      .replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
      // A link the snippet cut in half: keep the words, drop the link syntax.
      .replace(/!?\[\[([^\]|]*\|)?/g, '')
      .replace(/\]\]/g, '')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/!?\[([^\]]*)$/, '$1')
      .replace(/(^|\s)[-*+](?=\s)/g, '$1')
      .replace(/\[![a-z-]+\]/gi, '')
      .replace(/(^|\s)(#{1,6}|>)(?=\s)/g, '$1')
      .replace(/:?-{3,}:?/g, ' ')
      .replace(/\|/g, ' ')
      .replace(/\*\*|__|`/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .split(String.fromCharCode(2))
      .join('[[')
      .split(String.fromCharCode(3))
      .join(']]')
  );
}

/** The notes that match, best first, without their snippets: to cut one out, the whole note is read. */
export function matchingNotes(db: DatabaseSync, f: VaultSearch): Match[] {
  const q = ftsQuery(f.query);
  if (!q) return [];
  return db
    .prepare(
      `SELECT v.id, v.path, v.kind, v.title, v.chat_id AS chatId, c.title AS chatTitle, c.project_id AS projectId,
              p.name AS projectName, v.mtime_ms AS mtime
       FROM vault_fts
       JOIN vault_files v ON v.id = vault_fts.rowid
       LEFT JOIN chats c ON c.id = v.chat_id
       LEFT JOIN projects p ON p.id = c.project_id
       WHERE vault_fts MATCH ? AND (? IS NULL OR c.project_id = ?)
       ORDER BY rank LIMIT ?`,
    )
    .all(q, f.projectId ?? null, f.projectId ?? null, Math.min(Math.max(f.limit ?? 50, 1), 200)) as unknown as Match[];
}

/** How many notes' words are cut out in one go. */
const TOGETHER = 25;

/** The same notes with the words that matched, some at a time. */
export function* withSnippets(db: DatabaseSync, query: string, found: readonly Match[]): Generator<void, VaultHit[]> {
  const hits: VaultHit[] = [];
  // Not one note at a time: for each question FTS5 puts together the list of every word that starts like this
  // one, which for two letters took longer than all the rest. +: no index, or it would ask for each by itself.
  const cut = db.prepare(
    `SELECT rowid AS id, snippet(vault_fts, -1, char(2), char(3), '...', 14) AS snippet FROM vault_fts
      WHERE vault_fts MATCH ? AND +rowid IN (SELECT value FROM json_each(?))`,
  );
  const q = ftsQuery(query);
  for (let i = 0; i < found.length; i += TOGETHER) {
    const some = found.slice(i, i + TOGETHER);
    const rows = cut.all(q, JSON.stringify(some.map((m) => m.id))) as { id: number; snippet: string }[];
    const snippets = new Map(rows.map((r) => [r.id, r.snippet]));
    for (const { id, mtime, ...r } of some) {
      const snippet = snippets.get(id);
      // Without one, it is gone or says something else since it was found.
      if (snippet !== undefined)
        hits.push({ ...r, snippet: plainSnippet(snippet), modifiedAt: new Date(mtime).toISOString() });
    }
    yield;
  }
  return hits;
}

export const searchVault = (db: DatabaseSync, f: VaultSearch): VaultHit[] =>
  atOnce(withSnippets(db, f.query, matchingNotes(db, f)));

export interface IndexedNote {
  path: string;
  kind: NoteKind;
  title: string;
  chatId: number | null;
  url: string | null;
  text: string;
  size: number;
  modifiedAt: string;
}

/** A note's indexed (redacted) text by its vault path, or null when the index doesn't have it. */
export function indexedNote(db: DatabaseSync, rel: string): IndexedNote | null {
  const row = db
    .prepare(
      'SELECT path, kind, title, chat_id AS chatId, url, text, size, mtime_ms AS mtime FROM vault_files WHERE path = ?',
    )
    .get(rel) as (Omit<IndexedNote, 'modifiedAt'> & { mtime: number }) | undefined;
  if (!row) return null;
  const { mtime, ...rest } = row;
  return { ...rest, modifiedAt: new Date(mtime).toISOString() };
}

/** Research notes and claude.ai conversations that link back to a chat. */
export function linkedNotes(db: DatabaseSync, chatId: number) {
  const rows = db
    .prepare(
      `SELECT path, kind, title, url, mtime_ms AS mtime FROM vault_files
       WHERE chat_id = ? AND kind IN ('research', 'claude-ai', 'library') ORDER BY mtime_ms DESC LIMIT 100`,
    )
    .all(chatId) as { path: string; kind: NoteKind; title: string; url: string | null; mtime: number }[];
  return rows.map(({ mtime, ...r }) => ({ ...r, modifiedAt: new Date(mtime).toISOString() }));
}

export const countIndexed = (db: DatabaseSync) =>
  (db.prepare('SELECT COUNT(*) AS n FROM vault_files').get() as { n: number }).n;

/** Folders models never search or read (Phase 10.6). My own search in the app still finds them. */
export const DEFAULT_EXCLUDED = ['Journal', 'Private'];
export const EXCLUDED_KEY = 'vaultExcluded';

/** A folder name as I typed it, made a clean vault path; null if it can't be one. */
export function cleanFolder(input: string): string | null {
  const f = input
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!f || f.split('/').some((seg) => !seg || seg === '.' || seg === '..' || seg.startsWith('.'))) return null;
  return f;
}

/** The excluded folders, from the settings (the defaults until I change them). */
export function excludedFolders(db: DatabaseSync): string[] {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(EXCLUDED_KEY) as
      | { value: string }
      | undefined;
    if (!row) return DEFAULT_EXCLUDED;
    const v = JSON.parse(row.value) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : DEFAULT_EXCLUDED;
  } catch {
    return DEFAULT_EXCLUDED;
  }
}

/** Whether a vault path is inside one of the excluded folders (case doesn't matter on Windows). */
export function isExcludedRel(rel: string, folders: readonly string[]): boolean {
  const r = rel.replace(/\\/g, '/').toLowerCase();
  return folders.some((f) => {
    const n = (cleanFolder(f) ?? '').toLowerCase();
    return Boolean(n) && (r === n || r.startsWith(`${n}/`));
  });
}
