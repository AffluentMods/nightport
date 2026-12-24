// A chat I opened with New chat and left without sending anything goes away, as if it was never
// made: other apps only keep a chat once you've written in it. It goes when I leave it, and at
// start for one left open when Nightport closed. Nothing here needs Electron.
import { rmSync } from 'node:fs';
import type { Logger } from '../log';
import type { Store } from '../store/repo';
import type { ChatFolders } from './folders';

export interface DiscardDeps {
  store: Pick<Store, 'emptyChats' | 'discardEmptyChat'>;
  folders: Pick<ChatFolders, 'existing'>;
  log: Logger;
  /** Just before it goes: its live session (if any) is closed. */
  closing?(chatId: number): void;
}

/**
 * Removes the chat, and the folder Nightport made for it, if nothing has happened in it (see
 * Store.emptyChats). A chat whose folder holds anything of mine (a file I added, notes I wrote)
 * stays. Returns its project when it went, null when it stays.
 */
export function discardIfEmpty(d: DiscardDeps, id: number): number | null {
  const [chat] = d.store.emptyChats(id);
  if (!chat) return null;
  const folder = d.folders.existing(chat);
  if (folder?.mine) return null;
  d.closing?.(id);
  if (!d.store.discardEmptyChat(id)) return null;
  if (folder) {
    try {
      rmSync(folder.dir, { recursive: true, force: true });
    } catch (e) {
      // Windows can hold a file open (Obsidian showing the transcript); the folder is empty of mine.
      d.log.warn('empty_chat_folder_left', { id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  d.log.info('empty_chat_discarded', { id });
  return chat.projectId;
}

/** New chats with something written and not sent, by id (the text itself stays in the window's storage). */
export const DRAFTED_KEY = 'chats.drafted';

/** Every chat left empty. Returns the projects that lost one, for their index notes. */
export function discardAllEmpty(d: DiscardDeps, drafted: readonly number[] = []): number[] {
  const projects = new Set<number>();
  for (const c of d.store.emptyChats()) {
    if (drafted.includes(c.id)) continue;
    const p = discardIfEmpty(d, c.id);
    if (p !== null) projects.add(p);
  }
  return [...projects];
}
