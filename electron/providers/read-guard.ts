// Which files no model may read or change, checked by Nightport itself for a model whose steps come to
// it for an answer (Gemini through agy's ACP mode asks before each one). The rules are the Read and Edit
// deny rules Claude gets, in Claude Code's form (`Read(//c/np/keys/**)`, `Read(~/.ssh/**)`,
// `Read(**/.obsidian/**)`), plus the other AIs' sign-ins in my home folder. No Electron imports.
import { realpathSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import path from 'node:path';

/** Other AIs' sign-ins in my home folder, which Gemini never reads. */
export const OTHER_SIGN_INS = ['.claude/.credentials.json', '.claude.json', '.codex/auth.json'];

const SECRET_NAME =
  /^(?:\.env(?:\..+)?|\.envrc|id_(?:rsa|dsa|ecdsa|ed25519)|\.?credentials\.json|(?:.*[-_])?service[-_]?account.*\.json|.*firebase-adminsdk.*\.json|client_secret.*\.json|\.npmrc|[._]netrc|\.pypirc|\.pgpass|\.git-credentials|.*\.(?:pem|key|p8|p12|pfx|kdbx|jks|keystore|ppk))$/i;
const SAMPLE_ENV = /^\.env\.(?:.+\.)?(?:example|sample|template)$/i;

/** A drive a path begins with: `C:`, `/C:/` as some programs write it, and `\\?\C:`. */
const DRIVE = /^(?:[\\/]{2}[?.][\\/](?=[A-Za-z]:)|[\\/](?=[A-Za-z]:[\\/]))?[A-Za-z]:/;

/**
 * A path without its streams. On Windows a colon after the drive names a stream of the file before it, so
 * `.env::$DATA` opens `.env`, and `.ssh::$INDEX_ALLOCATION` is the folder. On Mac and Linux a colon is a letter of
 * the name like any other, and the path stays as it is.
 */
export function withoutStreams(p: string): string {
  if (process.platform !== 'win32' || !p.includes(':')) return p;
  const drive = DRIVE.exec(p)?.[0] ?? '';
  return drive + p.slice(drive.length).replace(/([^\\/:]):[^\\/]*/g, '$1');
}

/** Whether a path names a stream, which nothing in Nightport has a reason to open. */
export const namesStream = (p: string): boolean => process.platform === 'win32' && p.replace(DRIVE, '').includes(':');

/** Whether a file usually holds keys or a sign-in, by its name alone (`.env.example` and its like don't). */
export function holdsSecrets(file: string): boolean {
  const opened = asOpened(file);
  // What is left of `C:id_rsa` after the drive is a name too.
  const name = (process.platform === 'win32' ? opened.replace(DRIVE, '') : opened).replace(/^.*[\\/]/s, '');
  return SECRET_NAME.test(name) && !SAMPLE_ENV.test(name);
}

const GLOB = /[*?[\]{}]/;

/**
 * What the deny rules for `tool` cover, as patterns over paths in rule form: absolute ones start with `//`
 * (`//c/Users/me/x`, `//home/me/x`), all others match at any depth, as `**\/.env` does. `~` is my home
 * folder. A rule with no pattern (`Read`) covers everything.
 */
export function rulePatterns(rules: readonly string[], tool: 'Read' | 'Edit', home: string | null): string[] {
  const homeRule = home ? ruleForm(path.resolve(home)) : null;
  return rules.flatMap((rule) => {
    const m = /^([A-Za-z]+)(?:\((.+)\))?$/.exec(rule.trim());
    if (!m || (m[1] !== tool && !(tool === 'Edit' && m[1] === 'Write'))) return [];
    const p = (m[2] ?? '**').trim().replace(/\\/g, '/');
    if (/^~(?=$|\/)/.test(p)) return [`${homeRule ?? '**'}${p.slice(1)}`];
    if (/^[A-Za-z]:\//.test(p)) return [`//${p[0]!.toLowerCase()}${p.slice(2)}`];
    if (p.startsWith('//') || p.startsWith('**')) return [p];
    return [`**/${p.replace(/^\.?\/+/, '')}`];
  });
}

/** A pattern as a regular expression over a path in rule form, any case. */
function patternRegex(p: string): RegExp {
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
  // `<folder>/**` also covers the folder itself, and `<folder>` all that is in it.
  return new RegExp(`^${out.replace(/\/\.\*$/, '')}(?:/.*)?$`, 'i');
}

/** The part of an absolute pattern before its first glob, as a folder: `//c/np/keys/**` gives `//c/np/keys/`. */
function fixedFolder(pattern: string): string | null {
  if (!pattern.startsWith('//')) return null;
  const g = pattern.search(GLOB);
  const head = g < 0 ? pattern : pattern.slice(0, g);
  return head.slice(0, head.lastIndexOf('/') + 1).toLowerCase();
}

/**
 * A path as Windows opens it: without its streams (withoutStreams), and without the dots and spaces a name ends in,
 * so `.env.` is `.env`. Node takes those as they are, and would say there is no such file.
 */
export const asOpened = (p: string): string =>
  process.platform === 'win32' ? withoutStreams(p).replace(/([^\\/:. ])[. ]+(?=[\\/]|$)/g, '$1') : p;

/** Device and network paths (`\\?\`, `\\.\`, `\\server\share`): never vouched for. */
const isOddPath = (p: string) => /^[\\/]{2}/.test(p.trim());

/**
 * An absolute path in the rules' form (`C:\Users\me` is `//c/Users/me`, `/home/me` is `//home/me`), as
 * rulePath gives it but for any path, parentheses included (chat folders end in "(12)").
 */
function ruleForm(abs: string): string | null {
  const drive = /^([A-Za-z]):[\\/]*(.*)$/.exec(abs);
  if (drive) return `//${drive[1]!.toLowerCase()}/${drive[2]!.replace(/\\/g, '/').replace(/\/+$/, '')}`;
  const posix = path.posix.normalize(abs.replace(/\\/g, '/'));
  return posix.startsWith('/') && !posix.startsWith('//') ? `/${posix.replace(/\/+$/, '')}` : null;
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

/** The same, asked off this thread. */
async function realPathLater(abs: string): Promise<string> {
  try {
    return await realpath(abs);
  } catch {
    const dir = path.dirname(abs);
    if (dir === abs) return abs;
    return path.join(await realPathLater(dir), path.basename(abs));
  }
}

export interface ReadGuard {
  /**
   * Whether the rules keep this file from models (or anything in this folder, for `folder: true`).
   * `real: true`: the path is known to be the real one, links and all, so the disk isn't asked again.
   */
  denied(file: string, o?: { cwd?: string; folder?: boolean; real?: boolean }): boolean;
  /** The same answer, with the disk asked off this thread. */
  deniedLater(file: string, o?: { cwd?: string; folder?: boolean }): Promise<boolean>;
  /** This guard, knowing where these files really are: asked off this thread now, for one step's answer only. */
  knowing(files: readonly string[], cwd?: string): Promise<ReadGuard>;
}

/**
 * Nightport's read rules as a check. `folder: true` is for a tool that reads the files inside a
 * folder (a search through their text): a folder that holds a denied path is refused whole.
 */
export function readGuard(rules: readonly string[], home: string | null): ReadGuard {
  const patterns = rulePatterns(rules, 'Read', home);
  if (home)
    patterns.push(
      ...rulePatterns(
        OTHER_SIGN_INS.map((f) => `Read(~/${f})`),
        'Read',
        home,
      ),
    );
  return guardOf(patterns, home);
}

/** The same for the rules against changing a file (`Edit(...)`, which Claude Code applies to every tool that writes). */
export function editGuard(rules: readonly string[], home: string | null): ReadGuard {
  return guardOf(rulePatterns(rules, 'Edit', home), home);
}

function guardOf(patterns: readonly string[], home: string | null): ReadGuard {
  const regexes = patterns.map(patternRegex);
  const folders = patterns.map(fixedFolder).filter((f): f is string => f !== null);
  /** The full path of a file, or null for one that is refused whatever the rules say. */
  const placeOf = (file: string, cwd?: string): string | null => {
    if (!file.trim() || isOddPath(file)) return null;
    let abs = file.trim().replace(/^~(?=$|[\\/])/, home ?? '~');
    // agy writes Windows paths as /C:/x in places.
    if (/^\/[A-Za-z]:[\\/]/.test(abs)) abs = abs.slice(1);
    return asOpened(path.resolve(cwd ?? process.cwd(), abs));
  };
  const refused = (abs: string, folder?: boolean): boolean => {
    const r = ruleForm(abs);
    if (!r) return true;
    if (regexes.some((x) => x.test(r))) return true;
    return Boolean(folder) && folders.some((f) => f.startsWith(`${r.toLowerCase().replace(/\/+$/, '')}/`));
  };
  const guard = (real: (abs: string) => string): ReadGuard => {
    const self: ReadGuard = {
      denied(file, o = {}) {
        const abs = placeOf(file, o.cwd);
        // What its name alone refuses needs no look at the disk.
        if (abs === null || refused(abs, o.folder)) return true;
        const there = o.real ? abs : real(abs);
        return there !== abs && refused(there, o.folder);
      },
      deniedLater: async (file, o = {}) => (await self.knowing([file], o.cwd)).denied(file, o),
      async knowing(files, cwd) {
        const known = new Map<string, string>();
        for (const file of files) {
          const abs = placeOf(file, cwd);
          if (abs !== null && !known.has(abs) && !refused(abs)) known.set(abs, await realPathLater(abs));
        }
        return guard((abs) => known.get(abs) ?? real(abs));
      },
    };
    return self;
  };
  return guard(realPath);
}
