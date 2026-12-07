// Closing Nightport or installing an update stops every chat that's still working. Both check
// first: what's going, in words. No Electron imports.

export interface WorkNow {
  /** Titles of the chats with a turn or background work going. */
  chats: string[];
  /** Huddles still running. */
  huddles: number;
}

const list = (titles: string[]) => {
  const shown = titles.slice(0, 3).map((t) => `"${t}"`);
  const more = titles.length - shown.length;
  return more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(shown.length === 2 ? ' and ' : ', ');
};

/** What's working, as one sentence; null when nothing is. */
export function workWords(w: WorkNow): string | null {
  const parts: string[] = [];
  if (w.chats.length)
    parts.push(
      `${w.chats.length === 1 ? '1 chat is' : `${w.chats.length} chats are`} still working (${list(w.chats)})`,
    );
  if (w.huddles) parts.push(`${w.huddles === 1 ? 'a huddle is' : `${w.huddles} huddles are`} still going`);
  if (!parts.length) return null;
  const s = parts.join(', and ');
  return `${s[0]!.toUpperCase()}${s.slice(1)}.`;
}
