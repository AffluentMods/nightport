// Closing Nightport or installing an update stops every chat that's still working. Both check
// first: what's going, in words. No Electron imports.

export interface WorkNow {
  /** Titles of the chats with a turn or background work going. */
  chats: string[];
  /** Huddles still running. */
  huddles: number;
  /** Huddles whose rounds are over and that wait for me to end them: their rooms go with the app. */
  waiting?: number;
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

/** What closing (or restarting into an update) asks first, or null when nothing would be lost. */
export function closeQuestion(w: WorkNow, doing = 'Closing'): { title: string; body: string } | null {
  const words = workWords(w);
  const n = w.waiting ?? 0;
  const waits = n
    ? `${n === 1 ? 'A huddle waits' : `${n} huddles wait`} for you to end ${n === 1 ? 'it' : 'them'}, and closing loses ` +
      `${n === 1 ? 'its room and final write-up' : 'their rooms and final write-ups'}.`
    : '';
  if (words)
    return {
      title: 'Close Nightport while chats are working?',
      body: `${words} ${doing} stops ${w.chats.length + w.huddles === 1 ? 'it' : 'them'}.${waits ? ` ${waits}` : ''}`,
    };
  return waits ? { title: 'Close Nightport with a huddle waiting?', body: waits } : null;
}
