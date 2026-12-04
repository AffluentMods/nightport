// Which files no model may read, checked by Nightport itself for a model whose reads come to it for
// an answer (Gemini through agy's ACP mode asks before every read). The rules are the Read deny
// rules Claude gets, in Claude Code's form (`Read(//c/np/keys/**)`, `Read(**/.obsidian/**)`), plus
// the other AIs' sign-ins in my home folder. No Electron imports.
import { realpathSync } from 'node:fs';
import path from 'node:path';

/** Other AIs' sign-ins in my home folder, which Gemini never reads. */
export const OTHER_SIGN_INS = ['.claude/.credentials.json', '.claude.json', '.codex/auth.json'];

const GLOB = /[*?[\]{}]/;

/** A rule's pattern as a regular expression over a path in rule form (`//c/Users/me/x`), any case. */
function patternRegex(pattern: string): RegExp {
  let p = pattern.replace(/\\/g, '/');
  // A pattern that isn't absolute matches at any depth, as `**/.env` does.
  if (!p.startsWith('/') && !p.startsWith('**')) p = `**/${p}`;
  let out = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i]!;
    if (c === '*' && p[i + 1] === '*') {
      if (p[i + 2] === '/') {
        out += '(?:.*/)?';
        i += 2;
      } else {
        out += '.*';
        i += 1;
      }
    } else if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  // `<folder>/**` also covers the folder itself.
  out = out.replace(/\/\.\*$/, '(?:/.*)?');
  return new RegExp(`^${out}$`, 'i');
}

/** The part of an absolute pattern before its first glob, as a folder: `//c/np/keys/**` gives `//c/np/keys/`. */
function fixedFolder(pattern: string): string | null {
  if (!pattern.startsWith('//')) return null;
  const g = pattern.search(GLOB);
  const head = g < 0 ? pattern : pattern.slice(0, g);
  return head.slice(0, head.lastIndexOf('/') + 1).toLowerCase();
}

/** Device and network paths (`\\?\`, `\\.\`, `\\server\share`): never vouched for. */
const isOddPath = (p: string) => /^[\\/]{2}/.test(p.trim());

/**
 * An absolute path in the rules' form (`C:\Users\me` is `//c/Users/me`), as rulePath gives it but
 * for any path, parentheses included (chat folders end in "(12)").
 */
function ruleForm(abs: string): string | null {
  const drive = /^([A-Za-z]):[\\/]*(.*)$/.exec(abs);
  if (drive) return `//${drive[1]!.toLowerCase()}/${drive[2]!.replace(/\\/g, '/').replace(/\/+$/, '')}`;
  const posix = path.posix.normalize(abs.replace(/\\/g, '/'));
  return posix.startsWith('/') && !posix.startsWith('//') ? posix.replace(/\/+$/, '') : null;
}

/**
 * A path as it really is on disk: junctions, links and short 8.3 names resolved. For a file that
 * doesn't exist (yet), its folder resolved and its name kept.
 */
function realPath(abs: string): string {
  try {
    return realpathSync.native(abs);
  } catch {
    const dir = path.dirname(abs);
    if (dir === abs) return abs;
    return path.join(realPath(dir), path.basename(abs));
  }
}

export interface ReadGuard {
  /** Whether no model may read this file (or anything in this folder, for `folder: true`). */
  denied(file: string, o?: { cwd?: string; folder?: boolean }): boolean;
}

/**
 * Nightport's read rules as a check. `folder: true` is for a tool that reads the files inside a
 * folder (a search through their text): a folder that holds a denied path is refused whole.
 */
export function readGuard(rules: readonly string[], home: string | null): ReadGuard {
  const patterns: string[] = [];
  for (const rule of rules) {
    const m = /^Read\((.+)\)$/.exec(rule.trim());
    if (m) patterns.push(m[1]!);
  }
  const homeRule = home ? ruleForm(path.resolve(home)) : null;
  if (homeRule) for (const f of OTHER_SIGN_INS) patterns.push(`${homeRule}/${f}`);
  const regexes = patterns.map(patternRegex);
  const folders = patterns.map(fixedFolder).filter((f): f is string => f !== null);
  return {
    denied(file, o = {}) {
      if (!file.trim() || isOddPath(file)) return true;
      let abs = file.trim().replace(/^~(?=$|[\\/])/, home ?? '~');
      // agy writes Windows paths as /C:/x in places.
      if (/^\/[A-Za-z]:[\\/]/.test(abs)) abs = abs.slice(1);
      abs = path.resolve(o.cwd ?? process.cwd(), abs);
      for (const candidate of new Set([abs, realPath(abs)])) {
        const r = ruleForm(candidate);
        if (!r) return true;
        if (regexes.some((x) => x.test(r))) return true;
        if (o.folder && folders.some((f) => f.startsWith(`${r.toLowerCase().replace(/\/+$/, '')}/`))) return true;
      }
      return false;
    },
  };
}
