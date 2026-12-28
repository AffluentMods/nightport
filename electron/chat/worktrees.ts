// Worktree chats: each gets its own git worktree and branch, so several chats can work on one repo
// without touching each other's files until merge-back.
import path from 'node:path';
import type { Logger } from '../log';
import type { CrewMemberRole } from '../shared/profiles';
import type { ArchiveCheck, Chat, GitCommit, GitStatus, ProviderId, SavePoint } from '../shared/types';
import { GitOps, slug, TURN_MS } from '../git-ops';
import { applyWorktreeSetup, unlinkWorktreeSharedDirs, type WorktreeSetupResult } from './worktree-setup';
import { Store, UserError } from '../store/repo';

const turnLabel = (itemId: number) => `Before message ${itemId}`;

/** A checkpoint in the words of the message it was kept before; `words` gives those, or null when it is gone. */
export function pointInWords(point: SavePoint, words: (itemId: number) => string | null): SavePoint {
  const itemId = /^Before message (\d+)$/.exec(point.label)?.[1];
  if (!itemId) return point;
  const text = words(Number(itemId))?.replace(/\s+/g, ' ').trim();
  return {
    id: point.id,
    label: text ? `Before "${text.length > 48 ? `${text.slice(0, 48)}...` : text}"` : 'Before a message',
  };
}

export class Worktrees {
  /** Chats whose copy is being put back or discarded, until that is over. */
  private readonly moving = new Map<number, Promise<void>>();
  /** Chats that go without a checkpoint before each message: it took too long there, or failed. */
  private readonly without = new Set<number>();

  constructor(
    private readonly store: Store,
    private readonly git: GitOps,
    /** Where worktrees live: %LOCALAPPDATA%\Nightport Worktrees for the installed app (no installer owns it). */
    private readonly root: string,
    private readonly log: Logger,
  ) {}

  cwd(chat: Chat): string {
    return chat.worktreePath ?? this.store.getProject(chat.projectId).path;
  }

  async createChat(
    projectId: number,
    title: string,
    provider: ProviderId,
    extra: {
      claudeAccount?: string | null;
      codexAccount?: string | null;
      helperOf?: number | null;
      teamRole?: CrewMemberRole | null;
    } = {},
  ): Promise<Chat> {
    const project = this.store.getProject(projectId);
    const base = await this.git.currentBranch(project.path);
    const chat = this.store.createChat(projectId, title, provider, extra);
    const dir = path.join(this.root, String(projectId), String(chat.id));
    const branch = `nightport/${slug(title)}-${chat.id}`;
    try {
      await this.git.createWorktree(project.path, dir, branch, base);
    } catch (e) {
      this.store.archiveChat(chat.id);
      this.log.error('worktree_create_failed', { projectId, error: String(e) });
      throw new UserError(`Couldn't create a worktree: ${e instanceof Error ? e.message : String(e)}`);
    }
    const setup = await applyWorktreeSetup(project.path, dir).catch(() => null);
    this.log.info('worktree_created', {
      chatId: chat.id,
      dir,
      branch,
      base,
      ...(setup && (setup.linkedDirs.length > 0 || setup.copiedFiles.length > 0) ? { setup } : {}),
    });
    return this.store.setChatWorktree(chat.id, dir, branch, base);
  }

  /** Links shared dependency directories (from nightport.json or default node_modules) after explicit user approval. */
  async linkDeps(chat: Chat): Promise<WorktreeSetupResult> {
    if (!chat.worktreePath) {
      throw new UserError('This chat works in the project folder itself, not in a worktree.');
    }
    const project = this.store.getProject(chat.projectId);
    const fromConfig = await applyWorktreeSetup(project.path, chat.worktreePath, undefined, { allowShareDirs: true });
    if (fromConfig.linkedDirs.length > 0 || fromConfig.refused) return fromConfig;
    return applyWorktreeSetup(
      project.path,
      chat.worktreePath,
      { shareDirs: ['node_modules'] },
      { allowShareDirs: true },
    );
  }

  status(chat: Chat): Promise<GitStatus> {
    return this.git.status(this.cwd(chat), chat.worktreePath ? chat.baseBranch : null, Boolean(chat.worktreePath));
  }

  async archiveCheck(chat: Chat, words: (itemId: number) => string | null = () => null): Promise<ArchiveCheck> {
    if (!chat.worktreePath || !chat.branch || !chat.baseBranch)
      return { isWorktree: false, uncommitted: [], unmerged: [], checkpoints: [] };
    const project = this.store.getProject(chat.projectId);
    let uncommitted: string[] = [];
    try {
      uncommitted = (await this.git.status(chat.worktreePath, null, true)).files.map((f) => f.path);
    } catch {
      // The worktree folder may already be gone.
    }
    const unmerged = await this.git.unmergedCommits(project.path, chat.branch, chat.baseBranch);
    const checkpoints = [
      ...(await this.git.savePoints(project.path, chat.id)),
      ...(await this.git
        .lostWork(project.path, chat.id, chat.branch, chat.baseBranch, uncommitted)
        // Without `unmerged` it is said already that git can't tell.
        .catch(() => (unmerged ? [{ id: 0, label: "Git couldn't say which there are" }] : []))),
    ].map((s) => pointInWords(s, words).label);
    return { isWorktree: true, uncommitted, unmerged, checkpoints };
  }

  async remove(chat: Chat): Promise<void> {
    if (!chat.worktreePath) return;
    const project = this.store.getProject(chat.projectId);
    await unlinkWorktreeSharedDirs(project.path, chat.worktreePath).catch(() => undefined);
    await this.git.dropSavePoints(project.path, chat.id);
    await this.git.removeWorktree(project.path, chat.worktreePath, chat.branch);
    this.log.info('worktree_removed', { chatId: chat.id, dir: chat.worktreePath, branch: chat.branch });
  }

  /** A chat's own copy, on its own branch: the only thing discarding and putting back may touch. */
  private async copyOf(chat: Chat): Promise<{ dir: string; base: string }> {
    const { worktreePath: dir, branch, baseBranch: base } = chat;
    if (!dir || !branch || !base)
      throw new UserError('This chat works in the project folder itself, not in its own copy.');
    const on = await this.git.currentBranch(dir);
    if (on !== branch)
      throw new UserError(`This chat's copy is on ${on}, not on its own branch ${branch}. Switch it back first.`);
    return { dir, base };
  }

  async copyFiles(chat: Chat): Promise<{ path: string; added: number | null; removed: number | null }[]> {
    if (!chat.worktreePath || !chat.baseBranch) return [];
    return this.git.filesSince(chat.worktreePath, chat.baseBranch);
  }

  discardCopy(chat: Chat): Promise<SavePoint> {
    return this.alone(chat.id, () => this.discard(chat));
  }

  private async discard(chat: Chat): Promise<SavePoint> {
    const { dir, base } = await this.copyOf(chat);
    const files = await this.git.filesSince(dir, base);
    const kept = await this.git.savePoint(
      dir,
      chat.id,
      `Before discarding ${files.length} file${files.length === 1 ? '' : 's'}`,
    );
    await this.git.resetCopy(dir, base);
    this.log.info('copy_discarded', { chatId: chat.id, files: files.length, kept: kept.id });
    return kept;
  }

  /**
   * Keeps how a chat's copy is before a message goes out; the message waits for that, TURN_MS at most. Claude keeps
   * it itself, for each file it touches; Codex and Gemini keep nothing. Only in a chat's own copy: a shared folder
   * has the work of others in it. What the message said stays in Nightport: git is given only its number.
   * Any chat's message also waits while its copy is being put back or discarded. Undefined when nothing is waited for.
   */
  beforeTurn(chat: Chat, itemId: number, say: (text: string) => void): Promise<void> | undefined {
    const moving = this.moving.get(chat.id);
    const dir = chat.worktreePath;
    const keeps =
      dir && chat.branch && (chat.provider === 'codex' || chat.provider === 'gemini') && !this.without.has(chat.id);
    if (!moving && !keeps) return undefined;
    return (async () => {
      await moving;
      if (keeps) await this.keepTurn(chat, dir, itemId, say);
    })();
  }

  private async keepTurn(chat: Chat, dir: string, itemId: number, say: (text: string) => void): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const kept = this.git.turnPoint(dir, chat.id, turnLabel(itemId));
      const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), TURN_MS)));
      if ((await Promise.race([kept, late])) !== 'late') return;
      kept.catch(() => undefined);
      this.log.warn('turn_checkpoint_late', { chatId: chat.id });
      say(
        "Keeping a checkpoint before each message takes too long in this chat's copy, so there are none until Nightport starts again. Commit now and then to have something to go back to.",
      );
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      this.log.warn('turn_checkpoint_failed', { chatId: chat.id, error });
      say(
        `Nightport couldn't keep a checkpoint before this message (${error}), and won't try again in this chat until it starts again.`,
      );
    } finally {
      clearTimeout(timer);
    }
    this.without.add(chat.id);
  }

  /** Putting back and discarding, one at a time for a chat. A message sent meanwhile waits (beforeTurn). */
  private async alone<T>(chatId: number, work: () => Promise<T>): Promise<T> {
    const before = this.moving.get(chatId);
    const all = (async () => {
      await before;
      return work();
    })();
    const over = all.then(
      () => undefined,
      () => undefined,
    );
    this.moving.set(chatId, over);
    try {
      return await all;
    } finally {
      if (this.moving.get(chatId) === over) this.moving.delete(chatId);
    }
  }

  async savePoints(chat: Chat): Promise<SavePoint[]> {
    return chat.worktreePath ? this.git.savePoints(chat.worktreePath, chat.id, true) : [];
  }

  restorePoint(chat: Chat, id: number): Promise<void> {
    return this.alone(chat.id, () => this.putBack(chat, id));
  }

  private async putBack(chat: Chat, id: number): Promise<void> {
    const { dir, base } = await this.copyOf(chat);
    // How it is now stays reachable too, when there is anything to lose.
    if ((await this.git.filesSince(dir, base)).length > 0 || (await this.git.anythingStaged(dir)))
      await this.git.savePoint(dir, chat.id, 'Before going back to a checkpoint');
    await this.git.restorePoint(dir, chat.id, id);
    this.log.info('copy_restored', { chatId: chat.id, id });
  }

  async mergeBack(chat: Chat): Promise<GitCommit[]> {
    if (!chat.worktreePath || !chat.branch || !chat.baseBranch) {
      throw new UserError('Only worktree chats can be merged back. This chat works in the repository itself.');
    }
    const project = this.store.getProject(chat.projectId);
    const commits = await this.git.mergeBack(project.path, chat.branch, chat.baseBranch);
    this.log.info('merged_back', {
      chatId: chat.id,
      branch: chat.branch,
      base: chat.baseBranch,
      commits: commits.length,
    });
    return commits;
  }
}
