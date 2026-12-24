// What leaves the PC for a phone (docs/contracts.md, section 3): a tool's input, its output and a
// permission request, with the PC's absolute paths cut to a folder and a name, anything that looks
// like a key hidden, and long text cut. Pure: no Electron or Node imports beyond types.
import type { PermissionRequest } from '../shared/types';

/** The longest one string of a tool's input that is sent. */
const MAX_FIELD = 2000;
/** The longest input, as JSON, and the longest output. */
export const MAX_INPUT_JSON = 4000;
export const MAX_OUTPUT = 4000;

/** Names whose values are never sent, whatever they hold (snake_case, kebab-case, or camelCase). */
const SECRET_NAME = /(^|_|-)(key|token|secret|password|passwd|authorization|cookie|credential|env|headers)s?$/i;
const SECRET_CAMEL = /[a-z0-9](Key|Token|Secret|Password|Passwd|Authorization|Cookie|Credential|Env|Headers)s?$/;
const isSecretName = (name: string) => SECRET_NAME.test(name) || SECRET_CAMEL.test(name);
/** Text that starts the way a key or bearer token does. */
const SECRET_PREFIX =
  /\b(?:(?:sk|pk|rk|ghp|gho|xox[a-z])[-_][A-Za-z0-9_-]{12,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16}|Bearer\s+[A-Za-z0-9._~+/-]{16,}=*)/g;
/**
 * A long run of key characters. Only one that mixes capitals, small letters and digits is taken
 * for a key: a commit id, a row of dashes or a long word is left as it is.
 */
const LONG_RUN = /[A-Za-z0-9+_=-]{40,}/g;
const looksLikeKey = (m: string) => /[a-z]/.test(m) && /[A-Z]/.test(m) && /[0-9]/.test(m);

const WINDOWS_PATH = /(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'`<>|*?]*/g;
const UNC_PATH = /\\\\[^\s"'`<>|*?\\/]+[\\/][^\s"'`<>|*?]*/g;
/** A POSIX path from the root with two parts or more; never the path of a web address. */
const POSIX_PATH = /(?<![\w:/.~-])\/(?:[^\s"'`<>|*?:/]+\/)+[^\s"'`<>|*?:/]*/g;

/**
 * An absolute path as a phone sees it: the folder it is in and its name ("src/app.ts"), never the
 * drive, the home folder or what is above. A path that is only a root or the home folder is
 * "the PC".
 */
export function phonePath(path: string, home?: string): string {
  const flat = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  let p = flat(path);
  const h = home ? flat(home) : '';
  if (h && (p.toLowerCase() === h.toLowerCase() || p.toLowerCase().startsWith(`${h.toLowerCase()}/`)))
    p = p.slice(h.length);
  else p = p.replace(/^[A-Za-z]:/, '').replace(/^\/\/[^/]+\/[^/]+/, '');
  const parts = p.split('/').filter(Boolean);
  // Whose PC it is ("Users/name", "home/name") is never part of what is sent.
  if (/^(users|home)$/i.test(parts[0] ?? '')) parts.splice(0, 2);
  if (!parts.length) return 'the PC';
  return parts.slice(-2).join('/');
}

/** Text for a phone: absolute paths shortened, anything like a key hidden, cut to `max`. */
export function phoneText(text: string, max = MAX_OUTPUT, home?: string): string {
  const short = (m: string) => {
    // A sentence's own full stop or comma after the path stays after it.
    const tail = /[.,;:)\]]+$/.exec(m)?.[0] ?? '';
    return phonePath(tail ? m.slice(0, -tail.length) : m, home) + tail;
  };
  const out = text
    .replace(UNC_PATH, short)
    .replace(WINDOWS_PATH, short)
    .replace(POSIX_PATH, short)
    .replace(SECRET_PREFIX, '[hidden]')
    .replace(LONG_RUN, (m) => (looksLikeKey(m) ? '[hidden]' : m));
  return out.length > max ? `${out.slice(0, max)}…` : out;
}

/**
 * A tool's input for a phone: what a permission card shows, and no more. Strings are shortened as
 * phoneText does, values under names like `token` or `env` are hidden, deep or long structures
 * are cut, and the whole is at most MAX_INPUT_JSON as JSON (else one line saying how big it was).
 */
export function phoneInput(input: unknown, home?: string): unknown {
  const walk = (v: unknown, depth: number): unknown => {
    if (typeof v === 'string') return phoneText(v, MAX_FIELD, home);
    if (typeof v === 'number' || typeof v === 'boolean' || v === null) return v;
    if (v === undefined) return null;
    if (depth >= 3) return '[more]';
    if (Array.isArray(v)) {
      const list = v.slice(0, 20).map((x) => walk(x, depth + 1));
      if (v.length > 20) list.push(`[${v.length - 20} more]`);
      return list;
    }
    if (typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, 30))
        out[k] = isSecretName(k) ? '[hidden]' : walk(val, depth + 1);
      return out;
    }
    return null;
  };
  const safe = walk(input, 0);
  const json = JSON.stringify(safe) ?? 'null';
  if (json.length <= MAX_INPUT_JSON) return safe;
  return { summary: `${json.slice(0, MAX_INPUT_JSON)}…` };
}

/** A tool's output for a phone. */
export const phoneOutput = (output: string, home?: string): string => phoneText(output, MAX_OUTPUT, home);

/** A permission request for a phone: the same card, without the PC's paths or anything like a key. */
export function phonePermission(r: PermissionRequest, home?: string): Record<string, unknown> {
  return {
    requestId: r.requestId,
    toolUseId: r.toolUseId,
    tool: r.tool,
    input: phoneInput(r.input, home),
    ...(r.title !== undefined ? { title: phoneText(r.title, 300, home) } : {}),
    ...(r.description !== undefined ? { description: phoneText(r.description, 1000, home) } : {}),
    canRemember: r.canRemember,
    ...(r.file !== undefined ? { file: phonePath(r.file, home) } : {}),
  };
}
