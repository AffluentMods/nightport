// The Nightport folder: one folder per chat with its transcript (named after the folder, so
// Obsidian shows real names), my own notes.md, the files I attach (files\), what the models make
// (artifacts\) and its tool log (logs\). The database stays the index; this is the copy I can open.
// Nothing here needs Electron, so it's unit tested on Node.
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Logger } from '../log';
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
import { isWritten, madeEntries, writtenPaths } from './made-files';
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
  writeNote,
} from '../vault/markdown';
import { VAULT } from '../vault/layout';
import { isLegacyTranscript, transcriptMarkdown, transcriptName } from '../vault/transcript';
import { insideFolder } from './inside';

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
    '.py .rs .go .java .kt .cs .cpp .cc .c .h .hpp .rb .php .sh .ps1 .bat .sql .ini .cfg .log .dart .swift .vue .svelte .lua .r'
  ).split(' '),
);

/** What "Open" may hand to the default app: documents and images, never anything that runs. */
/** What "Open" hands to Windows: documents and images, never anything Windows might run. */
export const OPENABLE = new Set('.pdf .png .jpg .jpeg .gif .webp .md .txt .csv .json .docx .xlsx .pptx'.split(' '));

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

/** True for a directory holding a folder note Nightport wrote. */
function isFolderNoteDir(dir: string): boolean {
  try {
    return /^---\n[\s\S]*?^switchboard: folder$/m.test(readFileSync(path.join(dir, FOLDER_NOTE), 'utf8'));
  } catch {
    return false;
  }
}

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
export function folderNoteMarkdown(name: string, chats: readonly FolderNoteChat[]): string {
  const day = (sql: string | null) => (sql ? localIso(fromSqlUtc(sql)).slice(0, 10) : null);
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
      'what it knows or has done before repeating it. Claude and Codex chats can also send one a message with ' +
      'message_chat.',
    '',
    `## Chats (${chats.length})`,
    '',
    ...lines,
    '',
  ].join('\n');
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
  const p = path.resolve(file).toLowerCase();
  const h = path.resolve(home).toLowerCase();
  const under = (d: string) => p === d || p.startsWith(`${d}${path.sep}`);
  if (secretDirs.some((d) => under(path.resolve(d).toLowerCase()))) return "Nightport's keys can't be attached.";
  // In a Claude account's folder, only its sign-in is off limits (the rest is shared, as Claude reads it).
  for (const d of accountDirs) {
    const root = path.resolve(d).toLowerCase();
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
  if (['.ssh', '.aws', '.gnupg', '.azure'].some((d) => under(path.join(h, d))))
    return "Files from your key folders (.ssh, .aws and the like) can't be attached.";
  const creds = ['.claude/.credentials.json', '.codex/auth.json', '.gemini/oauth_creds.json'].map((f) =>
    path.join(h, f).toLowerCase(),
  );
  if (creds.includes(p)) return "Another tool's sign-in file can't be attached.";
  const base = path.basename(p);
  if (base === '.env' || (base.startsWith('.env.') && !/\.(example|sample|template)$/.test(base)))
    return ".env files can't be attached; they usually hold secrets.";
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

export class ChatFolders {
  readonly attachments: Attachments;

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
      /** The project's index note, relative to the vault (projects/<name>.md). */
      projectIndex?(projectId: number): string;
      /** Who answers a chat, in words, for the folder note ("Claude (work)"). */
      who?(chat: Chat): string;
    },
  ) {
    this.attachments = deps.attachments;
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

  /** The directory names of my sidebar folders (for the deny rules that keep transcripts as they are). */
  listFolderDirNames(): string[] {
    return this.listFolderDirs().map((f) => f.dir);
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
  listFolderOf(chat: Chat): { name: string; dir: string; note: string } | null {
    if (chat.listFolderId === null || !chat.folder) return null;
    const f = this.listFolderDirs().find((x) => x.folder.id === chat.listFolderId);
    if (!f || !chat.folder.startsWith(`${f.dir}/`)) return null;
    const dir = path.join(this.chatsDir, f.dir);
    return { name: f.folder.name, dir, note: path.join(dir, FOLDER_NOTE) };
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
        const listed = chats.map((c) => ({
          id: c.id,
          title: c.title,
          folder: c.folder!,
          who: this.deps.who?.(c) ?? PROVIDER_NAMES[c.provider],
          cwd: c.worktreePath ?? this.deps.store.getProject(c.projectId).path,
          activeAt: c.activeAt,
          createdAt: c.createdAt,
        }));
        writeIfChanged(path.join(full, FOLDER_NOTE), folderNoteMarkdown(folder.name, listed));
      }
      if (only !== undefined) return;
      const wanted = new Set(dirs.map((d) => d.dir.toLowerCase()));
      for (const name of readdirSync(this.chatsDir)) {
        if (wanted.has(name.toLowerCase())) continue;
        const full = path.join(this.chatsDir, name);
        if (isFolderNoteDir(full)) this.dropFolderDir(full);
      }
    } catch (e) {
      this.deps.log.warn('folder_notes_failed', { error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Removes a sidebar folder's directory when nothing but its note is in it. */
  private dropFolderDir(dir: string): void {
    try {
      const names = readdirSync(dir);
      if (names.some((n) => n !== FOLDER_NOTE)) return;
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

  /** The chat's folder, made with files, artifacts, logs and a notes.md if missing. */
  ensure(chatId: number): string {
    let chat = this.deps.store.getChat(chatId);
    if (!chat.folder) chat = this.deps.store.setChatFolder(chat.id, this.wantedFolder(chat));
    const dir = this.abs(chat.folder!);
    for (const sub of ['files', 'artifacts', 'logs']) mkdirSync(path.join(dir, sub), { recursive: true });
    createOnce(path.join(dir, 'notes.md'), CHAT_NOTES_TEMPLATE);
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
    const ours = new Set([
      'files',
      'artifacts',
      'logs',
      'notes.md',
      'chat.md',
      transcriptName(path.posix.basename(chat.folder)),
    ]);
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
      readdirSync(dir).some((name) => !ours.has(name)) ||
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
    this.writeFolderNotes();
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
      const dir = this.ensure(chatId);
      const chat = this.deps.store.getChat(chatId);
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

  /** One redacted line per tool event in the chat's logs\tools.jsonl. Never throws. */
  appendToolLog(chatId: number, entry: Record<string, unknown>): void {
    try {
      const file = path.join(this.ensure(chatId), 'logs', 'tools.jsonl');
      try {
        if (statSync(file).size > LIMITS.toolLog) renameSync(file, `${file}.1`);
      } catch {
        // No log yet.
      }
      appendFileSync(
        file,
        `${JSON.stringify({ t: new Date().toISOString(), ...(redactValue(entry).value as object) })}\n`,
      );
    } catch {
      // Never let logging break a chat.
    }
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

  /**
   * Pasted images are quick screenshots, not keepers: they go in the chat folder's temp\ (not files\,
   * so the Files panel and the vault stay clean) and are deleted once older than `maxAgeMs`. One
   * still waiting to be sent goes from its draft too.
   */
  sweepTemp(maxAgeMs: number, now = Date.now()): number {
    let gone = 0;
    for (const a of this.attachments.temporary()) {
      let abs: string;
      try {
        abs = this.resolve(a.chatId, a.path);
      } catch {
        continue;
      }
      let old = true;
      try {
        old = now - statSync(abs).mtimeMs > maxAgeMs;
      } catch {
        // Already gone: only its row is left.
      }
      if (!old) continue;
      rmSync(abs, { force: true });
      if (a.messageId === null) this.attachments.remove(a.id);
      gone++;
    }
    return gone;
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

  private walk(dir: string, rel: string, out: ChatFileEntry[], depth = 0): void {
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
        st = statSync(abs);
      } catch {
        continue;
      }
      if (st.isDirectory()) this.walk(abs, `${rel}/${name}`, out, depth + 1);
      else if (st.isFile())
        out.push({ path: `${rel}/${name}`, name, size: st.size, modifiedAt: st.mtime.toISOString() });
    }
  }

  list(chatId: number): ChatFiles {
    const dir = this.ensure(chatId);
    const read = (sub: string) => {
      const out: ChatFileEntry[] = [];
      this.walk(path.join(dir, sub), sub, out);
      return out.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    };
    const made = madeEntries(this.written(chatId), [path.join(dir, 'artifacts'), path.join(dir, 'files')]).filter(
      (e) => !this.refused(e.path),
    );
    return { folder: dir, artifacts: read('artifacts'), files: read('files'), made };
  }

  /** The chat's working folder: its worktree, or its project. */
  private cwdOf(chatId: number): string {
    const chat = this.deps.store.getChat(chatId);
    return chat.worktreePath ?? this.deps.store.getProject(chat.projectId).path;
  }

  /** Every file the chat's steps wrote (since: from then on, a SQLite UTC time), absolute, newest first. */
  written(chatId: number, since?: string): string[] {
    const items = this.deps.history.list(chatId);
    return writtenPaths(since ? items.filter((i) => i.createdAt >= since) : items, this.cwdOf(chatId));
  }

  /** Why a file is never shown or copied out (a key, a sign-in, .env), or null. */
  refused(abs: string): string | null {
    return refusedSource(abs, undefined, this.deps.secretDirs, this.deps.accountDirs);
  }

  /**
   * The full path of a file the viewer may show: relative, in the chat's folder; absolute, in its
   * project, its folder or the Nightport folder, or one the chat wrote. Never a key, sign-in or .env.
   */
  viewable(chatId: number, given: string): string {
    if (!path.isAbsolute(given)) return this.resolve(chatId, given);
    const abs = path.resolve(given);
    const roots = [this.cwdOf(chatId), this.ensure(chatId), this.deps.root];
    if (!roots.some((r) => insideFolder(r, abs)) && !isWritten(this.written(chatId), abs))
      throw new UserError(
        "Nightport shows files in this chat's project, its own folder and the Nightport folder, or ones the chat made.",
      );
    if (this.refused(abs)) throw new UserError('That file may hold a key or a sign-in, so Nightport keeps it closed.');
    return abs;
  }

  preview(chatId: number, rel: string): FilePreview {
    return this.previewFile(this.resolve(chatId, rel));
  }

  /** A preview of any file (the caller has checked it may be shown). */
  previewFile(abs: string): FilePreview {
    let size: number;
    try {
      const st = statSync(abs);
      if (!st.isFile()) return { kind: 'none', reason: 'That is a folder.', size: 0 };
      size = st.size;
    } catch {
      return { kind: 'none', reason: 'That file is gone.', size: 0 };
    }
    const ext = path.extname(abs).toLowerCase();
    if (IMAGE_EXT.has(ext)) {
      if (size > LIMITS.previewImage) return { kind: 'none', reason: 'Too big to preview.', size };
      return { kind: 'image', dataUrl: `data:${mimeOf(abs)};base64,${readFileSync(abs).toString('base64')}`, size };
    }
    if (ext === '.pdf') {
      if (size > LIMITS.previewPdf)
        return { kind: 'none', reason: 'Too big to preview. Save a copy or open it in its app.', size };
      return { kind: 'pdf', data: readFileSync(abs).toString('base64'), size };
    }
    const kind = ext === '.md' || ext === '.markdown' ? 'markdown' : ext === '.html' || ext === '.htm' ? 'html' : null;
    if (kind || TEXT_EXT.has(ext)) {
      const max = kind === 'html' ? LIMITS.previewHtml : LIMITS.previewText;
      if (size > max) return { kind: 'none', reason: 'Too big to preview.', size };
      return { kind: kind ?? 'text', text: readFileSync(abs, 'utf8'), size };
    }
    return { kind: 'none', reason: 'No preview for this type of file.', size };
  }

  /** The full path for "Open", only for documents and images. */
  openable(chatId: number, rel: string): string {
    const abs = this.viewable(chatId, rel);
    if (!OPENABLE.has(path.extname(abs).toLowerCase()))
      throw new UserError('Nightport only opens documents and images. Use "Show in folder" for this one.');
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
