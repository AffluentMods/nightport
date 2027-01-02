// The notes that go in a backup: what the AIs remember, the library, research, projects, skills, handoffs, and
// each chat's own notes. Documents only, never a program or a script. The same rules decide what may come out
// of a file: a path in it is somebody else's word. No Electron imports.
import { createHash } from 'node:crypto';
import { type Dirent, existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { insideFolder } from '../chat/inside';
import { holdsSecrets } from '../providers/read-guard';
import { redactText } from '../store/redact';
import { VAULT, absOf, chatIdOfFolder, cleanRel } from '../vault/layout';
import { holdsKeyField } from './rules';

export const MAX_NOTE = 32 * 1024 ** 2;
export const MAX_NOTES = 200_000;
/** Of a path inside the vault, in characters. */
const MAX_REL = 400;

const FOLDERS: ReadonlySet<string> = new Set([
  VAULT.memory,
  VAULT.library,
  VAULT.research,
  VAULT.projects,
  VAULT.skills,
  VAULT.handoffs,
  VAULT.claudeAi,
]);
const TEXT = /\.(md|markdown|txt|csv|json|ya?ml|canvas|html?|svg)$/i;
const OTHER = /\.(pdf|png|jpe?g|gif|webp)$/i;
/** Names Windows gives to devices, in any folder and with any ending. */
const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\..*)?$/i;
/** Folders named for keys and sign-ins: left out whole, and said so (BackupLeftOut.keyFolders). */
const KEY_FOLDER = /^(keys|claude-accounts|codex-accounts)$/i;
// eslint-disable-next-line no-control-regex -- matching them is the point
const ODD = /[\u0000-\u001f<>:"|?*\\]/;

/** Other AIs' sign-ins have names of their own. */
const isKeyFile = (name: string) => holdsSecrets(name) || /^(auth|oauth_creds|\.?claude)\.json$/i.test(name);

/** Whether a path may be a note of the vault: inside it, in one of its folders, a document, and a plain name. */
export function isNoteRel(rel: string): boolean {
  if (rel.length > MAX_REL || ODD.test(rel) || cleanRel(rel) !== rel) return false;
  const parts = rel.split('/');
  if (parts.length < 2 || parts.some((p) => /[. ]$/.test(p) || p.startsWith(' ') || DEVICE.test(p))) return false;
  if (parts.slice(0, -1).some((p) => KEY_FOLDER.test(p))) return false;
  const name = parts.at(-1)!;
  if (isKeyFile(name)) return false;
  if (parts[0] === VAULT.chats)
    return name === 'notes.md' && parts.length >= 3 && parts.length <= 4 && chatIdOfFolder(parts.at(-2)!) !== null;
  return FOLDERS.has(parts[0]!) && (TEXT.test(name) || OTHER.test(name));
}

/** The chat a note belongs to, from its folder's name. */
export const chatOfNote = (rel: string): number | null =>
  rel.startsWith(`${VAULT.chats}/`) ? chatIdOfFolder(rel.split('/').at(-2)!) : null;

/** Whether nothing on the way to a path in the vault leads out of it (a link, a junction). */
export function staysInside(root: string, rel: string): boolean {
  let real: string;
  try {
    real = realpathSync(root);
  } catch {
    return false;
  }
  let at = absOf(root, rel);
  for (;;) {
    try {
      // A link that leads nowhere isn't "nothing there": writing to it would make what it names.
      lstatSync(at);
    } catch {
      const up = path.dirname(at);
      if (up === at) return false;
      at = up;
      continue;
    }
    try {
      const there = realpathSync(at);
      return there === real || insideFolder(real, there);
    } catch {
      return false;
    }
  }
}

export const sha256 = (data: Buffer | Uint8Array) => createHash('sha256').update(data).digest('hex');

export interface FoundNote {
  rel: string;
  size: number;
}

export interface FoundNotes {
  notes: FoundNote[];
  /** Too large. */
  large: string[];
  keyFolders: string[];
  /** Documents whose name says that they hold a key or a sign-in. */
  keyFiles: string[];
}

/** Every note in the vault, by its path. Links aren't followed. */
export function findNotes(root: string): FoundNotes {
  const out: FoundNotes = { notes: [], large: [], keyFolders: [], keyFiles: [] };
  const walk = (rel: string, depth: number) => {
    if (depth > 20 || !existsSync(absOf(root, rel))) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(absOf(root, rel), { withFileTypes: true });
    } catch (e) {
      if (isGone(e)) return;
      throw e;
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
      const at = `${rel}/${e.name}`;
      if (e.isDirectory()) {
        // Of a chat's folder only its notes: not its files, which can be many times as large.
        if (rel.startsWith(VAULT.chats) && chatIdOfFolder(rel.split('/').at(-1)!) !== null) continue;
        if (KEY_FOLDER.test(e.name)) out.keyFolders.push(at);
        else walk(at, depth + 1);
      } else if (e.isFile() && isKeyFile(e.name)) {
        out.keyFiles.push(at);
      } else if (e.isFile() && isNoteRel(at)) {
        let size: number;
        try {
          ({ size } = lstatSync(absOf(root, at)));
        } catch (err) {
          // Taken away since the folder was read. What is there and doesn't answer is read later, with patience.
          if (isGone(err)) continue;
          size = 0;
        }
        if (size > MAX_NOTE || out.notes.length >= MAX_NOTES) out.large.push(at);
        else out.notes.push({ rel: at, size });
      }
    }
  };
  for (const top of [...FOLDERS, VAULT.chats]) {
    const dir = absOf(root, top);
    if (existsSync(dir) && !lstatSync(dir).isSymbolicLink()) walk(top, 0);
  }
  out.notes.sort((a, b) => (a.rel < b.rel ? -1 : 1));
  return out;
}

/** Whether a note has something in it that looks like a key: it then stays out of the file, whole. */
export function looksLikeKey(rel: string, data: Buffer): boolean {
  if (!TEXT.test(rel)) return false;
  const text = data.toString('utf8');
  return redactText(text).redacted || holdsKeyField(text);
}

const isGone = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT';

/** A note written this short a time ago may still be on its way: half of it is there. */
const SETTLED_MS = 300;
/** How long a backup waits for such notes, all of them together. */
export const PATIENCE_MS = 5000;

/**
 * A note as a whole. `later`: another program may be in the middle of saving it, so half of it could be there, or
 * has it open so that it can't be read. `gone`: it is no longer there.
 */
export function readWhole(file: string): Buffer | 'gone' | 'later' {
  try {
    const before = statSync(file);
    const data = readFileSync(file);
    const after = statSync(file);
    const still = before.mtimeMs === after.mtimeMs && before.size === after.size && data.length === after.size;
    // The distance to now, either way: another computer's clock may have written a time to come.
    return still && Math.abs(Date.now() - after.mtimeMs) > SETTLED_MS ? data : 'later';
  } catch (e) {
    return isGone(e) ? 'gone' : 'later';
  }
}

export function readIfThere(file: string): Buffer | null {
  try {
    return readFileSync(file);
  } catch {
    return null;
  }
}
