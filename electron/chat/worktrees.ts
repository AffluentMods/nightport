// Worktree chats: each gets its own git worktree and branch, so several chats can work on one repo
// without touching each other's files until merge-back.
import path from 'node:path';
import type { Logger } from '../log';
import type { CrewMemberRole } from '../shared/profiles';
import type { ArchiveCheck, Chat, GitCommit, GitStatus, ProviderId } from '../shared/types';
import { GitOps, slug } from '../git-ops';
import { Store, UserError } from '../store/repo';

export class Worktrees {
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
    this.log.info('worktree_created', { chatId: chat.id, dir, branch, base });
    return this.store.setChatWorktree(chat.id, dir, branch, base);
  }

  status(chat: Chat): Promise<GitStatus> {
    return this.git.status(this.cwd(chat), chat.worktreePath ? chat.baseBranch : null, Boolean(chat.worktreePath));
  }

  async archiveCheck(chat: Chat): Promise<ArchiveCheck> {
    if (!chat.worktreePath || !chat.branch || !chat.baseBranch)
      return { isWorktree: false, uncommitted: [], unmerged: [] };
    const project = this.store.getProject(chat.projectId);
    let uncommitted: string[] = [];
    try {
      uncommitted = (await this.git.status(chat.worktreePath, null, true)).files.map((f) => f.path);
    } catch {
      // The worktree folder may already be gone.
    }
    const unmerged = await this.git.unmergedCommits(project.path, chat.branch, chat.baseBranch);
    return { isWorktree: true, uncommitted, unmerged };
  }

  async remove(chat: Chat): Promise<void> {
    if (!chat.worktreePath) return;
    const project = this.store.getProject(chat.projectId);
    await this.git.removeWorktree(project.path, chat.worktreePath, chat.branch);
    this.log.info('worktree_removed', { chatId: chat.id, dir: chat.worktreePath, branch: chat.branch });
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
