// Automatic archiving of quiet chats: off by default, 30 days suggested.
// Fail-closed throughout: any chat that is starred, working, waiting for an answer, has queued
// messages, a schedule or reminder, or has unmerged, uncommitted or non-rebuildable ignored files
// stays untouched. When Nightport cannot tell (missing git branch, git error, unreadable timestamp),
// it leaves the chat alone. Uses the existing archive path and keeps a list of what was archived
// automatically so each can be brought back in one click. No Electron imports.
import { existsSync } from 'node:fs';
import type { GitOps } from '../git-ops';
import type { Logger } from '../log';
import type {
  ArchivedChat,
  AutoArchivedItem,
  AutoArchiveInfo,
  AutoArchiveRunResult,
  AutoArchiveSettings,
  Chat,
} from '../shared/types';
import { fromSqlUtc } from '../vault/markdown';

export const AUTO_ARCHIVE_KEY = 'chats.autoArchive';
export const AUTO_ARCHIVE_LOG_KEY = 'chats.autoArchived';
export const DEFAULT_AUTO_ARCHIVE_DAYS = 30;
export const MIN_AUTO_ARCHIVE_DAYS = 1;
export const MAX_AUTO_ARCHIVE_DAYS = 365;
export const AUTO_ARCHIVE_DAY_CHOICES = [7, 14, 30, 60, 90] as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RECENT = 100;

/** Ignored folders that are safely rebuildable from source (build outputs, package caches). */
export const REBUILDABLE_IGNORED_DIRS: ReadonlySet<string> = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'target',
  '.dart_tool',
  '.gradle',
  '.vite',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  'coverage',
  '__pycache__',
  '.pytest_cache',
]);

/**
 * True only when a repo-relative ignored entry from `git ls-files --directory` is a rebuildable
 * folder (trailing `/`) or a file strictly inside one of those folders. Plain files such as `.env`
 * or `local.db` outside those folders return false so the copy is left alone.
 */
export function isRebuildableIgnoredPath(entry: string): boolean {
  const normalized = entry.replace(/\\/g, '/');
  if (!normalized) return false;
  if (normalized.endsWith('/')) {
    const segs = normalized.slice(0, -1).split('/').filter(Boolean);
    return segs.some((s) => REBUILDABLE_IGNORED_DIRS.has(s));
  }
  const segs = normalized.split('/').filter(Boolean);
  if (segs.length < 2) return false;
  return segs.slice(0, -1).some((s) => REBUILDABLE_IGNORED_DIRS.has(s));
}

export type AutoArchiveSkipReason =
  | 'starred'
  | 'helper'
  | 'paused'
  | 'unknown_time'
  | 'recent'
  | 'worktree_unknown'
  | 'worktree_changed'
  | 'branch_mismatch'
  | 'uncommitted'
  | 'ignored_unknown'
  | 'ignored_files'
  | 'unmerged_unknown'
  | 'unmerged'
  | 'checkpoint'
  | 'git_error'
  | 'check_error'
  | 'missing'
  | 'archive_error'
  | string;

export interface AutoArchiveCandidate {
  chat: Chat;
  projectName: string;
  projectPath: string;
  /** SQLite UTC or ISO timestamps (last message, active_at, opened_at, created_at). */
  times: (string | null | undefined)[];
}

export interface AutoArchiveDecision {
  chatId: number;
  archived: boolean;
  reason?: AutoArchiveSkipReason;
}

export interface AutoArchiverDeps {
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
  /** Active (non-archived, non-temp) chats in active projects. */
  candidates(): AutoArchiveCandidate[];
  /** Reads one chat's latest state right before archiving (null if gone or archived). */
  candidate(chatId: number): AutoArchiveCandidate | null;
  /** Current archived chats, used to drop restored or deleted entries from the auto-archived list. */
  archivedChats(): ArchivedChat[];
  /**
   * Synchronous in-memory / DB safety check for one chat. Return a non-empty reason to keep the chat
   * untouched, or null if it passes. Any thrown error is treated as unsafe (chat stays).
   */
  blockReason(chat: Chat): string | null;
  git: Pick<GitOps, 'status' | 'currentBranch' | 'ignoredFiles' | 'unmergedCommits' | 'hasSavePoints' | 'lostWork'>;
  /** Checks whether a worktree folder exists on disk (defaults to fs.existsSync). */
  dirExists?: (dir: string) => boolean;
  /** The existing archive path. */
  archive(chatId: number): Promise<void>;
  /** Called once after a run that archived at least one chat. */
  onArchived?(items: AutoArchivedItem[]): void;
  log?: Pick<Logger, 'info' | 'warn'>;
  now?: () => number;
}

/** Clamps a stored or requested day count into [MIN_AUTO_ARCHIVE_DAYS, MAX_AUTO_ARCHIVE_DAYS]. */
export function clampDays(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_AUTO_ARCHIVE_DAYS;
  const rounded = Math.round(value);
  return Math.min(MAX_AUTO_ARCHIVE_DAYS, Math.max(MIN_AUTO_ARCHIVE_DAYS, rounded));
}

/** Reads and normalizes the saved auto-archive setting (off by default, 30 days suggested). */
export function readAutoArchiveSettings(raw: unknown): AutoArchiveSettings {
  if (!raw || typeof raw !== 'object') return { enabled: false, days: DEFAULT_AUTO_ARCHIVE_DAYS };
  const obj = raw as { enabled?: unknown; days?: unknown };
  return {
    enabled: obj.enabled === true,
    days: clampDays(obj.days),
  };
}

/**
 * Parses a SQLite UTC (`YYYY-MM-DD HH:MM:SS`) or ISO UTC (`...Z` / offset) timestamp strictly.
 * Returns null if the string cannot be trusted as a valid timestamp.
 */
export function parseTimestampMs(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.test(s)) return null;
  const ms = fromSqlUtc(s).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Returns the newest valid timestamp in `times`, or null if no valid timestamp exists OR if any
 * non-empty timestamp is malformed (fail-closed: if we cannot tell when it was last used, leave it).
 */
export function lastActivityMs(times: readonly (string | null | undefined)[]): number | null {
  let latest: number | null = null;
  for (const t of times) {
    if (t === null || t === undefined) continue;
    if (typeof t !== 'string') return null;
    if (!t.trim()) continue;
    const ms = parseTimestampMs(t);
    if (ms === null) return null;
    if (latest === null || ms > latest) latest = ms;
  }
  return latest;
}

function readLog(raw: unknown): AutoArchivedItem[] {
  if (!Array.isArray(raw)) return [];
  const out: AutoArchivedItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    if (
      typeof e.chatId === 'number' &&
      Number.isInteger(e.chatId) &&
      typeof e.title === 'string' &&
      typeof e.projectId === 'number' &&
      typeof e.projectName === 'string' &&
      typeof e.provider === 'string' &&
      typeof e.archivedAt === 'string'
    ) {
      out.push({
        chatId: e.chatId,
        title: e.title,
        projectId: e.projectId,
        projectName: e.projectName,
        provider: e.provider as AutoArchivedItem['provider'],
        claudeAccount: typeof e.claudeAccount === 'string' ? e.claudeAccount : null,
        archivedAt: e.archivedAt,
      });
    }
  }
  return out.slice(0, MAX_RECENT);
}

export class AutoArchiver {
  private running: Promise<AutoArchiveRunResult & { decisions: AutoArchiveDecision[] }> | null = null;

  constructor(private readonly deps: AutoArchiverDeps) {}

  settings(): AutoArchiveSettings {
    return readAutoArchiveSettings(this.deps.getSetting<unknown>(AUTO_ARCHIVE_KEY, null));
  }

  /**
   * Lists chats archived automatically that are still in Archived chats, newest first.
   * Restored or permanently deleted chats drop off automatically.
   */
  recent(): AutoArchivedItem[] {
    const stored = readLog(this.deps.getSetting<unknown>(AUTO_ARCHIVE_LOG_KEY, []));
    if (stored.length === 0) return [];
    const liveArchived = new Map(this.deps.archivedChats().map((c) => [c.id, c]));
    const filtered = stored
      .filter((item) => liveArchived.has(item.chatId))
      .map((item) => {
        const current = liveArchived.get(item.chatId)!;
        return {
          ...item,
          title: current.title,
          projectName: current.projectName,
        };
      });
    if (filtered.length !== stored.length) {
      this.deps.setSetting(AUTO_ARCHIVE_LOG_KEY, filtered);
    }
    return filtered;
  }

  info(): AutoArchiveInfo {
    return {
      ...this.settings(),
      recent: this.recent(),
    };
  }

  setSettings(patch: { enabled?: boolean; days?: number }): AutoArchiveInfo {
    const cur = this.settings();
    const next: AutoArchiveSettings = {
      enabled: patch.enabled === undefined ? cur.enabled : Boolean(patch.enabled),
      days: patch.days === undefined ? cur.days : clampDays(patch.days),
    };
    this.deps.setSetting(AUTO_ARCHIVE_KEY, next);
    this.deps.log?.info('auto_archive_settings', { enabled: next.enabled, days: next.days });
    return this.info();
  }

  /** Drops one chat (or all entries when chatId is omitted) from the auto-archived list. */
  forget(chatId?: number): AutoArchiveInfo {
    if (chatId === undefined) {
      this.deps.setSetting(AUTO_ARCHIVE_LOG_KEY, []);
    } else {
      const stored = readLog(this.deps.getSetting<unknown>(AUTO_ARCHIVE_LOG_KEY, []));
      const next = stored.filter((item) => item.chatId !== chatId);
      if (next.length !== stored.length) this.deps.setSetting(AUTO_ARCHIVE_LOG_KEY, next);
    }
    return this.info();
  }

  /** Fast synchronous checks on a chat's metadata, recency, and live activity. */
  private quickSkipReason(candidate: AutoArchiveCandidate, cutoffMs: number): AutoArchiveSkipReason | null {
    const { chat } = candidate;
    if (chat.starred) return 'starred';
    if (chat.helperOf !== null) return 'helper';
    if (chat.pausedAt) return 'paused';

    const lastMs = lastActivityMs(candidate.times);
    if (lastMs === null) return 'unknown_time';
    if (lastMs > cutoffMs) return 'recent';

    try {
      const blocked = this.deps.blockReason(chat);
      if (blocked) return blocked;
    } catch {
      return 'check_error';
    }

    return null;
  }

  /** Returns the reason a chat must stay, or null when it is verified safe to auto-archive. */
  async skipReason(candidate: AutoArchiveCandidate, cutoffMs: number): Promise<AutoArchiveSkipReason | null> {
    const quick = this.quickSkipReason(candidate, cutoffMs);
    if (quick !== null) return quick;

    const { chat } = candidate;
    // Any chat with its own worktree or branch must be proved completely clean, merged, and free of
    // non-rebuildable ignored files (such as .env or local databases); any ambiguity leaves it alone.
    if (chat.worktreePath || chat.branch) {
      const dir = chat.worktreePath;
      const branch = chat.branch;
      const base = chat.baseBranch;
      const exists = this.deps.dirExists ?? existsSync;
      if (!dir || !branch || !base || !exists(dir)) return 'worktree_unknown';
      try {
        if ((await this.deps.git.currentBranch(dir)) !== branch) return 'branch_mismatch';
        if ((await this.deps.git.status(dir, null, true)).files.length > 0) return 'uncommitted';
        const ignored = await this.deps.git.ignoredFiles(dir);
        if (ignored === null) return 'ignored_unknown';
        if (ignored.some((p) => !isRebuildableIgnoredPath(p))) return 'ignored_files';
        const unmerged = await this.deps.git.unmergedCommits(candidate.projectPath, branch, base);
        if (!unmerged) return 'unmerged_unknown';
        if (unmerged.length > 0) return 'unmerged';
        if (await this.deps.git.hasSavePoints(candidate.projectPath, chat.id)) return 'checkpoint';
        if ((await this.deps.git.lostWork(candidate.projectPath, chat.id, branch, base)).length > 0)
          return 'checkpoint';
      } catch {
        return 'git_error';
      }
    }

    return null;
  }

  /**
   * Checks quiet chats and archives those that pass every safety check.
   * When `force` is false (background timer), does nothing while the setting is off and stops
   * immediately if the setting is turned off partway through.
   */
  runNow(opts?: { force?: boolean }): Promise<AutoArchiveRunResult & { decisions: AutoArchiveDecision[] }> {
    if (this.running) return this.running;
    const task = this.execute(Boolean(opts?.force)).finally(() => {
      this.running = null;
    });
    this.running = task;
    return task;
  }

  private async execute(force: boolean): Promise<AutoArchiveRunResult & { decisions: AutoArchiveDecision[] }> {
    const startCfg = this.settings();
    if (!force && !startCfg.enabled) return { archived: [], skipped: 0, decisions: [] };

    let list: AutoArchiveCandidate[];
    try {
      list = this.deps.candidates();
    } catch (e) {
      this.deps.log?.warn('auto_archive_list_failed', { error: e instanceof Error ? e.message : String(e) });
      return { archived: [], skipped: 0, decisions: [] };
    }

    const archived: AutoArchivedItem[] = [];
    const decisions: AutoArchiveDecision[] = [];
    let skipped = 0;

    for (const candidate of list) {
      const cfg = this.settings();
      if (!force && !cfg.enabled) break;
      const nowMs = this.deps.now?.() ?? Date.now();
      const cutoffMs = nowMs - cfg.days * DAY_MS;

      const reason = await this.skipReason(candidate, cutoffMs);
      if (reason !== null) {
        skipped++;
        decisions.push({ chatId: candidate.chat.id, archived: false, reason });
        continue;
      }

      // Stop a background run if the setting was switched off while waiting on git.
      const afterCfg = this.settings();
      if (!force && !afterCfg.enabled) break;

      // Re-read the chat from the store right before archiving: a star, a new message, an open,
      // a pause, or a worktree change during the git checks must keep the chat alive.
      let fresh: AutoArchiveCandidate | null;
      try {
        fresh = this.deps.candidate(candidate.chat.id);
      } catch {
        skipped++;
        decisions.push({ chatId: candidate.chat.id, archived: false, reason: 'check_error' });
        continue;
      }
      if (!fresh) {
        skipped++;
        decisions.push({ chatId: candidate.chat.id, archived: false, reason: 'missing' });
        continue;
      }
      if (
        fresh.chat.worktreePath !== candidate.chat.worktreePath ||
        fresh.chat.branch !== candidate.chat.branch ||
        fresh.chat.baseBranch !== candidate.chat.baseBranch
      ) {
        skipped++;
        decisions.push({ chatId: candidate.chat.id, archived: false, reason: 'worktree_changed' });
        continue;
      }
      const freshCutoffMs = (this.deps.now?.() ?? Date.now()) - afterCfg.days * DAY_MS;
      const recheck = this.quickSkipReason(fresh, freshCutoffMs);
      if (recheck !== null) {
        skipped++;
        decisions.push({ chatId: candidate.chat.id, archived: false, reason: recheck });
        continue;
      }

      try {
        await this.deps.archive(fresh.chat.id);
      } catch (e) {
        skipped++;
        decisions.push({ chatId: fresh.chat.id, archived: false, reason: 'archive_error' });
        this.deps.log?.warn('chat_auto_archive_failed', {
          chatId: fresh.chat.id,
          error: e instanceof Error ? e.message : String(e),
        });
        continue;
      }

      const item: AutoArchivedItem = {
        chatId: fresh.chat.id,
        title: fresh.chat.title,
        projectId: fresh.chat.projectId,
        projectName: fresh.projectName,
        provider: fresh.chat.provider,
        claudeAccount: fresh.chat.claudeAccount,
        archivedAt: new Date(this.deps.now?.() ?? Date.now()).toISOString(),
      };
      archived.push(item);
      decisions.push({ chatId: fresh.chat.id, archived: true });
      this.recordArchived(item);
      this.deps.log?.info('chat_auto_archived', {
        chatId: item.chatId,
        projectId: item.projectId,
        days: afterCfg.days,
      });
    }

    if (archived.length > 0) {
      try {
        this.deps.onArchived?.(archived);
      } catch {
        // Notification failure never rolls back recorded archive history.
      }
    }

    return { archived, skipped, decisions };
  }

  private recordArchived(item: AutoArchivedItem): void {
    const prev = readLog(this.deps.getSetting<unknown>(AUTO_ARCHIVE_LOG_KEY, []));
    const next = [item, ...prev.filter((x) => x.chatId !== item.chatId)].slice(0, MAX_RECENT);
    this.deps.setSetting(AUTO_ARCHIVE_LOG_KEY, next);
  }
}
