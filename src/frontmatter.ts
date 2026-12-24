// A note's front matter (the "---" block of key: value lines at its top, as Obsidian and the vault
// cards write it), split from its body so the body renders as Markdown and the keys can show as
// small labels. Only a block whose every line is a key: value pair (or a "- item" under a key)
// counts, so a message that merely opens with a horizontal rule is left alone.

export interface FrontMatter {
  /** The keys in the order written; a list value (tags: [a, b] or "- a" lines) is an array. */
  meta: Record<string, string | string[]>;
  body: string;
}

const KEY = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/;

export function splitFrontMatter(text: string): FrontMatter | null {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return null;
  const meta: Record<string, string | string[]> = {};
  let last: string | null = null;
  for (const raw of m[1]!.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    const item = /^\s+-\s+(.*)$/.exec(line) ?? /^-\s+(.*)$/.exec(line);
    if (item && last) {
      const cur = meta[last];
      meta[last] = [...(Array.isArray(cur) ? cur : cur ? [cur] : []), unquote(item[1]!)];
      continue;
    }
    const kv = KEY.exec(line);
    if (!kv) return null;
    last = kv[1]!;
    const v = kv[2]!.trim();
    meta[last] = /^\[.*\]$/.test(v)
      ? v
          .slice(1, -1)
          .split(',')
          .map((x) => unquote(x.trim()))
          .filter(Boolean)
      : unquote(v);
  }
  if (!Object.keys(meta).length) return null;
  return { meta, body: text.slice(m[0].length).replace(/^\s+/, '') };
}

function unquote(v: string): string {
  return /^(["']).*\1$/.test(v) ? v.slice(1, -1) : v;
}

/** One label above a note: a front-matter key and its value. `main` ones (type, domain, status) lead. */
export interface MetaPill {
  key: string;
  value: string;
  main: boolean;
}

const MAIN_KEYS = ['type', 'domain', 'status'];
/** Past this many other keys, the rest are counted rather than shown. */
const MAX_OTHER = 8;

/**
 * Every key of a note's front matter as labels, so nothing written there is hidden: type, domain and
 * status first, then the others in the order written (up to eight, then "+N more"). Tags are left
 * out here; they show as #tags after the labels.
 */
export function metaPills(meta: Record<string, string | string[]>): {
  pills: MetaPill[];
  more: number;
  tags: string[];
} {
  const text = (v: string | string[]) => (Array.isArray(v) ? v.join(', ') : v);
  const main = MAIN_KEYS.flatMap((k) => (meta[k] ? [{ key: k, value: text(meta[k]!), main: true }] : []));
  const others = Object.keys(meta)
    .filter((k) => !MAIN_KEYS.includes(k) && k !== 'tags' && text(meta[k]!) !== '')
    .map((k) => ({ key: k, value: text(meta[k]!), main: false }));
  const tags = Array.isArray(meta.tags) ? meta.tags : typeof meta.tags === 'string' && meta.tags ? [meta.tags] : [];
  return { pills: [...main, ...others.slice(0, MAX_OTHER)], more: Math.max(0, others.length - MAX_OTHER), tags };
}
