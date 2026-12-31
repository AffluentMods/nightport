// Recording mode: while it is on, the app's own chrome shows a stand-in for every name that says
// whose computer this is or what they work on (project, folder and chat names, account names,
// device names, folder paths, email addresses), so a screenshot, a stream or a demo video leaks
// nothing real.
//
// Every stand-in is worked out from the real value and a secret made once per install, so the same
// name shows the same stand-in everywhere (the sidebar, the top bar, a card, a dialog), and nobody
// watching can check a guess by hashing a name themselves. It masks the app's own chrome only: it
// can't rewrite what a model writes in a chat or what a command prints. Pure: no DOM, no Electron,
// no product names, so another app on the same core uses it as it is.

/** How names are disguised. */
export type RedactLevel =
  /** Unrelated words (willow, basalt, cinder). The default: right for anything public. */
  | 'strict'
  /** First two letters, three zeros, last two: keeps the shape of a name, for a bug report. */
  | 'layout';

export const REDACT_LEVELS: readonly RedactLevel[] = ['strict', 'layout'];

export interface RecordingState {
  on: boolean;
  level: RedactLevel;
  /** Made once per install; never leaves this computer. */
  salt: string;
}

/** Words that name nothing. Two of them make a stand-in ("willow basalt"). */
export const STRICT_WORDS: readonly string[] = [
  'willow', 'basalt', 'cinder', 'ember', 'quartz', 'juniper', 'cobalt', 'marble', 'saffron', 'ivory',
  'harbor', 'meadow', 'orchid', 'pebble', 'tundra', 'velvet', 'zephyr', 'amber', 'birch', 'canyon',
  'dune', 'fjord', 'glacier', 'hollow', 'indigo', 'jasper', 'kelp', 'lagoon', 'mesa', 'nectar',
  'onyx', 'prairie', 'quill', 'reef', 'sable', 'thistle', 'umber', 'vale', 'wren', 'yarrow',
  'alder', 'brook', 'cedar', 'delta', 'fern', 'grove', 'heath', 'isle', 'lark', 'moss',
]; // prettier-ignore

/** Names shorter than this keep nothing worth keeping under the layout rule. */
const SHORT_NAME = 7;

/** Folder names that say nothing about anyone: left as they are in a path. */
const PLAIN_SEGMENTS = new Set(
  [
    'users', 'home', 'appdata', 'local', 'roaming', 'temp', 'tmp', 'documents', 'desktop', 'downloads',
    'program files', 'program files (x86)', 'programdata', 'windows', 'src', 'lib', 'bin', 'usr', 'var', 'etc',
    'opt', 'node_modules', 'chats', 'library', 'memory', 'skills', 'artifacts', 'files', 'logs', 'keys',
    'backups', 'shared',
  ], // prettier-ignore
);

/** Folders whose own folders carry a person's or a share's name, as "alice.smith" does: its dot starts no file type. */
const NAME_PARENTS = new Set(['users', 'home', 'documents and settings', 'volumes']);
/** What a file's type looks like (".md", ".tsx"). */
const FILE_TYPE = /^\.[A-Za-z0-9]{1,5}$/;

const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;
/** Programs that change things. One after an "&" starts a command, and is never part of a folder's name. */
const PROGRAMS =
  'rm|del|erase|rmdir|rd|mv|move|cp|copy|xcopy|robocopy|sudo|git|npm|npx|node|python|curl|sh|bash|cmd|powershell|' +
  'docker|kubectl|terraform|kill|taskkill|chmod|chown|dd|format|shutdown|start|cd|type|cat|echo';
const CMDLET = String.raw`(?:Remove|Get|Set|New|Move|Copy|Invoke|Start|Stop|Clear|Rename|Write|Out|Add|Restart|Format)-\p{Lu}\w+`;
/** What one word of a path in a sentence is made of: no space, quote or shell sign, but the ' in O'Neil (not in "sam's") and the & in R&D. */
const CHAR = String.raw`(?:[^\s"'\x60<>|:*?;&$\\/]|(?<!&)&(?!&|(?:${PROGRAMS})\s)|\$(?!\()|(?<=\p{L})'(?=\p{L})(?!(?:s|t|d|m|re|ll|ve)(?![\p{L}\p{N}])))`;
const WORD = `${CHAR}+`;
/** The same in a path with "/", where a space in a name may be written "\ ". */
const POSIX_WORD = String.raw`(?:${CHAR}|\\ (?=${CHAR}))+`;
const FILE_END = String.raw`\.[A-Za-z]\w{0,4}`;
/** A space inside a name, not the one after a file or a clause. */
const SPACE = String.raw`(?<![.,)]|${FILE_END}) +`;
/** Such a space with the next word: not before a flag or another drive, and " & " only where a name goes on, not a command. */
const GAP =
  `(?:${SPACE}(?!-{1,2}\\w|&|[A-Za-z]:[\\\\/])|` +
  String.raw`${SPACE}& +(?!(?:${PROGRAMS}|${CMDLET})(?!${CHAR})|[A-Za-z]:[\\/])(?=\p{Lu}|${WORD}[\\/]|${CHAR}*(?!\.(?:exe|bat|cmd|ps1|sh)\b)${FILE_END}(?!${CHAR})))`;
/** Not in the middle of a path: "src/home/index.ts" is a page in a project, not somebody's folder. */
const ALONE = String.raw`(?<![\p{L}\p{N}_.-])`;
/** Right after a folder of people's or shares' names, or after a computer on the network: the next name is one of those. */
const NAMED = String.raw`(?<=(?:(?:\\|(?:${ALONE}|(?<=${ALONE}(?:/mnt)?/[a-z]))/)(?:[Uu]sers|USERS|[Hh]ome|HOME|Documents and Settings|Volumes)|(?<![\p{L}\p{N}])(?:\\{2}|\\{4}|//)[\p{L}\p{N}_.$-]{1,255})[\\/]{1,4})`;
/** A space in such a name: also after a dot and a few letters ("alice.smith jones"), which end no file here. */
const NAME_GAP = String.raw` +(?!-{1,2}\w|&|[A-Za-z]:[\\/])`;
/** A folder on the way, up to its slash. */
const folder = (word: string, slash: string) =>
  `(?:${NAMED}${word}(?:${NAME_GAP}${word}){0,5}|${word}(?:${GAP}${word}){0,5})${slash}+`;
/** The last name: "Private Project.md" and "Sam Lee", and not the rest of the sentence or the full stop that ends it. */
const lastName = (word: string) =>
  String.raw`(?:${word}(?:${GAP}${word}){0,4}${GAP}${CHAR}*${FILE_END}(?!${CHAR})|${NAMED}${word}(?:${NAME_GAP}(?=\p{Lu})${word}){0,3}(?<![.,)])|${word}(?:${GAP}(?=\p{Lu})${word}){0,3}(?<![.,)])|${CHAR}*(?<![.,)]))`;
/** Not in the middle of an address or of another path. */
const FRESH = String.raw`(?<![\p{L}\p{N}_.~:/\\)\]}*-])`;
/** A drive, or a share on the network (its backslashes all single, or all doubled: "\\bword\\b" is no share). */
const HOST = String.raw`(?:[\p{L}\p{N}_.$-]{2,}|(?<![\p{L}\p{N}]\\{2,4})[\p{L}\p{N}])`;
const SHARE = String.raw`(?<!\\)(?:\\\\(?=${HOST}\\(?!\\))|\\{4}(?=${HOST}\\\\(?!\\)))`;
const DRIVE = String.raw`(?<![\p{L}\p{N}])[A-Za-z]:[\\/]+`;
const WINDOWS = String.raw`(?:${DRIVE}|${SHARE})(?:${folder(WORD, String.raw`[\\/]`)})*${lastName(WORD)}`;
/**
 * An absolute path with spaces and no quotes reads just like a program and its arguments. Any word is
 * taken as part of it up to the next "/", at the start of a line as well ("/opt/my files/y"); PLAIN_WORDS
 * keeps what a command does readable. Not after "sudo", in a folder of programs, or after a switch ("/q build/x").
 */
const DATA = String.raw`${FRESH}/(?:srv|mnt|media|Volumes|data|var|Library|Applications|export|storage|backups?|shared)/|${FRESH}//${WORD}/`;
const SWITCHES = '[A-Za-z]|mir|MIR|purge|PURGE|mov|MOV|move|MOVE|quiet|QUIET|force|FORCE|all|ALL';
const PROGRAM_FOLDERS = String.raw`(?:usr/(?:local/)?)?(?:s?bin|libexec|lib|lib64)|snap|nix|proc|dev|sys`;
const ANYWHERE = String.raw`${FRESH}(?<!\b(?:sudo|env|exec|time|nohup|nice|xargs|sh|bash|[Rr]uns?|then|do) )/(?!(?:${PROGRAM_FOLDERS})/|(?:${SWITCHES})\s)`;
const ANY_NAMES = String.raw`(?:(?:/mnt)?(?:/[a-z])?/(?:Users|home)/|${DATA}|${ANYWHERE})(?:${folder(POSIX_WORD, '/')})*${lastName(POSIX_WORD)}`;
/** After those, only words with a capital go on with it ("/usr/bin/env rm build/x" is a command). */
const CAPITAL_NAMES = String.raw`${FRESH}/(?:${POSIX_WORD}(?:${GAP}(?=\p{Lu})${POSIX_WORD}){0,5}/+)*${POSIX_WORD}(?:${GAP}(?=\p{Lu})${POSIX_WORD}){0,3}(?<![.,)])`;
const PLAIN = String.raw`(?:~[\\/]+|/)(?:${POSIX_WORD}[\\/]+)*${POSIX_WORD}(?<![.,)])`;
/** A path in quotes, up to the same quote: spaces and all. */
const QUOTED = String.raw`(?<![\p{L}\p{N}])(["'\x60])((?:[A-Za-z]:[\\/]|${SHARE}|~[\\/]|/)[^\n]*?)\1`;
/** What a share's address can start with. */
const SHARE_SCHEME = /^(?:smb|file):(?=\/\/[^/])/i;
/** A share or a file written as an address, from its slashes on ("smb://nas/sam doe"). */
const ADDRESS = String.raw`(?<=\b(?:[Ss][Mm][Bb]|[Ff][Ii][Ll][Ee]):)///?(?=${CHAR})(?:${folder(POSIX_WORD, '/')})*${lastName(POSIX_WORD)}`;
/** Every way a path stands in a sentence or a command. */
const PATH_IN_TEXT = new RegExp(`${QUOTED}|${WINDOWS}|${ADDRESS}|${ANY_NAMES}|${CAPITAL_NAMES}|${PLAIN}`, 'gu');
/** What is in quotes is a command that starts with a path, not a path: flags, shell signs, a program, or a second path. */
const COMMAND = new RegExp(
  String.raw`\s-{1,2}[A-Za-z]|&&|[;|<>{}]|\$\(|\s(?:${PROGRAMS}|${CMDLET})\s|\s["'\x60]?(?:[A-Za-z]:[\\/]|~[\\/]|/|\\\\)`,
  'u',
);
/**
 * Words that name nobody, left as they are between the words of a path with spaces, where it can't be
 * told from the rest of a command ("C:\tools\env rm build\x"): what it does stays readable.
 */
const PLAIN_WORDS = new Set([
  ...PROGRAMS.split('|'),
  ...[
    'and', 'or', 'to', 'from', 'in', 'into', 'on', 'of', 'the', 'a', 'with', 'then', 'by', 'for', 'at', 'is', 'as',
    'also', 'not', 'delete', 'remove', 'run', 'push', 'reset', 'install', 'uninstall', 'publish', 'deploy', 'upload',
    'write', 'overwrite', 'send', 'destroy', 'drop', 'purge', 'prune', 'wipe', 'truncate', 'clean', 'apply', 'exec',
    'nuke', 'revert', 'rollback', 'restore', 'migrate', 'import', 'export', 'create', 'update', 'upgrade', 'add',
    'set', 'get', 'list', 'show', 'open', 'read', 'close', 'enable', 'disable', 'grant', 'transfer', 'release',
    'submit', 'post', 'flush', 'reboot', 'halt', 'mount', 'unmount', 'scale', 'rotate', 'encrypt', 'decrypt',
    'stop', 'restart', 'build', 'test', 'merge', 'rebase', 'checkout', 'commit', 'revoke', 'sync', 'all', 'force',
  ], // prettier-ignore
]);

/** A switch of a Windows command ("rmdir /s /q", "robocopy a b /MIR"): no path, and it says how much is at stake. */
const SWITCH = new RegExp(`^/(?:${SWITCHES})$`);
const CMDLET_WORD = new RegExp(`^${CMDLET}$`, 'u');
const CMDLET_START = new RegExp(`^${CMDLET}`, 'u');

const wordSet = (list: string) => new Set(list.split(' '));
/*
 * A person's or a share's name at the end of a path can have spaces and no capitals ("sam doe", "sales and
 * marketing"), so every word after it counts as part of it but the words below, where they clearly go on
 * with the sentence. In doubt the word is masked: "john may" at the end is a name, "john may be locked" is
 * not. The phone app has the same lists and the same rules (phone/lib/data/redactor.dart).
 */
/** These end or go on with a sentence wherever they stand. */
const SAID = wordSet(
  'failed locked unlocked closed opened missing invalid unavailable offline online unreachable read-only stopped ' +
    'started deleted removed created renamed copied moved changed updated saved loaded refused denied blocked expired ' +
    'skipped ignored completed finished succeeded successfully installed mounted unmounted connected disconnected ' +
    'synced returned retried retrying timeout again now today yesterday tomorrow already anyway instead please error',
);
/** These need more of the sentence after them. */
const LINKING = wordSet(
  'or and but because since while if unless until although though whereas which that who when where then not no ' +
    'never also still just only however otherwise see try',
);
const VERBS = wordSet(
  'is are was were has have had does did cannot could would should needs exists contains belongs became becomes seems ' +
    'appears failed stopped started',
);
/** These too, and a verb after them makes them a name: "kim so is locked". */
const SMALL = wordSet(
  'to from in into on onto at by for with without within inside outside under over after before between during ' +
    'through via about above below against near toward towards per a an the this these those it its he she they we you ' +
    'i there here so too very once as than',
);
/** These need what one may do: "john may be", "john will not", but not "john may" or "john will smith". */
const MAY = wordSet('might may will shall can must do');
const DOING = wordSet(
  'be have not never also only still just no now then need do fail open close read write move copy delete remove ' +
    'rename create save load send refuse use take get give return contain hold keep run go come build update sync mount ' +
    'unmount expire stop start exist change cause lock block restart retry',
);
/** More words that show a sentence goes on, after "and", "for" or a comma. */
const MORE = wordSet(
  'other another any all each some reading writing port code status server user network computer phone pc monday ' +
    'tuesday wednesday thursday friday saturday sunday line',
);
const inSentence = (word: string) => [SAID, LINKING, VERBS, SMALL, MAY, MORE].some((list) => list.has(word));
const PROGRAM = new RegExp(`^(?:${PROGRAMS})$`);
const JOINING = new Set(['and', 'or', '&', '+']);
const WORD_AT = new RegExp(WORD, 'uy');
/** "(north region)" after a name. */
const BRACKETED = /\(([^()\\/<>|*?"'`\r\n\t]{1,40})\)/y;
/** What says that a word after "&" is a name; a share's ("research & development") may also stand before a command. */
const NAME_AFTER_AND = /^(?:\p{Lu}|[^\s\\/]+(?:\s*$|[\\/]))/u;
const NAME_AFTER_AND_SHARE = /^(?:\p{Lu}|[^\s\\/]+(?:\s*$|[\\/]|\s*[\r\n|;]|\s*&&))/u;
/** Before a "/": it stands in the middle of a path. */
const MIDWAY = /[\p{L}\p{N}_.-]/u;
const LETTER = /[\p{L}\p{N}]/u;
/** The path goes on after a name found by `nameEnd`: from its slash. */
const GOES_ON = {
  '/': new RegExp(`/+(?:${folder(POSIX_WORD, '/')})*${lastName(POSIX_WORD)}`, 'uy'),
  '\\': new RegExp(String.raw`[\\/]+(?:${folder(WORD, String.raw`[\\/]`)})*${lastName(WORD)}`, 'uy'),
};

const matchAt = (re: RegExp, s: string, at: number): RegExpExecArray | null => {
  re.lastIndex = at;
  return re.exec(s);
};
const afterSpaces = (s: string, at: number) => {
  while (s[at] === ' ') at++;
  return at;
};
/** Where a word that starts at `from` and stops at `to` ends without the punctuation after it. */
const trimmed = (s: string, from: number, to: number) => {
  while (to > from && '.,;)]}:'.includes(s[to - 1]!)) to--;
  return to;
};
/** The word after the spaces, in small letters; none when a path or something quoted follows. */
const nextWord = (s: string, at: number): string => {
  const first = afterSpaces(s, at);
  const m = matchAt(WORD_AT, s, first);
  if (!m || /^:[\\/]/.test(s.slice(first + m[0].length, first + m[0].length + 2))) return '';
  return s.slice(first, trimmed(s, first, first + m[0].length)).toLowerCase();
};
/** "J." in "Sam J. Doe". */
const isInitial = (s: string, from: number, to: number) =>
  to - from === 2 && s[to - 1] === '.' && LETTER.test(s[from]!);

/** Whether a word after a name goes on with the sentence; `last`: nothing comes after it. */
function saysMore(word: string, next: string, last: boolean, big: boolean, comma: boolean): boolean {
  if (SAID.has(word)) return true;
  if (last) return false;
  if (LINKING.has(word) || VERBS.has(word)) return true;
  if (MAY.has(word)) return !big && DOING.has(next);
  return SMALL.has(word) && (comma || !VERBS.has(next));
}

/**
 * Where a person's or a share's name that starts at `from` ends, with a space in it at `space`: at a word
 * that goes on with the sentence, a command, a flag or punctuation. A comma may stand before the first name
 * ("Doe, Jane"). When the name is a folder on the way ("van Smith, Jane\plan.md"), where its slash is.
 */
function nameEnd(s: string, from: number, space: number, share: boolean): number {
  let comma = s[space - 1] === ',';
  if (!comma && trimmed(s, from, space) < space && !isInitial(s, from, space)) return space;
  let end = space;
  let at = space;
  let joined = false;
  for (let taken = 0; taken < 6; taken++) {
    const first = afterSpaces(s, at);
    if (first === at || first >= s.length) break;
    const bracket = matchAt(BRACKETED, s, first);
    if (bracket) {
      if (bracket[1]!.toLowerCase().split(' ').some(inSentence)) break;
      at = end = first + bracket[0].length;
      comma = joined = false;
      continue;
    }
    const m = matchAt(WORD_AT, s, first);
    if (!m || m[0].includes('@')) break;
    const p = first + m[0].length;
    const close = trimmed(s, first, p);
    if (close === first) break;
    const word = s.slice(first, close).toLowerCase();
    const starts = LETTER.test(s[first]!);
    if (s[p] === ':' && /[\\/]/.test(s[p + 1] ?? '')) break; // another drive
    if (s[p] === '/' || s[p] === '\\') return inSentence(word) || PROGRAM.test(word) || !starts ? end : p;
    const after = afterSpaces(s, p);
    const last = close < p || s[p] !== ' ' || after >= s.length || '\r\n\t-&|;<>'.includes(s[after]!);
    const next = nextWord(s, p);
    if ((JOINING.has(word) || (share && !comma && (word === '-' || SMALL.has(word)))) && !joined && !last) {
      // "sales and marketing", "plans for clients": what comes next says whether the name goes on.
      if (!next || inSentence(next) || PROGRAM.test(next)) break;
      // After "&" a command starts, unless a capital, a slash or the end says it is a name.
      if (word === '&') {
        const rest = s.slice(after, after + 200);
        const ends = share ? NAME_AFTER_AND_SHARE : NAME_AFTER_AND;
        // "sam & lee is locked": a verb is no argument.
        const then = nextWord(rest, /^[^ ]*/.exec(rest)![0].length);
        if (CMDLET_START.test(rest) || !(ends.test(rest) || VERBS.has(then) || SAID.has(then))) break;
      }
      joined = true;
      at = p;
      continue;
    }
    if (!starts) break; // a flag
    if (PROGRAM.test(word) && s[p] === ' ' && /[^\r\n&|;<>]/.test(s[after] ?? '\n')) break;
    if (s.startsWith("'t", p)) break; // "isn't"
    const big = /\p{Lu}/u.test(s[first]!);
    if (CMDLET_WORD.test(s.slice(first, close))) break;
    if (!joined && (!big || comma) && saysMore(word, next, last, big, comma)) break;
    end = close;
    comma = close === p - 1 && s[close] === ',';
    if ((close < p && !comma && !isInitial(s, first, p)) || s[p] !== ' ') break;
    joined = false;
    at = p;
  }
  return end;
}

/** FNV-1a over the salt and the value: small, fast, and the same in any language. */
export function hashOf(salt: string, value: string): number {
  let h = 0x811c9dc5;
  const s = salt + value;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export class Redactor {
  private readonly names = new Set<string>();
  private table: Map<string, string> | null = null;
  /** The registered names as one pattern, for `text`; made again with the table. */
  private pattern: { of: Map<string, string>; re: RegExp | null } | null = null;
  /** Every stand-in handed out: a second pass over one leaves it alone. */
  private readonly produced = new Set<string>();

  constructor(private state: RecordingState) {}

  get on(): boolean {
    return this.state.on;
  }

  get level(): RedactLevel {
    return this.state.level;
  }

  /** Takes a new state (the switch, the level). The names registered stay. */
  update(state: RecordingState): void {
    if (state.level !== this.state.level || state.salt !== this.state.salt) {
      this.table = null;
      this.produced.clear();
    }
    this.state = state;
  }

  /**
   * Every name that may be shown (projects, folders, chats, accounts, devices). Two names that
   * would get the same stand-in are told apart by a number, given in sorted order so it is the
   * same on every screen. Registered names are also found inside sentences by `text`. True when
   * a name was new, so what is on screen should be drawn again.
   */
  register(names: Iterable<string | null | undefined>): boolean {
    let changed = false;
    for (const n of names) {
      const c = (n ?? '').trim();
      if (c && !this.names.has(c)) {
        this.names.add(c);
        changed = true;
      }
    }
    if (changed) this.table = null;
    return changed;
  }

  private h(value: string): number {
    return hashOf(this.state.salt, value);
  }

  private word(value: string, turn = 0): string {
    return STRICT_WORDS[(this.h(`${turn}:${value}`) >>> 0) % STRICT_WORDS.length]!;
  }

  /** One name's stand-in before collisions are looked at. */
  private bare(value: string): string {
    if (this.state.level === 'strict') {
      const first = this.word(value);
      let second = this.word(value, 1);
      if (second === first) second = this.word(value, 2);
      // A one-word name gets one word; anything longer reads as a title and gets two.
      return /\s/.test(value) || value.length > 14 ? `${first} ${second}` : first;
    }
    const nn = (this.h(value) % 90) + 10;
    if (value.length < SHORT_NAME) return `name-${nn}`;
    const masked = `${value.slice(0, 2)}000${value.slice(-2)}`;
    return masked === value ? `name-${nn}` : masked;
  }

  private built(): Map<string, string> {
    if (this.table) return this.table;
    const byMask = new Map<string, string[]>();
    for (const n of [...this.names].sort()) {
      const m = this.bare(n);
      byMask.set(m, [...(byMask.get(m) ?? []), n]);
    }
    const table = new Map<string, string>();
    for (const [mask, members] of byMask)
      members.forEach((n, i) => table.set(n, members.length === 1 ? mask : `${mask} ${i + 1}`));
    this.table = table;
    for (const v of table.values()) this.produced.add(v);
    return table;
  }

  /** A name's stand-in, or the name itself while recording mode is off. */
  name(value: string | null | undefined): string {
    const raw = value ?? '';
    if (!this.state.on) return raw;
    const clean = raw.trim();
    if (!clean) return raw;
    const table = this.built();
    if (this.produced.has(clean)) return clean;
    const known = table.get(clean);
    if (known) return known;
    const made = this.bare(clean);
    this.produced.add(made);
    return made;
  }

  /** An email address: its name replaced, its domain a documentation one. */
  email(value: string | null | undefined): string {
    const raw = value ?? '';
    if (!this.state.on || !raw.includes('@')) return raw;
    return `${this.word(raw)}@example.com`;
  }

  /**
   * A folder or file path: it still reads as a path (the drive, the slashes, how deep it goes, a
   * file's extension), but no folder in it keeps its name, the user's own folder least of all.
   * Folders that say nothing about anyone (Users, AppData, src) are left. `folder`: the last name is
   * a folder's too, so what comes after its dot is part of the name ("alice.smith") and goes with it.
   */
  path(value: string | null | undefined, folder = false): string {
    const raw = value ?? '';
    if (!this.state.on || !raw.trim()) return raw;
    const scheme = SHARE_SCHEME.exec(raw)?.[0] ?? '';
    const parts = raw.slice(scheme.length).split(/([\\/]+)/);
    const file = folder ? -1 : this.fileAt(parts);
    return (
      scheme +
      parts.map((seg, i) => (i === 0 && /^[A-Za-z]:$/.test(seg) ? seg : this.segment(seg, i === file))).join('')
    );
  }

  /**
   * Where a file's name stands among the parts of a path (names and slashes in turn), or -1 when it
   * ends in a folder, a person's name ("C:\Users\alice.smith") or a share's ("\\nas\alice.smith").
   */
  private fileAt(parts: readonly string[]): number {
    const last = parts.length - 1;
    return parts[last] && !this.isNamed(parts) ? last : -1;
  }

  /** Whether it starts at a computer on the network ("\\\\nas", "//nas"). */
  private isNetwork(parts: readonly string[]): boolean {
    return parts[0] === '' && /^(?:\\{2,}|\/\/)/.test(parts[1] ?? '');
  }

  /** Whether the last name is a person's, a share's or a computer's. */
  private isNamed(parts: readonly string[]): boolean {
    // "src/home/index.ts" is a page in a project: its "home" holds no people.
    const inProject = parts.length > 3 && parts[0] !== '' && !/^[A-Za-z]:$/.test(parts[0]!);
    if (!inProject && NAME_PARENTS.has((parts.at(-3) ?? '').toLowerCase())) return true;
    return this.isNetwork(parts) && parts.filter((p, i) => i % 2 === 0 && p).length <= 2;
  }

  /** One name in a path. Only a file's keeps what is after its dot. */
  private segment(seg: string, file: boolean): string {
    if (!seg || /^[\\/]+$/.test(seg) || seg === '~' || seg === '.' || seg === '..') return seg;
    if (PLAIN_SEGMENTS.has(seg.toLowerCase())) return seg;
    const dot = file ? seg.lastIndexOf('.') : -1;
    const ext = dot > 0 && FILE_TYPE.test(seg.slice(dot)) ? seg.slice(dot) : '';
    const stem = ext ? seg.slice(0, dot) : seg;
    return `${this.state.level === 'strict' ? this.word(stem) : this.layoutSegment(stem)}${ext}`;
  }

  /** The paths inside a sentence or a command. */
  private paths(text: string): string {
    let out = '';
    let done = 0;
    for (let m = matchAt(PATH_IN_TEXT, text, 0); m; m = matchAt(PATH_IN_TEXT, text, done)) {
      const [whole, quote, inside] = m;
      out += text.slice(done, m.index);
      done = m.index + (whole.length || 1);
      if (quote && inside) out += `${quote}${COMMAND.test(inside) ? this.paths(inside) : this.path(inside)}${quote}`;
      else if (SWITCH.test(whole)) out += whole;
      else {
        done = this.pathEnd(text, m.index, done);
        const path = text.slice(m.index, done);
        // The rest of a relative path ("/home/index.ts" of "src/home/index.ts") is masked as that.
        out += MIDWAY.test(text[m.index - 1] ?? '') ? this.pathInText(`x${path}`, 1) : this.pathInText(path);
      }
    }
    return out + text.slice(done);
  }

  /** Where a path found in a sentence ends: a person's or a share's name at its end may go on ("sam doe"). */
  private pathEnd(text: string, start: number, end: number): number {
    const parts = text.slice(start, end).split(/([\\/]+)/);
    const last = parts.at(-1)!;
    // Not "/home/x" in the middle of another path ("src/home/x").
    if (!last || !this.isNamed(parts) || MIDWAY.test(text[start - 1] ?? '')) return end;
    const from = end - last.length;
    const space = last.includes(' ') ? from + last.indexOf(' ') : /[.,]/.test(text[end] ?? '') ? end + 1 : end;
    if (text[space] !== ' ') return end;
    const share = this.isNetwork(parts) || parts.at(-3)?.toLowerCase() === 'volumes';
    const to = nameEnd(text, from, space, share);
    const slash = text[to];
    if (slash !== '/' && slash !== '\\') return trimmed(text, from, to);
    const rest = matchAt(GOES_ON[slash], text, to);
    return rest ? to + rest[0].length : to;
  }

  /** A path found in a sentence or a command. `skip`: how many of its first parts are left out of the answer. */
  private pathInText(m: string, skip = 0): string {
    // Not in quotes: where the path ends is a guess, so each word gets its own stand-in and none is lost.
    const parts = m.split(/([\\/]+)/);
    const file = this.fileAt(parts);
    // A person's or a share's name at the end ends where nameEnd says: no word in it is a command's.
    const named = this.isNamed(parts) ? parts.length - 1 : -1;
    // One word throughout is a path for certain, and a folder called "build" is masked in it like any other.
    const plain = m.includes(' ');
    return parts
      .map((part, i) => {
        if (i < skip) return '';
        if (i % 2 === 1 || (i === 0 && /^[A-Za-z]:$/.test(part))) return part;
        const words = part.split(/( +)/);
        return words
          .map((w, k) => {
            if (!LETTER.test(w)) return w;
            if (plain && i !== named && (PLAIN_WORDS.has(w.toLowerCase()) || CMDLET_WORD.test(w))) return w;
            return this.segment(w, i === file && k === words.length - 1);
          })
          .join('');
      })
      .join('');
  }

  private layoutSegment(seg: string): string {
    return seg.length <= 2 ? '••' : `${seg[0]}••${seg[seg.length - 1]}`;
  }

  /**
   * A sentence the app wrote that may hold names: every registered name in it, every path and
   * every email address is replaced. Longest names first, so "Harbor game" goes before "Harbor".
   */
  text(value: string | null | undefined): string {
    const raw = value ?? '';
    if (!this.state.on || !raw) return raw;
    let out = this.paths(raw.replace(EMAIL, (m) => this.email(m)));
    const table = this.built();
    if (this.pattern?.of !== table) {
      const names = [...table.keys()].filter((n) => n.length >= 3).sort((a, b) => b.length - a.length);
      const all = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
      this.pattern = { of: table, re: all ? new RegExp(all, 'g') : null };
    }
    const pattern = this.pattern.re;
    if (!pattern) return out;
    // One pass, so a stand-in put in for one name is never read again as another name.
    out = out.replace(pattern, (m, offset: number, whole: string) => {
      // Whole words only: "art" is not masked inside "started".
      const before = offset > 0 ? whole[offset - 1]! : ' ';
      const after = offset + m.length < whole.length ? whole[offset + m.length]! : ' ';
      if (/[\p{L}\p{N}]/u.test(before) || /[\p{L}\p{N}]/u.test(after)) return m;
      return table.get(m) ?? m;
    });
    return out;
  }
}

/** A level read from settings, whatever was stored. */
export const redactLevelOf = (value: unknown): RedactLevel => (value === 'layout' ? 'layout' : 'strict');
