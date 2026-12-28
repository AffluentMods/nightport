// Where things live in the vault (the Nightport folder), and what kind of note a path is.
import path from 'node:path';
import type { NoteKind } from '../shared/types';

export const VAULT = {
  chats: 'chats',
  library: 'library',
  /** Media for every project: Shared inside Assets (chat/shared-media.ts). */
  assets: 'assets',
  research: 'research',
  memory: 'memory',
  projects: 'projects',
  skills: 'skills',
  claudeAi: 'claude.ai',
  handoffs: 'handoffs',
  home: 'Home.md',
} as const;

export const MEMORY_FILES = {
  aboutMe: 'memory/about-me.md',
  rules: 'memory/rules.md',
  notes: 'memory/notes.md',
} as const;

/** The chat id at the end of a chat folder name, "2026-11-18 Fix login (12)". */
export function chatIdOfFolder(name: string): number | null {
  const m = /\((\d+)\)$/.exec(name);
  return m ? Number(m[1]) : null;
}

/**
 * Paths nothing in Nightport indexes or hands to a model: dot folders and files (.obsidian keeps
 * plugin settings, some with API keys; .trash, .git) and half-written temporary files.
 */
export function isHiddenRel(rel: string): boolean {
  return rel.split(/[\\/]/).some((seg) => seg.startsWith('.')) || rel.endsWith('.tmp');
}

/**
 * A path under chats\ from the chat folder down, past the sidebar folder's directory it may sit in
 * (chats/Skylark/2026-11-25 Marketing (6)/notes.md gives [2026-11-25 Marketing (6), notes.md]).
 * Null outside chats\.
 */
function chatParts(parts: string[]): string[] | null {
  if (parts[0] !== VAULT.chats) return null;
  const rest = parts.slice(1);
  if (rest.length >= 3 && chatIdOfFolder(rest[0]!) === null && chatIdOfFolder(rest[1]!) !== null) return rest.slice(1);
  return rest;
}

/** A chat's generated transcript (chats/[<sidebar folder>/]<folder>/<folder>.md, or Phase 8's chat.md). */
export function isTranscriptRel(rel: string): boolean {
  const p = chatParts(rel.split('/'));
  if (!p || p.length !== 2) return false;
  return p[1] === 'chat.md' || p[1] === `${p[0]}.md`;
}

export const isMarkdownRel = (rel: string) => /\.(md|markdown)$/i.test(rel);

/**
 * A chat's working files: what I attach (files/) and what it makes (artifacts/). Often a handoff,
 * a brief or a one-off paste, so they stay out of what other chats are shown (search_vault, the
 * graph, the Brain) and can't rot their context. The chat itself still reads
 * them in its folder, read_note still opens one by its path, and my own search in the app still
 * finds them. One worth keeping goes to the library (Files panel, Move to library).
 */
export const isWorkingKind = (kind: string) => kind === 'attachment' || kind === 'artifact';

/** What kind of note a vault path is, and the chat it belongs to when the path says so. */
export function classify(rel: string): { kind: NoteKind; chatId: number | null } {
  const parts = rel.split('/');
  const top = parts[0];
  const chat = chatParts(parts);
  if (chat && chat.length >= 2) {
    const chatId = chatIdOfFolder(chat[0]!);
    if (chat.length === 2 && chat[1]!.toLowerCase() === 'notes.md') return { kind: 'chat-note', chatId };
    if (chat[1] === 'artifacts') return { kind: 'artifact', chatId };
    if (chat[1] === 'files') return { kind: 'attachment', chatId };
    return { kind: 'note', chatId };
  }
  if (parts.length > 1) {
    if (top === VAULT.library) return { kind: 'library', chatId: null };
    if (top === VAULT.research) return { kind: 'research', chatId: null };
    if (top === VAULT.memory) return { kind: 'memory', chatId: null };
    if (top === VAULT.claudeAi) return { kind: 'claude-ai', chatId: null };
    if (top === VAULT.skills) return { kind: 'skill', chatId: null };
    if (top === VAULT.handoffs) return { kind: 'handoff', chatId: null };
  }
  return { kind: 'note', chatId: null };
}

/**
 * A vault-relative path from a model or the page, made safe: forward slashes, no leading slash,
 * no `..`, no dot segments. Returns null when it can't be.
 */
export function cleanRel(input: string): string | null {
  const rel = input
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/^\/+/, '');
  if (!rel || rel.includes('\0') || /^[a-z]:/i.test(rel)) return null;
  const parts = rel.split('/').filter((p) => p !== '');
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  return parts.join('/');
}

/** The full path of a cleaned vault-relative path. */
export const absOf = (root: string, rel: string) => path.join(root, ...rel.split('/'));

/**
 * A chat's transcript relative to the vault, from its folder relative to chats\, which may sit in a
 * sidebar folder's directory: chats/Skylark/2026-11-25 Marketing (6)/2026-11-25 Marketing (6).md.
 */
export const transcriptRelOf = (folder: string) => `${VAULT.chats}/${folder}/${folder.split('/').pop()!}.md`;
