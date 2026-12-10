// Memory every model sees: memory\about-me.md and memory\rules.md, which I write, and
// memory\notes.md, which Nightport keeps in step with the notes I approve. Every chat gets them at
// its start (Claude in its system prompt, Codex and Gemini before the first message, Ollama in its
// system message). No Electron imports.
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type { SkillInfo } from '../shared/types';
import { MEMORY_FILES, VAULT, absOf, transcriptRelOf } from './layout';
import { inertLine } from './inert';
import { databaseBorn } from './indexes';
import {
  MY_AUTHOR,
  createOnce,
  frontMatter,
  fromSqlUtc,
  localStamp,
  noteLink,
  parseFrontMatter,
  provenance,
  stripComments,
  writeIfChanged,
} from './markdown';

/** More than this from one memory file is cut, so a runaway file can't fill a model's context. */
export const MEMORY_MAX_CHARS = 20_000;

export const ABOUT_ME_TEMPLATE = `<!--
About you, for every model. Claude, Codex, Gemini and Ollama read this file at the start of every chat.
Write what you work on, how you like answers, the tools and setup you use. Nightport never changes it.
This hint is a comment, so models never see it.
-->
`;

export const RULES_TEMPLATE = `<!--
Your hard rules, one per line, for example "Never push to main" or "Ask before adding a dependency".
Every model reads them at the start of every chat and is told to follow them. Nightport never changes it.
This hint is a comment, so models never see it.
-->
`;

/** Makes the memory folder and my two files, only if they are missing. */
export function ensureMemoryFiles(root: string): void {
  mkdirSync(absOf(root, VAULT.memory), { recursive: true });
  createOnce(absOf(root, MEMORY_FILES.aboutMe), ABOUT_ME_TEMPLATE);
  createOnce(absOf(root, MEMORY_FILES.rules), RULES_TEMPLATE);
}

/** A memory file's text for a model: no properties, no comments, trimmed and capped. */
function memoryText(file: string): string {
  let raw: string;
  try {
    if (statSync(file).size > 4 * MEMORY_MAX_CHARS) raw = readFileSync(file, 'utf8').slice(0, 4 * MEMORY_MAX_CHARS);
    else raw = readFileSync(file, 'utf8');
  } catch {
    return '';
  }
  const text = stripComments(parseFrontMatter(raw).body).trim();
  return text.length > MEMORY_MAX_CHARS ? `${text.slice(0, MEMORY_MAX_CHARS)}\n[cut: the file is longer]` : text;
}

export interface Memory {
  aboutMe: string;
  rules: string;
}

export function readMemory(root: string): Memory {
  return { aboutMe: memoryText(absOf(root, MEMORY_FILES.aboutMe)), rules: memoryText(absOf(root, MEMORY_FILES.rules)) };
}

/**
 * What every model is told at the start of a chat: who I am, my rules, and the notes I approved.
 * These are mine, so they are instructions, unlike anything a tool returns.
 */
export function memoryPreamble(m: Memory, notes: string[]): string {
  const parts: string[] = [];
  if (m.aboutMe) parts.push(`About the user, the person you are working with (from memory/about-me.md):\n${m.aboutMe}`);
  if (m.rules) parts.push(`the user's rules (from memory/rules.md). Follow them in everything you do:\n${m.rules}`);
  if (notes.length)
    parts.push(
      `Notes the user approved for this project. Follow them unless the user says otherwise:\n${notes.map((n) => `- ${n}`).join('\n')}`,
    );
  return parts.join('\n\n');
}

/**
 * For Codex and Gemini, which can't load skills from the vault themselves: the skills there, and
 * how to use one (read its SKILL.md when a task matches).
 */
export function skillsNote(
  root: string,
  skills: SkillInfo[],
  claudeSkills: readonly { name: string; description: string; file: string }[] = [],
): string {
  const mine = skills.map(
    (s) =>
      `- ${s.name}: ${s.description || '(no description)'} (${path.join(root, ...s.folder.split('/'), 'SKILL.md')})`,
  );
  // Claude Code's own skills too: written for Claude, but plain instructions any model can follow.
  const seen = new Set(skills.map((s) => s.name));
  const claude = claudeSkills
    .filter((s) => !seen.has(s.name))
    .map((s) => `- ${s.name}: ${s.description || '(no description)'} (${s.file})`);
  if (!mine.length && !claude.length) return '';
  return [
    `the user keeps skills (instructions for particular tasks) in ${path.join(root, VAULT.skills)}. When a task matches one, read its SKILL.md first and follow it:`,
    ...mine,
    ...(claude.length ? ["Claude Code's skills, which you can use the same way:", ...claude] : []),
  ].join('\n');
}

interface NoteRow {
  text: string;
  source: string;
  created_at: string;
  project_name: string | null;
  chat_id: number | null;
  chat_title: string | null;
  chat_folder: string | null;
}

const SOURCE_NAMES: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  gemini: 'Gemini',
  ollama: 'Ollama',
  affluent: 'you',
};

/** memory\notes.md: every approved note, by project, each linking to the chat that proposed it. */
export function memoryNotesMarkdown(db: DatabaseSync): string {
  const rows = db
    .prepare(
      `SELECT n.text, n.source, n.created_at, p.name AS project_name, n.chat_id, c.title AS chat_title, c.folder AS chat_folder
       FROM notes n
       LEFT JOIN projects p ON p.id = n.project_id
       LEFT JOIN chats c ON c.id = n.chat_id
       WHERE n.status = 'approved'
       ORDER BY p.name IS NOT NULL, p.name COLLATE NOCASE, n.id`,
    )
    .all() as unknown as NoteRow[];
  const lines = [
    frontMatter({
      ...provenance({ id: 'memory-notes', ...MY_AUTHOR, trust: 'operator-approved', created: databaseBorn(db) }),
      title: 'Approved notes',
      switchboard: 'memory-notes',
      generated: true,
      tags: ['switchboard/memory'],
    }),
    '> [!note] Written by Nightport',
    "> The notes you approved in Nightport's Notes screen. Every model gets the ones for its project at the start of a chat. Edits here are overwritten: change notes in Nightport.",
    '',
    '# Approved notes',
    '',
  ];
  if (!rows.length) lines.push('None yet. When a model proposes a note and you approve it, it shows here.', '');
  let group: string | null | undefined;
  for (const r of rows) {
    if (r.project_name !== group) {
      group = r.project_name;
      lines.push(`## ${group ?? 'Every project'}`, '');
    }
    const from = SOURCE_NAMES[r.source] ?? r.source;
    const chat = r.chat_folder && r.chat_title ? `, in ${noteLink(transcriptRelOf(r.chat_folder), r.chat_title)}` : '';
    lines.push(`- ${inertLine(r.text)} *(from ${from}${chat}, ${localStamp(fromSqlUtc(r.created_at)).slice(0, 10)})*`);
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** Rewrites memory\notes.md when the approved notes changed. */
export function writeMemoryNotes(root: string, db: DatabaseSync): void {
  mkdirSync(absOf(root, VAULT.memory), { recursive: true });
  writeIfChanged(absOf(root, MEMORY_FILES.notes), memoryNotesMarkdown(db));
}
