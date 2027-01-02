import type { DatabaseSync } from 'node:sqlite';
import type { CrewMemberRole } from '../shared/profiles';
import { normalizeTeamRole } from '../chat/roles';
import { stricterMode } from '../link/phone-switch';
import { forgetChatServers } from '../chat/mcp-grants';
import { forgetWorkspaceGrant } from '../chat/workspace-grant';
import type {
  ArchivedChat,
  Chat,
  ChatPermissionMode,
  ChatRole,
  EffortLevel,
  FirstStartState,
  Project,
  ProjectFolder,
  ProviderId,
  Notices,
} from '../shared/types';
import { FOLDER_COLORS, folderColorOf } from '../shared/types';
import { forgetChatStats } from './chat-stats';
import { SIMPLE_VIEW_SETTING_KEY } from '../shared/simple-view';
import { inTransaction } from './transaction';

/** The highest id a deleted chat ever had (see nextChatId). */
const LAST_CHAT_ID_KEY = 'lastChatId';

/** What new Claude, Codex and Gemini chats start on here. Decided once, at the first start (settleNewChatMode). */
const NEW_CHAT_MODE_KEY = 'chats.newChatMode';
const NOTICES_KEY = 'notices.computer';

/** 2.0 first-start progress. Decided once alongside newChatMode/simpleView so upgrades never see first start. */
const FIRST_START_KEY = 'onboarding.firstStart';

const DEFAULT_DONE_FIRST_START: FirstStartState = { done: true, step: 'welcome' };
const DEFAULT_NEW_FIRST_START: FirstStartState = { done: false, step: 'welcome' };

/**
 * An error whose message is safe and useful to show in the UI. A guard that refuses something sets
 * `code` to its name (sb_paused, sb_handoff_must_go_up and the like, as in Phase 10's source).
 */
export class UserError extends Error {
  override name = 'UserError';

  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

interface ProjectRow {
  id: number;
  path: string;
  name: string;
  folder_id: number | null;
  ord: number;
  created_at: string;
}

interface FolderRow {
  id: number;
  name: string;
  ord: number;
  collapsed: number;
  color: string | null;
}

const PROJECT_COLUMNS = 'id, path, name, folder_id, ord, created_at';
const FOLDER_COLUMNS = 'id, name, ord, collapsed, color';

interface ChatRow {
  id: number;
  project_id: number;
  title: string;
  provider: ProviderId;
  worktree_path: string | null;
  branch: string | null;
  model: string | null;
  effort: EffortLevel | null;
  ultra: number;
  permission_mode: ChatPermissionMode;
  base_branch: string | null;
  allow_edits: number;
  group_id: string | null;
  folder: string | null;
  role: ChatRole | null;
  paused_at: string | null;
  starred: number;
  opened_at: string | null;
  created_at: string;
  claude_account: string | null;
  codex_account: string | null;
  helper_of: number | null;
  list_folder_id: number | null;
  list_ord: number | null;
  profile_id: string | null;
  team_role_name: string | null;
  team_role_prompt: string | null;
  active_at: string | null;
  named: number;
  snoozed_until: string | null;
}

const CHAT_COLUMNS =
  'id, project_id, title, provider, worktree_path, branch, model, effort, ultra, permission_mode, base_branch, allow_edits, group_id, folder, role, paused_at, starred, opened_at, created_at, claude_account, codex_account, helper_of, list_folder_id, active_at, list_ord, profile_id, team_role_name, team_role_prompt, named, snoozed_until';

const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  path: r.path,
  name: r.name,
  folderId: r.folder_id,
  ord: r.ord,
  createdAt: r.created_at,
});

/** A folder's starting color: one from the palette at random, not the one it had. */
function randomFolderColor(not?: string): string {
  const pool = FOLDER_COLORS.filter((c) => c !== not);
  return pool[Math.floor(Math.random() * pool.length)]!;
}

const toFolder = (r: FolderRow): ProjectFolder => ({
  id: r.id,
  name: r.name,
  ord: r.ord,
  collapsed: r.collapsed === 1,
  color: folderColorOf(r.id, r.color),
});

const toChat = (r: ChatRow): Chat => ({
  id: r.id,
  projectId: r.project_id,
  title: r.title,
  provider: r.provider,
  worktreePath: r.worktree_path,
  branch: r.branch,
  model: r.model,
  effort: r.effort,
  ultra: r.ultra === 1,
  permissionMode: r.permission_mode,
  baseBranch: r.base_branch,
  allowEdits: r.allow_edits === 1,
  groupId: r.group_id,
  folder: r.folder,
  role: r.role,
  pausedAt: r.paused_at,
  starred: r.starred === 1,
  openedAt: r.opened_at,
  createdAt: r.created_at,
  claudeAccount: r.claude_account,
  codexAccount: r.codex_account,
  helperOf: r.helper_of,
  listFolderId: r.list_folder_id,
  listOrd: r.list_ord,
  profileId: r.profile_id,
  teamRoleName: r.team_role_name,
  teamRolePrompt: r.team_role_prompt,
  named: r.named === 1,
  activeAt: r.active_at,
  snoozedUntil: r.snoozed_until,
});

export class Store {
  onForgetZestSsh?: (id: number) => void;
  constructor(private readonly db: DatabaseSync) {}

  listProjects(): Project[] {
    const rows = this.db
      .prepare(
        `SELECT ${PROJECT_COLUMNS} FROM projects WHERE archived_at IS NULL ORDER BY ord, name COLLATE NOCASE, id`,
      )
      .all() as unknown as ProjectRow[];
    return rows.map(toProject);
  }

  getProject(id: number): Project {
    const row = this.db
      .prepare(`SELECT ${PROJECT_COLUMNS} FROM projects WHERE id = ? AND archived_at IS NULL`)
      .get(id) as unknown as ProjectRow | undefined;
    if (!row) throw new UserError('That project no longer exists.');
    return toProject(row);
  }

  /** Adds a project, or restores it if the same folder was removed before. */
  addProject(path: string, name: string): Project {
    const row = this.db
      .prepare(
        `INSERT INTO projects (path, name) VALUES (?, ?)
         ON CONFLICT (path) DO UPDATE SET archived_at = NULL
         RETURNING ${PROJECT_COLUMNS}`,
      )
      .get(path, name) as unknown as ProjectRow;
    return toProject(row);
  }

  /** Hides a project. Its chats and messages stay in the database; files on disk are never touched. */
  removeProject(id: number): void {
    const r = this.db
      .prepare("UPDATE projects SET archived_at = datetime('now') WHERE id = ? AND archived_at IS NULL")
      .run(id);
    if (r.changes === 0) throw new UserError('That project no longer exists.');
  }

  /**
   * Folders nobody works in any more: those of removed projects, and own copies of chats that are archived or in such
   * a project. All of them, or those of one project.
   */
  goneFolders(projectId: number | null = null): string[] {
    const rows = this.db
      .prepare(
        `SELECT path FROM projects WHERE archived_at IS NOT NULL AND id = ifnull(?1, id)
         UNION SELECT c.worktree_path FROM chats c JOIN projects p ON p.id = c.project_id
           WHERE c.worktree_path IS NOT NULL AND (c.archived_at IS NOT NULL OR p.archived_at IS NOT NULL)
             AND p.id = ifnull(?1, p.id)
         EXCEPT SELECT c.worktree_path FROM chats c JOIN projects p ON p.id = c.project_id
           WHERE c.worktree_path IS NOT NULL AND c.archived_at IS NULL AND p.archived_at IS NULL`,
      )
      .all(projectId) as { path: string }[];
    return rows.map((r) => r.path);
  }

  /** The folders chats work in, with their projects: each project's own, and its chats' own copies of it. */
  workFolders(): { projectId: number; folder: string }[] {
    return this.db
      .prepare(
        `SELECT id AS projectId, path AS folder FROM projects WHERE archived_at IS NULL
         UNION SELECT p.id, c.worktree_path FROM chats c JOIN projects p ON p.id = c.project_id
           WHERE c.worktree_path IS NOT NULL AND c.archived_at IS NULL AND p.archived_at IS NULL`,
      )
      .all() as { projectId: number; folder: string }[];
  }

  // Project folders (Phase 11.1). A folder holds projects only; deleting it moves them out.

  listFolders(): ProjectFolder[] {
    const rows = this.db
      .prepare(`SELECT ${FOLDER_COLUMNS} FROM project_folders ORDER BY ord, name COLLATE NOCASE, id`)
      .all() as unknown as FolderRow[];
    return rows.map(toFolder);
  }

  private getFolder(id: number): ProjectFolder {
    const row = this.db.prepare(`SELECT ${FOLDER_COLUMNS} FROM project_folders WHERE id = ?`).get(id) as unknown as
      | FolderRow
      | undefined;
    if (!row) throw new UserError('That folder no longer exists.');
    return toFolder(row);
  }

  createFolder(name: string): ProjectFolder {
    // A new folder goes to the top; I drag folders where I want them.
    const next = (this.db.prepare('SELECT COALESCE(MIN(ord), 1) - 1 AS n FROM project_folders').get() as { n: number })
      .n;
    const row = this.db
      .prepare(`INSERT INTO project_folders (name, ord, color) VALUES (?, ?, ?) RETURNING ${FOLDER_COLUMNS}`)
      .get(name, next, randomFolderColor()) as unknown as FolderRow;
    return toFolder(row);
  }

  renameFolder(id: number, name: string): ProjectFolder {
    this.getFolder(id);
    const row = this.db
      .prepare(`UPDATE project_folders SET name = ? WHERE id = ? RETURNING ${FOLDER_COLUMNS}`)
      .get(name, id) as unknown as FolderRow;
    return toFolder(row);
  }

  /** A color I chose (#rrggbb), or null for a new random one (never the one it had). */
  setFolderColor(id: number, color: string | null): ProjectFolder {
    const was = this.getFolder(id).color;
    const next = color ?? randomFolderColor(was);
    const row = this.db
      .prepare(`UPDATE project_folders SET color = ? WHERE id = ? RETURNING ${FOLDER_COLUMNS}`)
      .get(next.toLowerCase(), id) as unknown as FolderRow;
    return toFolder(row);
  }

  setFolderCollapsed(id: number, collapsed: boolean): ProjectFolder {
    this.getFolder(id);
    const row = this.db
      .prepare(`UPDATE project_folders SET collapsed = ? WHERE id = ? RETURNING ${FOLDER_COLUMNS}`)
      .get(collapsed ? 1 : 0, id) as unknown as FolderRow;
    return toFolder(row);
  }

  /** Deletes a folder. Its projects move out to the top level; no project or chat is touched. */
  removeFolder(id: number): void {
    this.getFolder(id);
    this.transaction(() => {
      this.db.prepare('UPDATE projects SET folder_id = NULL WHERE folder_id = ?').run(id);
      this.db.prepare('UPDATE chats SET list_folder_id = NULL WHERE list_folder_id = ?').run(id);
      this.db.prepare('DELETE FROM project_folders WHERE id = ?').run(id);
    });
  }

  /** Puts a folder just before another one, or last. */
  moveFolder(id: number, beforeId: number | null): void {
    this.getFolder(id);
    const order = this.listFolders()
      .map((f) => f.id)
      .filter((x) => x !== id);
    const at = beforeId === null ? -1 : order.indexOf(beforeId);
    order.splice(at < 0 ? order.length : at, 0, id);
    const set = this.db.prepare('UPDATE project_folders SET ord = ? WHERE id = ?');
    this.transaction(() => order.forEach((fid, i) => set.run(i + 1, fid)));
  }

  /** Moves a project into a folder (or out, with null), just before another project there, or last. */
  moveProject(id: number, folderId: number | null, beforeId: number | null): Project {
    this.getProject(id);
    if (folderId !== null) this.getFolder(folderId);
    const siblings = this.listProjects()
      .filter((p) => p.folderId === folderId && p.id !== id)
      .map((p) => p.id);
    const at = beforeId === null ? -1 : siblings.indexOf(beforeId);
    siblings.splice(at < 0 ? siblings.length : at, 0, id);
    const set = this.db.prepare('UPDATE projects SET ord = ? WHERE id = ?');
    this.transaction(() => {
      this.db.prepare('UPDATE projects SET folder_id = ? WHERE id = ?').run(folderId, id);
      siblings.forEach((pid, i) => set.run(i + 1, pid));
    });
    return this.getProject(id);
  }

  // Starred chats and Recents (Phase 11.1).

  setStarred(id: number, starred: boolean): Chat {
    const row = this.db
      .prepare(`UPDATE chats SET starred = ? WHERE id = ? AND archived_at IS NULL RETURNING ${CHAT_COLUMNS}`)
      .get(starred ? 1 : 0, id) as unknown as ChatRow | undefined;
    if (!row) throw new UserError('That chat no longer exists.');
    return toChat(row);
  }

  /** Notes that I opened a chat, for Recents. */
  markOpened(id: number): void {
    this.db
      .prepare(
        "UPDATE chats SET opened_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), opened_seq = (SELECT COALESCE(MAX(opened_seq), 0) + 1 FROM chats) WHERE id = ? AND archived_at IS NULL",
      )
      .run(id);
  }

  /** Starred chats, and the ones I opened most recently, in projects still in the list. */
  pinnedChats(limit = 10): { starred: Chat[]; recent: Chat[] } {
    const live =
      'archived_at IS NULL AND temp = 0 AND project_id IN (SELECT id FROM projects WHERE archived_at IS NULL)';
    const starred = this.db
      .prepare(`SELECT ${CHAT_COLUMNS} FROM chats WHERE starred = 1 AND ${live} ORDER BY title COLLATE NOCASE, id`)
      .all() as unknown as ChatRow[];
    const recent = this.db
      .prepare(`SELECT ${CHAT_COLUMNS} FROM chats WHERE opened_seq > 0 AND ${live} ORDER BY opened_seq DESC LIMIT ?`)
      .all(limit) as unknown as ChatRow[];
    return { starred: starred.map(toChat), recent: recent.map(toChat) };
  }

  private transaction(work: () => void): void {
    inTransaction(this.db, work);
  }

  /**
   * Every chat folder with when the chat was last used: its last message, last opened, or made.
   * Archived chats too. Times as stored (SQLite UTC, or ISO for opened_at).
   */
  chatFolderUse(): { id: number; folder: string; times: string[] }[] {
    const rows = this.db
      .prepare('SELECT id, folder, active_at, opened_at, created_at FROM chats WHERE folder IS NOT NULL')
      .all() as {
      id: number;
      folder: string;
      active_at: string | null;
      opened_at: string | null;
      created_at: string;
    }[];
    return rows.map((r) => ({
      id: r.id,
      folder: r.folder,
      times: [r.active_at, r.opened_at, r.created_at].filter((t): t is string => Boolean(t)),
    }));
  }

  /** Every chat that has a folder in the vault, archived ones too. */
  /** A chat's folder now, archived chats too, or null. */
  chatFolderOf(id: number): string | null {
    const row = this.db.prepare('SELECT folder FROM chats WHERE id = ?').get(id) as
      | { folder: string | null }
      | undefined;
    return row?.folder ?? null;
  }

  chatIdsWithFolder(): number[] {
    return (this.db.prepare('SELECT id FROM chats WHERE folder IS NOT NULL ORDER BY id').all() as { id: number }[]).map(
      (r) => r.id,
    );
  }

  listChats(projectId: number): Chat[] {
    this.getProject(projectId);
    const rows = this.db
      .prepare(
        `SELECT ${CHAT_COLUMNS} FROM chats WHERE project_id = ? AND archived_at IS NULL AND temp = 0 ORDER BY id DESC`,
      )
      .all(projectId) as unknown as ChatRow[];
    return rows.map(toChat);
  }

  /** When something was last said in a chat, or when it was made; as a full UTC time. */
  lastUsedAt(chatId: number): string {
    const row = this.db
      .prepare(
        `SELECT strftime('%Y-%m-%dT%H:%M:%SZ', COALESCE(MAX(m.created_at), c.created_at)) AS at
         FROM chats c LEFT JOIN messages m ON m.chat_id = c.id WHERE c.id = ?`,
      )
      .get(chatId) as { at: string | null } | undefined;
    return row?.at ?? '';
  }

  getChat(id: number): Chat {
    const row = this.db
      .prepare(`SELECT ${CHAT_COLUMNS} FROM chats WHERE id = ? AND archived_at IS NULL`)
      .get(id) as unknown as ChatRow | undefined;
    if (!row) throw new UserError('That chat no longer exists.');
    return toChat(row);
  }

  /** The chat, also when I archived it a moment ago: for what was still to be written about it. */
  getChatOrArchived(id: number): Chat {
    const row = this.db.prepare(`SELECT ${CHAT_COLUMNS} FROM chats WHERE id = ?`).get(id) as unknown as
      | ChatRow
      | undefined;
    if (!row) throw new UserError('That chat no longer exists.');
    return toChat(row);
  }

  /** Whether a chat was put away: itself, or with its project. Null: it wasn't, or there is no such chat. */
  putAway(id: number): 'chat' | 'project' | null {
    const row = this.db
      .prepare(
        'SELECT c.archived_at AS chat, p.archived_at AS project FROM chats c JOIN projects p ON p.id = c.project_id WHERE c.id = ?',
      )
      .get(id) as { chat: string | null; project: string | null } | undefined;
    return row?.project ? 'project' : row?.chat ? 'chat' : null;
  }

  /**
   * At every start, before anything else is written. Nightport installed for the first time starts new chats on
   * Ask first (since 2.0) and opens in Simple view; one that was here before keeps Auto and shows everything.
   * New means nothing is kept yet: no setting, no project, no chat (including archived), and no folder.
   * Written down for both, so it is never decided again. noFirstStart: a test run that is not about the first start.
   */
  settleNewChatMode({ noFirstStart = false } = {}): void {
    const needMode = this.getSetting<string | null>(NEW_CHAT_MODE_KEY, null) === null;
    const needSimple = this.getSetting<boolean | null>(SIMPLE_VIEW_SETTING_KEY, null) === null;
    const needFirstStart = this.getSetting<FirstStartState | null>(FIRST_START_KEY, null) === null;
    if (!needMode && !needSimple && !needFirstStart) return;
    const kept = this.db
      .prepare(
        'SELECT EXISTS (SELECT 1 FROM settings) OR EXISTS (SELECT 1 FROM projects) OR EXISTS (SELECT 1 FROM chats) OR EXISTS (SELECT 1 FROM project_folders) OR EXISTS (SELECT 1 FROM connections) OR EXISTS (SELECT 1 FROM model_profiles) AS n',
      )
      .get() as { n: number };
    const existing = Boolean(kept.n);
    if (needMode) this.setSetting(NEW_CHAT_MODE_KEY, existing ? 'auto' : 'default');
    if (needSimple) this.setSetting(SIMPLE_VIEW_SETTING_KEY, !existing);
    if (needFirstStart) {
      this.setSetting(FIRST_START_KEY, existing || noFirstStart ? DEFAULT_DONE_FIRST_START : DEFAULT_NEW_FIRST_START);
    }
  }

  /** Current 2.0 first-start progress. Defaults to done when unset so older profiles never see first start. */
  firstStartState(): FirstStartState {
    const raw = this.getSetting<FirstStartState | null>(FIRST_START_KEY, null);
    if (!raw || typeof raw !== 'object' || typeof raw.done !== 'boolean') return { ...DEFAULT_DONE_FIRST_START };
    return { ...raw };
  }

  /** Updates persisted 2.0 first-start state so closing the app at any step resumes at that exact step. */
  saveFirstStartState(patch: Partial<FirstStartState>): FirstStartState {
    const cur = this.firstStartState();
    const next: FirstStartState = { ...cur, ...patch };
    if (patch.failure === null) delete next.failure;
    if (patch.helloAnswer === null || (patch.helloAnswer === undefined && 'helloAnswer' in patch))
      delete next.helloAnswer;
    if (patch.helloUntested === undefined && 'helloUntested' in patch) delete next.helloUntested;
    this.setSetting(FIRST_START_KEY, next);
    if (patch.done === true && patch.mode && Store.ALLOWED_NEW_CHAT_MODES.has(patch.mode)) {
      this.setNewChatMode(patch.mode as 'default' | 'acceptEdits' | 'plan' | 'auto');
    }
    return next;
  }

  /** Whether the sidebar starts in Simple view. False where nothing says so: an existing install keeps everything shown. */
  simpleView(): boolean {
    return this.getSetting<boolean>(SIMPLE_VIEW_SETTING_KEY, false) === true;
  }

  private static readonly ALLOWED_NEW_CHAT_MODES = new Set<ChatPermissionMode>([
    'default',
    'acceptEdits',
    'plan',
    'auto',
  ]);

  /** What new Claude, Codex and Gemini chats start on here. Auto where nothing says so: that is how it was. */
  newChatMode(): 'default' | 'acceptEdits' | 'plan' | 'auto' {
    const saved = this.getSetting<string>(NEW_CHAT_MODE_KEY, 'auto');
    if (saved === 'default' || saved === 'acceptEdits' || saved === 'plan' || saved === 'auto') return saved;
    return 'auto';
  }

  /** My choice at the first start or in Settings. It changes no chat that is there. */
  setNewChatMode(mode: 'default' | 'acceptEdits' | 'plan' | 'auto'): void {
    this.setSetting(NEW_CHAT_MODE_KEY, mode);
  }

  /** Which notices this computer shows. Both where nothing says so: that is how it was before there was a choice. */
  notices(): Notices {
    const kept = this.getSetting<Partial<Notices> | null>(NOTICES_KEY, null);
    return { needsMe: kept?.needsMe !== false, finished: kept?.finished !== false };
  }

  /** What the one switch turns on again: what was on before all of it was turned off. */
  noticesBefore(): Notices {
    const now = this.notices();
    if (now.needsMe || now.finished) return now;
    const kept = this.getSetting<{ before?: Partial<Notices> } | null>(NOTICES_KEY, null)?.before;
    const before = { needsMe: kept?.needsMe !== false, finished: kept?.finished !== false };
    return before.needsMe || before.finished ? before : { needsMe: true, finished: true };
  }

  setNotices(on: Notices): Notices {
    const none = !on.needsMe && !on.finished;
    this.setSetting(NOTICES_KEY, {
      needsMe: on.needsMe,
      finished: on.finished,
      ...(none ? { before: this.noticesBefore() } : {}),
    });
    return this.notices();
  }

  /** The mode a new chat starts in. A model that only answers is always on Ask first; acceptEdits is Claude-only. */
  private startMode(provider: ProviderId): ChatPermissionMode {
    const mode = this.newChatMode();
    if (provider === 'claude') return mode;
    if (provider === 'gemini' || provider === 'codex') return mode === 'acceptEdits' ? 'default' : mode;
    return 'default';
  }

  createChat(
    projectId: number,
    title: string,
    provider: ProviderId,
    extra: {
      claudeAccount?: string | null;
      codexAccount?: string | null;
      helperOf?: number | null;
      teamRole?: CrewMemberRole | null;
    } = {},
  ): Chat {
    this.getProject(projectId);
    const norm = normalizeTeamRole(extra.teamRole);
    const row = this.db
      .prepare(
        `INSERT INTO chats (id, project_id, title, provider, claude_account, codex_account, helper_of, permission_mode, team_role_name, team_role_prompt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${CHAT_COLUMNS}`,
      )
      .get(
        this.nextChatId(),
        projectId,
        title,
        provider,
        provider === 'claude' ? (extra.claudeAccount ?? null) : null,
        provider === 'codex' ? (extra.codexAccount ?? null) : null,
        extra.helperOf ?? null,
        this.startMode(provider),
        norm?.name ?? null,
        norm?.instruction ?? null,
      ) as unknown as ChatRow;
    return toChat(row);
  }

  /** Sets or clears a chat's remembered team role (job description only; never changes permissions). */
  setChatTeamRole(id: number, role: CrewMemberRole | null): Chat {
    this.getChat(id);
    const norm = normalizeTeamRole(role);
    this.db
      .prepare('UPDATE chats SET team_role_name = ?, team_role_prompt = ? WHERE id = ?')
      .run(norm?.name ?? null, norm?.instruction ?? null, id);
    return this.getChat(id);
  }

  /**
   * Puts a chat on a model profile (docs/contracts.md): an 'api' chat then runs through the API engine. On any other
   * chat it is my own version of the AI that answers it (Profiles.listVersions).
   */
  setChatProfile(id: number, profileId: string | null): Chat {
    this.getChat(id);
    this.db.prepare('UPDATE chats SET profile_id = ? WHERE id = ?').run(profileId, id);
    return this.getChat(id);
  }

  /**
   * A huddle's own chat, standing in for chat `of`: the same project, model, account and settings,
   * and a worktree chat's worktree and branch (so it reads the work in progress, not the main
   * branch), in its own folder (a hidden one), marked temporary so no list shows it. The worktree
   * stays the other chat's: a huddle chat is never archived, which is the only way one is removed.
   */
  createHuddleChat(
    of: number,
    title: string,
    folder: string,
    /**
     * A fresh chat on another model beside chat `of` (a huddle on one chat): same project and
     * worktree, but this model and account, with its defaults (model, effort, the mode new chats start on).
     */
    as?: {
      provider: ProviderId;
      claudeAccount: string | null;
      codexAccount?: string | null;
      profileId?: string | null;
      teamRole?: CrewMemberRole | null;
    },
  ): Chat {
    const norm = as ? normalizeTeamRole(as.teamRole) : null;
    const row = (as
      ? this.db
          .prepare(
            `INSERT INTO chats (id, project_id, title, provider, claude_account, codex_account, permission_mode,
                                  worktree_path, branch, base_branch, folder, temp, huddle_of, profile_id,
                                  team_role_name, team_role_prompt)
               SELECT ?, project_id, ?, ?, ?, ?, ?, worktree_path, branch, base_branch, ?, 1, id, ?, ?, ?
                 FROM chats WHERE id = ?
               RETURNING ${CHAT_COLUMNS}`,
          )
          .get(
            this.nextChatId(),
            title,
            as.provider,
            as.provider === 'claude' ? as.claudeAccount : null,
            as.provider === 'codex' ? (as.codexAccount ?? null) : null,
            this.startMode(as.provider),
            folder,
            as.provider === 'api' ? (as.profileId ?? null) : null,
            norm?.name ?? null,
            norm?.instruction ?? null,
            of,
          )
      : this.db
          .prepare(
            `INSERT INTO chats (id, project_id, title, provider, claude_account, codex_account, model, effort, permission_mode, allow_edits,
                                  role, worktree_path, branch, base_branch, folder, temp, huddle_of, profile_id,
                                  team_role_name, team_role_prompt)
               SELECT ?, project_id, ?, provider, claude_account, codex_account, model, effort, permission_mode, allow_edits, role,
                      worktree_path, branch, base_branch, ?, 1, id, profile_id, team_role_name, team_role_prompt
                 FROM chats WHERE id = ?
               RETURNING ${CHAT_COLUMNS}`,
          )
          .get(this.nextChatId(), title, folder, of)) as unknown as ChatRow | undefined;
    if (!row) throw new UserError('That chat no longer exists.');
    return toChat(row);
  }

  /**
   * A temporary chat that stands for nothing else (the assistant's scratch chat): in a hidden folder,
   * never listed, gone when Nightport quits or starts. It starts in the default mode, so nothing it
   * tries runs without a card.
   */
  createTempChat(
    projectId: number,
    title: string,
    folder: string,
    as: { provider: ProviderId; claudeAccount: string | null; profileId: string | null },
  ): Chat {
    this.getProject(projectId);
    const row = this.db
      .prepare(
        `INSERT INTO chats (id, project_id, title, provider, claude_account, permission_mode, folder, temp, profile_id)
         VALUES (?, ?, ?, ?, ?, 'default', ?, 1, ?) RETURNING ${CHAT_COLUMNS}`,
      )
      .get(
        this.nextChatId(),
        projectId,
        title,
        as.provider,
        as.provider === 'claude' ? as.claudeAccount : null,
        folder,
        as.provider === 'api' ? as.profileId : null,
      ) as unknown as ChatRow;
    return toChat(row);
  }

  /** Every huddle chat still here (they go when Nightport quits or starts). */
  tempChats(): Chat[] {
    return (this.db.prepare(`SELECT ${CHAT_COLUMNS} FROM chats WHERE temp = 1`).all() as unknown as ChatRow[]).map(
      toChat,
    );
  }

  /** A chat that is only there for a while: a huddle's, or the assistant's scratch chat. */
  isTemp(id: number): boolean {
    const row = this.db.prepare('SELECT temp FROM chats WHERE id = ?').get(id) as { temp: number } | undefined;
    return row?.temp === 1;
  }

  /** A temporary chat created to take part in a huddle (never the assistant's or a skill writer's scratch chat). */
  isHuddleChat(id: number): boolean {
    const row = this.db.prepare('SELECT huddle_of FROM chats WHERE id = ? AND temp = 1').get(id) as
      | { huddle_of: number | null }
      | undefined;
    return row?.huddle_of !== null && row?.huddle_of !== undefined;
  }

  /** Removes a huddle chat and everything stored for it. Only temporary chats. */
  purgeTempChat(id: number): void {
    const row = this.db.prepare('SELECT temp FROM chats WHERE id = ?').get(id) as { temp: number } | undefined;
    if (!row || row.temp !== 1) return;
    this.purgeChat(id);
  }

  /** The chats filed in one of my sidebar folders (not archived), the most recently active first. */
  listChatsInListFolder(folderId: number): Chat[] {
    const rows = this.db
      .prepare(
        `SELECT ${CHAT_COLUMNS} FROM chats WHERE list_folder_id = ? AND archived_at IS NULL AND temp = 0
         ORDER BY list_ord IS NOT NULL, list_ord, COALESCE(active_at, created_at) DESC, id DESC`,
      )
      .all(folderId) as unknown as ChatRow[];
    return rows.map(toChat);
  }

  /** Files a chat in one of my folders in the sidebar, or (null) takes it out. Where it works is unchanged. */
  setChatListFolder(chatId: number, folderId: number | null): Chat {
    this.getChat(chatId);
    if (folderId !== null) this.getFolder(folderId);
    const was = this.getChat(chatId).listFolderId;
    // Filed somewhere new, it has no place there yet: it shows first.
    if (was !== folderId)
      this.db.prepare('UPDATE chats SET list_folder_id = ?, list_ord = NULL WHERE id = ?').run(folderId, chatId);
    return this.getChat(chatId);
  }

  /**
   * Puts a chat in a folder (or out, with null) just before another chat there, or last; the
   * folder's chats keep that order (list_ord), whatever they do later.
   */
  placeChat(chatId: number, folderId: number | null, beforeId: number | null): Chat {
    this.transaction(() => {
      this.setChatListFolder(chatId, folderId);
      if (folderId === null) return;
      const order = this.listChatsInListFolder(folderId)
        .map((c) => c.id)
        .filter((x) => x !== chatId);
      const at = beforeId === null ? -1 : order.indexOf(beforeId);
      order.splice(at < 0 ? order.length : at, 0, chatId);
      const set = this.db.prepare('UPDATE chats SET list_ord = ? WHERE id = ?');
      order.forEach((id, i) => set.run(i + 1, id));
    });
    return this.getChat(chatId);
  }

  /**
   * Changes who answers a chat (any time, ChatManager.switchTo), and before its first message also
   * where it works. Its session (none yet, or an empty one) is the caller's to close.
   */
  retargetChat(
    chatId: number,
    to: {
      projectId: number;
      provider: ProviderId;
      claudeAccount: string | null;
      codexAccount?: string | null;
      /** A model profile, or my own version of an AI I am signed in to. Left out: the one it has, if its AI stays. */
      profileId?: string | null;
      /** That version's model and effort. */
      version?: { model: string | null; effort: EffortLevel | null };
      /** The loosest mode it may have then, whatever new chats start in. */
      atMost?: ChatPermissionMode;
    },
  ): Chat {
    const chat = this.getChat(chatId);
    this.getProject(to.projectId);
    const sameAi =
      to.provider === chat.provider &&
      (to.provider !== 'claude' || (to.claudeAccount ?? null) === chat.claudeAccount) &&
      (to.provider !== 'codex' || (to.codexAccount ?? null) === chat.codexAccount);
    const profileId =
      to.provider === 'api'
        ? (to.profileId ?? chat.profileId)
        : to.profileId === undefined
          ? sameAi
            ? chat.profileId
            : null
          : to.profileId;
    // A version's model and effort go with it.
    const leavesVersion = chat.provider !== 'api' && chat.profileId !== null && profileId !== chat.profileId;
    const stays = profileId !== null && profileId === chat.profileId && to.provider !== 'api';
    const keepModel =
      !to.version &&
      !leavesVersion &&
      (stays ||
        (to.projectId === chat.projectId &&
          to.provider === chat.provider &&
          (to.provider === 'claude' || to.provider === 'codex')));
    const starts = to.provider === chat.provider ? chat.permissionMode : this.startMode(to.provider);
    const mode = to.atMost ? stricterMode(starts, to.atMost) : starts;
    this.db
      .prepare(
        'UPDATE chats SET project_id = ?, provider = ?, claude_account = ?, codex_account = ?, profile_id = ?, model = ?, effort = ?, ultra = ?, permission_mode = ?, ' +
          "role = CASE WHEN ? = 'claude' THEN role END, allow_edits = CASE WHEN ? = 'gemini' THEN allow_edits ELSE 0 END WHERE id = ?",
      )
      .run(
        to.projectId,
        to.provider,
        to.provider === 'claude' ? to.claudeAccount : null,
        to.provider === 'codex' ? (to.codexAccount ?? null) : null,
        profileId,
        to.version ? to.version.model : keepModel ? chat.model : null,
        to.version ? to.version.effort : keepModel ? chat.effort : null,
        keepModel && chat.ultra ? 1 : 0,
        mode,
        to.provider,
        to.provider,
        chatId,
      );
    return this.getChat(chatId);
  }

  /** Keep the conversation and model. The old working directory, grants and session must change together. */
  moveChatProject(id: number, projectId: number, reset: () => void): Chat {
    this.transaction(() => {
      this.getProject(projectId);
      reset();
      forgetWorkspaceGrant(this, id);
      forgetChatServers(this, id);
      this.onForgetZestSsh?.(id);
      this.db
        .prepare(
          "UPDATE chats SET project_id=?,list_folder_id=NULL,list_ord=NULL,allow_edits=0,permission_mode='default' WHERE id=?",
        )
        .run(projectId, id);
    });
    return this.getChat(id);
  }

  /** The open chats /helper started from this one. */
  helpersOf(chatId: number): Chat[] {
    return (
      this.db
        .prepare(`SELECT ${CHAT_COLUMNS} FROM chats WHERE helper_of = ? AND archived_at IS NULL ORDER BY id`)
        .all(chatId) as unknown as ChatRow[]
    ).map(toChat);
  }

  /** Every chat on this model profile or version, put away ones too. */
  chatsOnProfile(profileId: string): Chat[] {
    return (
      this.db
        .prepare(`SELECT ${CHAT_COLUMNS} FROM chats WHERE profile_id = ? ORDER BY id`)
        .all(profileId) as unknown as ChatRow[]
    ).map(toChat);
  }

  /** How many open chats run on this Codex account. */
  chatsOnCodexAccount(account: string): number {
    return (
      this.db
        .prepare('SELECT COUNT(*) AS n FROM chats WHERE codex_account = ? AND archived_at IS NULL AND temp = 0')
        .get(account) as { n: number }
    ).n;
  }

  /** How many open chats run on this Claude account. */
  chatsOnAccount(account: string): number {
    return (
      this.db
        .prepare('SELECT COUNT(*) AS n FROM chats WHERE claude_account = ? AND archived_at IS NULL AND temp = 0')
        .get(account) as { n: number }
    ).n;
  }

  setChatFolder(id: number, folder: string): Chat {
    const row = this.db
      .prepare(`UPDATE chats SET folder = ? WHERE id = ? RETURNING ${CHAT_COLUMNS}`)
      .get(folder, id) as unknown as ChatRow | undefined;
    if (!row) throw new UserError('That chat no longer exists.');
    return toChat(row);
  }

  /** `named`: the name was asked for (by me, or a model I told to), not made up from a first message. */
  renameChat(id: number, title: string, named = false): Chat {
    const row = this.db
      .prepare(
        `UPDATE chats SET title = ?, named = MAX(named, ?) WHERE id = ? AND archived_at IS NULL RETURNING ${CHAT_COLUMNS}`,
      )
      .get(title, named ? 1 : 0, id) as unknown as ChatRow | undefined;
    if (!row) throw new UserError('That chat no longer exists.');
    return toChat(row);
  }

  setChatOptions(
    id: number,
    opts: { model?: string | null; effort?: EffortLevel | null; ultra?: boolean; permissionMode?: ChatPermissionMode },
  ): Chat {
    const current = this.getChat(id);
    if (opts.ultra && current.provider !== 'claude' && current.provider !== 'codex')
      throw new UserError('Only Claude and ChatGPT chats can split a job across several agents by themselves.');
    const row = this.db
      .prepare(
        `UPDATE chats SET model = ?, effort = ?, ultra = ?, permission_mode = ? WHERE id = ? RETURNING ${CHAT_COLUMNS}`,
      )
      .get(
        opts.model === undefined ? current.model : opts.model,
        opts.effort === undefined ? current.effort : opts.effort,
        (opts.ultra ?? current.ultra) ? 1 : 0,
        opts.permissionMode ?? current.permissionMode,
        id,
      ) as unknown as ChatRow;
    return toChat(row);
  }

  /** Lets a Gemini chat edit files. Only Gemini chats with their own worktree may (Claude and Codex go by their permission mode). */
  setAllowEdits(id: number, allow: boolean): Chat {
    const chat = this.getChat(id);
    if (allow && chat.provider !== 'gemini') {
      throw new UserError(
        'Only Gemini chats have an editing switch. Claude and ChatGPT go by the mode in the message box.',
        'sb_never_edits',
      );
    }
    if (allow && !chat.worktreePath) {
      throw new UserError('Only chats with their own worktree can edit files. Start a worktree chat for this.');
    }
    const row = this.db
      .prepare(`UPDATE chats SET allow_edits = ? WHERE id = ? RETURNING ${CHAT_COLUMNS}`)
      .get(allow ? 1 : 0, id) as unknown as ChatRow;
    return toChat(row);
  }

  setChatRole(id: number, role: ChatRole | null): Chat {
    const row = this.db
      .prepare(`UPDATE chats SET role = ? WHERE id = ? AND archived_at IS NULL RETURNING ${CHAT_COLUMNS}`)
      .get(role, id) as unknown as ChatRow | undefined;
    if (!row) throw new UserError('That chat no longer exists.');
    return toChat(row);
  }

  /** Pauses or resumes a chat. Pausing an already paused chat keeps its original time. */
  setPaused(id: number, paused: boolean): Chat {
    const row = this.db
      .prepare(
        `UPDATE chats SET paused_at = ${paused ? "COALESCE(paused_at, datetime('now'))" : 'NULL'}
         WHERE id = ? AND archived_at IS NULL RETURNING ${CHAT_COLUMNS}`,
      )
      .get(id) as unknown as ChatRow | undefined;
    if (!row) throw new UserError('That chat no longer exists.');
    return toChat(row);
  }

  /** Snoozes a chat until an ISO UTC timestamp, or clears snooze with null. */
  setSnoozedUntil(id: number, until: string | null): Chat {
    const row = this.db
      .prepare(`UPDATE chats SET snoozed_until = ? WHERE id = ? AND archived_at IS NULL RETURNING ${CHAT_COLUMNS}`)
      .get(until, id) as unknown as ChatRow | undefined;
    if (!row) throw new UserError('That chat no longer exists.');
    return toChat(row);
  }

  /** A snoozed chat has something new: it's awake again. Null when it wasn't snoozed. */
  wakeSnoozed(id: number): Chat | null {
    const row = this.db
      .prepare(
        `UPDATE chats SET snoozed_until = NULL WHERE id = ? AND snoozed_until IS NOT NULL RETURNING ${CHAT_COLUMNS}`,
      )
      .get(id) as unknown as ChatRow | undefined;
    return row ? toChat(row) : null;
  }

  setGroup(id: number, groupId: string): Chat {
    const row = this.db
      .prepare(`UPDATE chats SET group_id = ? WHERE id = ? RETURNING ${CHAT_COLUMNS}`)
      .get(groupId, id) as unknown as ChatRow;
    return toChat(row);
  }

  /** The chats of a comparison group that aren't archived. */
  groupChats(groupId: string): Chat[] {
    const rows = this.db
      .prepare(`SELECT ${CHAT_COLUMNS} FROM chats WHERE group_id = ? AND archived_at IS NULL ORDER BY id`)
      .all(groupId) as unknown as ChatRow[];
    return rows.map(toChat);
  }

  setChatWorktree(id: number, worktreePath: string | null, branch: string | null, baseBranch: string | null): Chat {
    const row = this.db
      .prepare(`UPDATE chats SET worktree_path = ?, branch = ?, base_branch = ? WHERE id = ? RETURNING ${CHAT_COLUMNS}`)
      .get(worktreePath, branch, baseBranch, id) as unknown as ChatRow | undefined;
    if (!row) throw new UserError('That chat no longer exists.');
    return toChat(row);
  }

  /** Archived chats in projects I still have, most recently archived first. */
  listArchivedChats(): ArchivedChat[] {
    const rows = this.db
      .prepare(
        `SELECT ${CHAT_COLUMNS.split(', ')
          .map((c) => `c.${c.trim()}`)
          .join(', ')}, c.archived_at AS archived_at_, p.name AS project_name_
         FROM chats c JOIN projects p ON p.id = c.project_id
         WHERE c.archived_at IS NOT NULL AND c.temp = 0 AND p.archived_at IS NULL
         ORDER BY c.archived_at DESC, c.id DESC LIMIT 500`,
      )
      .all() as unknown as (ChatRow & { archived_at_: string; project_name_: string })[];
    return rows.map((r) => ({ ...toChat(r), archivedAt: r.archived_at_, projectName: r.project_name_ }));
  }

  /**
   * Brings an archived chat back. A worktree chat's worktree and branch were deleted when it was
   * archived, so it comes back working in the project folder itself.
   */
  restoreChat(id: number): Chat {
    const r = this.db
      .prepare(
        `UPDATE chats SET archived_at = NULL, worktree_path = NULL, branch = NULL, base_branch = NULL,
           running_at = NULL, interrupted_at = NULL
         WHERE id = ? AND archived_at IS NOT NULL`,
      )
      .run(id);
    if (r.changes === 0) throw new UserError("That chat isn't archived.");
    return this.getChat(id);
  }

  /**
   * Deletes an archived chat for good: its messages, tool calls, files' records, usage and session ids.
   * Handoffs it proposed and its queue go with it (their own ON DELETE); notes it proposed stay, unlinked.
   */
  deleteChatForever(id: number): void {
    const row = this.db.prepare('SELECT archived_at FROM chats WHERE id = ?').get(id) as
      | { archived_at: string | null }
      | undefined;
    if (!row) throw new UserError('That chat no longer exists.');
    if (!row.archived_at) throw new UserError('Archive the chat first; only an archived chat can be deleted.');
    this.purgeChat(id);
  }

  /**
   * Chats with nothing in them worth keeping (one id, or all of them): opened with New chat and left
   * without a message. Never one I renamed, starred, archived or made in a worktree, a helper, a
   * comparison, one on a team, or one with anything stored against it (a queued message, a tool call,
   * usage, a session, a note, a handoff).
   */
  emptyChats(id?: number): Chat[] {
    const rows = this.db
      .prepare(
        `SELECT ${CHAT_COLUMNS} FROM chats c
         WHERE ${id === undefined ? '1' : 'c.id = ?'}
           AND c.archived_at IS NULL AND c.title = 'New chat' AND c.starred = 0
           AND c.worktree_path IS NULL AND c.branch IS NULL AND c.helper_of IS NULL AND c.group_id IS NULL
           AND c.running_at IS NULL AND c.interrupted_at IS NULL AND c.paused_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM messages WHERE chat_id = c.id)
           AND NOT EXISTS (SELECT 1 FROM queued_messages WHERE chat_id = c.id)
           AND NOT EXISTS (SELECT 1 FROM tool_events WHERE chat_id = c.id)
           AND NOT EXISTS (SELECT 1 FROM usage_events WHERE chat_id = c.id)
           AND NOT EXISTS (SELECT 1 FROM provider_sessions WHERE chat_id = c.id)
           AND NOT EXISTS (SELECT 1 FROM notes WHERE chat_id = c.id)
           AND NOT EXISTS (SELECT 1 FROM handoffs WHERE chat_id = c.id OR target_chat_id = c.id)
           AND NOT EXISTS (SELECT 1 FROM chats h WHERE h.helper_of = c.id)
           AND NOT EXISTS (SELECT 1 FROM team_members m JOIN teams t ON t.id = m.team_id
                            WHERE m.chat_id = c.id AND t.ended_at IS NULL)
           AND NOT EXISTS (SELECT 1 FROM teams t WHERE t.lead_chat_id = c.id AND t.ended_at IS NULL)
         ORDER BY c.id`,
      )
      .all(...(id === undefined ? [] : [id])) as unknown as ChatRow[];
    const pins = new Set(this.getSetting<number[]>('chats.tabPins', []));
    return rows.map(toChat).filter((chat) => !pins.has(chat.id));
  }

  /** Removes a chat that has nothing in it (see emptyChats). False when it has something after all. */
  discardEmptyChat(id: number): boolean {
    if (this.emptyChats(id).length === 0) return false;
    this.purgeChat(id);
    return true;
  }

  /**
   * A new chat's id: never one a deleted chat had. SQLite gives the newest one out again, and what is
   * kept by chat id elsewhere (its project access, what a window has open) would pass to the new chat.
   */
  private nextChatId(): number {
    const { top } = this.db.prepare('SELECT COALESCE(MAX(id), 0) AS top FROM chats').get() as { top: number };
    const id = Math.max(top, this.getSetting<number>(LAST_CHAT_ID_KEY, 0)) + 1;
    // Access left behind by a chat deleted before the app cleaned up after itself.
    forgetWorkspaceGrant(this, id);
    return id;
  }

  private purgeChat(id: number): void {
    this.transaction(() => {
      if (id > this.getSetting<number>(LAST_CHAT_ID_KEY, 0)) this.setSetting(LAST_CHAT_ID_KEY, id);
      const pins = this.getSetting<number[]>('chats.tabPins', []);
      if (pins.includes(id))
        this.setSetting(
          'chats.tabPins',
          pins.filter((x) => x !== id),
        );
      forgetWorkspaceGrant(this, id);
      forgetChatServers(this, id);
      this.onForgetZestSsh?.(id);
      for (const sql of [
        'DELETE FROM attachments WHERE chat_id = ?',
        'DELETE FROM tool_events WHERE chat_id = ?',
        'DELETE FROM usage_events WHERE chat_id = ?',
        'DELETE FROM provider_sessions WHERE chat_id = ?',
        'UPDATE notes SET chat_id = NULL WHERE chat_id = ?',
        'DELETE FROM messages WHERE chat_id = ?',
        'DELETE FROM chats WHERE id = ?',
      ])
        this.db.prepare(sql).run(id);
    });
    forgetChatStats(this.db, id);
  }

  archiveChat(id: number): void {
    const r = this.db
      .prepare("UPDATE chats SET archived_at = datetime('now') WHERE id = ? AND archived_at IS NULL")
      .run(id);
    if (r.changes === 0) throw new UserError('That chat no longer exists.');
    this.onForgetZestSsh?.(id);
  }

  /** Marks a turn as running (set on send, cleared when it ends) for crash recovery. */
  setRunning(id: number, running: boolean): void {
    this.db.prepare(`UPDATE chats SET running_at = ${running ? "datetime('now')" : 'NULL'} WHERE id = ?`).run(id);
    if (running) this.db.prepare('UPDATE chats SET interrupted_at = NULL WHERE id = ?').run(id);
  }

  /** At startup: chats that were mid-turn when the app stopped become "interrupted". */
  recoverInterrupted(): number[] {
    const rows = this.db
      .prepare(
        `UPDATE chats SET interrupted_at = running_at, running_at = NULL
         WHERE running_at IS NOT NULL AND archived_at IS NULL RETURNING id`,
      )
      .all() as { id: number }[];
    return rows.map((r) => r.id);
  }

  /** Where the model's current session began in the chat (migration 017); null if never cut back. */
  sessionFromOrd(id: number): number | null {
    const row = this.db.prepare('SELECT session_from_ord FROM chats WHERE id = ?').get(id) as
      | { session_from_ord: number | null }
      | undefined;
    return row?.session_from_ord ?? null;
  }

  setSessionFromOrd(id: number, ord: number): void {
    this.db.prepare('UPDATE chats SET session_from_ord = ? WHERE id = ?').run(ord, id);
  }

  isInterrupted(id: number): boolean {
    const row = this.db.prepare('SELECT interrupted_at FROM chats WHERE id = ?').get(id) as
      | { interrupted_at: string | null }
      | undefined;
    return Boolean(row?.interrupted_at);
  }

  clearInterrupted(id: number): void {
    this.db.prepare('UPDATE chats SET interrupted_at = NULL WHERE id = ?').run(id);
  }

  getSetting<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    if (!row) return fallback;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return fallback;
    }
  }

  setSetting(key: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }
}
