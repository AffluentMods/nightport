// My about-me and rules, which any chat may now change with its own file tools: whoever changes
// them (a model, Obsidian, me in another editor), the version before is kept in .history, so a bad
// change can be undone. Nightport remembers each file as it last saw it, notices a change (a folder
// watch, and a check after a chat's write), and keeps the remembered text. No Electron.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { Logger } from '../log';
import { FolderWatch } from '../watch-folder';
import { keepVersion } from './editing';
import { MEMORY_FILES, VAULT, absOf } from './layout';

/** The memory files a model may change; notes.md is Nightport's own (rebuilt from approved notes). */
export const EDITABLE_MEMORY = [MEMORY_FILES.aboutMe, MEMORY_FILES.rules] as const;

export class MemoryHistory {
  private readonly seen = new Map<string, string>();
  private watcher: FolderWatch | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** How many looks at the files were begun: only what the last one saw counts. */
  private looks = 0;

  constructor(
    private readonly root: string,
    private readonly log: Pick<Logger, 'warn'>,
  ) {}

  private read(rel: string): string | null {
    try {
      return readFileSync(absOf(this.root, rel), 'utf8');
    } catch {
      return null;
    }
  }

  /** Remembers the files as they are now and watches the memory folder. */
  start(): void {
    for (const rel of EDITABLE_MEMORY) {
      const text = this.read(rel);
      if (text !== null) this.seen.set(rel, text);
    }
    this.watcher ??= new FolderWatch({
      dir: absOf(this.root, VAULT.memory),
      seen: () => {
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.checkSlowly(), 250);
      },
      back: () => void this.checkSlowly(),
      // The check after each write still runs.
      failed: (e) => this.log.warn('memory_watch_failed', { error: e instanceof Error ? e.message : String(e) }),
    });
    this.watcher.look();
  }

  /** Keeps the version before any change since last time. The files that changed, by vault path. */
  check(): string[] {
    this.looks += 1;
    return this.compare(EDITABLE_MEMORY.map((rel) => this.read(rel)));
  }

  /** The same with the files read off this thread, for the watcher: nobody waits for that. */
  private async checkSlowly(): Promise<void> {
    const look = ++this.looks;
    const texts = await Promise.all(
      EDITABLE_MEMORY.map((rel) => readFile(absOf(this.root, rel), 'utf8').catch(() => null)),
    );
    // Closed, or somebody looked later than this.
    if (this.watcher && look === this.looks) this.compare(texts);
  }

  private compare(texts: readonly (string | null)[]): string[] {
    const changed: string[] = [];
    for (const [i, rel] of EDITABLE_MEMORY.entries()) {
      const now = texts[i] ?? null;
      if (now === null) continue;
      const before = this.seen.get(rel);
      if (before !== undefined && before !== now) {
        try {
          keepVersion(this.root, rel, before);
        } catch (e) {
          this.log.warn('memory_history_failed', { error: e instanceof Error ? e.message : String(e) });
        }
        changed.push(rel);
      }
      this.seen.set(rel, now);
    }
    return changed;
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer);
    this.watcher?.close();
    this.watcher = null;
  }
}
