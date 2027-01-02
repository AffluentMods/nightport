// What Settings says about a backup: what is in it, what is not, and what is off after it was put back.
import type { BackupContents, BackupLeftOut, BackupOff } from '../../electron/shared/types';

const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : more}`;
/** A time from the database has no zone in it, and is UTC ("2027-01-01 10:17:04"). */
export const date = (at: string) =>
  new Date(/^[\d-]+ [\d:.]+$/.test(at) ? `${at.replace(' ', 'T')}Z` : at).toLocaleString(undefined, {
    dateStyle: 'long',
    timeStyle: 'short',
  });
export const listed = (names: readonly string[]) =>
  names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');

/** What never goes in a backup, whoever makes it (shared/2.0/backup.md). */
export const NEVER_IN =
  'Never in a backup: keys, sign-ins, paired phones, what you allowed an AI for good, words you have not sent, how wide windows and panels are, the files and pictures of chats, and your projects themselves.';

/** "12 chats with 340 messages, 3 projects, 8 notes". */
export function holdsWords(c: Omit<BackupContents, 'id' | 'name' | 'bytes'>): string {
  return [
    `${many(c.chats + c.archivedChats, 'chat')} with ${many(c.messages, 'message')}`,
    many(c.projects.length, 'project'),
    ...(c.kind === 'backup' ? [many(c.notes, 'note')] : []),
  ].join(', ');
}

/** What could not go in, one line each. None when everything did. */
export function leftOutWords(l: BackupLeftOut): { words: string; names: string[] }[] {
  const said: { words: string; names: string[] }[] = [];
  const put = (names: string[], one: string, more: string) => {
    if (names.length) said.push({ words: names.length === 1 ? `1 ${one}` : `${names.length} ${more}`, names });
  };
  put(l.notesWithKeys, 'note looks like it has a key in it', 'notes look like they have a key in them');
  put(l.keyFolders, 'folder is made for keys or sign-ins', 'folders are made for keys or sign-ins');
  put(l.largeNotes, 'note is too large', 'notes are too large');
  put(l.busyNotes, 'note was open in another program', 'notes were open in another program');
  if (l.waitingMessages)
    said.push({
      words:
        l.waitingMessages === 1
          ? '1 message was still waiting to be sent'
          : `${l.waitingMessages} messages were still waiting to be sent`,
      names: [],
    });
  return said;
}

/** What becomes of colors and the like with this one. */
export const lookWords = (c: Pick<BackupContents, 'look'>): string =>
  c.look
    ? 'Your colors, text size, shortcuts and picture come back too.'
    : 'It has no colors, text size, shortcuts or picture in it, so those stay as they are now.';

const s = (n: number, one: string, more: string) => (n === 1 ? `1 ${one}` : `${n} ${more}`);

/** "today", "yesterday" or "3 days ago", and the date once it is long ago. */
export function daysAgo(at: string, now = new Date()): string {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(new Date(at))) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days <= 30) return `${days} days ago`;
  return new Date(at).toLocaleDateString(undefined, { dateStyle: 'long' });
}

/** What is off until I say yes again, one line each. `name` hides names while I record. */
export function offWords(off: BackupOff, name: (n: string) => string = (n) => n): string[] {
  const named = (names: string[]) => names.map(name).join(', ');
  return [
    off.schedules.length && `Schedules, paused: ${named(off.schedules)}`,
    off.toolServers.length && `Tool servers: ${named(off.toolServers)}`,
    off.skills.length && `Skills: ${named(off.skills)}`,
    off.networkProjects.length &&
      `Projects on a network drive, in the archive: ${named(off.networkProjects)}. Add the folder again to bring them back`,
    off.teams && `${s(off.teams, 'team', 'teams')}, stopped`,
    off.reminders && `${s(off.reminders, 'reminder', 'reminders')}`,
    off.fullAuto && `${s(off.fullAuto, 'chat was on Full auto and is', 'chats were on Full auto and are')} on Auto now`,
    off.copiesGone &&
      `${s(off.copiesGone, 'chat had its own copy of a project that is not here: it works', 'chats had their own copies of a project that are not here: they work')} in the project itself`,
    off.connections && `${s(off.connections, 'AI needs its key', 'AIs need their keys')} again`,
    off.notesSkipped && `${s(off.notesSkipped, 'note', 'notes')} could not be put back`,
  ].filter((w): w is string => typeof w === 'string');
}
