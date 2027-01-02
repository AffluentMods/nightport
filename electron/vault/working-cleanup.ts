// Old working files out of the way: a chat's attachments (files\) and what it made (artifacts\)
// move to the vault's .trash once the chat has gone untouched for a while. Often a handoff, a brief
// or a one-off paste that was only good for that chat. Nothing is deleted: each
// run is one batch under .trash\working-files with a list of what moved, and Undo puts the last
// batch back. Dot folders are never indexed or shown to a model (layout.ts isHiddenRel), so trashed
// files leave search, the graph and the Brain at once. No Electron imports.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { eachSlowly } from '../list-dir';
import { folderBytes } from '../storage';
import { fromSqlUtc } from './markdown';

/** How long a chat goes untouched before its working files move. */
export const WORKING_KEEP_DAYS = 30;
/** The setting that turns the daily cleanup on (on unless I turn it off). */
export const WORKING_CLEANUP_KEY = 'vault.cleanupWorking';

/** Chats from the store's rows (Store.chatFolderUse): last used is the newest of its times. */
export const workingChats = (
  rows: readonly { id: number; folder: string; times: readonly string[] }[],
): WorkingChat[] =>
  rows.map((r) => ({
    chatId: r.id,
    folder: r.folder,
    lastUsed: Math.max(0, ...r.times.map((t) => fromSqlUtc(t).getTime())),
  }));
const DAY_MS = 24 * 60 * 60 * 1000;
/** The working folders of a chat's folder that move. Notes, the transcript and logs stay. */
const WORKING_SUBS = ['files', 'artifacts'] as const;
const MANIFEST = 'moved.json';

export interface WorkingChat {
  /** Kept with what moved, so Undo finds the chat's folder after a rename. */
  chatId?: number;
  /** The chat's folder relative to chats\ ("Skylark/2026-11-25 Marketing (6)"). */
  folder: string;
  /** When it was last used (a message, or opened), ms. */
  lastUsed: number;
}

interface Manifest {
  at: number;
  /** Undo ran: what is left was kept here because its place was taken again. */
  undone?: boolean;
  /** Each moved entry: from (relative to chats\) and to (relative to the batch folder). */
  moves: { from: string; to: string; chatId?: number; inChat?: string }[];
}

export interface CleanupResult {
  /** The batch folder's name under .trash\working-files, or null when nothing moved. */
  batch: string | null;
  files: number;
  chats: number;
}

export interface LastCleanup {
  batch: string;
  at: number;
  files: number;
  chats: number;
}

const trashRoot = (root: string) => path.join(root, '.trash', 'working-files');
const chatsRoot = (root: string) => path.join(root, 'chats');

/** A folder name that is safe to join under chats\: relative, no climbing out, no dot segment. */
function safeRel(rel: string): boolean {
  if (!rel || path.isAbsolute(rel) || /^[a-z]:/i.test(rel)) return false;
  return rel.split(/[\\/]/).every((seg) => seg !== '' && seg !== '.' && seg !== '..' && !seg.startsWith('.'));
}

function entries(dir: string): string[] {
  try {
    return readdirSync(dir).filter((n) => !n.endsWith('.tmp'));
  } catch {
    return [];
  }
}

/** A batch name from a time: sortable, one per run ("2026-12-11 1430-05"). */
function batchName(now: number, root: string): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, '0');
  const base = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}-${p(d.getSeconds())}`;
  let name = base;
  for (let i = 2; existsSync(path.join(trashRoot(root), name)); i++) name = `${base} (${i})`;
  return name;
}

/**
 * Moves the working files of every chat untouched for `keepDays` into one new batch under
 * .trash\working-files. A chat whose files and artifacts are empty is skipped. Symlinks are left.
 */
export function cleanupWorkingFiles(opts: {
  root: string;
  chats: readonly WorkingChat[];
  keepDays?: number;
  now?: number;
}): CleanupResult {
  const now = opts.now ?? Date.now();
  const cutoff = now - (opts.keepDays ?? WORKING_KEEP_DAYS) * DAY_MS;
  const chats = chatsRoot(opts.root);
  const moves: Manifest['moves'] = [];
  const touched = new Set<string>();
  let batch: string | null = null;
  for (const chat of opts.chats) {
    if (chat.lastUsed > cutoff || !safeRel(chat.folder)) continue;
    for (const sub of WORKING_SUBS) {
      const dir = path.join(chats, ...chat.folder.split('/'), sub);
      for (const name of entries(dir)) {
        const from = path.join(dir, name);
        try {
          if (lstatSync(from).isSymbolicLink()) continue;
        } catch {
          continue;
        }
        batch ??= batchName(now, opts.root);
        const rel = `${chat.folder}/${sub}/${name}`;
        const to = path.join(trashRoot(opts.root), batch, ...rel.split('/'));
        mkdirSync(path.dirname(to), { recursive: true });
        try {
          renameSync(from, to);
        } catch {
          continue; // In use or locked: it stays, and the next run tries again.
        }
        moves.push({
          from: rel,
          to: rel,
          ...(chat.chatId !== undefined ? { chatId: chat.chatId, inChat: `${sub}/${name}` } : {}),
        });
        touched.add(chat.folder);
        // The list is written as it grows, so Undo still finds what moved if a run is cut off.
        writeFileSync(
          path.join(trashRoot(opts.root), batch, MANIFEST),
          JSON.stringify({ at: now, moves } satisfies Manifest),
        );
      }
    }
  }
  return { batch: moves.length ? batch : null, files: moves.length, chats: touched.size };
}

/**
 * The same for the daily run: which of the old chats have anything left is asked off this thread first, because
 * most have nothing, and going through hundreds of folders in one go held up the window.
 */
export async function cleanupWorkingFilesSlowly(opts: {
  root: string;
  chats: () => readonly WorkingChat[];
  keepDays?: number;
  now?: number;
}): Promise<CleanupResult> {
  const now = opts.now ?? Date.now();
  const cutoff = now - (opts.keepDays ?? WORKING_KEEP_DAYS) * DAY_MS;
  const old = opts.chats().filter((c) => c.lastUsed <= cutoff && safeRel(c.folder));
  const left = await eachSlowly(old, async (chat) => {
    for (const sub of WORKING_SUBS) {
      const names = await readdir(path.join(chatsRoot(opts.root), ...chat.folder.split('/'), sub)).catch(() => []);
      if (names.some((n) => !n.endsWith('.tmp'))) return true;
    }
    return false;
  });
  const full = new Set(old.filter((_, i) => left[i]).map((c) => c.folder));
  // The chats as they are now: one may have been used meanwhile, or have another name.
  const chats = full.size ? opts.chats().filter((c) => full.has(c.folder)) : [];
  return cleanupWorkingFiles({ ...opts, chats });
}

/** How much room the files take that a clean-up now would move. Asked off this thread: it is a page to read. */
export async function oldWorkingBytes(
  root: string,
  chats: readonly WorkingChat[],
  now = Date.now(),
): Promise<{ bytes: number; whole: boolean }> {
  const cutoff = now - WORKING_KEEP_DAYS * DAY_MS;
  const sum = { bytes: 0, whole: true };
  const until = Date.now() + 8_000;
  for (const chat of chats) {
    if (chat.lastUsed > cutoff || !safeRel(chat.folder)) continue;
    for (const sub of WORKING_SUBS) {
      const left = until - Date.now();
      if (left <= 0) return { ...sum, whole: false };
      const size = await folderBytes(path.join(chatsRoot(root), ...chat.folder.split('/'), sub), left);
      sum.bytes += size.bytes;
      sum.whole &&= size.whole;
    }
  }
  return sum;
}

function readManifest(root: string, batch: string): Manifest | null {
  try {
    const m = JSON.parse(readFileSync(path.join(trashRoot(root), batch, MANIFEST), 'utf8')) as Manifest;
    return typeof m.at === 'number' && Array.isArray(m.moves) ? m : null;
  } catch {
    return null;
  }
}

/** The newest batch that can still be put back, or null. */
export function lastCleanup(root: string): LastCleanup | null {
  const names = entries(trashRoot(root)).sort().reverse();
  for (const batch of names) {
    const m = readManifest(root, batch);
    if (!m || m.undone || m.moves.length === 0) continue;
    return {
      batch,
      at: m.at,
      files: m.moves.length,
      chats: new Set(m.moves.map((x) => x.from.split('/').slice(0, -2).join('/'))).size,
    };
  }
  return null;
}

/**
 * Puts the newest batch back where each file was. A file whose place is taken again (a new one
 * with the same name) stays in the trash, and is counted as kept. The batch goes once it is empty.
 */
export function undoLastCleanup(
  root: string,
  /** A chat's folder now (relative to chats), or null when it has none or is gone. */
  folderOf: (chatId: number) => string | null = () => null,
): { restored: number; kept: number; batch: string | null } {
  const last = lastCleanup(root);
  if (!last) return { restored: 0, kept: 0, batch: null };
  const m = readManifest(root, last.batch)!;
  const base = path.join(trashRoot(root), last.batch);
  let restored = 0;
  const left: Manifest['moves'] = [];
  for (const move of m.moves) {
    if (!safeRel(move.from) || !safeRel(move.to)) continue;
    const from = path.join(base, ...move.to.split('/'));
    // A chat's folder is renamed with its title: put the file back in the folder it has now.
    const now = move.chatId !== undefined && move.inChat ? folderOf(move.chatId) : null;
    const back = now && safeRel(now) && safeRel(move.inChat!) ? `${now}/${move.inChat}` : move.from;
    const to = path.join(chatsRoot(root), ...back.split('/'));
    if (!existsSync(from)) continue;
    if (existsSync(to)) {
      left.push(move);
      continue;
    }
    try {
      mkdirSync(path.dirname(to), { recursive: true });
      renameSync(from, to);
      restored++;
    } catch {
      left.push(move);
    }
  }
  if (left.length)
    writeFileSync(
      path.join(base, MANIFEST),
      JSON.stringify({ at: m.at, undone: true, moves: left } satisfies Manifest),
    );
  else rmSync(base, { recursive: true, force: true });
  return { restored, kept: left.length, batch: last.batch };
}
