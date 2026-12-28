// Plain-Markdown helpers for the vault: properties (YAML front matter) Obsidian reads, links it
// resolves, tags, and names that are safe both as Windows file names and inside links. Nightport
// never needs Obsidian itself: these are ordinary text files. No Electron imports.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { inertFile } from './inert';

export type PropValue = string | number | boolean | null | undefined | readonly string[];

/** Plain YAML scalars that read back as the same string; anything else is written JSON-quoted. */
const PLAIN = /^[A-Za-z0-9_][A-Za-z0-9_/.:+-]*$/;
const NOT_A_STRING = /^(true|false|yes|no|on|off|null|~|[-+]?\d[\d_]*(\.\d*)?([eE][-+]?\d+)?|0x[0-9a-f]+|0o[0-7]+)$/i;

export function yamlString(s: string): string {
  return PLAIN.test(s) && !NOT_A_STRING.test(s) && !s.endsWith(':') ? s : JSON.stringify(s);
}

/**
 * Property values can be model-written (a research title), and Dataview renders them as Markdown.
 * A `<` becomes the look-alike `‹`, which reads the same and can't open an HTML tag.
 */
const propText = (s: string) => s.replace(/</g, '‹');

/** Who wrote a note (Phase 10.6). Ollama is "local". */
export type AuthorKind = 'human' | 'claude' | 'codex' | 'gemini' | 'local' | 'system';
/** How far to trust a note: I approved it, a model wrote it, or Nightport generated it. */
export type Trust = 'operator-approved' | 'model-authored' | 'system';

/** The six provenance properties every note Nightport writes carries. */
export const PROVENANCE_KEYS = ['switchboard_id', 'author', 'author_kind', 'trust', 'created', 'tags'] as const;

/**
 * The provenance properties, except tags (every note already has its own). Spread them last, so
 * nothing a model wrote into its own front matter can claim another author or trust.
 */
export function provenance(p: { id: string; author: string; kind: AuthorKind; trust: Trust; created: string }) {
  return { switchboard_id: p.id, author: p.author, author_kind: p.kind, trust: p.trust, created: p.created };
}

/** Who a model is, for provenance: Claude through the API is still Claude; Ollama is local. */
export function modelAuthor(provider: string): { author: string; kind: AuthorKind } {
  if (provider === 'claude' || provider === 'claude-api') return { author: 'claude', kind: 'claude' };
  if (provider === 'codex' || provider === 'gemini') return { author: provider, kind: provider };
  if (provider === 'ollama') return { author: 'ollama', kind: 'local' };
  return { author: 'switchboard', kind: 'system' };
}

export const SYSTEM_AUTHOR = { author: 'switchboard', kind: 'system' as const };
export const MY_AUTHOR = { author: 'the user', kind: 'human' as const }; // shown: in a note's properties

/** A properties block. Empty values and empty lists are left out. Ends with a blank line. */
export function frontMatter(props: Record<string, PropValue>): string {
  const lines = ['---'];
  for (const [key, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) {
      if (v.length) lines.push(`${key}:`, ...v.map((x: string) => `  - ${yamlString(propText(x))}`));
    } else if (typeof v === 'string') lines.push(`${key}: ${yamlString(propText(v))}`);
    else lines.push(`${key}: ${String(v)}`);
  }
  lines.push('---', '');
  return lines.join('\n');
}

function unquote(raw: string): string {
  const v = raw.trim();
  if (v.startsWith('"')) {
    try {
      return JSON.parse(v) as string;
    } catch {
      return v.slice(1, v.endsWith('"') ? -1 : undefined);
    }
  }
  if (v.startsWith("'")) return v.slice(1, v.endsWith("'") ? -1 : undefined).replace(/''/g, "'");
  return v.replace(/\s+#.*$/, '');
}

export interface Parsed {
  props: Record<string, string | string[]>;
  /** The text after the properties block (all of it when there is none). */
  body: string;
  /** True when the file starts with a properties block. */
  hasProps: boolean;
}

/** Reads a properties block: `key: value`, `key: [a, b]` and `key:` followed by `- item` lines. */
export function parseFrontMatter(text: string): Parsed {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return { props: {}, body: text, hasProps: false };
  const end = lines.findIndex((l, i) => i > 0 && (l.trim() === '---' || l.trim() === '...'));
  if (end < 0) return { props: {}, body: text, hasProps: false };
  const props: Record<string, string | string[]> = {};
  let listKey: string | null = null;
  for (const line of lines.slice(1, end)) {
    const item = /^\s+-\s+(.*)$/.exec(line) ?? /^-\s+(.*)$/.exec(line);
    if (item && listKey) {
      (props[listKey] as string[]).push(unquote(item[1]!));
      continue;
    }
    const kv = /^([A-Za-z0-9_-][\w .-]*?):(?:\s+(.*))?$/.exec(line);
    if (!kv) continue;
    const key = kv[1]!;
    const value = kv[2]?.trim() ?? '';
    listKey = null;
    if (!value) {
      props[key] = [];
      listKey = key;
    } else if (value.startsWith('[') && value.endsWith(']')) {
      props[key] = value
        .slice(1, -1)
        .split(',')
        .map((s) => unquote(s))
        .filter(Boolean);
    } else props[key] = unquote(value);
  }
  return { props, body: lines.slice(end + 1).join('\n'), hasProps: true };
}

export const prop = (p: Parsed['props'], key: string): string | null => {
  const v = p[key];
  return typeof v === 'string' && v ? v : null;
};

/** Characters that break a [[wikilink]] (heading, block, alias and bracket syntax). */
const UNSAFE_IN_LINK = /[#^[\]|]/;

// Link text can be a model-written title (research), so it carries no HTML either.
const cleanAlias = (s: string) =>
  s
    .replace(/[[\]|<>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const escapeLinkText = (s: string) =>
  s
    .replace(/[[\]\\]/g, (c) => `\\${c}`)
    .replace(/</g, '&lt;')
    .replace(/[\r\n]+/g, ' ');
export const encodeLinkPath = (rel: string) =>
  rel
    .split('/')
    .map((seg) => encodeURIComponent(seg).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/');

/**
 * A link to a file, by its full path in the vault so names that repeat across chats (notes.md,
 * pasted-image.png) never resolve to the wrong one. Names a wikilink can't hold get a Markdown link.
 */
export function noteLink(rel: string, alias?: string): string {
  const name = alias ? cleanAlias(alias) : '';
  if (!UNSAFE_IN_LINK.test(rel)) {
    const target = rel.replace(/\.md$/i, '');
    return name && name !== target ? `[[${target}|${name}]]` : `[[${target}]]`;
  }
  return `[${escapeLinkText(alias ?? path.posix.basename(rel))}](${encodeLinkPath(rel)})`;
}

/** An embed (images show inline in Obsidian). */
export function embedLink(rel: string): string {
  return UNSAFE_IN_LINK.test(rel) ? `![](${encodeLinkPath(rel)})` : `![[${rel}]]`;
}

/** A tag Obsidian accepts: letters, digits, _ and -, at least one non-digit. */
export function tagSlug(s: string): string {
  const slug = s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return !slug || /^\d+$/.test(slug) ? `x${slug}` : slug;
}

/**
 * A file or folder name that is safe on Windows and inside links: no reserved characters, none of
 * Obsidian's link syntax (# ^ [ ] |), no commas (Gemini takes extra folders as a comma list), and
 * no leading dot (dot folders are hidden from the index and the models).
 */
export function vaultName(title: string, max = 80): string {
  const base = title
    .replace(/[<>:"/\\|?*#^[\],\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+/, '')
    .slice(0, max)
    .replace(/[. ]+$/, '');
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base) ? `${base}_` : base;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Local time without a zone, the form Obsidian's date and time properties take. */
export function localIso(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** A timestamp from SQLite's datetime('now') (UTC, "YYYY-MM-DD HH:MM:SS"). */
export function fromSqlUtc(s: string): Date {
  const d = new Date(`${s.replace(' ', 'T')}${/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z'}`);
  return Number.isNaN(d.getTime()) ? new Date(0) : d;
}

/** "2026-11-18 08:05" in local time. */
export const localStamp = (d: Date) => localIso(d).slice(0, 16).replace('T', ' ');

/** Drops HTML comments (templates use them for hints that mustn't reach a model). */
export const stripComments = (text: string) => text.replace(/<!--[\s\S]*?-->/g, '');

/** The first `# Heading`, or null. */
export function firstHeading(body: string): string | null {
  const m = /^#\s+(.+?)\s*#*\s*$/m.exec(body);
  return m ? m[1]!.trim() : null;
}

/** A path relative to the vault, with forward slashes. */
export const vaultRel = (root: string, abs: string) => path.relative(root, abs).split(path.sep).join('/');

/**
 * Writes through a temporary file, so a reader (Obsidian, the indexer) never sees half a note.
 * Writes the text as given: use writeNote for notes Nightport generates.
 */
export function writeAtomic(file: string, text: string): void {
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

let asyncTmpSeq = 0;

/** Non-blocking atomic write through a unique temp file so concurrent writes never collide. */
export async function writeAtomicAsync(file: string, text: string | Iterable<string>): Promise<void> {
  const tmp = `${file}.${process.pid}.${++asyncTmpSeq}.tmp`;
  try {
    await writeFile(tmp, text);
    await rename(tmp, file);
  } catch (e) {
    await unlink(tmp).catch(() => undefined);
    throw e;
  }
}

/** A note Nightport generates: written atomically, with no Templater tag left that could run. */
export const writeNote = (file: string, text: string) => writeAtomic(file, inertFile(text));

/** Async version of writeNote for background turn-end writes off the Electron UI thread. */
export const writeNoteAsync = (file: string, text: string) => writeAtomicAsync(file, inertFile(text));

/** The same for a long note in parts, each ending in a line break: no one step handles all of it. */
export const writeNotePartsAsync = (file: string, parts: readonly string[]) => writeAtomicAsync(file, parts);

/** A generated note, written only when the text changed, so Obsidian and the watcher see no churn. */
export function writeIfChanged(file: string, raw: string): boolean {
  const text = inertFile(raw);
  try {
    if (readFileSync(file, 'utf8') === text) return false;
  } catch {
    // Not there yet.
  }
  writeAtomic(file, text);
  return true;
}

/** Async version of writeIfChanged. */
export async function writeIfChangedAsync(file: string, raw: string): Promise<boolean> {
  const text = inertFile(raw);
  try {
    if ((await readFile(file, 'utf8')) === text) return false;
  } catch {
    // Not there yet.
  }
  await writeAtomicAsync(file, text);
  return true;
}

/** Creates a file only if it doesn't exist. Never overwrites: used for files that are mine to edit. */
export function createOnce(file: string, text: string): boolean {
  try {
    writeFileSync(file, text, { flag: 'wx' });
    return true;
  } catch {
    return false;
  }
}
