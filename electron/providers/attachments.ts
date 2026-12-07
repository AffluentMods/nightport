// How attached files and the chat folder are described to models. Each provider sends images its
// own way; every file is also named by its full path so the model can read it with its own tools.
import { mkdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { insideFolder } from '../chat/inside';
import type { ListFolderInfo, SendAttachment } from './types';

/** Images models take inline. Bigger ones are named by path only. */
export const INLINE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
export const INLINE_IMAGE_MAX = 3_750_000;

export const isInlineImage = (a: SendAttachment) => INLINE_IMAGE_TYPES.has(a.mime) && a.size <= INLINE_IMAGE_MAX;

export function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** The list of attached files that goes after my message. */
export function attachmentList(files: SendAttachment[], note?: (a: SendAttachment) => string): string {
  if (!files.length) return '';
  const lines = files.map((a) => `- ${a.name} (${humanSize(a.size)}): ${a.path}${note ? note(a) : ''}`);
  return `Attached files (copies in this chat's folder):\n${lines.join('\n')}`;
}

export const withAttachments = (text: string, files: SendAttachment[], note?: (a: SendAttachment) => string) =>
  files.length ? `${text}\n\n${attachmentList(files, note)}` : text;

let downloads = path.join(os.homedir(), 'Downloads');
const pad = (n: number) => String(n).padStart(2, '0');
const started = new Date();
/** When this run of Nightport started, so a huddle 4 today never mixes with a huddle 4 from before. */
const RUN = `${started.getFullYear()}-${pad(started.getMonth() + 1)}-${pad(started.getDate())} ${pad(started.getHours())}${pad(started.getMinutes())}`;

/** My Downloads folder (main.ts sets it from Electron, which knows where it really is). */
export function setDownloadsFolder(dir: string): void {
  downloads = dir;
}

/**
 * Where a huddle's models put what they make for me: my Downloads, one folder per huddle
 * (Nightport huddles\<run> huddle <n>), shared by its members. A huddle's own folder is temporary
 * (deleted when Nightport quits or next starts), so nothing for me is kept there. Null for a normal chat.
 */
export function huddleOutput(folder: string): string | null {
  const parts = path.resolve(folder).split(/[\\/]/);
  if (parts.length < 2 || parts[parts.length - 2] !== '.huddles') return null;
  const m = /^huddle-(\d+)-/.exec(parts[parts.length - 1]!);
  return m ? path.join(downloads, 'Nightport huddles', `${RUN} huddle ${m[1]}`) : null;
}

/** Where a chat's models save what they make: its artifacts folder, or my Downloads for a huddle. */
export const artifactsOf = (folder: string): string => huddleOutput(folder) ?? path.join(folder, 'artifacts');

/** The parts of a chat folder a model may use: what I attached, and where it saves what it makes. */
export const chatFolderDirs = (folder: string | undefined): string[] =>
  folder ? [path.join(folder, 'files'), artifactsOf(folder)] : [];

/** Tells the model where its chat folder is, and whether it may write artifacts there. */
export function chatFolderNote(folder: string | undefined, canWrite: boolean, writeWithoutAsking = false): string {
  if (!folder) return '';
  const files = path.join(folder, 'files');
  const artifacts = artifactsOf(folder);
  const huddle = artifacts !== path.join(folder, 'artifacts');
  if (huddle && canWrite)
    try {
      mkdirSync(artifacts, { recursive: true });
    } catch {
      // Made by the model when it writes, if not here.
    }
  const write = canWrite
    ? ` Save documents, mockups, diagrams, builds and other things you make for affluent (not changes to the project) in ${artifacts}${writeWithoutAsking ? '; writing there needs no approval' : ''}. Tell affluent the file name when you do.`
    : '';
  const temp = huddle
    ? ` This is a huddle: its folder is temporary and deleted when Nightport closes, so put nothing affluent should keep there${canWrite ? `; ${artifacts} is in affluent's Downloads and stays` : ''}.`
    : '';
  return `This chat has its own folder, ${folder}. Files affluent attaches are copied into ${files}.${write}${temp}`;
}

/**
 * Tells the model which of my sidebar folders the chat is in, and where the other chats of that
 * folder keep their transcripts: so it can read what they know, and (Claude, Codex) message them.
 */
export function listFolderNote(f: ListFolderInfo | undefined, canMessage: boolean): string {
  if (!f) return '';
  return (
    `This chat is one of affluent's "${f.name}" chats: they all work on the same thing. ${f.note} lists them, ` +
    `with who answers each and where it works, and each one's folder in ${f.dir} holds its transcript. ` +
    "Read another chat's transcript when its work matters here, instead of asking affluent to repeat it." +
    (canMessage
      ? ' To ask one of them something or hand it a task, use message_chat (list_chats shows them; affluent approves each message).'
      : '')
  );
}

export const imageBase64 = (a: SendAttachment) => readFileSync(a.path).toString('base64');

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** True for a Claude file write that lands inside the chat's own artifacts folder. */
export function artifactWriteAllowed(
  tool: string,
  input: unknown,
  chatFolder: string | undefined,
  cwd: string,
): boolean {
  if (!chatFolder || !WRITE_TOOLS.has(tool) || !input || typeof input !== 'object') return false;
  const i = input as { file_path?: unknown; notebook_path?: unknown };
  const target =
    typeof i.file_path === 'string' ? i.file_path : typeof i.notebook_path === 'string' ? i.notebook_path : null;
  if (!target) return false;
  return insideFolder(artifactsOf(chatFolder), path.resolve(cwd, target));
}
