// My about-me and rules, which any chat may now change with its own file tools: whoever changes
// them (a model, Obsidian, me in another editor), the version before is kept in .history, so a bad
// change can be undone. Nightport remembers each file as it last saw it, notices a change (a folder
// watch, and a check after a chat's write), and keeps the remembered text. No Electron.
import { type FSWatcher, existsSync, readFileSync, watch } from 'node:fs';
import type { Logger } from '../log';
import { keepVersion } from './editing';
import { MEMORY_FILES, VAULT, absOf } from './layout';

/** The memory files a model may change; notes.md is Nightport's own (rebuilt from approved notes). */
export const EDITABLE_MEMORY = [MEMORY_FILES.aboutMe, MEMORY_FILES.rules] as const;

export class MemoryHistory {
  private readonly seen = new Map<string, string>();
  private watcher: FSWatcher | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly root: string,
    private readonly log: Pick<Logger, 'warn'>,
  ) {}

  private read(rel: string): string | null {
    const abs = absOf(this.root, rel);
    try {
      return existsSync(abs) ? readFileSync(abs, 'utf8') : null;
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
    try {
      this.watcher = watch(absOf(this.root, VAULT.memory), () => {
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => this.check(), 250);
      });
      this.watcher.on('error', () => this.stopWatching());
    } catch (e) {
      // No watch (the folder is missing, or the system won't): the check after each write still runs.
      this.log.warn('memory_watch_failed', { error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Keeps the version before any change since last time. The files that changed, by vault path. */
  check(): string[] {
    const changed: string[] = [];
    for (const rel of EDITABLE_MEMORY) {
      const now = this.read(rel);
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

  private stopWatching(): void {
    this.watcher?.close();
    this.watcher = null;
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer);
    this.stopWatching();
  }
}
