// The Nightport folder: one folder per chat with its transcript (named after the folder, so
// Obsidian shows real names), my own notes.md, the files I attach (files\), what the models make
// (artifacts\) and its tool log (logs\). The database stays the index; this is the copy I can open.
// Nothing here needs Electron, so it's unit tested on Node.
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { lstat, mkdir, readFile, readdir, realpath, rm, rmdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Logger } from '../log';
import { type SmallFiles, writtenHere } from '../small-files';
import type { ListFolderInfo } from '../providers/types';
import {
  PROVIDER_NAMES,
  type AttachmentInfo,
  type Chat,
  type ChatFileEntry,
  type ChatFiles,
  type FilePreview,
  type ProjectFolder,
} from '../shared/types';
import { Attachments } from '../store/attachments';
import type { History } from '../store/history';
import { isWritten, madeEntries, WrittenFiles, writtenPaths } from './made-files';
import { redactValue } from '../store/redact';
import { type Store, UserError } from '../store/repo';
import {
  createOnce,
  fromSqlUtc,
  localIso,
  noteLink,
  vaultName,
  vaultRel,
  writeIfChanged,
  writeIfChangedAsync,
  writeNote,
  writeNotePartsAsync,
} from '../vault/markdown';
import { VAULT } from '../vault/layout';
import { isLegacyTranscript, transcriptMarkdown, transcriptName, transcriptParts } from '../vault/transcript';
import { inertFile } from '../vault/inert';
import { STEP_INPUT_CHARS } from '../memory/export';
import { insideFolder } from './inside';
import { NOT_OPENED, opensInApp } from '../shared/file-kinds';
import { onNetwork } from './links';
import { isPhoneSecretPath } from '../link/phone-safe';

export { insideFolder };

export const LIMITS = {
  filesPerMessage: 10,
  fileBytes: 20 * 1024 * 1024,
  previewText: 512 * 1024,
  previewHtml: 1024 * 1024,
  previewImage: 10 * 1024 * 1024,
  previewPdf: 30 * 1024 * 1024,
  snippet: 2 * 1024 * 1024,
  toolLog: 5 * 1024 * 1024,
} as const;

/**
 * How many of a chat's messages and steps are read at once for its transcript (a few ms of work), and
 * how long to rest after each, as a multiple of what it took. A long chat is a second of work after
 * every answer: in one stretch, several chats' worth held up every key typed meanwhile.
 */
const TRANSCRIPT_PAGE = 40;
const TRANSCRIPT_REST = 3;

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

const TEXT_EXT = new Set(
  (
    '.txt .md .markdown .csv .tsv .json .jsonl .yaml .yml .toml .xml .html .htm .css .scss .js .jsx .mjs .cjs .ts .tsx ' +
    '.py .rs .go .java .kt .cs .cpp .cc .c .h .hpp .rb .php .sh .ps1 .bat .sql .ini .cfg .log .dart .swift .vue .svelte .lua .luau .r'
  ).split(' '),
);

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);

const LANG_EXT: Record<string, string> = {
  html: 'html',
  xml: 'xml',
  svg: 'svg',
  css: 'css',
  js: 'js',
  javascript: 'js',
  jsx: 'jsx',
  ts: 'ts',
  typescript: 'ts',
  tsx: 'tsx',
  json: 'json',
  md: 'md',
  markdown: 'md',
  py: 'py',
  python: 'py',
  sh: 'sh',
  bash: 'sh',
  powershell: 'ps1',
  ps1: 'ps1',
  sql: 'sql',
  yaml: 'yaml',
  yml: 'yaml',
  csv: 'csv',
  mermaid: 'mmd',
  rust: 'rs',
  go: 'go',
  java: 'java',
  csharp: 'cs',
  cs: 'cs',
  c: 'c',
  cpp: 'cpp',
  dart: 'dart',
};

export function mimeOf(name: string): string {
  const ext = path.extname(name).toLowerCase();
  return MIME[ext] ?? (TEXT_EXT.has(ext) ? 'text/plain' : 'application/octet-stream');
}

export const isTextName = (name: string) => TEXT_EXT.has(path.extname(name).toLowerCase());

/**
 * `<date> <title> (<id>)`: sorts by date, reads like the chat, and is unique. The date is the day
 * the chat started where I am (local time, like every other date in the vault), not in UTC, so a
 * chat from 8 in the evening isn't named for tomorrow. Characters that break Obsidian links or
 * Gemini's folder list are left out (vaultName).
 */
export function folderName(chat: Pick<Chat, 'id' | 'title' | 'createdAt'>): string {
  const title = vaultName(chat.title, 60) || 'chat';
  return `${localIso(fromSqlUtc(chat.createdAt)).slice(0, 10)} ${title} (${chat.id})`;
}

/**
 * A sidebar folder's directory under chats\: its name, safe for Windows, Obsidian links and Claude
 * Code's rules (no parentheses or braces). A second folder of the same name gets `-<id>`.
 */
export function listFolderDirName(
  folder: Pick<ProjectFolder, 'id' | 'name'>,
  all: readonly Pick<ProjectFolder, 'id' | 'name'>[],
): string {
  const clean = (n: string) => vaultName(n.replace(/[(){}]/g, ' '), 60) || 'Folder';
  const base = clean(folder.name);
  const taken = all.some((f) => f.id < folder.id && clean(f.name).toLowerCase() === base.toLowerCase());
  return taken ? `${base}-${folder.id}` : base;
}

/** The note in each sidebar folder's directory that lists its chats. */
export const FOLDER_NOTE = 'README.md';

const OUR_FOLDER_NOTE = /^---\n[\s\S]*?^switchboard: folder$/m;

/** True for a directory holding a folder note Nightport wrote. */
function isFolderNoteDir(dir: string): boolean {
  try {
    return OUR_FOLDER_NOTE.test(readFileSync(path.join(dir, FOLDER_NOTE), 'utf8'));
  } catch {
    return false;
  }
}

/** The same without holding up the window. */
async function isFolderNoteDirSoon(dir: string): Promise<boolean> {
  try {
    return OUR_FOLDER_NOTE.test(await readFile(path.join(dir, FOLDER_NOTE), 'utf8'));
  } catch {
    return false;
  }
}

/** The folder in each sidebar folder's directory that all its chats may write in. */
export const SHARED_DIR = 'shared';
/** True for a shared folder nobody has put anything in. */
export function sharedUntouched(shared: string): boolean {
  try {
    return readdirSync(shared).length === 0;
  } catch {
    return false;
  }
}

/** One file as the folder note lists it. */
export interface FolderNoteFile {
  /** Relative to the sidebar folder's directory (`2026-11-25 Marketing (6)/artifacts/plan.html`). */
  path: string;
  chatId: number | null;
  size: number;
  modifiedAt: string;
}

/** How many files the folder note lists; the rest are counted. */
const NOTE_FILES = 40;

const sizeWords = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/** One chat as the folder note lists it. */
export interface FolderNoteChat {
  id: number;
  title: string;
  /** Relative to chats\ (`Skylark/2026-11-25 Marketing (6)`). */
  folder: string;
  who: string;
  cwd: string;
  activeAt: string | null;
  createdAt: string;
}

/**
 * The folder note: which sidebar folder this is, that its chats belong together, where each one's
 * transcript is, and how to reach the others. Rewritten by Nightport; my edits there don't last.
 */
export function folderNoteMarkdown(
  name: string,
  chats: readonly FolderNoteChat[],
  extra: { id?: number; files?: readonly FolderNoteFile[] } = {},
): string {
  const day = (sql: string | null) => (sql ? localIso(fromSqlUtc(sql)).slice(0, 10) : null);
  const files = [...(extra.files ?? [])].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  const fileLines = files.slice(0, NOTE_FILES).map((f) => {
    const when = localIso(new Date(f.modifiedAt)).slice(0, 16).replace('T', ' ');
    return `- \`${f.path}\` (${f.chatId === null ? 'shared' : `chat ${f.chatId}`}, ${when}, ${sizeWords(f.size)})`;
  });
  const lines = chats.map((c) => {
    const leaf = path.posix.basename(c.folder);
    const last = day(c.activeAt) ?? day(c.createdAt);
    return (
      `- **${c.title.replace(/[*_`[\]]/g, '')}** (chat ${c.id}): ${c.who}, works in \`${c.cwd}\`` +
      `${last ? `, last active ${last}` : ''}. Its folder: \`${leaf}\`, transcript ${noteLink(`${VAULT.chats}/${c.folder}/${leaf}.md`)}.`
    );
  });
  return [
    '---',
    `title: ${JSON.stringify(name)}`,
    'switchboard: folder',
    ...(extra.id === undefined ? [] : [`folder_id: ${extra.id}`]),
    'generated: true',
    'tags: [switchboard/folder]',
    '---',
    `# ${name}`,
    '',
    '<!-- Nightport writes this file and rewrites it whenever a chat here changes; edits here are lost. -->',
    '',
    `These chats are all in the user's **${name}** folder in Nightport: they belong to the same work. ` +
      "Each one's folder sits beside this file, with its transcript (named after the folder), the user's notes.md, " +
      "the files the user attached (files) and what the models made (artifacts). Read another chat's transcript to see " +
      'what it knows or has done before repeating it. Claude, Codex and Gemini chats can also send one a message with ' +
      'message_chat.',
    '',
    `The \`${SHARED_DIR}\` folder here belongs to all of them: a file every chat should use (the current plan, the latest build) goes there.`,
    '',
    `## Chats (${chats.length})`,
    '',
    ...lines,
    '',
    ...(extra.files === undefined
      ? []
      : [
          `## Files (${files.length})`,
          '',
          'What is in the shared folder, what the chats made (artifacts) and what was attached (files), newest first. Paths are from this folder.',
          '',
          ...(fileLines.length ? fileLines : ['None yet.']),
          ...(files.length > NOTE_FILES
            ? [`- and ${files.length - NOTE_FILES} older ones, in each chat's folder.`]
            : []),
          '',
        ]),
  ].join('\n');
}

/** Resolves symlinks, junctions and Windows short names on the existing prefix of `p`. */
function realExisting(p: string): string {
  let cur = p;
  const tail: string[] = [];
  while (!existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) return p;
    tail.unshift(path.basename(cur));
    cur = parent;
  }
  try {
    return path.join(realpathSync.native(cur), ...tail);
  } catch {
    return p;
  }
}

/** realExisting for work in the background: a busy PC can take half a second over one such question. */
async function realExistingSoon(p: string): Promise<string> {
  const tail: string[] = [];
  for (let cur = p; ; cur = path.dirname(cur)) {
    try {
      return path.join(await realpath(cur), ...tail);
    } catch {
      if (path.dirname(cur) === cur) return p;
      tail.unshift(path.basename(cur));
    }
  }
}

/** Strips trailing dots and spaces from each segment (Windows opens `.env ` or `.env.` as `.env`). */
function trimWinPath(p: string): string {
  const { root } = path.parse(p);
  const rest = p
    .slice(root.length)
    .split(/[\\/]+/)
    .filter(Boolean)
    .map((s) => s.replace(/[. ]+$/, ''));
  return path.join(root, ...rest).toLowerCase();
}

/** The folders refusedSource checks against, with their real paths. Worked out once for many files. */
interface OffLimits {
  homes: string[];
  secrets: string[];
  accounts: string[];
}

function offLimits(home: string, secretDirs: readonly string[], accountDirs: readonly string[]): OffLimits {
  const both = (d: string) => {
    const r = path.resolve(d);
    return [...new Set([r, realExisting(r)].map(trimWinPath))];
  };
  return { homes: both(home), secrets: secretDirs.flatMap(both), accounts: accountDirs.flatMap(both) };
}

/** offLimits for work in the background. */
async function offLimitsSoon(
  home: string,
  secretDirs: readonly string[],
  accountDirs: readonly string[],
): Promise<OffLimits> {
  const both = async (dirs: readonly string[]) => {
    const out: string[] = [];
    for (const d of dirs) {
      const r = path.resolve(d);
      out.push(...new Set([r, await realExistingSoon(r)].map(trimWinPath)));
    }
    return out;
  };
  return { homes: await both([home]), secrets: await both(secretDirs), accounts: await both(accountDirs) };
}

/**
 * Why a file must not be attached, or null. Other tools' credential files, SSH and cloud keys, and
 * .env files stay out: attaching sends a file's contents to a model.
 */
export function refusedSource(
  file: string,
  home = os.homedir(),
  secretDirs: readonly string[] = [],
  accountDirs: readonly string[] = [],
): string | null {
  return refusedFile(file, offLimits(home, secretDirs, accountDirs));
}

/** What refuses a path by its form alone, or null. */
function oddPath(file: string, resolved: string): string | null {
  if (/^[\\/]{2}[?.][\\/]/.test(file)) return "Device paths can't be attached.";
  // A colon after the drive is an NTFS stream on Windows; elsewhere it is an ordinary file name.
  if (process.platform === 'win32' && resolved.slice(path.parse(resolved).root.length).includes(':'))
    return "Alternate data streams can't be attached.";
  return null;
}

/** refusedSource, against folders already worked out. */
function refusedFile(file: string, off: OffLimits): string | null {
  const resolved = path.resolve(file);
  const odd = oddPath(file, resolved);
  if (odd) return odd;
  const real = realExisting(resolved);
  return refusedAt(real === resolved ? [resolved] : [resolved, real], off);
}

/** refusedFile for lists put together in the background. */
async function refusedFileSoon(file: string, off: OffLimits): Promise<string | null> {
  const resolved = path.resolve(file);
  const odd = oddPath(file, resolved);
  if (odd) return odd;
  const real = await realExistingSoon(resolved);
  return refusedAt(real === resolved ? [resolved] : [resolved, real], off);
}

/** The same for a file whose real path is known: nothing on the disk is looked up. */
function refusedAt(candidates: readonly string[], { homes, secrets, accounts }: OffLimits): string | null {
  for (const candidate of candidates) {
    const p = trimWinPath(candidate);
    const under = (d: string) => p === d || p.startsWith(`${d}${path.sep}`);
    if (secrets.some((d) => under(d))) return "Nightport's keys and sign-ins can't be attached.";
    // In a Claude account's folder, only its sign-in is off limits (the rest is shared, as Claude reads it).
    for (const root of accounts) {
      if (!under(root)) continue;
      const parts = path.relative(root, p).split(path.sep);
      const base = parts.at(-1) ?? '';
      if (
        base === '.credentials.json' ||
        base.startsWith('.claude.json') ||
        (parts.length === 2 && /^settings.*\.json$/.test(base)) ||
        parts[1] === 'backups'
      )
        return "A Claude account's sign-in can't be attached.";
    }
    for (const h of homes) {
      if (['.ssh', '.aws', '.gnupg', '.azure'].some((d) => under(path.join(h, d))))
        return "Files from your key folders (.ssh, .aws and the like) can't be attached.";
      const creds = ['.claude/.credentials.json', '.codex/auth.json', '.gemini/oauth_creds.json'].map((f) =>
        trimWinPath(path.join(h, f)),
      );
      if (creds.includes(p)) return "Another tool's sign-in file can't be attached.";
    }
    const base = path.basename(p);
    if (base === '.env' || (base.startsWith('.env.') && !/\.(example|sample|template)$/.test(base)))
      return ".env files can't be attached; they usually hold secrets.";
  }
  return null;
}

/** A free file name in `dir`: name, then "name (2)", "name (3)"... */
function freeName(dir: string, name: string): string {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length) || 'file';
  let candidate = name;
  for (let n = 2; existsSync(path.join(dir, candidate)); n++) candidate = `${stem} (${n})${ext}`;
  return candidate;
}

function cleanName(name: string, fallback: string): string {
  const ext = path
    .extname(name)
    .toLowerCase()
    .replace(/[^a-z0-9.]/g, '');
  const stem = vaultName(name.slice(0, name.length - path.extname(name).length));
  return `${stem || fallback}${ext}`;
}

/** Each chat's notes.md starts with this hint, which Obsidian's reading view hides. */
export const CHAT_NOTES_TEMPLATE =
  '<!-- Your own notes on this chat. Nightport never writes this file after making it. -->\n';

/** A transcript another program holds for a moment is tried this often, a second apart. */
const TRANSCRIPT_TRIES = 3;
const BUSY_FILE = new Set(['ENOENT', 'EPERM', 'EACCES', 'EBUSY']);

/** What every chat's folder has in it. */
const CHAT_PARTS = ['files', 'artifacts', 'logs'];
/**
 * A folder found whole this lately is taken to be so: with many chats at work this was asked several times a
 * second, and each question waits for the disk.
 */
const LOOKED_MS = 30_000;
/** The key folders' real paths are worked out again after this long. */
const OFF_LIMITS_MS = 60_000;

export class ChatFolders {
  readonly attachments: Attachments;
  private readonly files: SmallFiles;
  /** Chats whose transcript waits to be written, and the one being written. One at a time. */
  private readonly transcriptsWaiting = new Map<number, { done: Promise<void>; finish: () => void }>();
  private transcriptNow: { chatId: number; done: Promise<void>; stop: boolean } | null = null;
  /** Folder notes to write soon, by folder id; 'all' is every one, and the clean-up. */
  private readonly pendingFolderNotes = new Map<number | 'all', ReturnType<typeof setTimeout>>();
  private folderNotesGoing = false;
  private readonly writtenFiles: WrittenFiles;
  /** When a chat's folder, or a sidebar folder's shared one, was last found whole (LOOKED_MS). */
  private readonly looked = new Map<string, number>();
  private keyFolders: { at: number; off: Promise<OffLimits> } | null = null;

  constructor(
    private readonly deps: {
      root: string;
      store: Store;
      history: History;
      log: Logger;
      attachments: Attachments;
      /** After a chat's folder (and transcript) took a new name: index notes and links follow it. */
      onRenamed?(chatId: number, from: string, to: string): void;
      /** After a transcript was written: the project's index note stays current, however the chat was made. */
      onWritten?(chat: Chat): void;
      /** Folders whose files are never attached: Nightport's keys and the Claude accounts' sign-ins. */
      secretDirs?: string[];
      /** The Claude accounts' folders: only their sign-ins are refused. */
      accountDirs?: string[];
      /** Who writes the tool logs: a thread of its own in the app. */
      files?: SmallFiles;
      /** The project's index note, relative to the vault (projects/<name>.md). */
      projectIndex?(projectId: number): string;
      /** Who answers a chat, in words, for the folder note ("Claude (work)"). */
      who?(chat: Chat): string;
    },
  ) {
    this.attachments = deps.attachments;
    this.files = deps.files ?? writtenHere;
    this.writtenFiles = new WrittenFiles(deps.history);
  }

  get root(): string {
    return this.deps.root;
  }

  private get chatsDir(): string {
    return path.join(this.deps.root, 'chats');
  }

  /** A chat folder's full path from its name relative to chats\ (which may hold its sidebar folder). */
  private abs(rel: string): string {
    return path.join(this.chatsDir, ...rel.split('/'));
  }

  /** Every sidebar folder with its directory name under chats\. */
  private listFolderDirs(): { folder: ProjectFolder; dir: string }[] {
    const all = this.deps.store.listFolders();
    return all.map((folder) => ({ folder, dir: listFolderDirName(folder, all) }));
  }

  /** Where a chat's folder belongs, relative to chats\: inside its sidebar folder's directory when it's filed in one. */
  wantedFolder(chat: Chat): string {
    // A huddle's own chat stays in its hidden folder (handlers.ts huddleChat), never moved into view.
    if (chat.folder?.startsWith('.huddles/')) return chat.folder;
    const leaf = folderName(chat);
    if (chat.listFolderId === null) return leaf;
    const f = this.listFolderDirs().find((x) => x.folder.id === chat.listFolderId);
    return f ? `${f.dir}/${leaf}` : leaf;
  }

  /**
   * The sidebar folder a chat is filed in, as a model is told about it: its name, its directory, and
   * the note listing its chats. Null when the chat isn't filed or its folder hasn't moved there yet.
   */
  listFolderOf(chat: Chat): ListFolderInfo | null {
    if (chat.listFolderId === null || !chat.folder) return null;
    const f = this.listFolderDirs().find((x) => x.folder.id === chat.listFolderId);
    if (!f || !chat.folder.startsWith(`${f.dir}/`)) return null;
    const dir = path.join(this.chatsDir, f.dir);
    const shared = this.ensureShared(dir);
    return {
      name: f.folder.name,
      dir,
      note: path.join(dir, FOLDER_NOTE),
      ...(shared ? { shared } : {}),
    };
  }

  /**
   * A sidebar folder's shared folder, made if missing. What is in it is never touched. Null when
   * it can't be made.
   */
  private ensureShared(dir: string): string | null {
    const shared = path.join(dir, SHARED_DIR);
    if (this.justLooked(shared)) return shared;
    try {
      mkdirSync(shared, { recursive: true });
      this.looked.set(shared, performance.now());
      return shared;
    } catch {
      return null;
    }
  }

  private justLooked(dir: string): boolean {
    const at = this.looked.get(dir);
    return at !== undefined && performance.now() - at < LOOKED_MS;
  }

  /** A sidebar folder's chats as its note lists them. One whose project was removed can't be opened: left out. */
  private noteChats(chats: readonly Chat[]): FolderNoteChat[] {
    return chats.flatMap((c) => {
      let cwd = c.worktreePath;
      try {
        cwd ??= this.deps.store.getProject(c.projectId).path;
      } catch {
        return [];
      }
      const who = this.deps.who?.(c) ?? PROVIDER_NAMES[c.provider];
      return [{ id: c.id, title: c.title, folder: c.folder!, who, cwd, activeAt: c.activeAt, createdAt: c.createdAt }];
    });
  }

  /** Every file the chats of a sidebar folder made or were given, and what is in its shared folder. */
  private folderFiles(full: string, chats: readonly { id: number; folder: string }[]): FolderNoteFile[] {
    const out: FolderNoteFile[] = [];
    const add = (dir: string, rel: string, chatId: number | null) => {
      const found: ChatFileEntry[] = [];
      this.walk(dir, rel, found);
      for (const f of found) out.push({ path: f.path, chatId, size: f.size, modifiedAt: f.modifiedAt });
    };
    add(path.join(full, SHARED_DIR), SHARED_DIR, null);
    for (const c of chats) {
      const leaf = path.posix.basename(c.folder);
      for (const sub of ['artifacts', 'files']) add(path.join(this.abs(c.folder), sub), `${leaf}/${sub}`, c.id);
    }
    return out;
  }

  /** Async version of folderFiles so background folder-note updates never block the main UI thread. */
  private async folderFilesAsync(
    full: string,
    chats: readonly { id: number; folder: string }[],
  ): Promise<FolderNoteFile[]> {
    const out: FolderNoteFile[] = [];
    const add = async (dir: string, rel: string, chatId: number | null) => {
      const found: ChatFileEntry[] = [];
      await this.walkAsync(dir, rel, found);
      for (const f of found) out.push({ path: f.path, chatId, size: f.size, modifiedAt: f.modifiedAt });
    };
    await add(path.join(full, SHARED_DIR), SHARED_DIR, null);
    for (const c of chats) {
      const leaf = path.posix.basename(c.folder);
      for (const sub of ['artifacts', 'files']) await add(path.join(this.abs(c.folder), sub), `${leaf}/${sub}`, c.id);
    }
    return out;
  }

  /** Debounces async folder-note updates per sidebar folder so multiple chats finishing together walk disk once. */
  scheduleFolderNotes(only?: number | null, delayMs = 1500): void {
    if (only === null) return;
    const key = only ?? 'all';
    const prev = this.pendingFolderNotes.get(key);
    if (prev) clearTimeout(prev);
    const t = setTimeout(() => {
      this.pendingFolderNotes.delete(key);
      // One after the other: on a busy disk one can take longer than the rest between two.
      if (this.folderNotesGoing) return this.scheduleFolderNotes(only, delayMs);
      this.folderNotesGoing = true;
      void this.writeFolderNotesAsync(only).finally(() => (this.folderNotesGoing = false));
    }, delayMs);
    t.unref?.();
    this.pendingFolderNotes.set(key, t);
  }

  /** writeFolderNotes without holding up the window while the folders are read. */
  async writeFolderNotesAsync(only?: number): Promise<void> {
    try {
      const dirs = this.listFolderDirs();
      for (const { folder, dir } of dirs) {
        if (only !== undefined && folder.id !== only) continue;
        const chats = this.deps.store.listChatsInListFolder(folder.id).filter((c) => c.folder && c.activeAt);
        const full = path.join(this.chatsDir, dir);
        if (!chats.length) {
          await this.dropFolderDirSoon(full);
          continue;
        }
        await mkdir(full, { recursive: true });
        await mkdir(path.join(full, SHARED_DIR), { recursive: true }).catch(() => undefined);
        const listed = this.noteChats(chats);
        const files = await this.folderFilesAsync(full, listed);
        // Renamed or removed while its files were read: that change writes the note itself.
        if (this.listFolderDirs().find((d) => d.folder.id === folder.id)?.dir !== dir) continue;
        await writeIfChangedAsync(
          path.join(full, FOLDER_NOTE),
          folderNoteMarkdown(folder.name, listed, { id: folder.id, files }),
        );
      }
      if (only === undefined) await this.cleanFolderDirsSoon();
    } catch (e) {
      this.deps.log.warn('folder_notes_failed', { error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** The app is closing: background writes stop where they are, as flushPendingSync does them whole. */
  private closing = false;

  /**
   * On the way out, before the database closes: transcripts still being written in the background and
   * folder notes still waiting are written now.
   */
  flushPendingSync(): void {
    this.closing = true;
    this.writeToolLogs();
    const unwritten = new Set(this.transcriptsWaiting.keys());
    if (this.transcriptNow && !this.transcriptNow.stop) unwritten.add(this.transcriptNow.chatId);
    for (const id of unwritten) this.writeTranscript(id);
    const ids = [...this.pendingFolderNotes.keys()];
    for (const [, t] of this.pendingFolderNotes) clearTimeout(t);
    this.pendingFolderNotes.clear();
    if (ids.includes('all')) this.writeFolderNotes();
    else for (const id of ids) this.writeFolderNotes(id as number);
  }

  /**
   * A sidebar folder renamed in Nightport gets a new directory, and its chats move one by one. Its
   * shared folder follows: moved whole when the new place has none of its own yet (or only an
   * empty one). Anything else stays where it is, so nothing is ever written over.
   */
  private adoptShared(oldDir: string, dirs: readonly { folder: ProjectFolder; dir: string }[]): void {
    const from = path.join(oldDir, SHARED_DIR);
    if (!existsSync(from)) return;
    let id: number | null = null;
    try {
      const m = /^folder_id: (\d+)$/m.exec(readFileSync(path.join(oldDir, FOLDER_NOTE), 'utf8'));
      id = m ? Number(m[1]) : null;
    } catch {
      return;
    }
    const now = dirs.find((d) => d.folder.id === id);
    if (!now) return;
    const to = path.join(this.chatsDir, now.dir, SHARED_DIR);
    try {
      if (existsSync(to)) {
        if (!sharedUntouched(to)) return;
        rmSync(to, { recursive: true, force: true });
      }
      mkdirSync(path.dirname(to), { recursive: true });
      renameSync(from, to);
      this.looked.delete(from);
    } catch (e) {
      this.deps.log.warn('shared_folder_move_failed', { error: e instanceof Error ? e.message : String(e) });
    }
  }

  /**
   * Each sidebar folder's note (README.md in its directory), listing its chats. `only`: just that
   * folder's. A directory whose sidebar folder is gone, renamed or empty is removed once nothing
   * but its note is left in it. Never throws.
   */
  writeFolderNotes(only?: number | null): void {
    if (only === null) return;
    try {
      const dirs = this.listFolderDirs();
      for (const { folder, dir } of dirs) {
        if (only !== undefined && folder.id !== only) continue;
        // Chats with something said in them: a new chat left empty isn't one of the folder's yet.
        const chats = this.deps.store.listChatsInListFolder(folder.id).filter((c) => c.folder && c.activeAt);
        const full = path.join(this.chatsDir, dir);
        if (!chats.length) {
          this.dropFolderDir(full);
          continue;
        }
        mkdirSync(full, { recursive: true });
        const listed = this.noteChats(chats);
        this.ensureShared(full);
        writeIfChanged(
          path.join(full, FOLDER_NOTE),
          folderNoteMarkdown(folder.name, listed, { id: folder.id, files: this.folderFiles(full, listed) }),
        );
      }
      if (only !== undefined) return;
      this.cleanFolderDirs(dirs);
    } catch (e) {
      this.deps.log.warn('folder_notes_failed', { error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Directories no sidebar folder has any more (renamed or removed): gone once only the note is in them. */
  private cleanFolderDirs(dirs: readonly { folder: ProjectFolder; dir: string }[]): void {
    const wanted = new Set(dirs.map((d) => d.dir.toLowerCase()));
    for (const name of readdirSync(this.chatsDir)) {
      if (wanted.has(name.toLowerCase())) continue;
      const full = path.join(this.chatsDir, name);
      if (!isFolderNoteDir(full)) continue;
      this.adoptShared(full, dirs);
      this.dropFolderDir(full);
    }
  }

  /** cleanFolderDirs without holding up the window: it reads a note for every chat that is in no folder. */
  private async cleanFolderDirsSoon(): Promise<void> {
    for (const name of await readdir(this.chatsDir)) {
      const wanted = (dirs: readonly { dir: string }[]) => dirs.some((d) => d.dir.toLowerCase() === name.toLowerCase());
      if (wanted(this.listFolderDirs())) continue;
      const full = path.join(this.chatsDir, name);
      if (!(await isFolderNoteDirSoon(full))) continue;
      // As the folders are named now: one may have been renamed meanwhile.
      const dirs = this.listFolderDirs();
      if (wanted(dirs)) continue;
      this.adoptShared(full, dirs);
      await this.dropFolderDirSoon(full);
    }
  }

  /** dropFolderDir without holding up the window. A folder something was put in meanwhile stays: rmdir refuses it. */
  private async dropFolderDirSoon(dir: string): Promise<void> {
    try {
      const names = await readdir(dir);
      if (names.some((n) => n !== FOLDER_NOTE && n !== SHARED_DIR)) return;
      if (names.includes(SHARED_DIR)) {
        this.looked.delete(path.join(dir, SHARED_DIR));
        await rmdir(path.join(dir, SHARED_DIR));
      }
      await rm(path.join(dir, FOLDER_NOTE), { force: true });
      await rmdir(dir);
    } catch {
      // Not there, not empty, or Windows holds it: the next pass tries again.
    }
  }

  /** Removes a sidebar folder's directory when nothing but its note is in it. */
  private dropFolderDir(dir: string): void {
    try {
      const names = readdirSync(dir);
      if (names.some((n) => n !== FOLDER_NOTE && n !== SHARED_DIR)) return;
      // A shared folder with anything of mine or a chat's in it keeps the directory.
      if (names.includes(SHARED_DIR)) {
        if (!sharedUntouched(path.join(dir, SHARED_DIR))) return;
        this.looked.delete(path.join(dir, SHARED_DIR));
        rmSync(path.join(dir, SHARED_DIR), { recursive: true, force: true });
      }
      rmSync(path.join(dir, FOLDER_NOTE), { force: true });
      rmdirSync(dir);
    } catch {
      // Not there, or Windows holds it: the next pass tries again.
    }
  }

  /** Makes the top level: chats and library (the vault adds its own folders, see vault/vault.ts). */
  init(): void {
    mkdirSync(this.chatsDir, { recursive: true });
    mkdirSync(path.join(this.deps.root, VAULT.library), { recursive: true });
  }

  /** Where the chat's folder is, whether or not it has been made: the disk isn't asked. */
  dirOf(chatId: number, chat = this.deps.store.getChat(chatId)): string {
    if (!chat.folder) chat = this.deps.store.setChatFolder(chat.id, this.wantedFolder(chat));
    return this.abs(chat.folder!);
  }

  /** The same for a chat that may be archived: what its last turn left to write is still written. */
  private readonly dirOfAny = (chatId: number) => this.dirOf(chatId, this.deps.store.getChatOrArchived(chatId));

  /** The chat's folder, made with files, artifacts, logs and a notes.md if missing. */
  ensure(chatId: number, where = (id: number) => this.dirOf(id)): string {
    const dir = where(chatId);
    // One question that answers for the folder too. A model is told of artifacts, and code is saved there.
    if (this.justLooked(dir) && existsSync(path.join(dir, 'artifacts'))) return dir;
    for (const sub of CHAT_PARTS) mkdirSync(path.join(dir, sub), { recursive: true });
    createOnce(path.join(dir, 'notes.md'), CHAT_NOTES_TEMPLATE);
    this.looked.set(dir, performance.now());
    return dir;
  }

  /**
   * ensure() for work in the background: the disk is only asked, and not while the window waits. What is missing
   * is made by ensure() itself, in one go, so a folder renamed meanwhile isn't made again under its old name.
   */
  private async ensureSoon(chatId: number, where = (id: number) => this.dirOf(id)): Promise<string> {
    const dir = where(chatId);
    if (this.justLooked(dir)) return dir;
    for (const name of [...CHAT_PARTS, 'notes.md'])
      if (!(await lstat(path.join(dir, name)).catch(() => null))) {
        this.looked.delete(dir);
        return this.ensure(chatId, where);
      }
    this.looked.set(dir, performance.now());
    return dir;
  }

  /**
   * A chat's folder as it is, without making it: null when there is none. `mine` says whether
   * anything in it is mine (a file added, an artifact, notes written, anything else put there)
   * rather than only what Nightport made (the empty subfolders, the notes template, the transcript).
   */
  existing(chat: Pick<Chat, 'folder'>): { dir: string; mine: boolean } | null {
    if (!chat.folder) return null;
    const dir = this.abs(chat.folder);
    if (!existsSync(dir)) return null;
    const transcript = transcriptName(path.posix.basename(chat.folder));
    const ours = new Set(['files', 'artifacts', 'logs', 'notes.md', 'chat.md', transcript]);
    // The transcript half written. Only that: any other name ending in .tmp may be mine.
    const halfWritten = (name: string) => name.startsWith(`${transcript}.`) && name.endsWith('.tmp');
    const has = (sub: string) => {
      try {
        return readdirSync(path.join(dir, sub)).length > 0;
      } catch {
        return false;
      }
    };
    const plain = (s: string) => s.replace(/\r\n/g, '\n').trim();
    let notes = CHAT_NOTES_TEMPLATE;
    try {
      notes = readFileSync(path.join(dir, 'notes.md'), 'utf8');
    } catch {
      // No notes.md: nothing of mine there.
    }
    const mine =
      readdirSync(dir).some((name) => !ours.has(name) && !halfWritten(name)) ||
      has('files') ||
      has('artifacts') ||
      has('logs') ||
      plain(notes) !== plain(CHAT_NOTES_TEMPLATE);
    return { dir, mine };
  }

  /** The chat's folder relative to the vault (chats/<folder>), making it if needed. */
  folderRel(chatId: number): string {
    return vaultRel(this.deps.root, this.ensure(chatId));
  }

  /** The transcript's full path. */
  transcriptPath(chatId: number): string {
    const dir = this.ensure(chatId);
    return path.join(dir, transcriptName(path.basename(dir)));
  }

  /**
   * True when the chat's folder is out of date: a new title, a name from before local dates, or it
   * was filed in another sidebar folder (or taken out of one) or that folder was renamed.
   */
  needsRename(chatId: number): boolean {
    const chat = this.deps.store.getChat(chatId);
    return Boolean(chat.folder) && chat.folder !== this.wantedFolder(chat);
  }

  /**
   * Renames or moves the folder to where it belongs now. Call only when no session is using it. If
   * Windows refuses (a file in it is open), it stays and the next rename tries again.
   */
  rename(chatId: number): boolean {
    const chat = this.deps.store.getChat(chatId);
    if (!chat.folder) return false;
    const want = this.wantedFolder(chat);
    if (want === chat.folder) return false;
    const from = this.abs(chat.folder);
    const to = this.abs(want);
    // Its log or its transcript is still being written: Windows moves no folder with an open file in it, and one moved
    // between the transcript's two steps would keep the half with the made-up name. Whoever asked asks again.
    if (this.putting === chatId || this.files.busyIn(from)) return false;
    this.looked.clear();
    try {
      if (existsSync(from)) {
        mkdirSync(path.dirname(to), { recursive: true });
        renameSync(from, to);
      }
      this.deps.store.setChatFolder(chat.id, want);
    } catch (e) {
      this.deps.log.warn('chat_folder_rename_failed', { chatId, error: e instanceof Error ? e.message : String(e) });
      return false;
    }
    // The transcript is named after its folder, so it follows.
    const oldName = transcriptName(path.posix.basename(chat.folder));
    const newName = transcriptName(path.posix.basename(want));
    try {
      if (oldName !== newName && existsSync(path.join(to, oldName)))
        renameSync(path.join(to, oldName), path.join(to, newName));
    } catch {
      // The next write makes it under the new name.
    }
    this.deps.onRenamed?.(chatId, chat.folder, want);
    // Soon, in the background: reading every folder's files here froze the window for seconds. A chat that stays
    // in its place concerns only that place.
    const moved = path.posix.dirname(chat.folder) !== path.posix.dirname(want);
    this.scheduleFolderNotes(moved ? undefined : chat.listFolderId);
    return true;
  }

  /**
   * At start, before any session runs: every chat folder that is out of date takes its current name
   * and place (folders named by the UTC date before local dates; chats filed in a sidebar folder
   * before folders were mirrored here). Archived chats stay where they are. Returns how many.
   */
  renameAll(): number {
    let n = 0;
    for (const id of this.deps.store.chatIdsWithFolder()) {
      try {
        if (this.needsRename(id) && this.rename(id)) n++;
      } catch {
        // Archived (getChat refuses it), or gone meanwhile.
      }
    }
    this.writeFolderNotes();
    return n;
  }

  /**
   * Rewrites the transcript (`<folder>.md`) from the database. Never throws: a transcript copy must
   * not break a chat. Phase 8's chat.md is removed once its replacement is written.
   */
  writeTranscript(chatId: number): void {
    try {
      const dir = this.ensure(chatId, this.dirOfAny);
      const chat = this.deps.store.getChatOrArchived(chatId);
      const project = this.deps.store.getProject(chat.projectId);
      const folder = path.basename(dir);
      const artifacts: ChatFileEntry[] = [];
      this.walk(path.join(dir, 'artifacts'), 'artifacts', artifacts);
      const md = transcriptMarkdown({
        chat,
        folder: chat.folder ?? folder,
        project,
        projectIndex:
          this.deps.projectIndex?.(project.id) ?? `${VAULT.projects}/${vaultName(project.name) || 'project'}.md`,
        items: this.deps.history.list(chatId),
        artifacts: artifacts.map((a) => a.path).sort(),
        now: new Date(),
      });
      writeNote(path.join(dir, transcriptName(folder)), md);
      const legacy = path.join(dir, 'chat.md');
      if (existsSync(legacy) && isLegacyTranscript(readFileSync(legacy, 'utf8'))) rmSync(legacy, { force: true });
      this.writeFolderNotes(chat.listFolderId);
      this.deps.onWritten?.(chat);
    } catch (e) {
      this.deps.log.warn('chat_transcript_failed', { chatId, error: e instanceof Error ? e.message : String(e) });
    }
  }

  /**
   * The transcript, written in the background after a turn. One chat at a time, a few items at a time
   * with a rest after each, so it never holds up the window. Asked again while it waits, one write
   * does for both.
   */
  writeTranscriptAsync(chatId: number): Promise<void> {
    const waiting = this.transcriptsWaiting.get(chatId);
    if (waiting) return waiting.done;
    let finish!: () => void;
    const done = new Promise<void>((r) => (finish = r));
    this.transcriptsWaiting.set(chatId, { done, finish });
    if (this.transcriptNow === null) void this.writeWaitingTranscripts();
    return done;
  }

  private async writeWaitingTranscripts(): Promise<void> {
    for (let next; !this.closing && (next = this.transcriptsWaiting.entries().next().value); ) {
      const [chatId, { done, finish }] = next;
      this.transcriptsWaiting.delete(chatId);
      const now = (this.transcriptNow = { chatId, done, stop: false });
      for (let tries = 1; ; tries++)
        try {
          await this.writeTranscriptSlowly(chatId);
          break;
        } catch (e) {
          const code = (e as NodeJS.ErrnoException | null)?.code ?? '';
          // Its folder may be gone after all: the next try looks, and makes it.
          if (code === 'ENOENT') this.looked.clear();
          // A virus scan, a sync program or the folder's own rename had it for a moment: again shortly.
          if (tries < TRANSCRIPT_TRIES && BUSY_FILE.has(code) && !this.closing && !now.stop) {
            await new Promise((r) => setTimeout(r, 1000));
            continue;
          }
          this.deps.log.warn('chat_transcript_failed', { chatId, error: e instanceof Error ? e.message : String(e) });
          break;
        }
      this.transcriptNow = null;
      finish();
    }
  }

  /**
   * Before a chat goes: its transcript isn't written any more. One being written stops at its next page, and only
   * the file itself is waited for: a long chat's whole transcript takes seconds, for nothing.
   */
  async forgetTranscript(chatId: number): Promise<void> {
    const waiting = this.transcriptsWaiting.get(chatId);
    this.transcriptsWaiting.delete(chatId);
    waiting?.finish();
    if (this.transcriptNow?.chatId !== chatId) return;
    this.transcriptNow.stop = true;
    await this.transcriptNow.done;
  }

  /** The chat whose transcript is being put in its folder right now. */
  private putting: number | null = null;

  private async writeTranscriptSlowly(chatId: number): Promise<void> {
    const dir = await this.ensureSoon(chatId, this.dirOfAny);
    const chat = this.deps.store.getChatOrArchived(chatId);
    const project = this.deps.store.getProject(chat.projectId);
    const folder = path.basename(dir);
    const artifacts: ChatFileEntry[] = [];
    await this.walkAsync(path.join(dir, 'artifacts'), 'artifacts', artifacts);
    const note = transcriptParts({
      chat,
      folder: chat.folder ?? folder,
      project,
      projectIndex:
        this.deps.projectIndex?.(project.id) ?? `${VAULT.projects}/${vaultName(project.name) || 'project'}.md`,
      artifacts: artifacts.map((a) => a.path).sort(),
      now: new Date(),
    });
    const parts = [inertFile(note.head)];
    let since = performance.now();
    for (const page of this.deps.history.pages(chatId, TRANSCRIPT_PAGE, STEP_INPUT_CHARS)) {
      parts.push(inertFile(note.items(page, (input) => String(input))));
      const rest = (performance.now() - since) * TRANSCRIPT_REST;
      await new Promise<void>((next) => setTimeout(next, rest));
      if (this.closing || this.transcriptNow?.stop) return;
      since = performance.now();
    }
    parts.push(inertFile(note.tail));
    while (parts.length > 1 && !parts.at(-1)!.trim()) parts.pop();
    parts.push(`${parts.pop()!.trimEnd()}\n`);
    // Its folder was renamed while it was read: once more, there.
    if (this.dirOfAny(chatId) !== dir) {
      void this.writeTranscriptAsync(chatId);
      return;
    }
    this.putting = chatId;
    try {
      await writeNotePartsAsync(path.join(dir, transcriptName(folder)), parts);
    } finally {
      this.putting = null;
    }
    const legacy = path.join(dir, 'chat.md');
    try {
      if (isLegacyTranscript(await readFile(legacy, 'utf8'))) await rm(legacy, { force: true });
    } catch {
      // No legacy chat.md.
    }
    this.scheduleFolderNotes(chat.listFolderId);
    this.deps.onWritten?.(chat);
  }

  /** Lines still to write to each chat's tool log: every step of every chat, so a second's worth at a time. */
  private readonly toolLines = new Map<number, string[]>();
  private toolTimer: ReturnType<typeof setTimeout> | null = null;

  /** One redacted line per tool event in the chat's logs\tools.jsonl, within a second. Never throws. */
  appendToolLog(chatId: number, entry: Record<string, unknown>): void {
    const line = `${JSON.stringify({ t: new Date().toISOString(), ...(redactValue(entry).value as object) })}\n`;
    const waiting = this.toolLines.get(chatId);
    if (waiting) waiting.push(line);
    else this.toolLines.set(chatId, [line]);
    if (this.closing) this.writeToolLogs();
    else this.toolTimer ??= setTimeout(() => this.writeToolLogs(), 1000);
  }

  private writeToolLogs(): void {
    if (this.toolTimer) clearTimeout(this.toolTimer);
    this.toolTimer = null;
    const all = [...this.toolLines];
    this.toolLines.clear();
    for (const [chatId, lines] of all) this.writeToolLog(chatId, lines.join(''));
  }

  private writeToolLog(chatId: number, lines: string): void {
    try {
      // Its writer makes `logs` when it isn't there: every chat at work comes by here each second.
      const file = path.join(this.dirOf(chatId), 'logs', 'tools.jsonl');
      this.files.append(file, lines, LIMITS.toolLog, [`${file}.1`]);
    } catch {
      // Never let logging break a chat.
    }
  }

  /** Before a chat's folder goes: no log in it is still open. */
  letGo(dir: string): void {
    this.files.finish(dir);
    this.looked.clear();
  }

  /** letGo without holding up the window. A disk that takes longer than this doesn't get better by waiting. */
  async letGoSoon(dir: string): Promise<void> {
    for (const until = performance.now() + 5000; this.files.busyIn(dir) && performance.now() < until; )
      await new Promise((r) => setTimeout(r, 20));
    this.looked.clear();
  }

  /** A path inside the chat folder, from one relative to it; refuses anything that leads out. */
  resolve(chatId: number, rel: string): string {
    const dir = this.ensure(chatId);
    const abs = path.resolve(dir, rel);
    if (path.isAbsolute(rel) || !insideFolder(dir, abs)) throw new UserError("That file isn't in this chat's folder.");
    return abs;
  }

  private addFile(
    chatId: number,
    name: string,
    write: (dest: string) => void,
    size: number,
    sub: 'files' | 'temp' = 'files',
  ): AttachmentInfo {
    if (size > LIMITS.fileBytes) throw new UserError(`${name} is over 20 MB, too big to attach.`);
    const dir = path.join(this.ensure(chatId), sub);
    mkdirSync(dir, { recursive: true });
    const file = freeName(dir, cleanName(name, 'file'));
    write(path.join(dir, file));
    return this.attachments.add({ chatId, name: file, path: `${sub}/${file}`, mime: mimeOf(file), size });
  }

  /** Only previously sent, app-managed pastes. A failed trash operation leaves the original alone. */
  async sweepTemp(maxAgeMs: number, trash: (file: string) => Promise<void>, now = Date.now()): Promise<number> {
    let gone = 0;
    for (const a of this.attachments.temporary()) {
      if (a.path !== 'temp/' + a.name || path.basename(a.name) !== a.name) continue;
      try {
        const abs = this.resolve(a.chatId, a.path);
        const dir = path.dirname(abs);
        if (
          lstatSync(dir).isSymbolicLink() ||
          !insideFolder(realpathSync.native(this.chatsDir), realpathSync.native(abs))
        )
          continue;
        const st = lstatSync(abs);
        // The week begins when it was sent, not when it was pasted into a draft.
        if (!st.isFile() || st.size !== a.size || now - Math.max(st.mtimeMs, a.sentAt) <= maxAgeMs) continue;
        await trash(abs);
        gone++;
      } catch {
        // Already gone, unavailable, or the OS cannot recycle it. Never fall back to permanent deletion.
      }
    }
    return gone;
  }

  /** A message a paused chat held goes out now, maybe weeks after I wrote it: its pasted images' week begins. */
  sentNow(chatId: number, files: readonly AttachmentInfo[]): void {
    const now = new Date();
    for (const a of files) {
      if (!a.path.startsWith('temp/')) continue;
      try {
        utimesSync(this.resolve(chatId, a.path), now, now);
      } catch {
        // Not there any more: there is nothing to keep.
      }
    }
  }

  /** Copies a file I dropped or picked into files\. */
  importFile(chatId: number, source: string): AttachmentInfo {
    const refused = refusedSource(source, undefined, this.deps.secretDirs, this.deps.accountDirs);
    if (refused) throw new UserError(refused);
    let st;
    try {
      st = statSync(source);
    } catch {
      throw new UserError(`Couldn't read ${path.basename(source)}.`);
    }
    if (!st.isFile()) throw new UserError(`${path.basename(source)} is a folder, not a file. Attach the files in it.`);
    return this.addFile(chatId, path.basename(source), (dest) => copyFileSync(source, dest), st.size);
  }

  /** Saves pasted bytes (a clipboard image) into files\. */
  importData(chatId: number, name: string, data: Uint8Array, temp = false): AttachmentInfo {
    return this.addFile(chatId, name, (dest) => writeFileSync(dest, data), data.byteLength, temp ? 'temp' : 'files');
  }

  /** Removes an attachment that hasn't been sent, file included. */
  removeAttachment(id: number): void {
    const a = this.attachments.remove(id);
    try {
      rmSync(this.resolve(a.chatId, a.path), { force: true });
    } catch {
      // Already gone, or outside the folder (never deleted then).
    }
  }

  /** Unsent attachments for a message, with their full paths. */
  forSending(chatId: number, ids: number[]): (AttachmentInfo & { absPath: string })[] {
    if (ids.length > LIMITS.filesPerMessage)
      throw new UserError(`Attach up to ${LIMITS.filesPerMessage} files to one message.`);
    return this.attachments.unsent(chatId, ids).map((a) => ({ ...a, absPath: this.resolve(chatId, a.path) }));
  }

  /**
   * What a walk checks each entry against, worked out once at its top (it cost 2 ms a file before).
   * A walk never goes through a link or junction, so an entry's real path is its folder's plus its
   * name, and it can't lead out.
   */
  private walkFrom(dir: string): { real: string; off: OffLimits } {
    return { real: realExisting(path.resolve(dir)), off: this.offLimits() };
  }

  private offLimits(): OffLimits {
    return offLimits(os.homedir(), this.deps.secretDirs ?? [], this.deps.accountDirs ?? []);
  }

  private walk(dir: string, rel: string, out: ChatFileEntry[], depth = 0, at = this.walkFrom(dir)): void {
    if (depth > 4 || out.length >= 500) return;
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (out.length >= 500) return;
      if (name.endsWith('.tmp')) continue;
      const abs = path.join(dir, name);
      let st;
      try {
        st = lstatSync(abs);
      } catch {
        continue;
      }
      if (st.isSymbolicLink() || name.includes(':')) continue;
      const real = path.join(at.real, name);
      if (refusedAt(real === abs ? [abs] : [abs, real], at.off)) continue;
      if (st.isDirectory()) this.walk(abs, `${rel}/${name}`, out, depth + 1, { ...at, real });
      else if (st.isFile())
        out.push({ path: `${rel}/${name}`, name, size: st.size, modifiedAt: st.mtime.toISOString() });
    }
  }

  /** The key folders, for walks in the background: all the walks of a minute share one answer. */
  private offLimitsSoon(): Promise<OffLimits> {
    const now = performance.now();
    if (!this.keyFolders || now - this.keyFolders.at > OFF_LIMITS_MS)
      this.keyFolders = {
        at: now,
        off: offLimitsSoon(os.homedir(), this.deps.secretDirs ?? [], this.deps.accountDirs ?? []),
      };
    return this.keyFolders.off;
  }

  /** walk without holding up the window. */
  private async walkAsync(
    dir: string,
    rel: string,
    out: ChatFileEntry[],
    depth = 0,
    from?: { real: string; off: OffLimits },
  ): Promise<void> {
    if (depth > 4 || out.length >= 500) return;
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return;
    }
    if (!names.length) return;
    const at = from ?? { real: await realExistingSoon(path.resolve(dir)), off: await this.offLimitsSoon() };
    for (const name of names) {
      if (out.length >= 500) return;
      if (name.endsWith('.tmp')) continue;
      const abs = path.join(dir, name);
      let st;
      try {
        st = await lstat(abs);
      } catch {
        continue;
      }
      if (st.isSymbolicLink() || name.includes(':')) continue;
      const real = path.join(at.real, name);
      if (refusedAt(real === abs ? [abs] : [abs, real], at.off)) continue;
      if (st.isDirectory()) await this.walkAsync(abs, `${rel}/${name}`, out, depth + 1, { ...at, real });
      else if (st.isFile())
        out.push({ path: `${rel}/${name}`, name, size: st.size, modifiedAt: st.mtime.toISOString() });
    }
  }

  /** What the Files panel shows. Asked for every few seconds beside a working chat, so in the background. */
  async list(chatId: number): Promise<ChatFiles> {
    const dir = await this.ensureSoon(chatId);
    const read = async (sub: string) => {
      const out: ChatFileEntry[] = [];
      await this.walkAsync(path.join(dir, sub), sub, out);
      return out.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    };
    const off = await this.offLimitsSoon();
    const made: ChatFileEntry[] = [];
    for (const e of await madeEntries(this.written(chatId), [path.join(dir, 'artifacts'), path.join(dir, 'files')]))
      if ((await refusedFileSoon(e.path, off)) === null) made.push(e);
    const all = {
      folder: dir,
      artifacts: await read('artifacts'),
      files: await read('files'),
      made,
      ...(await this.inFolder(chatId)),
    };
    // Its folder took a new name while it was read, so some of it was no longer found: once more, there.
    return this.dirOf(chatId) === dir ? all : this.list(chatId);
  }

  /** How many files of one other chat the Files panel lists; the folder's note has them all. */
  private static readonly SIBLING_FILES = 30;

  /**
   * For a chat filed in a sidebar folder: the shared folder's files and each other chat's artifacts
   * and attached files, newest first, with full paths (the viewer may open anything in the
   * Nightport folder).
   */
  private async inFolder(chatId: number): Promise<Pick<ChatFiles, 'inFolder'>> {
    const chat = this.deps.store.getChat(chatId);
    const f = this.listFolderOf(chat);
    if (!f) return {};
    const full = async (dir: string, rel: string) => {
      const out: ChatFileEntry[] = [];
      await this.walkAsync(dir, rel, out);
      return out
        .map((e) => ({ ...e, path: path.join(f.dir, ...e.path.split('/')) }))
        .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    };
    const chats: NonNullable<ChatFiles['inFolder']>['chats'] = [];
    for (const c of this.deps.store.listChatsInListFolder(chat.listFolderId!)) {
      if (c.id === chatId || !c.folder) continue;
      const leaf = path.posix.basename(c.folder);
      const entries = [
        ...(await full(path.join(this.abs(c.folder), 'artifacts'), `${leaf}/artifacts`)),
        ...(await full(path.join(this.abs(c.folder), 'files'), `${leaf}/files`)),
      ]
        .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
        .slice(0, ChatFolders.SIBLING_FILES);
      if (entries.length) chats.push({ chatId: c.id, title: c.title, entries });
    }
    return {
      inFolder: {
        name: f.name,
        sharedDir: f.shared ?? path.join(f.dir, SHARED_DIR),
        shared: await full(path.join(f.dir, SHARED_DIR), SHARED_DIR),
        chats,
      },
    };
  }

  /** The chat's working folder: its worktree, or its project. */
  private cwdOf(chatId: number): string {
    const chat = this.deps.store.getChat(chatId);
    return chat.worktreePath ?? this.deps.store.getProject(chat.projectId).path;
  }

  /** Every file the chat's steps wrote (since: from then on, a SQLite UTC time), absolute, newest first. */
  written(chatId: number, since?: string): string[] {
    return writtenPaths(this.writtenFiles.of(chatId, since), this.cwdOf(chatId));
  }

  /** Why a file is never shown or copied out (a key, a sign-in, .env), or null. */
  refused(abs: string): string | null {
    return refusedSource(abs, undefined, this.deps.secretDirs, this.deps.accountDirs);
  }

  /** refused() for a list put together in the background. What is opened from it is asked about by refused(). */
  async refusedSoon(abs: string): Promise<string | null> {
    return refusedFileSoon(abs, await this.offLimitsSoon());
  }

  /**
   * The full path of a file the viewer may show: relative, in the chat's folder; absolute, anywhere
   * on this PC when asked from the PC itself (anywhere), else in its project, its folder or the
   * Nightport folder, or one the chat wrote (the phone link stays there). Never a key, sign-in or .env;
   * for a phone, nothing whose name says it may hold one either (isPhoneSecretPath).
   */
  viewable(chatId: number, given: string, anywhere = false): string {
    if (!path.isAbsolute(given)) {
      const abs = this.resolve(chatId, given);
      if (this.refused(abs) || (!anywhere && this.phoneSecret(this.ensure(chatId), abs)))
        throw new UserError('That file may hold a key or a sign-in, so Nightport keeps it closed.');
      return abs;
    }
    const abs = path.resolve(given);
    if (onNetwork(abs, this.cwdOf(chatId)))
      throw new UserError("Nightport doesn't open files on another computer from a link.");
    const roots = [this.cwdOf(chatId), this.ensure(chatId), this.deps.root];
    if (!anywhere && !roots.some((r) => insideFolder(r, abs)) && !isWritten(this.written(chatId), abs))
      throw new UserError(
        "Nightport shows files in this chat's project, its own folder and the Nightport folder, or ones the chat made.",
      );
    const root = roots.find((r) => insideFolder(r, abs)) ?? path.parse(abs).root;
    if (this.refused(abs) || (!anywhere && this.phoneSecret(root, abs)))
      throw new UserError('That file may hold a key or a sign-in, so Nightport keeps it closed.');
    return abs;
  }

  /** Whether a phone never gets this file: by its name under `base`, or by the name of what a link leads to. */
  private phoneSecret(base: string, abs: string): boolean {
    const names = [path.relative(base, abs), path.relative(realExisting(path.resolve(base)), realExisting(abs))];
    return names.some((rel) => rel !== '' && isPhoneSecretPath(rel));
  }

  preview(chatId: number, rel: string): Promise<FilePreview> {
    return this.previewFile(this.viewable(chatId, rel));
  }

  /** A preview of any file (the caller has checked it may be shown). */
  async previewFile(abs: string, media = false): Promise<FilePreview> {
    const gone: FilePreview = { kind: 'none', reason: 'That file is gone.', size: 0 };
    const st = await stat(abs).catch(() => null);
    if (!st) return gone;
    if (!st.isFile()) return { kind: 'none', reason: 'That is a folder.', size: 0 };
    return this.readPreview(abs, st.size, media).catch((e: unknown) => {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return gone;
      throw e;
    });
  }

  private async readPreview(abs: string, size: number, media: boolean): Promise<FilePreview> {
    const ext = path.extname(abs).toLowerCase();
    if (media) {
      const mime = new Map(
        Object.entries({
          '.mp4': 'video/mp4',
          '.m4v': 'video/mp4',
          '.webm': 'video/webm',
          '.mov': 'video/quicktime',
          '.ogv': 'video/ogg',
          '.mp3': 'audio/mpeg',
          '.m4a': 'audio/mp4',
          '.aac': 'audio/aac',
          '.wav': 'audio/wav',
          '.ogg': 'audio/ogg',
          '.opus': 'audio/ogg',
          '.flac': 'audio/flac',
        }),
      ).get(ext);
      if (mime) {
        if (size > 24 * 1024 * 1024)
          return {
            kind: 'none',
            size,
            reason: 'Media over 24 MB opens in its own app. You can also show it in its folder.',
          };
        const bytes = await readFile(abs);
        if (bytes.length !== size) return { kind: 'none', size, reason: 'The file changed. Open it again.' };
        return {
          kind: 'media',
          video: mime.startsWith('video/'),
          size,
          dataUrl: 'data:' + mime + ';base64,' + bytes.toString('base64'),
        };
      }
    }
    if (IMAGE_EXT.has(ext)) {
      if (size > LIMITS.previewImage) return { kind: 'none', reason: 'Too big to preview.', size };
      return { kind: 'image', dataUrl: `data:${mimeOf(abs)};base64,${await readFile(abs, 'base64')}`, size };
    }
    if (ext === '.pdf') {
      if (size > LIMITS.previewPdf)
        return { kind: 'none', reason: 'Too big to preview. Save a copy or open it in its app.', size };
      return { kind: 'pdf', data: await readFile(abs, 'base64'), size };
    }
    const kind = ext === '.md' || ext === '.markdown' ? 'markdown' : ext === '.html' || ext === '.htm' ? 'html' : null;
    if (kind || TEXT_EXT.has(ext)) {
      const max = kind === 'html' ? LIMITS.previewHtml : LIMITS.previewText;
      if (size > max) return { kind: 'none', reason: 'Too big to preview.', size };
      return { kind: kind ?? 'text', text: await readFile(abs, 'utf8'), size };
    }
    return { kind: 'none', reason: 'No preview for this type of file.', size };
  }

  /** Directory names skipped when browsing a chat's workspace from a phone. */
  private static readonly WORKSPACE_SKIP = new Set([
    '.git',
    'node_modules',
    '.next',
    '.dart_tool',
    'build',
    'dist',
    'out',
    '.vite',
    '__pycache__',
    '.gradle',
  ]);

  private static isSkippedSegment(seg: string): boolean {
    return ChatFolders.WORKSPACE_SKIP.has(seg.toLowerCase());
  }

  /**
   * Resolves a relative POSIX path strictly inside the chat's canonical working directory
   * (worktree or project folder). Independently enforces workspace containment, skip-list exclusion,
   * symlink refusal, regular-file check, and secret/env refusal without falling back to the vault.
   */
  workspaceResolve(chatId: number, rel: string): string {
    const clean = rel.trim();
    // oxlint-disable-next-line no-control-regex -- control characters are what this refuses
    if (!clean || clean.length > 600 || /[\u0000-\u001f\u007f]/.test(clean))
      throw new UserError('That workspace path is not valid.');
    if (clean.startsWith('/') || clean.includes('\\') || clean.includes(':'))
      throw new UserError('That workspace path is not valid.');
    const parts = clean.split('/');
    if (parts.some((p) => !p || p === '.' || p === '..')) throw new UserError('That workspace path is not valid.');
    if (parts.some((p) => ChatFolders.isSkippedSegment(p))) throw new UserError("That file isn't available to view.");
    const cwd = this.cwdOf(chatId);
    const abs = path.resolve(cwd, ...parts);
    if (!insideFolder(cwd, abs)) throw new UserError("That file isn't inside this chat's workspace.");
    // Its real name too: Windows also answers to short ones (GIT~1 is .git).
    const real = path.relative(realExisting(path.resolve(cwd)), realExisting(abs)).split(path.sep);
    if (real.some((p) => ChatFolders.isSkippedSegment(p))) throw new UserError("That file isn't available to view.");
    let lst;
    try {
      lst = lstatSync(abs);
    } catch {
      throw new UserError("That file isn't there anymore.");
    }
    if (lst.isSymbolicLink() || !lst.isFile()) throw new UserError("That file isn't available to view.");
    if (this.refused(abs) || isPhoneSecretPath(clean) || isPhoneSecretPath(real.join('/')))
      throw new UserError('That file may hold a key or a sign-in, so Nightport keeps it closed.');
    return abs;
  }

  /** Lists one directory or searches filenames strictly inside the chat's working directory (async, bounded). */
  async workspaceList(
    chatId: number,
    opts: { dir?: string; query?: string } = {},
  ): Promise<{
    dir: string;
    entries: { kind: 'dir' | 'file'; name: string; rel: string; size?: number; modifiedAt?: string }[];
    truncated: boolean;
  }> {
    const cwd = this.cwdOf(chatId);
    const rawDir = (opts.dir ?? '').trim().replace(/^\/+|\/+$/g, '');
    const query = (opts.query ?? '').trim().toLowerCase();
    // oxlint-disable-next-line no-control-regex -- control characters are what this refuses
    if (rawDir.length > 500 || /[\u0000-\u001f\u007f]/.test(rawDir) || rawDir.includes('\\') || rawDir.includes(':'))
      throw new UserError('That folder path is not valid.');
    const dirParts = rawDir ? rawDir.split('/') : [];
    if (dirParts.some((p) => !p || p === '.' || p === '..')) throw new UserError('That folder path is not valid.');
    if (dirParts.some((p) => ChatFolders.isSkippedSegment(p)))
      throw new UserError("That folder isn't available to view.");
    const startDir = dirParts.length ? path.resolve(cwd, ...dirParts) : path.resolve(cwd);
    if (dirParts.length) {
      if (!insideFolder(cwd, startDir)) throw new UserError("That folder isn't inside this chat's workspace.");
      let st;
      try {
        st = await lstat(startDir);
      } catch {
        throw new UserError("That folder isn't there anymore.");
      }
      if (st.isSymbolicLink() || !st.isDirectory()) throw new UserError("That folder isn't there anymore.");
      const real = path.relative(realExisting(path.resolve(cwd)), realExisting(startDir));
      if (real.split(path.sep).some((p) => ChatFolders.isSkippedSegment(p)))
        throw new UserError("That folder isn't available to view.");
      if (this.refused(startDir) || isPhoneSecretPath(rawDir) || isPhoneSecretPath(real))
        throw new UserError('That folder may hold keys or sign-ins, so Nightport keeps it closed.');
    }

    const entries: { kind: 'dir' | 'file'; name: string; rel: string; size?: number; modifiedAt?: string }[] = [];
    let truncated = false;

    const top = this.walkFrom(startDir);
    if (query) {
      const limit = 200;
      const maxVisited = 4000;
      let visited = 0;
      const walkSearch = async (dir: string, relPrefix: string, depth: number, realDir: string): Promise<void> => {
        if (depth > 6 || truncated) return;
        let names: string[];
        try {
          names = await readdir(dir);
        } catch {
          return;
        }
        names.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
        for (const name of names) {
          if (truncated) return;
          if (++visited > maxVisited) {
            truncated = true;
            return;
          }
          if (ChatFolders.isSkippedSegment(name)) continue;
          const abs = path.join(dir, name);
          let st;
          try {
            st = await lstat(abs);
          } catch {
            continue;
          }
          const real = path.join(realDir, name);
          const rel = relPrefix ? `${relPrefix}/${name}` : name;
          if (st.isSymbolicLink() || isPhoneSecretPath(rel) || refusedAt([abs, real], top.off)) continue;
          if (st.isDirectory()) {
            await walkSearch(abs, rel, depth + 1, real);
          } else if (st.isFile() && (rel.toLowerCase().includes(query) || name.toLowerCase().includes(query))) {
            if (entries.length >= limit) {
              truncated = true;
              return;
            }
            entries.push({ kind: 'file', name, rel, size: st.size, modifiedAt: st.mtime.toISOString() });
          }
        }
      };
      await walkSearch(startDir, rawDir, 0, top.real);
      return { dir: rawDir, entries, truncated };
    }

    const limit = 500;
    let names: string[];
    try {
      names = await readdir(startDir);
    } catch {
      return { dir: rawDir, entries: [], truncated: false };
    }
    const dirs: typeof entries = [];
    const files: typeof entries = [];
    for (const name of names) {
      if (ChatFolders.isSkippedSegment(name)) continue;
      const abs = path.join(startDir, name);
      let st;
      try {
        st = await lstat(abs);
      } catch {
        continue;
      }
      const rel = rawDir ? `${rawDir}/${name}` : name;
      if (st.isSymbolicLink() || isPhoneSecretPath(rel) || refusedAt([abs, path.join(top.real, name)], top.off))
        continue;
      if (st.isDirectory()) {
        dirs.push({ kind: 'dir', name, rel });
      } else if (st.isFile()) {
        files.push({ kind: 'file', name, rel, size: st.size, modifiedAt: st.mtime.toISOString() });
      }
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    files.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    const all = [...dirs, ...files];
    if (all.length > limit) {
      truncated = true;
      entries.push(...all.slice(0, limit));
    } else {
      entries.push(...all);
    }
    return { dir: rawDir, entries, truncated };
  }

  /** Previews a file strictly inside the chat's working directory. */
  workspacePreview(chatId: number, rel: string): Promise<FilePreview> {
    return this.previewFile(this.workspaceResolve(chatId, rel));
  }

  /** Reads bytes of a file strictly inside the chat's working directory, up to `max`. */
  workspaceBytes(
    chatId: number,
    rel: string,
    max: number,
  ): { name: string; mime: string; size: number; data: Uint8Array | null } {
    const abs = this.workspaceResolve(chatId, rel);
    const size = statSync(abs).size;
    const ext = path.extname(abs).toLowerCase();
    // Treat HTML and SVG strictly as inert text/plain when served remotely.
    const mime = ext === '.html' || ext === '.htm' || ext === '.svg' ? 'text/plain; charset=utf-8' : mimeOf(abs);
    return { name: path.basename(abs), mime, size, data: size > max ? null : readFileSync(abs) };
  }

  /** The full path for "Open", only for what opens in its own app (opensInApp): never anything that runs. */
  openable(chatId: number, rel: string, anywhere = false): string {
    const abs = this.viewable(chatId, rel, anywhere);
    if (!opensInApp(abs)) throw new UserError(NOT_OPENED);
    return abs;
  }

  /** Saves a code block into artifacts\ and returns its path relative to the chat folder. */
  saveSnippet(chatId: number, lang: string | undefined, text: string): string {
    if (Buffer.byteLength(text) > LIMITS.snippet) throw new UserError('That block is too big to save.');
    const ext = LANG_EXT[(lang ?? '').toLowerCase()] ?? 'txt';
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const dir = path.join(this.ensure(chatId), 'artifacts');
    const file = freeName(dir, `${ext === 'html' ? 'mockup' : 'snippet'}-${stamp}.${ext}`);
    writeFileSync(path.join(dir, file), text);
    return `artifacts/${file}`;
  }
}
