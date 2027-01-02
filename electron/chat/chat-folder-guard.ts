// A chat folder's records: the transcript and notes.md, the files I attached, its logs. A step that
// would change one, or a command that names one (copying an attachment out, say), asks on a card in
// every permission mode instead of being refused. artifacts stays the chat's own.
// No Electron.
import path from 'node:path';
import { asOpened } from '../providers/read-guard';
import { stepFiles } from './made-files';

const slash = (p: string) => p.split('\\').join('/');
const fold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);

/** Whether `rel` (inside chats/, forward slashes) is a record: chats/<chat>/... or chats/<folder>/<dated chat>/... */
function isRecord(rel: string): boolean {
  const s = rel.split('/').filter(Boolean);
  const within = (rest: string[]) =>
    (rest.length >= 2 && (rest[0] === 'files' || rest[0] === 'logs')) ||
    (rest.length === 1 && rest[0]!.toLowerCase().endsWith('.md'));
  if (s.length >= 2 && within(s.slice(1))) return true;
  // A chat in a sidebar folder: its folder is named by its date (2026-12-10 Title (7)).
  return s.length >= 3 && s[1]!.startsWith('2') && within(s.slice(2));
}

/** A record's place in a command, after "<vault>/chats/": one or two folders, then files/, logs/ or a .md. */
const RECORD_IN_COMMAND = /^(?:[^/"'\n]+\/){1,2}(?:(?:files|logs)(?:\/|["'\s]|$)|[^/"'\n]*\.md\b)/i;

/**
 * Whether a step touches a chat folder's records under `chatsDir` (the vault's chats folder,
 * absolute): a file tool writing one, or a shell command that names one however it writes the path
 * (C:\..., /c/..., ~/...).
 */
export function touchesChatRecords(tool: string, input: unknown, chatsDir: string, cwd: string): boolean {
  if (!chatsDir) return false;
  const root = fold(slash(path.resolve(chatsDir))).replace(/\/+$/, '');
  for (const f of stepFiles(tool, input)) {
    const abs = fold(slash(asOpened(path.resolve(cwd, f))));
    if (abs.startsWith(`${root}/`) && isRecord(abs.slice(root.length + 1))) return true;
  }
  const i = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const command = typeof i.command === 'string' ? i.command : Array.isArray(i.command) ? i.command.join(' ') : '';
  if (!command) return false;
  // The vault folder's own name and chats/ ("nightport/chats/"), however the rest of the path is written.
  const tail = root.split('/').slice(-2).join('/').toLowerCase() + '/';
  const c = slash(command).toLowerCase();
  for (let at = c.indexOf(tail); at >= 0; at = c.indexOf(tail, at + 1)) {
    if (RECORD_IN_COMMAND.test(c.slice(at + tail.length))) return true;
  }
  return false;
}
