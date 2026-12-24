// Read-only tools for API chats (API keys and Ollama): list, read and search files in the
// chat's own project folder, and nothing else, once I've turned project access on for the chat
// (electron/chat/workspace-grant.ts). Every call is checked here, whatever the model asks:
// - the path must resolve, links followed, to inside the folder (real paths, so 8.3 short names,
//   case and links are all resolved before the check);
// - no drive letters, UNC or device paths, alternate data streams (`file:stream`), Windows device
//   names, or names ending in a dot or space;
// - Nightport's read deny rules apply (secret files, keys, other AIs' sign-ins), and a file whose name
//   says it holds keys or a sign-in is refused whatever the rules are;
// - a file is read through the handle that was checked: it must be a regular file, still at the
//   place that passed, and only that many bytes are read;
// - listing and searching walk a bounded number of entries, folders and bytes.
// Every look at the disk is awaited: a listing alone can take thousands. Something may change between two of
// them, so what counts is asked last (the real place of a file once it is open).
// Nothing is written and nothing runs. No Electron imports.
import type { Dir } from 'node:fs';
import { lstat, open, opendir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { holdsSecrets, type ReadGuard } from './read-guard';

export const WORKSPACE_TOOL_NAMES = ['list_files', 'read_file', 'search_files'] as const;
export type WorkspaceToolName = (typeof WORKSPACE_TOOL_NAMES)[number];

/** What the model is told about each tool (JSON Schema for the arguments). */
export const WORKSPACE_TOOLS: { name: WorkspaceToolName; description: string; schema: Record<string, unknown> }[] = [
  {
    name: 'list_files',
    description:
      "List the files and folders in a folder of the project (relative to the project's root; '.' is the root). Read only.",
    schema: {
      type: 'object',
      properties: { path: { type: 'string', description: "Folder, relative to the project root. Default '.'" } },
    },
  },
  {
    name: 'read_file',
    description: 'Read a text file in the project, by its path relative to the project root. Long files come in parts.',
    schema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        offset: { type: 'integer', description: 'First line to read (0 is the first). Default 0.' },
        limit: { type: 'integer', description: 'How many lines. Default 400, at most 2000.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'search_files',
    description:
      'Search the text of the files in the project (or a folder of it) for a word or phrase, any case. Returns path:line: text.',
    schema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        path: { type: 'string', description: "Folder to search, relative to the project root. Default '.'" },
      },
      required: ['query'],
    },
  },
];

/** Folders no listing or search walks into: build output and other tools' data. */
const SKIP = new Set([
  '.git',
  'node_modules',
  '.vite',
  'out',
  'dist',
  'build',
  '.next',
  '.dart_tool',
  'target',
  '.gradle',
]);
export const WORKSPACE_LIMITS = {
  fileBytes: 2_000_000,
  /** Entries a listing looks at before it stops. */
  listScan: 5000,
  listShown: 500,
  searchFiles: 4000,
  searchFolders: 2000,
  /** Entries a search looks at, in all. */
  searchEntries: 50_000,
  /** Bytes a search reads, in all. */
  searchBytes: 32_000_000,
  hits: 100,
};

export interface WorkspaceToolResult {
  ok: boolean;
  text: string;
}

const fail = (text: string): WorkspaceToolResult => ({ ok: false, text });

/** Windows device names, which are never files whatever the extension. */
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)(\..*)?$/i;

/** Why a model's relative path is refused before it touches the disk, or null. */
function badPath(p: string): string | null {
  if (path.isAbsolute(p) || /^[A-Za-z]:/.test(p) || p.startsWith('\\') || p.startsWith('//'))
    return 'Use a path relative to the project root.';
  if (p.includes('\0')) return 'Use a path relative to the project root.';
  // Alternate data streams (file.txt:secret) and drive-relative paths both use a colon.
  if (p.includes(':')) return "A path can't contain a colon.";
  for (const part of p.split(/[\\/]+/)) {
    if (!part || part === '.' || part === '..') continue;
    if (DEVICE.test(part)) return "That name can't be a file.";
    if (/[. ]$/.test(part)) return "A name can't end in a dot or a space.";
  }
  return null;
}

/** Why the read rules, or its name, keep a file from the model; null when nothing does. Both paths of it count. */
function closed(guard: ReadGuard, asked: string, target: string): string | null {
  if (guard.denied(target, { real: true }) || guard.denied(asked, { real: true }))
    return "That file can't be read (Nightport's read rules).";
  if (holdsSecrets(target) || holdsSecrets(asked))
    return "That file can't be read: files with this name usually hold keys or a sign-in.";
  return null;
}

/**
 * The real, absolute path for a model's path argument (links, 8.3 short names and letter case all resolved by
 * the OS), or why not. Refuses absolute paths, `..` escapes, links that resolve outside the root, and anything
 * the read rules deny.
 */
export async function resolveInside(
  root: string,
  rel: unknown,
  guard: ReadGuard,
): Promise<{ abs: string; realRoot: string } | { error: string }> {
  if (rel !== undefined && typeof rel !== 'string') return { error: 'The path must be text.' };
  const p = (rel ?? '.').trim() || '.';
  const bad = badPath(p);
  if (bad) return { error: bad };
  let realRoot: string;
  try {
    realRoot = await realpath(root);
  } catch {
    return { error: "The project's folder isn't there." };
  }
  const joined = path.resolve(realRoot, p);
  if (!insideOf(realRoot, joined)) return { error: "That's outside the project folder." };
  let target: string;
  try {
    target = await realpath(joined);
  } catch {
    return { error: `There's no ${p} in the project.` };
  }
  // A link inside the folder that points out of it is refused like any other way out.
  if (!insideOf(realRoot, target)) return { error: "That's outside the project folder." };
  const why = closed(guard, joined, target);
  return why ? { error: why } : { abs: target, realRoot };
}

function insideOf(root: string, x: string): boolean {
  const a = process.platform === 'win32' ? root.toLowerCase() : root;
  const b = process.platform === 'win32' ? x.toLowerCase() : x;
  return b === a || b.startsWith(a.endsWith(path.sep) ? a : a + path.sep);
}

const relTo = (realRoot: string, abs: string) => path.relative(realRoot, abs).split(path.sep).join('/') || '.';

function isProbablyText(buf: Buffer): boolean {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return false;
  return true;
}

/**
 * A checked file's bytes, read through one handle: it must be a regular file, at most `max` bytes,
 * and still the same file at the same real place after it was opened (so a file swapped for a
 * link between the check and the read is refused).
 */
async function readChecked(abs: string, max: number): Promise<Buffer | string> {
  const h = await open(abs, 'r').catch(() => null);
  if (!h) return "That file can't be opened.";
  try {
    const st = await h.stat();
    if (!st.isFile()) return "That isn't a regular file.";
    if (st.size > max) return `That file is too big to read here (over ${Math.round(max / 1_000_000)} MB).`;
    const moved = 'That file changed while it was being read.';
    try {
      if ((await realpath(abs)) !== abs) return moved;
      const now = await lstat(abs);
      if (now.ino !== st.ino || now.dev !== st.dev) return moved;
      if ((await realpath(abs)) !== abs) return moved;
    } catch {
      return moved;
    }
    const buf = Buffer.alloc(st.size);
    let got = 0;
    while (got < st.size) {
      const { bytesRead } = await h.read(buf, got, st.size - got, got);
      if (bytesRead <= 0) break;
      got += bytesRead;
    }
    return buf.subarray(0, got);
  } finally {
    await h.close();
  }
}

/** A checked folder, opened to go through some entries at a time: refused when a link took its place since. */
async function opened(dir: string): Promise<Dir> {
  const folder = await opendir(dir, { bufferSize: 128 });
  if ((await realpath(dir).catch(() => null)) === dir) return folder;
  await folder.close();
  throw new Error('That folder changed while it was being read.');
}

/** A folder's entries, one at a time, at most `max` of them. It is closed at the end, however that comes. */
async function* entries(
  folder: Dir,
  max: number,
): AsyncGenerator<{ name: string; dir: boolean; file: boolean; link: boolean }> {
  let i = 0;
  for await (const e of folder) {
    yield { name: e.name, dir: e.isDirectory(), file: e.isFile(), link: e.isSymbolicLink() };
    if (++i >= max) return;
  }
}

export async function runWorkspaceTool(
  root: string,
  guard: ReadGuard,
  name: string,
  args: unknown,
): Promise<WorkspaceToolResult> {
  const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
  const L = WORKSPACE_LIMITS;
  try {
    switch (name) {
      case 'list_files': {
        const r = await resolveInside(root, a.path, guard);
        if ('error' in r) return fail(r.error);
        if (!(await stat(r.abs)).isDirectory()) return fail('That is a file, not a folder: use read_file.');
        const found: { name: string; dir: boolean }[] = [];
        let scanned = 0;
        for await (const e of entries(await opened(r.abs), L.listScan)) {
          scanned++;
          if (SKIP.has(e.name) || holdsSecrets(e.name)) continue;
          const full = path.join(r.abs, e.name);
          if (guard.denied(full, { real: true })) continue;
          // r.abs is the folder's real place, so only a link in it can be somewhere else.
          if (e.link && guard.denied(await realpath(full).catch(() => full), { real: true })) continue;
          found.push({ name: e.name, dir: e.dir });
        }
        found.sort((x, y) => Number(y.dir) - Number(x.dir) || x.name.localeCompare(y.name));
        const shown = found.slice(0, L.listShown).map((e) => (e.dir ? `${e.name}/` : e.name));
        const more =
          found.length > L.listShown || scanned >= L.listScan ? '\n(more not shown: list a smaller folder)' : '';
        return { ok: true, text: `${relTo(r.realRoot, r.abs)}:\n${shown.join('\n') || '(empty)'}${more}` };
      }
      case 'read_file': {
        const r = await resolveInside(root, a.path, guard);
        if ('error' in r) return fail(r.error);
        if ((await stat(r.abs)).isDirectory()) return fail('That is a folder: use list_files.');
        const buf = await readChecked(r.abs, L.fileBytes);
        if (typeof buf === 'string') return fail(buf);
        if (!isProbablyText(buf)) return fail("That file isn't text.");
        const lines = buf.toString('utf8').split(/\r?\n/);
        const offset = Math.max(0, Math.floor(Number(a.offset ?? 0)) || 0);
        const limit = Math.min(2000, Math.max(1, Math.floor(Number(a.limit ?? 400)) || 400));
        const part = lines.slice(offset, offset + limit);
        const end = offset + part.length;
        const note =
          end < lines.length ? `\n(lines ${offset + 1} to ${end} of ${lines.length}; read on with offset ${end})` : '';
        return { ok: true, text: part.map((l, i) => `${offset + i + 1}\t${l}`).join('\n') + note };
      }
      case 'search_files': {
        const q = typeof a.query === 'string' ? a.query.trim().toLowerCase() : '';
        if (!q) return fail('Say what to search for.');
        const r = await resolveInside(root, a.path, guard);
        if ('error' in r) return fail(r.error);
        if (!(await stat(r.abs)).isDirectory()) return fail('Search a folder; read a single file with read_file.');
        const hits: string[] = [];
        let files = 0;
        let folders = 0;
        let seen = 0;
        let bytes = 0;
        let cut = false;
        const budget = () =>
          hits.length < L.hits &&
          files < L.searchFiles &&
          folders < L.searchFolders &&
          seen < L.searchEntries &&
          bytes < L.searchBytes;
        const walk = async (dir: string, folder: Dir): Promise<void> => {
          folders++;
          for await (const e of entries(folder, L.searchEntries - seen)) {
            seen++;
            if (!budget()) {
              cut = true;
              return;
            }
            if (SKIP.has(e.name) || holdsSecrets(e.name)) continue;
            const full = path.join(dir, e.name);
            // Links are not followed in a search: a link out of the folder can't be walked into.
            if (e.link || guard.denied(full, { real: true })) continue;
            if (e.dir) {
              // Gone since it was listed, or closed to me: the rest is searched.
              const inner = await opened(full).catch(() => null);
              if (inner) await walk(full, inner);
            } else if (e.file) {
              files++;
              // Read only when its real place is this path, the one the rules were asked about.
              const buf = await readChecked(full, L.fileBytes);
              if (typeof buf === 'string' || !isProbablyText(buf)) continue;
              bytes += buf.length;
              const lines = buf.toString('utf8').split(/\r?\n/);
              for (let i = 0; i < lines.length && hits.length < L.hits; i++)
                if (lines[i]!.toLowerCase().includes(q))
                  hits.push(`${relTo(r.realRoot, full)}:${i + 1}: ${lines[i]!.trim().slice(0, 200)}`);
            }
          }
          if (seen >= L.searchEntries) cut = true;
        };
        await walk(r.abs, await opened(r.abs));
        if (!hits.length)
          return { ok: true, text: cut ? 'No matches in the part searched (the folder is large).' : 'No matches.' };
        return { ok: true, text: hits.join('\n') + (hits.length >= L.hits || cut ? '\n(more not shown)' : '') };
      }
      default:
        return fail(`There's no tool called ${name}.`);
    }
  } catch {
    // The OS's own message can name paths outside the project: a plain sentence instead.
    return fail("Couldn't do that in the project folder.");
  }
}
