// Deny rules Nightport always gives Claude for the vault, on top of my own. Claude Code enforces
// deny rules in every permission mode, before any prompt. They keep .obsidian unreadable (some
// Obsidian plugins keep API keys in their settings there) and keep models from writing notes: the
// only place in the vault a model writes is a chat's artifacts folder. No Electron imports.
import path from 'node:path';
import { MEMORY_FILES, VAULT } from './layout';

/**
 * An absolute path in Claude Code's rule form, `//` then the path with forward slashes. Windows
 * drive paths are matched in POSIX form, so C:\Users\me becomes //c/Users/me. Returns null for a
 * path a rule can't hold (parentheses end the rule).
 */
export function rulePath(abs: string): string | null {
  if (/[()\n]/.test(abs)) return null;
  const drive = /^([A-Za-z]):[\\/]*(.*)$/.exec(abs);
  if (drive) return `//${drive[1]!.toLowerCase()}/${drive[2]!.replace(/\\/g, '/').replace(/\/+$/, '')}`;
  const posix = path.posix.normalize(abs.replace(/\\/g, '/'));
  return posix.startsWith('/') ? `/${posix.replace(/\/+$/, '')}` : null;
}

/** Claude may read my other projects' folders without asking (Read rules also cover Glob and Grep). */
export function projectReadRules(dirs: readonly string[] = []): string[] {
  return dirs.flatMap((d) => {
    const p = rulePath(d);
    return p ? [`Read(${p}/**)`] : [];
  });
}

/** Folders no model may read or change: Nightport's encrypted keys. */
export function secretFolderRules(dirs: readonly string[]): string[] {
  return dirs.flatMap((d) => {
    const p = rulePath(d);
    return p ? [`Read(${p}/**)`, `Edit(${p}/**)`] : [];
  });
}

/**
 * The Claude accounts' own folders (claude-accounts\<id>, each one's CLAUDE_CONFIG_DIR). My accounts
 * share what they know (affluent, 2026-12-01): any chat may read every account's skills, plugins,
 * transcripts and prompt history. Never its sign-in: the token, the account file (which also
 * holds its MCP servers and their settings), its settings and their backups. Nothing in there may
 * be changed.
 */
export const ACCOUNT_SIGN_IN = ['**/.credentials.json', '**/.claude.json*', '*/settings*.json', '*/backups/**'];

export function accountFolderRules(root: string): string[] {
  const p = rulePath(root);
  if (!p) return [];
  return [...ACCOUNT_SIGN_IN.map((g) => `Read(${p}/${g})`), `Edit(${p}/**)`];
}

export function vaultDenyRules(root: string): string[] {
  const rules = ['Read(**/.obsidian/**)'];
  const base = rulePath(root);
  if (!base) return rules;
  rules.push(`Read(${base}/.obsidian/**)`, `Edit(${base}/.obsidian/**)`, `Edit(${base}/*.md)`);
  // My about-me and rules: any chat may change them (memory-history.ts keeps each version before).
  // notes.md is rebuilt from the notes I approved, so it stays Nightport's.
  rules.push(`Edit(${base}/${MEMORY_FILES.notes})`);
  for (const dir of [VAULT.library, VAULT.research, VAULT.projects, VAULT.skills, VAULT.claudeAi, VAULT.handoffs])
    rules.push(`Edit(${base}/${dir}/**)`);
  // In a chat folder: the transcript and my notes.md, attachments and logs. artifacts stays writable.
  rules.push(
    `Edit(${base}/${VAULT.chats}/*/*.md)`,
    `Edit(${base}/${VAULT.chats}/*/files/**)`,
    `Edit(${base}/${VAULT.chats}/*/logs/**)`,
  );
  return rules;
}

/**
 * The same protection for chats filed in a sidebar folder, whose folders sit one level down
 * (chats/<folder dir>/<chat folder>): the transcript, notes.md, files and logs stay as they are;
 * artifacts stays writable. The folder note itself is covered by `chats/*\/*.md` above. Made per
 * session from the folders' directory names, since a rule can't skip one level only sometimes.
 */
export function listFolderEditRules(root: string, dirs: readonly string[]): string[] {
  const base = rulePath(root);
  if (!base) return [];
  return dirs.flatMap((d) => {
    if (/[()*?[\]{}\n]/.test(d)) return [];
    const p = `${base}/${VAULT.chats}/${d}`;
    return [`Edit(${p}/*/*.md)`, `Edit(${p}/*/files/**)`, `Edit(${p}/*/logs/**)`];
  });
}

/** Claude also gets a rule against reading the excluded folders (Phase 10.6). */
export function excludedReadRules(root: string, folders: readonly string[]): string[] {
  const base = rulePath(root);
  if (!base) return [];
  return folders.map((f) => `Read(${base}/${f.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')}/**)`);
}
