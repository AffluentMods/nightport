import { api } from '../api';
import { isRemote } from '../remote/bridge';

// Which chats' streaming text this window shows right now. Every view that follows a chat live (the
// open chat, the Ask Nightport panel, each member of a huddle) holds its chats here while it is on
// screen; the main process sends live text only for these, so chats working in the background
// don't flood the window. The rest of a chat's events always come.
const held = new Map<number, number>();

function send(): void {
  if (isRemote) return;
  void api.chats.watchDrafts({ chatIds: [...held.keys()] }).catch(() => undefined);
}

/**
 * Follows these chats' live text until the returned function is called. Sent at once, before the
 * caller asks for its snapshot: the main process takes calls in order, so no text falls between
 * the snapshot and the first live chunk.
 */
export function watchDrafts(chatIds: readonly number[]): () => void {
  const ids = [...new Set(chatIds)];
  if (!ids.length) return () => undefined;
  let added = false;
  for (const id of ids) {
    const n = held.get(id) ?? 0;
    held.set(id, n + 1);
    if (n === 0) added = true;
  }
  if (added) send();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    let removed = false;
    for (const id of ids) {
      const n = held.get(id) ?? 0;
      if (n <= 1) {
        held.delete(id);
        removed = true;
      } else held.set(id, n - 1);
    }
    if (removed) send();
  };
}
