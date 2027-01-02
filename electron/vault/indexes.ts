// Index notes Nightport keeps current: Home.md (projects, memory, research, library) and one note
// per project listing its chats. Marked as generated; edits are overwritten. No Electron imports.
import type { DatabaseSync } from 'node:sqlite';
import type { ProviderId, SkillInfo } from '../shared/types';
import { NAMES } from '../memory/export';
import { MEMORY_FILES, VAULT, transcriptRelOf } from './layout';
import {
  SYSTEM_AUTHOR,
  frontMatter,
  fromSqlUtc,
  localIso,
  localStamp,
  noteLink,
  provenance,
  tagSlug,
  vaultName,
} from './markdown';

/** When this vault's database began: a stable created time for notes that are always regenerated. */
export function databaseBorn(db: DatabaseSync): string {
  const r = db.prepare('SELECT MIN(applied_at) AS t FROM schema_migrations').get() as { t: string | null };
  return r.t ? localIso(fromSqlUtc(r.t)) : '1970-01-01T00:00:00';
}

interface ProjectRow {
  id: number;
  name: string;
  path: string;
  created_at: string;
  archived: number;
}

function allProjects(db: DatabaseSync): ProjectRow[] {
  return db
    .prepare('SELECT id, name, path, created_at, archived_at IS NOT NULL AS archived FROM projects ORDER BY id')
    .all() as unknown as ProjectRow[];
}

/**
 * projects/<name>.md, or projects/<name> (<id>).md when an older project already has that name.
 * Stable for a project's lifetime.
 */
export function projectIndexRel(db: DatabaseSync, projectId: number): string {
  const projects = allProjects(db);
  const me = projects.find((p) => p.id === projectId);
  const base = vaultName(me?.name ?? '', 60) || 'Project';
  const clash = projects.some(
    (p) => p.id < projectId && (vaultName(p.name, 60) || 'Project').toLowerCase() === base.toLowerCase(),
  );
  return `${VAULT.projects}/${clash ? `${base} (${projectId})` : base}.md`;
}

const GENERATED = (what: string) => [
  '> [!note] Written by Nightport',
  `> Nightport keeps this ${what} current, so edits here are lost.`,
  '',
];

interface ChatRow {
  id: number;
  title: string;
  provider: ProviderId;
  folder: string | null;
  created_at: string;
  archived: number;
}

export function projectIndexMarkdown(db: DatabaseSync, projectId: number): string {
  const p = allProjects(db).find((x) => x.id === projectId);
  if (!p) return '';
  const chats = db
    .prepare(
      'SELECT id, title, provider, folder, created_at, archived_at IS NOT NULL AS archived FROM chats WHERE project_id = ? AND temp = 0 ORDER BY id DESC',
    )
    .all(projectId) as unknown as ChatRow[];
  const line = (c: ChatRow) => {
    const title = c.folder ? noteLink(transcriptRelOf(c.folder), c.title) : c.title;
    return `- ${title} *(${NAMES[c.provider] ?? c.provider}, ${localStamp(fromSqlUtc(c.created_at)).slice(0, 10)})*`;
  };
  const active = chats.filter((c) => !c.archived);
  const archived = chats.filter((c) => c.archived);
  const lines = [
    frontMatter({
      ...provenance({
        id: `project-${p.id}`,
        ...SYSTEM_AUTHOR,
        trust: 'system',
        created: localIso(fromSqlUtc(p.created_at)),
      }),
      title: p.name,
      switchboard: 'index',
      generated: true,
      project_path: p.path,
      tags: ['switchboard/project', `project/${tagSlug(p.name)}`],
    }),
    ...GENERATED('list of chats'),
    `# ${p.name}`,
    '',
    `\`${p.path}\`${p.archived ? ' (removed from Nightport)' : ''}`,
    '',
    '## Chats',
    '',
    ...(active.length ? active.map(line) : ['No chats yet.']),
    '',
  ];
  if (archived.length) lines.push('## Archived', '', ...archived.map(line), '');
  return `${lines.join('\n').trimEnd()}\n`;
}

interface NoteRow {
  path: string;
  title: string;
}

export function homeMarkdown(db: DatabaseSync, skills: SkillInfo[]): string {
  const projects = allProjects(db).filter((p) => !p.archived);
  const counts = new Map(
    (
      db
        .prepare(
          'SELECT project_id AS id, COUNT(*) AS n FROM chats WHERE archived_at IS NULL AND temp = 0 GROUP BY project_id',
        )
        .all() as { id: number; n: number }[]
    ).map((r) => [r.id, r.n]),
  );
  const latest = (kind: string, n = 15) =>
    db
      .prepare('SELECT path, title FROM vault_files WHERE kind = ? ORDER BY mtime_ms DESC LIMIT ?')
      .all(kind, n) as unknown as NoteRow[];
  const imported = (db.prepare("SELECT COUNT(*) AS n FROM vault_files WHERE kind = 'claude-ai'").get() as { n: number })
    .n;
  const lines = [
    frontMatter({
      ...provenance({ id: 'home', ...SYSTEM_AUTHOR, trust: 'system', created: databaseBorn(db) }),
      title: 'Nightport',
      switchboard: 'index',
      generated: true,
      tags: ['switchboard/home'],
    }),
    ...GENERATED('page'),
    '# Nightport',
    '',
    "Every chat with Claude, ChatGPT, Gemini and Ollama, with what you gave it and what it made. Your own notes go anywhere outside the generated files: a chat's `notes.md`, `library`, or new notes of your own.",
    '',
    '## Projects',
    '',
    ...(projects.length
      ? projects.map((p) => {
          const n = counts.get(p.id) ?? 0;
          return `- ${noteLink(projectIndexRel(db, p.id), p.name)} *(${n} chat${n === 1 ? '' : 's'})*`;
        })
      : ['No projects yet. Add one in Nightport.']),
    '',
    '## Memory',
    '',
    `- ${noteLink(MEMORY_FILES.aboutMe, 'About me')}: who you are. Every model reads it at the start of a chat.`,
    `- ${noteLink(MEMORY_FILES.rules, 'Rules')}: your hard rules. Every model reads them too.`,
    `- ${noteLink(MEMORY_FILES.notes, 'Approved notes')}: notes models proposed and you approved.`,
    '',
    '## Research',
    '',
  ];
  const research = latest('research');
  lines.push(
    ...(research.length
      ? research.map((r) => `- ${noteLink(r.path, r.title)}`)
      : ["Nothing yet. Use a chat's Research button, and save the result from the Claude desktop app."]),
    '',
    '## Library',
    '',
  );
  const library = latest('library');
  lines.push(
    ...(library.length
      ? library.map((r) => `- ${noteLink(r.path, r.title)}`)
      : ['Nothing yet. "Move to library" on something a model made puts a copy here.']),
    '',
    '## Skills',
    '',
    ...(skills.length
      ? skills.map((s) => `- ${noteLink(`${s.folder}/SKILL.md`, s.name)}${s.description ? `: ${s.description}` : ''}`)
      : ['None yet. A folder in `skills` with a SKILL.md is a Claude skill, loaded in every Claude chat.']),
    '',
  );
  if (imported)
    lines.push('## claude.ai', '', `${imported} conversations imported from claude.ai, in \`claude.ai\`.`, '');
  return `${lines.join('\n').trimEnd()}\n`;
}
