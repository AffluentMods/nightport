// Two chats working in one folder can change the same file without knowing of each other. Nightport sees
// every finished step, so the one that changes a file another chat changed a moment ago hears of it, once,
// with its next step; list_chats says which files each chat has been changing. No Electron imports.
import path from 'node:path';

/** How long a change counts as another chat still being at it. */
export const RECENT_MS = 30 * 60_000;
/** Files remembered at once, oldest dropped first. */
const MAX_FILES = 2000;

const key = (file: string) => (process.platform === 'win32' ? file.toLowerCase() : file);

export class SameFiles {
  /** By file: when each chat last changed it. */
  private readonly changes = new Map<string, { file: string; by: Map<number, number> }>();
  /** What each chat still has to hear, and what it has heard. */
  private readonly notes = new Map<number, { file: string; other: number; at: number }[]>();
  private readonly told = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  /** A step of a chat changed these files (absolute paths). */
  changed(chatId: number, files: readonly string[]): void {
    const now = this.now();
    for (const file of files) {
      const k = key(file);
      const was = this.changes.get(k);
      const by = was?.by ?? new Map<number, number>();
      for (const [other, at] of by) {
        if (other === chatId || now - at > RECENT_MS) continue;
        const pair = `${chatId}|${other}|${k}`;
        if (now - (this.told.get(pair) ?? -Infinity) < RECENT_MS) continue;
        this.told.set(pair, now);
        this.notes.set(chatId, [...(this.notes.get(chatId) ?? []), { file, other, at }]);
      }
      by.set(chatId, now);
      // Newest last, so the oldest go first when there are too many.
      this.changes.delete(k);
      this.changes.set(k, { file, by });
    }
    while (this.changes.size > MAX_FILES) this.changes.delete(this.changes.keys().next().value!);
    if (this.told.size > MAX_FILES)
      for (const [pair, at] of this.told) if (now - at > RECENT_MS) this.told.delete(pair);
  }

  /** What a chat should hear now, once: files it changed that another chat changed lately. */
  note(chatId: number, cwd: string): string | null {
    const mine = this.notes.get(chatId);
    if (!mine?.length) return null;
    this.notes.delete(chatId);
    const shown = mine.slice(0, 5).map(({ file, other, at }) => {
      const min = Math.max(1, Math.round((this.now() - at) / 60_000));
      return `${short(file, cwd)} (chat ${other}, ${min} minute${min === 1 ? '' : 's'} before you)`;
    });
    return (
      `Nightport: another chat changed ${mine.length === 1 ? 'a file' : 'files'} you just changed: ${shown.join(', ')}` +
      `${mine.length > shown.length ? ` and ${mine.length - shown.length} more` : ''}. Read it again before you change more there, ` +
      'keep what they did, and use message_chat to agree who has it if you both need it.'
    );
  }

  /** The files a chat changed lately, newest first. */
  recent(chatId: number, cwd: string): string[] {
    const now = this.now();
    return [...this.changes.values()]
      .filter((c) => now - (c.by.get(chatId) ?? -Infinity) <= RECENT_MS)
      .sort((a, b) => b.by.get(chatId)! - a.by.get(chatId)!)
      .map((c) => short(c.file, cwd));
  }
}

/** A file as it reads in its project, or its name when it is somewhere else. */
function short(file: string, cwd: string): string {
  const rel = path.relative(cwd, file);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.replace(/\\/g, '/') : path.basename(file);
}
