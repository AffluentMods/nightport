// The open chat tabs, as ids. A chat that is archived or deleted keeps its id here (restored, its tab is
// back), so what is on screen is always asked for with `live`: the chats there are. No React.

export const MAX_TABS = 12;

interface Live {
  has(id: number): boolean;
}

/** One more tab, last. Past the limit one goes: first one whose chat is gone, then the oldest not on screen. */
export function addTab(ids: readonly number[], id: number, live: Live, onScreen: readonly number[] = []): number[] {
  if (ids.includes(id)) return [...ids];
  const next = [...ids, id];
  while (next.length > MAX_TABS) {
    const free = (x: number) => x !== id && !onScreen.includes(x);
    const gone = next.findIndex((x) => free(x) && !live.has(x));
    const at = gone >= 0 ? gone : next.findIndex(free);
    next.splice(Math.max(0, at), 1);
  }
  return next;
}

/** The tab to go to when `id` is closed: the one after it, else the one before; null when it was the only one. */
export function tabAfterClosing(ids: readonly number[], id: number, live: Live): number | null {
  const shown = ids.filter((x) => x === id || live.has(x));
  const at = shown.indexOf(id);
  return shown[at + 1] ?? shown[at - 1] ?? null;
}

/** Split view: the chat that is open (or was last, while another page is up) and the one beside it. */
export interface ChatPair {
  main: number | null;
  beside: number | null;
}

/** Opening the chat that is beside swaps the two, so both stay in view, unless the other one is gone. */
export function pairAfterOpening(pair: ChatPair, id: number, live: Live): ChatPair {
  if (id === pair.main) return pair;
  if (id !== pair.beside) return { main: id, beside: pair.beside };
  return { main: id, beside: pair.main !== null && live.has(pair.main) ? pair.main : null };
}

/** Chats closed, archived or deleted: with either of the two gone, the one that is left stands alone. */
export function pairAfterLeaving(pair: ChatPair, gone: Live): ChatPair {
  const without = (id: number | null) => (id !== null && gone.has(id) ? null : id);
  const main = without(pair.main);
  const beside = without(pair.beside);
  return main === pair.main && beside === pair.beside ? pair : { main, beside: null };
}

/** Takes the last closed tab whose chat is still there and isn't open; the others are dropped on the way. */
export function takeClosed(closed: readonly number[], open: readonly number[], live: Live): [number | null, number[]] {
  const at = closed.findIndex((id) => live.has(id) && !open.includes(id));
  return at < 0 ? [null, []] : [closed[at]!, closed.slice(at + 1)];
}
