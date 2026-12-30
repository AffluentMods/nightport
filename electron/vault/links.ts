// Links, tags and words in vault notes, read the way Obsidian reads them (checked against the real
// Obsidian: tests/fixtures/obsidian-links). The knowledge graph builds its note links from these.
import path from 'node:path';

const MAX_TAGS = 20;

// Words: front matter doesn't count; everything else does.
const FRONT_MATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu;

export function countWords(text: string): number {
  const body = text.replace(FRONT_MATTER, '');
  let n = 0;
  WORD.lastIndex = 0;
  while (WORD.exec(body)) n++;
  return n;
}

/**
 * Code and HTML comments hold no links or tags for Obsidian: they're blanked, keeping line breaks.
 * Obsidian's own %% comments do count (checked against Obsidian: tests/fixtures/obsidian-links).
 */
export function withoutCode(body: string): string {
  return body
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?(^\1[^\n]*$|(?![\s\S]))/gm, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/`[^`\n]*`/g, (m) => ' '.repeat(m.length))
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
}

/** A tag starts a line or follows a space: "(#x", ",#x" and "a#x" aren't tags, as in Obsidian. */
const TAG = /(?:^|\s)#([\p{L}\p{N}_/-]+)/gu;

/** Obsidian's tags: the `tags` (or `tag`) property and #tags in the text, not purely numbers. */
export function tagsOf(props: Record<string, string | string[]>, body: string): string[] {
  const out: string[] = [];
  const add = (raw: string) => {
    const t = raw.trim().replace(/^#/, '');
    if (!t || /^[\d/]+$/.test(t) || !/^[\p{L}\p{N}_/-]+$/u.test(t)) return;
    const tag = `#${t}`;
    if (!out.some((x) => x.toLowerCase() === tag.toLowerCase())) out.push(tag);
  };
  for (const key of ['tags', 'tag']) {
    const v = props[key];
    for (const item of Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,\s]+/) : []) add(item);
  }
  TAG.lastIndex = 0;
  for (let m = TAG.exec(body); m && out.length < MAX_TAGS; m = TAG.exec(body)) add(m[1]!);
  return out.slice(0, MAX_TAGS);
}

export type LinkKind = 'wikilink' | 'markdown' | 'property';

export interface LinkTargetOptions {
  /** Include ![[...]] and ![...](...) embeds (default true, as Obsidian does). */
  embeds?: boolean;
  /** Include [[...]] links inside front matter properties (default true). */
  properties?: boolean;
}

export interface LinkRef {
  /** Target as written (without wikilink |alias, percent-decoded for Markdown links). */
  target: string;
  kind: LinkKind;
  embed: boolean;
}

/** Every link in a note with its syntax kind and whether it is an embed. */
export function linkRefs(props: Record<string, string | string[]>, body: string, opts?: LinkTargetOptions): LinkRef[] {
  const includeEmbeds = opts?.embeds !== false;
  const includeProps = opts?.properties !== false;
  const out: LinkRef[] = [];
  const text = withoutCode(body);
  const WIKI = /!?\[\[([^\]\n]+?)\]\]/g;
  for (let m = WIKI.exec(text); m; m = WIKI.exec(text)) {
    const embed = m[0].startsWith('!');
    if (embed && !includeEmbeds) continue;
    out.push({ target: m[1]!.split('|')[0]!, kind: 'wikilink', embed });
  }
  // [text](target) and [text](<target with spaces>); web addresses aren't notes.
  const MD = /!?\[[^\]\n]*\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;
  for (let m = MD.exec(text); m; m = MD.exec(text)) {
    const embed = m[0].startsWith('!');
    if (embed && !includeEmbeds) continue;
    let target = m[1]!.replace(/^<|>$/g, '');
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
    try {
      target = decodeURIComponent(target);
    } catch {
      // A stray % stays as written.
    }
    out.push({ target, kind: 'markdown', embed });
  }
  if (includeProps) {
    for (const v of Object.values(props))
      for (const s of Array.isArray(v) ? v : [v]) {
        const P = /\[\[([^\]\n]+?)\]\]/g;
        for (let m = P.exec(s); m; m = P.exec(s))
          out.push({ target: m[1]!.split('|')[0]!, kind: 'property', embed: false });
      }
  }
  return out;
}

/** Every link target in a note, as written: wikilinks and embeds, Markdown links, and property links. */
export function linkTargets(
  props: Record<string, string | string[]>,
  body: string,
  opts?: LinkTargetOptions,
): string[] {
  return linkRefs(props, body, opts).map((r) => r.target);
}

const lower = (s: string) => s.toLowerCase();
export const folderOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

/**
 * Resolves a target path relative to a source note's folder, normalized with posix slashes.
 * Returns null when the path is empty, refers to a directory itself, or climbs above the root.
 */
export function resolveRelativePath(source: string, target: string): string | null {
  const linkpath = target.split('#')[0]!.trim().replace(/\\/g, '/');
  if (!linkpath || linkpath.startsWith('/') || linkpath.endsWith('/') || /(?:^|\/)\.\.?$/.test(linkpath)) return null;
  const joined = path.posix.normalize(path.posix.join(folderOf(source.replace(/\\/g, '/')), linkpath));
  if (!joined || joined === '.' || joined === '..' || joined.startsWith('../')) return null;
  return joined;
}

/**
 * Resolves link targets the way Obsidian's metadata cache does: the part before # is the path; an
 * empty one is the note itself; a path that names a file (with or without .md, from the vault's
 * root, or relative to the note's folder with ./ or ../) is that file; otherwise any file whose path
 * ends with it, by name, preferring one in the note's own folder, then the shortest path.
 */
export class LinkResolver {
  /** Every file in the vault (any type), by lowercase path. */
  private readonly byPath = new Map<string, string>();
  /** Files by lowercase name without .md (Markdown) or with their extension (anything else). */
  private readonly byName = new Map<string, string[]>();

  constructor(files: Iterable<string>) {
    for (const f of files) this.add(f);
  }

  add(file: string): void {
    this.byPath.set(lower(file), file);
    const name = lower(path.posix.basename(file));
    for (const key of name.endsWith('.md') ? [name, name.slice(0, -3)] : [name]) {
      const list = this.byName.get(key) ?? [];
      if (!list.includes(file)) list.push(file);
      this.byName.set(key, list);
    }
  }

  remove(file: string): void {
    this.byPath.delete(lower(file));
    const name = lower(path.posix.basename(file));
    for (const key of name.endsWith('.md') ? [name, name.slice(0, -3)] : [name]) {
      const list = (this.byName.get(key) ?? []).filter((f) => f !== file);
      if (list.length) this.byName.set(key, list);
      else this.byName.delete(key);
    }
  }

  /** A file, or a folder and every file under it. */
  removeUnder(rel: string): void {
    const p = lower(rel);
    for (const [key, file] of this.byPath) if (key === p || key.startsWith(`${p}/`)) this.remove(file);
  }

  /** The file a link leads to, or null when it leads nowhere. */
  resolve(target: string, source: string, opts?: { preferRelative?: boolean }): string | null {
    const linkpath = target.split('#')[0]!.trim().replace(/\\/g, '/');
    if (!linkpath) return source;
    const exact = (p: string) => this.byPath.get(lower(p)) ?? this.byPath.get(lower(`${p}.md`)) ?? null;
    if (/^\.\.?(?:\/|$)/.test(linkpath)) {
      const joined = resolveRelativePath(source, linkpath);
      if (joined) {
        const hit = exact(joined);
        if (hit) return hit;
      }
      if (opts?.preferRelative) return null;
    } else if (opts?.preferRelative && !linkpath.startsWith('/')) {
      const joined = resolveRelativePath(source, linkpath);
      if (joined) {
        const hit = exact(joined);
        if (hit) return hit;
      }
    }
    const stripped = linkpath.replace(/^\/+/, '');
    const fromRoot = stripped ? exact(stripped) : null;
    if (fromRoot) return fromRoot;
    if (opts?.preferRelative) return null;
    const name = lower(path.posix.basename(linkpath));
    const want = lower(stripped);
    const candidates = (this.byName.get(name) ?? []).filter((f) => {
      const p = lower(f);
      const bare = p.endsWith('.md') ? p.slice(0, -3) : p;
      return p === want || bare === want || p.endsWith(`/${want}`) || bare.endsWith(`/${want}`);
    });
    if (!candidates.length) return null;
    const here = folderOf(source);
    candidates.sort(
      (a, b) => Number(folderOf(b) === here) - Number(folderOf(a) === here) || a.length - b.length || (a < b ? -1 : 1),
    );
    return candidates[0]!;
  }
}
