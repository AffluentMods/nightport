// Notes I edit in Nightport itself (no Obsidian needed), and what any chat may change for me: my
// about-me and rules, and my skills. Each save keeps the version before it in .history (a dot folder:
// never indexed, never shown to a model), so a change made by a model can be undone. Generated notes
// (transcripts, project indexes, memory\notes.md) are Nightport's and stay read-only. No Electron.
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { MEMORY_FILES, VAULT, absOf, classify, cleanRel } from './layout';
import { ensureMemoryFiles } from './memory';
import { parseFrontMatter, writeAtomic } from './markdown';
import { SKILL_NAME, createSkill, skillsHeard } from './skills';

const MAX = 200_000;

/** Whether I (or a chat, for memory and skills) may change this note in Nightport. */
export function isEditableRel(rel: string): boolean {
  const r = cleanRel(rel);
  if (!r || !/\.(md|markdown)$/i.test(r)) return false;
  if (r === MEMORY_FILES.aboutMe || r === MEMORY_FILES.rules) return true;
  // My notes on a chat (chats\...\notes.md); Nightport never writes them.
  if (classify(r).kind === 'chat-note') return true;
  return r.startsWith(`${VAULT.skills}/`) || r.startsWith(`${VAULT.library}/`);
}

/** The whole file, properties included, to edit. */
export function readForEdit(root: string, rel: string): string {
  const r = cleanRel(rel);
  if (!r || !isEditableRel(r)) throw new Error("That note is Nightport's own, so it can't be edited here.");
  const abs = absOf(root, r);
  return existsSync(abs) ? readFileSync(abs, 'utf8') : '';
}

/**
 * Keeps a version of a note in .history (`.history\memory
ules.<time>.md`), unless the newest one
 * kept is the same text already.
 */
export function keepVersion(root: string, rel: string, text: string): void {
  const keep = path.join(root, '.history', ...rel.split('/'));
  const dir = path.dirname(keep);
  const stem = path.basename(keep).replace(/\.md$/i, '');
  mkdirSync(dir, { recursive: true });
  const kept = readdirSync(dir)
    .filter((n) => n.startsWith(`${stem}.`) && n.endsWith('.md'))
    .sort();
  const newest = kept.at(-1);
  if (newest && readFileSync(path.join(dir, newest), 'utf8') === text) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  writeAtomic(path.join(dir, `${stem}.${stamp}.md`), text);
}

/** Writes a note, keeping the version before it in .history. */
export function saveNote(root: string, rel: string, text: string): string {
  const r = cleanRel(rel);
  if (!r || !isEditableRel(r)) throw new Error("That note is Nightport's own, so it can't be edited here.");
  if (text.length > MAX) throw new Error('That note is too long to save here (over 200,000 characters).');
  const abs = absOf(root, r);
  if (existsSync(abs)) {
    const before = readFileSync(abs, 'utf8');
    if (before === text) return r;
    keepVersion(root, r, before);
  }
  mkdirSync(path.dirname(abs), { recursive: true });
  writeAtomic(abs, text);
  if (/^skills\//i.test(r)) skillsHeard(root, r);
  return r;
}

/** A model rewrites or adds to my about-me or rules. Their properties (front matter) stay as they were. */
export function updateMemory(
  root: string,
  file: 'about-me' | 'rules',
  text: string,
  mode: 'replace' | 'append',
): string {
  ensureMemoryFiles(root);
  const rel = file === 'about-me' ? MEMORY_FILES.aboutMe : MEMORY_FILES.rules;
  const current = readFileSync(absOf(root, rel), 'utf8');
  const { body } = parseFrontMatter(current);
  const head = current.slice(0, current.length - body.length);
  const next = mode === 'append' ? `${body.replace(/\s+$/, '')}\n\n${text.trim()}\n` : `${text.trim()}\n`;
  saveNote(root, rel, `${head}${next}`);
  return rel;
}

/** A model makes a skill, or rewrites one: skills\<name>\SKILL.md. */
export function saveSkill(root: string, name: string, description: string, instructions: string): string {
  if (!SKILL_NAME.test(name) || name.length > 64)
    throw new Error('A skill name is lower case letters, numbers and hyphens, like "weekly-report".');
  const rel = `${VAULT.skills}/${name}/SKILL.md`;
  if (!existsSync(absOf(root, rel))) createSkill(root, name, description);
  const oneLine = description.replace(/\s+/g, ' ').trim();
  const title = name.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
  saveNote(
    root,
    rel,
    [
      '---',
      `name: ${name}`,
      `description: ${JSON.stringify(oneLine)}`,
      '---',
      '',
      `# ${title}`,
      '',
      instructions.trim(),
      '',
    ].join('\n'),
  );
  return rel;
}
