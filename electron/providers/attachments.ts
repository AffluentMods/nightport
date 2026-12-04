// How attached files and the chat folder are described to models. Each provider sends images its
// own way; every file is also named by its full path so the model can read it with its own tools.
import { readFileSync } from 'node:fs';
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

/** The parts of a chat folder a model may use: what I attached, and where it saves what it makes. */
export const chatFolderDirs = (folder: string | undefined): string[] =>
  folder ? [path.join(folder, 'files'), path.join(folder, 'artifacts')] : [];

/** Tells the model where its chat folder is, and whether it may write artifacts there. */
export function chatFolderNote(folder: string | undefined, canWrite: boolean, writeWithoutAsking = false): string {
  if (!folder) return '';
  const files = path.join(folder, 'files');
  const artifacts = path.join(folder, 'artifacts');
  const write = canWrite
    ? ` Save documents, mockups, diagrams and other things you make for affluent (not changes to the project) in ${artifacts}${writeWithoutAsking ? '; writing there needs no approval' : ''}. Tell affluent the file name when you do.`
    : '';
  return `This chat has its own folder, ${folder}. Files affluent attaches are copied into ${files}.${write}`;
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
  return insideFolder(path.join(chatFolder, 'artifacts'), path.resolve(cwd, target));
}
