// What Nightport keeps on this computer and how much room it takes (Settings, Storage and backup), and
// which chats' own copies of a project can go: only a copy with nothing unsaved in it, everything in it
// merged, no checkpoint left to go back to, and its chat quiet for a day. Archiving the chat is what removes the copy, so its messages stay.
import { existsSync } from 'node:fs';
import { opendir, readdir, stat, lstat } from 'node:fs/promises';
import path from 'node:path';
import type { GitOps } from './git-ops';
import type { Chat, StorageCopy, StorageReport } from './shared/types';
import { UserError } from './store/repo';

export const QUIET_MS = 24 * 3_600_000;
/** One folder is measured for this long at most; past that its size is "at least". */
const MEASURE_MS = 8_000;

/** The bytes in a folder. Links are never followed: what they point at isn't in it. */
export async function folderBytes(dir: string, limitMs = MEASURE_MS): Promise<{ bytes: number; whole: boolean }> {
  const until = Date.now() + limitMs;
  let bytes = 0;
  const todo = [dir];
  while (todo.length) {
    if (Date.now() > until) return { bytes, whole: false };
    const at = todo.pop()!;
    try {
      const files: string[] = [];
      for await (const entry of await opendir(at)) {
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) todo.push(path.join(at, entry.name));
        else if (entry.isFile()) files.push(path.join(at, entry.name));
      }
      // A few at a time, so a big node_modules doesn't fill the queue everything else waits in.
      for (let i = 0; i < files.length; i += 16) {
        const sizes = await Promise.all(
          files.slice(i, i + 16).map((f) =>
            lstat(f).then(
              (s) => s.size,
              () => 0,
            ),
          ),
        );
        for (const n of sizes) bytes += n;
        if (Date.now() > until) return { bytes, whole: false };
      }
    } catch {
      // Gone or not readable: it counts for nothing.
    }
  }
  return { bytes, whole: true };
}

export interface StorageDeps {
  git: Pick<GitOps, 'status' | 'currentBranch' | 'unmergedCommits' | 'hasSavePoints' | 'lostWork'>;
  /** Every chat in the lists (never archived or temporary ones), with its project. */
  chats(): { chat: Chat; projectName: string; projectPath: string; lastAt: string }[];
  /** Working now, or with a terminal open in it. */
  inUse(chatId: number): boolean;
  archive(chatId: number): Promise<void>;
  database: string;
  now?: () => number;
}

export class Storage {
  constructor(private readonly deps: StorageDeps) {}

  /** Whether a chat's copy can go, and if not, why. Anything git can't answer for stays. */
  private async state(c: ReturnType<StorageDeps['chats']>[number]): Promise<StorageCopy['state']> {
    const { chat } = c;
    const { worktreePath: dir, branch, baseBranch: base } = chat;
    if (this.deps.inUse(chat.id)) return 'working';
    if (!dir || !branch || !base || !existsSync(dir)) return 'unknown';
    try {
      if ((await this.deps.git.currentBranch(dir)) !== branch) return 'unknown';
      if ((await this.deps.git.status(dir, null, true)).files.length) return 'unsaved';
      const unmerged = await this.deps.git.unmergedCommits(c.projectPath, branch, base);
      if (!unmerged) return 'unknown';
      if (unmerged.length) return 'unmerged';
      // Work I discarded can still be brought back from its checkpoint, which goes with the copy.
      if (await this.deps.git.hasSavePoints(c.projectPath, chat.id)) return 'checkpoint';
      // So can work an answer threw away, when that is the only place it is.
      if ((await this.deps.git.lostWork(c.projectPath, chat.id, branch, base)).length) return 'checkpoint';
    } catch {
      return 'unknown';
    }
    const last = Date.parse(c.lastAt);
    if (!(last <= (this.deps.now?.() ?? Date.now()) - QUIET_MS)) return 'recent';
    return 'finished';
  }

  async look(): Promise<StorageReport> {
    const copies: StorageCopy[] = [];
    // One after the other: this is a page to read, not something to keep the disk busy for.
    for (const c of this.deps.chats()) {
      if (!c.chat.worktreePath) continue;
      const size = await folderBytes(c.chat.worktreePath);
      copies.push({
        chatId: c.chat.id,
        title: c.chat.title,
        projectName: c.projectName,
        path: c.chat.worktreePath,
        ...size,
        state: await this.state(c),
        lastAt: c.lastAt,
      });
    }
    copies.sort((a, b) => Number(b.state === 'finished') - Number(a.state === 'finished') || b.bytes - a.bytes);
    // The write-ahead log beside the database is part of it.
    const parts = ['', '-wal'].map((end) => this.deps.database + end);
    const sizes = await Promise.all(
      parts.map((f) =>
        stat(f).then(
          (s) => s.size,
          () => 0,
        ),
      ),
    );
    const backupsDir = path.join(path.dirname(this.deps.database), 'backups');
    const names = (await readdir(backupsDir).catch(() => [] as string[])).filter((n) => n.endsWith('.db'));
    return {
      copies,
      databaseBytes: sizes.reduce((a, b) => a + b, 0),
      updateCopies: { count: names.length, bytes: names.length ? (await folderBytes(backupsDir)).bytes : 0 },
    };
  }

  /** Archives a chat whose copy is finished, which removes the copy. Looked at again first: it may have changed. */
  async clean(chatId: number): Promise<void> {
    const c = this.deps.chats().find((x) => x.chat.id === chatId);
    if (!c?.chat.worktreePath) throw new UserError('That chat has no copy of its own anymore.');
    if ((await this.state(c)) !== 'finished')
      throw new UserError(`"${c.chat.title}" has changed since, so its copy stays. Check again.`);
    await this.deps.archive(chatId);
  }
}
