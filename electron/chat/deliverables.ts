// Deliverables: the review feed. A chat hands work in for the user's review with submit_for_review (a
// design doc, a build, an asset). A row only points at files already on disk and a commit; it always
// starts pending, and only the user sets the verdict: approved, or changes asked with a note. A
// playtest's result is attached to the build it tested, never a deliverable of its own.
//
// Approve is not Allow: approving records the user's OK on finished work. It never answers a tool's
// permission card, never touches the disk, never uploads, publishes or merges. No Electron imports.
import type { DatabaseSync } from 'node:sqlite';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  type Deliverable,
  type DeliverableCheck,
  type DeliverableChecks,
  type DeliverableKind,
  type DeliverableStatus,
  type ProviderId,
} from '../shared/types';
import { UserError } from '../store/repo';

/** Most deliverables one chat may have waiting at once: a stop for a chat handing in over and over. */
export const MAX_PENDING_PER_CHAT = 20;
export const MAX_FILES = 50;
export const MAX_CHECKS = 100;
export const NOTE_MAX = 20_000;

export const KIND_NAMES: Record<DeliverableKind, string> = {
  design_doc: 'design doc',
  build: 'build',
  asset: 'asset',
};

interface Row {
  id: number;
  project_id: number;
  project_name: string;
  chat_id: number;
  chat_title: string;
  provider: ProviderId;
  kind: DeliverableKind;
  title: string;
  summary: string;
  files_json: string;
  commit_sha: string | null;
  branch: string | null;
  checks_json: string | null;
  status: DeliverableStatus;
  reviewer_note: string | null;
  created_at: string;
  updated_at: string;
}

const SELECT = `SELECT d.*, p.name AS project_name, c.title AS chat_title, c.provider AS provider
  FROM deliverables d JOIN projects p ON p.id = d.project_id JOIN chats c ON c.id = d.chat_id`;

const parse = <T>(json: string | null, fallback: T): T => {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
};

const toDeliverable = (r: Row): Deliverable => ({
  id: r.id,
  projectId: r.project_id,
  projectName: r.project_name,
  chatId: r.chat_id,
  chatTitle: r.chat_title,
  provider: r.provider,
  kind: r.kind,
  title: r.title,
  summary: r.summary,
  files: parse<string[]>(r.files_json, []),
  commitSha: r.commit_sha,
  branch: r.branch,
  checks: parse<DeliverableChecks | null>(r.checks_json, null),
  status: r.status,
  reviewerNote: r.reviewer_note,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** What a new deliverable says; the caller has checked the files and the commit. */
export interface NewDeliverable {
  projectId: number;
  chatId: number;
  kind: DeliverableKind;
  title: string;
  summary: string;
  files: string[];
  commitSha: string | null;
  branch: string | null;
  checks: DeliverableChecks | null;
}

/** A playtest's result as given, before it's stamped and stored. */
export type PlaytestInput = Omit<DeliverableChecks, 'at'>;

export class Deliverables {
  constructor(private readonly db: DatabaseSync) {}

  /** A new deliverable. Always pending: nothing a chat sends can set the verdict. */
  create(d: NewDeliverable): Deliverable {
    const waiting = (
      this.db
        .prepare("SELECT COUNT(*) AS n FROM deliverables WHERE chat_id = ? AND status = 'pending'")
        .get(d.chatId) as { n: number }
    ).n;
    if (waiting >= MAX_PENDING_PER_CHAT)
      throw new UserError(
        `This chat already has ${MAX_PENDING_PER_CHAT} deliverables waiting for the user. Wait for their review.`,
      );
    const r = this.db
      .prepare(
        `INSERT INTO deliverables (project_id, chat_id, kind, title, summary, files_json, commit_sha, branch, checks_json, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending') RETURNING id`,
      )
      .get(
        d.projectId,
        d.chatId,
        d.kind,
        d.title,
        d.summary,
        JSON.stringify(d.files),
        d.commitSha,
        d.branch,
        d.checks ? JSON.stringify(d.checks) : null,
      ) as { id: number };
    return this.get(r.id);
  }

  get(id: number): Deliverable {
    const r = this.db.prepare(`${SELECT} WHERE d.id = ?`).get(id) as unknown as Row | undefined;
    if (!r) throw new UserError('That deliverable no longer exists.');
    return toDeliverable(r);
  }

  /** Newest first, filtered by project, status or chat; only chats still in the list. */
  list(f: { projectId?: number; status?: DeliverableStatus; chatId?: number } = {}): Deliverable[] {
    const filters: [string, number | string | undefined][] = [
      ['d.project_id = ?', f.projectId],
      ['d.status = ?', f.status],
      ['d.chat_id = ?', f.chatId],
    ];
    const used = filters.filter((x): x is [string, number | string] => x[1] !== undefined);
    // An archived chat's deliverables wait out of sight, and come back with it.
    const where = ['c.archived_at IS NULL', ...used.map(([sql]) => sql)];
    const args = used.map(([, v]) => v);
    const sql = `${SELECT} WHERE ${where.join(' AND ')} ORDER BY d.created_at DESC, d.id DESC LIMIT 500`;
    return (this.db.prepare(sql).all(...args) as unknown as Row[]).map(toDeliverable);
  }

  /** How many wait for the user's review. */
  waitingCount(): number {
    return (
      this.db
        .prepare(
          `SELECT COUNT(*) AS n FROM deliverables d JOIN chats c ON c.id = d.chat_id
           WHERE d.status = 'pending' AND c.archived_at IS NULL`,
        )
        .get() as { n: number }
    ).n;
  }

  /**
   * A playtest's result onto the build it tested. No new deliverable, and the verdict stays as it is:
   * a failed check on an approved build stays listed on it.
   */
  attachPlaytest(id: number, p: PlaytestInput, now = new Date()): Deliverable {
    const d = this.get(id);
    if (d.kind !== 'build')
      throw new UserError('A playtest attaches to a build, and this one is a ' + KIND_NAMES[d.kind] + '.');
    const checks: DeliverableChecks = { ...p, at: sqlTime(now) };
    this.db
      .prepare("UPDATE deliverables SET checks_json = ?, updated_at = datetime('now') WHERE id = ?")
      .run(JSON.stringify(checks), id);
    return this.get(id);
  }

  /**
   * the user's verdict. Only a pending deliverable can be decided, so a double click never tells the
   * chat twice; asking for changes needs a note (it's sent to the chat as the user's message).
   */
  decide(id: number, verdict: 'approved' | 'changes_asked', note?: string | null): Deliverable {
    const d = this.get(id);
    if (d.status !== 'pending')
      throw new UserError(
        `That deliverable was already ${d.status === 'approved' ? 'approved' : 'sent back with changes asked'}.`,
        'sb_bad_transition',
      );
    const text = note?.trim() ?? '';
    if (verdict === 'changes_asked' && !text) throw new UserError('Say what should change.');
    if (text.length > NOTE_MAX) throw new UserError('That note is too long.');
    this.db
      .prepare(
        "UPDATE deliverables SET status = ?, reviewer_note = ?, updated_at = datetime('now') WHERE id = ? AND status = 'pending'",
      )
      .run(verdict, text || null, id);
    return this.get(id);
  }
}

const sqlTime = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');

const inside = (root: string, abs: string) => {
  const rel = path.relative(root, abs);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/**
 * The files a deliverable points at, checked: each resolved against the chat's working folder (its
 * worktree or project) when relative, inside one of `roots`, and a file that exists now. Duplicates go.
 */
export function checkFiles(given: string[], cwd: string, roots: string[]): string[] {
  if (given.length > MAX_FILES) throw new UserError(`At most ${MAX_FILES} files.`);
  const out: string[] = [];
  for (const g of given) {
    if (typeof g !== 'string' || !g.trim() || g.length > 1000 || g.includes('\0'))
      throw new UserError('Each file must be a path of 1 to 1,000 characters.');
    const abs = path.resolve(cwd, g.trim());
    if (!roots.some((r) => inside(path.resolve(r), abs)))
      throw new UserError(`${g} is outside this chat's project and its own folder.`);
    let file = false;
    try {
      file = existsSync(abs) && statSync(abs).isFile();
    } catch {
      file = false;
    }
    if (!file) throw new UserError(`${g} isn't a file on disk. Save it first, then hand it in.`);
    if (!out.includes(abs)) out.push(abs);
  }
  return out;
}

/** A commit id as given: 7 to 64 hex digits, lowercased; null when absent. */
export function commitOf(given: unknown): string | null {
  if (given === undefined || given === null || given === '') return null;
  if (typeof given !== 'string' || !/^[0-9a-f]{7,64}$/i.test(given.trim()))
    throw new UserError('commit must be a commit id: 7 to 64 hex digits.');
  return given.trim().toLowerCase();
}

/** A playtest's checks as given by a chat or the page, checked and trimmed. */
export function playtestOf(a: Record<string, unknown>): PlaytestInput {
  const { checks, consoleErrors, consoleWarnings, firstError, players, screenshot, tools } = a;
  if (!Array.isArray(checks) || checks.length > MAX_CHECKS)
    throw new UserError(`checks must be a list of up to ${MAX_CHECKS}.`);
  const list: DeliverableCheck[] = checks.map((c) => {
    const o = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
    if (typeof o.name !== 'string' || !o.name.trim() || o.name.length > 200)
      throw new UserError('Each check needs a name of 1 to 200 characters.');
    if (typeof o.passed !== 'boolean') throw new UserError('Each check needs passed: true or false.');
    if (o.detail !== undefined && (typeof o.detail !== 'string' || o.detail.length > 2000))
      throw new UserError('A check detail is up to 2,000 characters.');
    return {
      name: o.name.trim(),
      passed: o.passed,
      detail: typeof o.detail === 'string' && o.detail.trim() ? o.detail.trim() : null,
    };
  });
  const count = (v: unknown, name: string, max: number) => {
    if (v === undefined || v === null) return null;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > max)
      throw new UserError(`${name} must be a whole number from 0 to ${max}.`);
    return v;
  };
  if (firstError !== undefined && firstError !== null && (typeof firstError !== 'string' || firstError.length > 10_000))
    throw new UserError('firstError is up to 10,000 characters.');
  if (screenshot !== undefined && screenshot !== null && (typeof screenshot !== 'string' || !screenshot.trim()))
    throw new UserError('screenshot must be a path.');
  const toolMap: Record<string, string> = {};
  if (tools !== undefined && tools !== null) {
    if (typeof tools !== 'object' || Array.isArray(tools))
      throw new UserError('tools must name each tool and its version.');
    const entries = Object.entries(tools as Record<string, unknown>);
    if (entries.length > 20) throw new UserError('At most 20 tools.');
    for (const [k, v] of entries) {
      if (!k.trim() || k.length > 60 || typeof v !== 'string' || v.length > 100)
        throw new UserError('Each tool is a name (up to 60) and a version (up to 100 characters).');
      toolMap[k.trim()] = v.trim();
    }
  }
  return {
    checks: list,
    consoleErrors: count(consoleErrors, 'consoleErrors', 1_000_000),
    consoleWarnings: count(consoleWarnings, 'consoleWarnings', 1_000_000),
    firstError: typeof firstError === 'string' && firstError.trim() ? firstError.trim() : null,
    players: count(players, 'players', 100),
    screenshot: typeof screenshot === 'string' ? screenshot.trim() : null,
    tools: toolMap,
  };
}

/** What the chat hears when the user approves its deliverable: their OK on the work, and nothing more. */
export function approvedMessage(d: Deliverable): string {
  return (
    `From Nightport: the user approved your ${KIND_NAMES[d.kind]} "${d.title}" (deliverable ${d.id}) in the review feed. ` +
    'This records their OK on the work only: it allows no tool, upload, publish or merge, and any card still waiting ' +
    'in this chat still needs its own answer.' +
    (d.reviewerNote ? `\n\nthe user's note with it:\n${d.reviewerNote}` : '')
  );
}

/** The app note shown in the chat just before the user's own words asking for changes. */
export const changesNote = (d: Deliverable) =>
  `the user asked for changes on the ${KIND_NAMES[d.kind]} "${d.title}" (deliverable ${d.id}); their note follows as their message.`;

/** submit_for_review's answer to the chat. */
export function submittedText(d: Deliverable): string {
  return (
    `Handed in: ${KIND_NAMES[d.kind]} "${d.title}" (deliverable ${d.id}) is in the user's review feed, waiting. ` +
    `${d.files.length} file${d.files.length === 1 ? '' : 's'}${d.commitSha ? `, commit ${d.commitSha.slice(0, 12)}` : ''}${d.branch ? ` on ${d.branch}` : ''}. ` +
    'Only the user decides it: an approval arrives here as a note from Nightport, and a change they ask for arrives as their own message. ' +
    'Approval never allows a tool: anything that needs a card still asks.'
  );
}
