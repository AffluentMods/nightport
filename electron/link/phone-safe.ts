// What leaves the PC for a phone (docs/contracts.md, section 3): a tool's input, its output and a
// permission request, with the PC's absolute paths cut to a folder and a name, anything that looks
// like a key hidden, and long text cut. No Electron, and nothing is read from the disk.
import type { PermissionRequest } from '../shared/types';
import { holdsSecrets, withoutStreams } from '../providers/read-guard';

/** The longest one string of a tool's input that is sent. */
const MAX_FIELD = 2000;
/** The longest input, as JSON, and the longest output. */
export const MAX_INPUT_JSON = 4000;
export const MAX_OUTPUT = 4000;
/** Caps on a unified diff sent to a phone (read-only Changes viewer). */
export const MAX_PHONE_DIFF_CHARS = 48_000;
export const MAX_PHONE_DIFF_LINES = 500;
const MAX_PHONE_DIFF_LINE_CHARS = 1000;

/** What a skill may be called for a phone to be told of it: it goes into a message as `/name`. */
export const SKILL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

/** Folders of keys, and files with a sign-in in them that `holdsSecrets` (read-guard.ts) doesn't know. */
const SECRET_DIRS = new Set(['.git', '.ssh', '.aws', '.gnupg', '.azure']);
const SIGN_IN_NAME =
  /^(?:\.env[^a-z0-9.].*|oauth_creds\.json|auth\.json|key\.properties|google-services\.json|googleservice-info\.plist|revenuecat\.json|\.claude\.json.*|id_(?:rsa|dsa|ecdsa|ed25519)\.(?!pub$).+)$/;

/**
 * Whether a file in a chat's folder may hold a key or a sign-in, by its path alone. It stays on the PC, in a list
 * and in a diff. On top of what the app itself keeps closed (ChatFolders.refused).
 */
export function isPhoneSecretPath(rel: string): boolean {
  // Windows opens `.env.`, `.env ` and `.env::$DATA` as `.env`.
  const parts = withoutStreams(rel)
    .split(/[\\/]+/)
    .map((p) => p.toLowerCase().replace(/[. ]+$/, ''))
    .filter(Boolean);
  const name = parts.at(-1);
  if (!name) return true;
  return parts.some((p) => SECRET_DIRS.has(p)) || holdsSecrets(name) || SIGN_IN_NAME.test(name);
}

const KEY_START = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g;
/** A line that is nothing but key characters, as in the middle of a private key, with a diff's mark before it. */
const KEY_LINE = /^([+\- ]?[ \t"']*)([A-Za-z0-9+/]{44,}={0,2})(?=[\s"',\\]|$)/gm;

/** Private keys taken out of a text: whole ones from BEGIN to END, and lines of one that is cut off. */
function withoutPrivateKeys(text: string): string {
  let out = '';
  let from = 0;
  KEY_START.lastIndex = 0;
  for (let m = KEY_START.exec(text); m; m = KEY_START.exec(text)) {
    const start = m.index + m[0].length;
    const end = text.indexOf('-----END ', start);
    if (end < 0) break;
    out += `${text.slice(from, start)}[hidden]`;
    from = end;
    KEY_START.lastIndex = end;
  }
  return (out + text.slice(from)).replace(KEY_LINE, (all, before: string, run: string) =>
    looksLikeKey(run) ? `${before}[hidden]` : all,
  );
}

/** A name for a phone (an account, a skill): no path, key or email address in it, or `fallback` if nothing is left. */
export function phoneLabel(text: string, max = 60, home?: string, fallback = ''): string {
  const left = phoneText(text, Number.MAX_SAFE_INTEGER, home)
    .replace(EMAIL_RE, '')
    .replace(/\(\s*\)|\[\s*\]|<\s*>/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, max)
    .trim();
  return left || fallback;
}

/**
 * Cleans and bounds a unified diff for a phone: strips absolute paths and anything that looks
 * like a key on every line, and caps line count, the length of a line and total characters. `cleaned`: something
 * was changed, so the phone can say that it isn't the file letter by letter.
 */
export function phoneDiff(
  raw: string,
  home?: string,
  maxChars = MAX_PHONE_DIFF_CHARS,
  maxLines = MAX_PHONE_DIFF_LINES,
): { text: string; truncated: boolean; lineCount: number; cleaned: boolean } {
  if (!raw) return { text: '', truncated: false, lineCount: 0, cleaned: false };
  const plain = raw.replace(/\r\n/g, '\n');
  // Before it is split: a private key runs over many lines.
  const safe = withoutPrivateKeys(plain);
  const all = safe.split('\n');
  let cleaned = safe !== plain;
  const kept: string[] = [];
  let chars = 0;
  let truncated = false;
  for (let i = 0; i < all.length; i++) {
    if (kept.length >= maxLines) {
      truncated = true;
      break;
    }
    const whole = phoneText(all[i]!, Number.MAX_SAFE_INTEGER, home);
    if (whole !== all[i]) cleaned = true;
    const long = whole.length > MAX_PHONE_DIFF_LINE_CHARS;
    if (long) truncated = true;
    const line = long ? `${whole.slice(0, MAX_PHONE_DIFF_LINE_CHARS - 1)}…` : whole;
    const sep = kept.length > 0 ? 1 : 0;
    const add = sep + line.length;
    if (chars + add > maxChars) {
      const room = maxChars - chars - sep - 1;
      if (room > 20) kept.push(`${line.slice(0, room)}…`);
      truncated = true;
      break;
    }
    kept.push(line);
    chars += add;
  }
  return { text: kept.join('\n'), truncated, lineCount: all.length, cleaned };
}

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

/**
 * A name in a text whose value is a sign-in: `password`, `dbPassword`, `API_KEY`, `accessToken`. Stricter than
 * the names of a tool's input above: a plain `key` or `env`, and a count of `tokens`, are everyday words in code.
 */
const NAMED = String.raw`[\w-]{0,60}(?:password|passwd|passphrase|passcode|pwd|secret|token|credentials?|(?:api|private|secret|access|signing|encryption|account|master|service|shared|storage|subscription|admin|auth)[_-]?key|connection[_-]?string|[_-]pass)`;
const NAME = String.raw`(?<![\w-])${NAMED}`;
/** `password: "x"`, `"token": "x"`, `const apiKey: string = 'x'`, `Secret => "x"`. */
const QUOTED_VALUE = new RegExp(
  String.raw`(${NAME}["']?(?:[ \t]{0,8}:[ \t]{0,8}[A-Za-z_]\w{0,30}\??)?[ \t]{0,20}(?::=|=>|={1,3}|:)[ \t]{0,20})(?:"((?:[^"\\\r\n]|\\.)+)"|'((?:[^'\\\r\n]|\\.)+)')`,
  'gi',
);
/** `PASSWORD=x`, `--token=x`, `?token=x`: nothing between the two. */
const BARE_VALUE = new RegExp(String.raw`(${NAME}=)([^\s"'${'`'}&;|,(){}<>[\]]+)`, 'gi');
/** A line that is only a name and its value, as in a settings file. A diff's mark, or the line's number, before it. */
const LINE_VALUE = new RegExp(
  String.raw`^((?:[+\- ]|[^\s:]{0,200}:\d{1,7}[:-]|[ \t]{0,8}\d{1,7}(?:[:\t]|→))?[ \t]*(?:export |set |- )?["']?(?:[\w-]{1,60}\.){0,6}${NAMED}["']?[ \t]{0,20}[:=][ \t]{1,20})([^\s"'${'`'}&;|,(){}<>[\]]+)(?=,?[ \t]*(?:#.*)?$)`,
  'gim',
);
/** `<password>x</password>`. */
const XML_VALUE = new RegExp(String.raw`(<${NAMED}>)([^<>\r\n]+)(?=</)`, 'gi');
/** `Authorization: Basic x`; a bearer token is known by its own look. */
const SCHEME_VALUE =
  /(\bauthorization["']?[ \t]{0,8}(?::[ \t]{0,8}["']?|=[ \t]{0,8}["'])(?:[A-Za-z]{3,12}[ \t]{1,4})?)[A-Za-z0-9+/=_.~-]{6,}/gi;
/** `--token x`, a command's own switch with its value after a space. */
const SWITCH_VALUE = new RegExp(
  String.raw`(--${NAMED}[ \t]{1,8}["']?)([^\s"'${'`'}&;|,(){}<>[\]$-][^\s"'${'`'}&;|,(){}<>[\]]*)`,
  'gi',
);
/** The `name=value` pairs after `Cookie:`. */
const COOKIES = /(\b(?:set-)?cookie["']?[ \t]{0,8}:[ \t]{0,8}["']?)(?:[\w.-]{1,80}=[^\s;"'`$()|&]*(?:;[ \t]?)?)+/gi;
/** The password in `https://name:password@host`. */
const URL_PASSWORD = /(:\/\/[^\s/:@"'`]{0,80}:)[^\s/@"'`$()]{1,200}(?=@)/g;
/** Words that say what kind of value goes there, or that there is none. */
const NO_VALUE =
  /^(?:string|str|text|number|int|integer|bool|boolean|bytes|object|any|unknown|none|null|nil|undefined|true|false|required|optional|\*+|\.{3,}|\[hidden\])\??$/i;
/** Another variable, not the value itself: `args.password`, `$TOKEN`, `${{ secrets.TOKEN }}`, `%TOKEN%`. */
const POINTS_ELSEWHERE = new RegExp(
  String.raw`^(?:(?:[A-Za-z_$][\w$]*\.)+(?:${NAMED}|[A-Z][A-Z0-9_]+)|\$[A-Z_][A-Z0-9_]*|\$\{{1,2}[^{}]+\}{1,2}|\{\{[^{}]+\}\}|%\w+%)$`,
);

/**
 * Values behind names like `password` or `API_KEY` taken out of a text.
 * `acts`: the text may be a command somebody approves on the phone. Then only a value that can't do anything is
 * hidden, one with no spaces and no signs of the shell: `TOKEN=$(...)`, or quotes that only look like a value's,
 * stay as they are. A card never hides a part that does something.
 */
function withoutNamedValues(text: string, acts: boolean): string {
  const plain = (before: string, v: string) =>
    NO_VALUE.test(v) ||
    POINTS_ELSEWHERE.test(v) ||
    // `password=password` hands a variable on.
    before
      .toLowerCase()
      .replace(/[^a-z]+$/, '')
      .endsWith(v.toLowerCase()) ||
    (acts && /[\s;|&<>$`()]/.test(v));
  const quoted = (all: string, before: string, double?: string, single?: string) => {
    if (plain(before, double ?? single ?? '')) return all;
    return double === undefined ? `${before}'[hidden]'` : `${before}"[hidden]"`;
  };
  const bare = (all: string, before: string, v: string, at: number, whole: string) =>
    // `token=find(x)` calls something: that is code, not a value.
    plain(before, v) || /[({[`]/.test(whole[at + all.length] ?? '') ? all : `${before}[hidden]`;
  return text
    .replace(QUOTED_VALUE, quoted)
    .replace(LINE_VALUE, bare)
    .replace(BARE_VALUE, bare)
    .replace(SWITCH_VALUE, bare)
    .replace(XML_VALUE, (all, before: string, v: string) => (plain('', v) ? all : `${before}[hidden]`))
    .replace(SCHEME_VALUE, '$1[hidden]')
    .replace(COOKIES, '$1[hidden]')
    .replace(URL_PASSWORD, '$1[hidden]');
}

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
  if (!parts.length) return 'your computer';
  return parts.slice(-2).join('/');
}

/**
 * Text for a phone: absolute paths shortened, anything like a key hidden, cut to `max`. `acts`: it may be part of
 * what a card asks about (see withoutNamedValues).
 */
export function phoneText(text: string, max = MAX_OUTPUT, home?: string, acts = false): string {
  const short = (m: string) => {
    // A sentence's own full stop or comma after the path stays after it.
    const tail = /[.,;:)\]]+$/.exec(m)?.[0] ?? '';
    return phonePath(tail ? m.slice(0, -tail.length) : m, home) + tail;
  };
  const out = withoutNamedValues(withoutPrivateKeys(text), acts)
    .replace(UNC_PATH, short)
    .replace(WINDOWS_PATH, short)
    .replace(POSIX_PATH, short)
    .replace(SECRET_PREFIX, '[hidden]')
    .replace(LONG_RUN, (m) => (looksLikeKey(m) ? '[hidden]' : m));
  return out.length > max ? `${out.slice(0, max)}…` : out;
}

/** How much of a tool's input fits: characters in one text and in the whole, levels, items and names. */
interface Room {
  field: number;
  json: number;
  depth: number;
  items: number;
  names: number;
}
const STEP_ROOM: Room = { field: MAX_FIELD, json: MAX_INPUT_JSON, depth: 3, items: 20, names: 30 };
/** An approval card is read before a yes, so it has room for nearly every command there is. */
const CARD_ROOM: Room = { field: 20_000, json: 40_000, depth: 6, items: 100, names: 100 };

/** The input for a phone, and whether something of it had to be left out. */
function fitted(input: unknown, room: Room, home?: string): { input: unknown; cut: boolean } {
  let cut = false;
  const walk = (v: unknown, depth: number): unknown => {
    if (typeof v === 'string') {
      const text = phoneText(v, room.field, home, true);
      if (text.length > room.field) cut = true;
      return text;
    }
    if (typeof v === 'number' || typeof v === 'boolean' || v === null) return v;
    if (v === undefined) return null;
    if (depth >= room.depth) {
      cut = true;
      return '[more]';
    }
    if (Array.isArray(v)) {
      const list = v.slice(0, room.items).map((x) => walk(x, depth + 1));
      if (v.length > room.items) {
        cut = true;
        list.push(`[${v.length - room.items} more]`);
      }
      return list;
    }
    if (typeof v === 'object') {
      const out: Record<string, unknown> = {};
      const all = Object.entries(v as Record<string, unknown>);
      for (const [k, val] of all.slice(0, room.names)) out[k] = isSecretName(k) ? '[hidden]' : walk(val, depth + 1);
      if (all.length > room.names) {
        cut = true;
        out['...'] = `[${all.length - room.names} more]`;
      }
      return out;
    }
    return null;
  };
  const safe = walk(input, 0);
  const json = JSON.stringify(safe) ?? 'null';
  if (json.length <= room.json) return { input: safe, cut };
  return { input: { summary: `${json.slice(0, room.json)}…` }, cut: true };
}

/**
 * A tool's input for a phone, as its step shows it. Strings are shortened as phoneText does, values under
 * names like `token` or `env` are hidden, deep or long structures are cut, and the whole is at most
 * MAX_INPUT_JSON as JSON (else one line with its beginning).
 */
export const phoneInput = (input: unknown, home?: string): unknown => fitted(input, STEP_ROOM, home).input;

/** Tools whose card says what they do without all of the text: the file, and that it is written. */
const WRITES_A_FILE = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** A tool's output for a phone. */
export const phoneOutput = (output: string, home?: string): string => phoneText(output, MAX_OUTPUT, home);

/** The wire keeps the label from before 2.0: a phone compares it, and its app can be older than this one. */
const wireLabel = (label: string): string => (label === 'Changes this computer' ? 'Changes this PC' : label);

/**
 * A permission request for a phone: the same card, without the PC's paths or anything like a key. One that doesn't
 * fit whole is `answerOnPc`: nobody says yes to a command whose end they can't see (LinkService refuses it too).
 */
export function phonePermission(r: PermissionRequest, home?: string): Record<string, unknown> {
  const { input, cut } = fitted(r.input, CARD_ROOM, home);
  return {
    requestId: r.requestId,
    toolUseId: r.toolUseId,
    tool: r.tool,
    input,
    ...(cut && !WRITES_A_FILE.has(r.tool) ? { answerOnPc: true } : {}),
    ...(r.title !== undefined ? { title: phoneText(r.title, 300, home, true) } : {}),
    ...(r.description !== undefined ? { description: phoneText(r.description, 1000, home, true) } : {}),
    canRemember: r.canRemember,
    ...(r.risk ? { risk: { label: wireLabel(r.risk.label), once: r.risk.once } } : {}),
    ...(r.file !== undefined ? { file: phonePath(r.file, home) } : {}),
  };
}
