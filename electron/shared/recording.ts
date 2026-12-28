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

const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;
/** A Windows path (C:\a\b), a home path (~/a) or an absolute one (/a/b) inside a sentence. */
const PATH_IN_TEXT = /(?:[A-Za-z]:[\\/]|~[\\/]|\/)(?:[^\s"'<>|:*?\\/]+[\\/])*[^\s"'<>|:*?\\/.,;)]+/g;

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
   * Folders that say nothing about anyone (Users, AppData, src) are left.
   */
  path(value: string | null | undefined): string {
    const raw = value ?? '';
    if (!this.state.on || !raw.trim()) return raw;
    return raw
      .split(/([\\/]+)/)
      .map((seg, i) => {
        if (!seg || /^[\\/]+$/.test(seg) || seg === '~' || seg === '.' || seg === '..') return seg;
        if (i === 0 && /^[A-Za-z]:$/.test(seg)) return seg;
        if (PLAIN_SEGMENTS.has(seg.toLowerCase())) return seg;
        const dot = seg.lastIndexOf('.');
        const ext = dot > 0 && seg.length - dot <= 6 ? seg.slice(dot) : '';
        const stem = ext ? seg.slice(0, dot) : seg;
        return `${this.state.level === 'strict' ? this.word(stem) : this.layoutSegment(stem)}${ext}`;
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
    let out = raw.replace(EMAIL, (m) => this.email(m)).replace(PATH_IN_TEXT, (m) => this.path(m));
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
