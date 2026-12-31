// Real local read-only measurement adapter for Nightport's SQLite database.
// Reads existing tables (chats, messages, tool_events, usage_events, settings['compare:runs'],
// settings['broadcast:dispatches'], team_tasks, game_proofs, deliverables, game_runs,
// orchestrator_roles) without mutating the database, sending prompts, or logging sensitive text.
//
// Historical attribution uses ONLY immutable trial/dispatch records and matching turn evidence
// (never mutable chats.provider, chats.model, chats.effort, chats.ultra, or chat-wide latest rows).
// Every missing, unpinned, or confounded value stays explicitly Unknown.
import { DatabaseSync } from 'node:sqlite';
import { runsTests } from '../chat/test-runs';
import { proofVerdict, type ProofPoint } from '../shared/proof';
import { commandOf } from '../shared/risk';
import {
  EFFORT_LEVELS,
  PROVIDER_IDS,
  TASK_DOMAINS,
  isReplyAuthor,
  type Author,
  type EffortLevel,
  type ProviderId,
  type TaskDomain,
} from '../shared/types';
import {
  TASK_CATEGORIES,
  type ControlledComparisonResult,
  type LatencyPrecision,
  type ModelPerformanceCell,
  type ModelPerformanceReport,
  type OutcomeState,
  type RecordSource,
  type SourceScanStatus,
  type TaskCategory,
  type UnknownBreakdown,
  type VerificationSource,
} from '../shared/model-performance';
import {
  CONTROLLED_PROTOCOL_VERSION,
  PROTOCOL_REQUIREMENTS,
  evaluateControlledComparison,
  median,
  percentile,
  wilson95,
  type ControlledRunRecord,
  type ControlledTaskSpec,
} from './protocol';

export const DEFAULT_LOW_SAMPLE_THRESHOLD = 5;
const MAX_PLAUSIBLE_WALL_MS = 3_600_000; // 1 hour ceiling for coarse message timestamp deltas
const BROADCAST_MATCH_WINDOW_MS = 60_000;
const END_SNIPPET = 1500;
const SAYS_FAILED = [
  /\b[1-9]\d*\s+(?:tests?\s+)?(?:failed|failing|failures?)\b/i,
  /\b(?:failed|failures?|errors)[ \t]*[:=][ \t]*[1-9]\d*\b/i,
  /^(?:FAIL|FAILED)\b/m,
  /^\W{0,3}fail [1-9]/m,
  /\btest result: FAILED\b/,
];
const EDIT_TOOLS = new Set(
  'Edit Write MultiEdit NotebookEdit apply_patch file_change edit_file write_file replace'.split(' '),
);

export interface MeasureOptions {
  /** Override current timestamp for deterministic snapshots/tests. */
  now?: Date;
  /** Minimum sample count before a cell is marked lowSample (default 5). */
  lowSampleThreshold?: number;
  /** Include offline controlled evaluations already computed outside SQLite. */
  controlledComparisons?: readonly ControlledComparisonResult[];
  /** Evaluate saved compare:runs pairs ONLY when both arms are immutably pinned (default true). */
  evaluatePairedCompareRuns?: boolean;
  /** Minimum paired tasks required when evaluating pinned compare:runs pairs (default 20). */
  compareProtocolMinCases?: number;
}

interface ChatMeta {
  id: number;
  role: 'build' | 'review' | null;
  teamRoleName: string | null;
  temp: boolean;
}

interface UsageEventRow {
  id: number;
  chatId: number;
  provider: ProviderId | null;
  model: string | null;
  tokens: number;
  exactCostUsd: number | null;
  unpricedPlan: boolean;
  createdAtMs: number | null;
}

interface ToolEventRow {
  id: number;
  ord: number;
  provider: ProviderId | null;
  tool: string;
  input: string;
  decision: string;
  result: string | null;
  ok: number | null;
  createdAtMs: number | null;
}

interface MessageRow {
  id: number;
  ord: number;
  author: string;
  model: string | null;
  kind: string;
  held: boolean;
  createdAtMs: number | null;
}

interface ToolAnalysis {
  humanWait: boolean;
  testRun: { passed: boolean; changedSince: boolean } | null;
  providers: ReadonlySet<ProviderId>;
}

interface ChatTurn {
  turnIndex: number;
  userOrd: number;
  nextUserOrd: number;
  userCreatedAtMs: number | null;
  held: boolean;
  replyAuthor: string | null;
  replyAuthors: string[];
  replyModels: string[];
  replyCreatedAtMs: number | null;
  hasError: boolean;
  tools: ToolEventRow[];
  toolAnalysis: ToolAnalysis;
  /** All usage_events matched to this turn's window (never filtered by provider so conflicts surface). */
  usageEvents: UsageEventRow[];
}

interface ChatTimeline {
  turns: ChatTurn[];
  usageEvents: UsageEventRow[];
  allTools: ToolEventRow[];
}

interface RawObservation {
  source: RecordSource;
  provider: ProviderId | null;
  model: string | null;
  effort: EffortLevel | null;
  ultra: boolean | null;
  task: TaskCategory;
  latencyMs: number | null;
  latencyPrecision: LatencyPrecision;
  latencyConfounded: boolean;
  retries: number | null;
  outcome: OutcomeState;
  verificationSource: VerificationSource;
  staleTestsAfterEdit: boolean;
  attributionConflict: boolean;
  tokens: number | null;
  exactCostUsd: number | null;
  unpricedPlan: boolean;
}

interface StoredCompareEntry {
  chatId: number;
  provider: string;
  /** Optional immutable controlled pins (absent in observational legacy compare:runs records). */
  model?: string | null;
  effort?: string | null;
  ultra?: boolean | null;
  verifierId?: string | null;
  skippedTests?: number | null;
  at?: number;
  end?: { failed: string | null; ms: number };
}

interface StoredCompareRun {
  id: string;
  base: string;
  createdAt: number;
  kept: number | null;
  tests?: boolean;
  more?: string[];
  entries: StoredCompareEntry[];
}

interface StoredBroadcastRow {
  chatId: number;
  provider: string;
  model?: string | null;
  effort?: string | null;
  ultra?: boolean | null;
  attempt: number;
  phase: string;
  updatedAt: number;
}

interface StoredBroadcastSnapshot {
  dispatchId: string;
  createdAt: number;
  rows: StoredBroadcastRow[];
}

interface GameRunRecord {
  startedAtMs: number;
  endedAtMs: number;
  passed: boolean | null;
}

interface ResolvedCompareEntry {
  chatId: number;
  /** Reconciled provider (null when evidence sources contradict each other or the saved entry). */
  provider: ProviderId | null;
  /** Observed model for observational rows (null when sources contradict the pin or each other). */
  observedModel: string | null;
  /** Explicitly pinned model on the saved entry only (never falls back to turn/usage). */
  pinnedModel: string | null;
  effort: EffortLevel | null;
  ultra: boolean | null;
  verifierId: string | null;
  skippedTests: number | null;
  pinnedArm: boolean;
  attributionConflict: boolean;
  claimsFirstTurn: boolean;
  status: ControlledRunRecord['status'];
  tests: { passed: boolean; changedSince: boolean } | null;
  latencyMs: number | null;
  latencyConfounded: boolean;
  retries: number | null;
  usageEvents: UsageEventRow[];
}

function isProvider(v: unknown): v is ProviderId {
  return typeof v === 'string' && (PROVIDER_IDS as readonly string[]).includes(v);
}

function isEffort(v: unknown): v is EffortLevel {
  return typeof v === 'string' && (EFFORT_LEVELS as readonly string[]).includes(v);
}

function isTaskDomain(v: unknown): v is TaskDomain {
  return typeof v === 'string' && (TASK_DOMAINS as readonly string[]).includes(v);
}

function isAuthor(v: unknown): v is Author {
  return v === 'affluent' || v === 'claude' || v === 'codex' || v === 'gemini' || v === 'ollama' || v === 'app';
}

function cleanModel(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const trimmed = v.trim();
  if (!trimmed || trimmed.toLowerCase() === 'default') return null;
  return trimmed;
}

function parseSqlUtcMs(ts: string | null | undefined): number | null {
  if (!ts || typeof ts !== 'string') return null;
  const normalized = ts.includes('T') ? ts : `${ts.replace(' ', 'T')}Z`;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function tableSet(db: DatabaseSync): Set<string> {
  const rows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
  return new Set(rows.map((r) => r.name));
}

function columnSet(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return new Set(rows.map((r) => r.name));
}

function readSettingJson<T>(db: DatabaseSync, tables: ReadonlySet<string>, key: string): T | null {
  if (!tables.has('settings')) return null;
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  if (!row) return null;
  try {
    const first: unknown = JSON.parse(row.value);
    // handlers.ts stores broadcast:dispatches via setSetting(key, JSON.stringify(snapshots)),
    // which double-encodes the JSON array as a JSON string. Unwrap once if needed.
    if (typeof first === 'string') return JSON.parse(first) as T;
    return first as T;
  } catch {
    return null;
  }
}

function loadOrchestratorDomains(db: DatabaseSync, tables: ReadonlySet<string>): Map<string, TaskDomain> {
  const map = new Map<string, TaskDomain>();
  if (!tables.has('orchestrator_roles')) return map;
  const rows = db.prepare('SELECT name, task_domain FROM orchestrator_roles').all() as {
    name: string;
    task_domain: string;
  }[];
  for (const r of rows) {
    if (r.name && isTaskDomain(r.task_domain)) map.set(r.name.trim().toLowerCase(), r.task_domain);
  }
  return map;
}

function loadChats(db: DatabaseSync, tables: ReadonlySet<string>): Map<number, ChatMeta> {
  const out = new Map<number, ChatMeta>();
  if (!tables.has('chats')) return out;
  const cols = columnSet(db, 'chats');
  // Intentionally do NOT load mutable chats.provider, chats.model, chats.effort, or chats.ultra,
  // and never load title, worktree_path, branch, folder, or team_role_prompt.
  const sel = [
    'id',
    cols.has('role') ? 'role' : 'NULL AS role',
    cols.has('team_role_name') ? 'team_role_name' : 'NULL AS team_role_name',
    cols.has('temp') ? 'temp' : '0 AS temp',
  ].join(', ');
  const rows = db.prepare(`SELECT ${sel} FROM chats`).all() as {
    id: number;
    role: string | null;
    team_role_name: string | null;
    temp: number;
  }[];
  for (const r of rows) {
    out.set(r.id, {
      id: r.id,
      role: r.role === 'build' || r.role === 'review' ? r.role : null,
      teamRoleName: typeof r.team_role_name === 'string' && r.team_role_name.trim() ? r.team_role_name.trim() : null,
      temp: r.temp === 1,
    });
  }
  return out;
}

function loadGameRunsByChat(db: DatabaseSync, tables: ReadonlySet<string>): Map<number, GameRunRecord[]> {
  const out = new Map<number, GameRunRecord[]>();
  if (!tables.has('game_runs')) return out;
  const rows = db
    .prepare(
      'SELECT chat_id, started_at, ended_at, checks FROM game_runs WHERE chat_id IS NOT NULL ORDER BY started_at ASC',
    )
    .all() as { chat_id: number; started_at: number; ended_at: number | null; checks: string }[];
  for (const r of rows) {
    if (r.ended_at === null || !Number.isFinite(r.started_at) || !Number.isFinite(r.ended_at)) continue;
    try {
      const checks = JSON.parse(r.checks) as {
        state?: string;
        ran?: { passed?: number; left?: number; unmatched?: unknown[] };
        partly?: boolean;
      }[];
      if (!Array.isArray(checks) || checks.length === 0) continue;
      let passed: boolean | null;
      if (checks.some((c) => c.state === 'failed')) {
        passed = false;
      } else {
        const allWholePassed = checks.every((c) => {
          if (c.state !== 'passed') return false;
          if (c.partly) return false;
          if (c.ran && ((c.ran.passed ?? 0) <= 0 || (c.ran.left ?? 0) > 0 || (c.ran.unmatched?.length ?? 0) > 0)) {
            return false;
          }
          return true;
        });
        passed = allWholePassed ? true : null;
      }
      const list = out.get(r.chat_id) ?? [];
      list.push({ startedAtMs: r.started_at, endedAtMs: r.ended_at, passed });
      out.set(r.chat_id, list);
    } catch {
      // Ignore malformed checks JSON
    }
  }
  return out;
}

/** Finds the latest finished game_run whose started_at falls strictly within a turn's timestamp window. */
function gameRunForTurn(
  runs: readonly GameRunRecord[] | undefined,
  turn: ChatTurn,
  nextTurn: ChatTurn | undefined,
): GameRunRecord | undefined {
  if (!runs?.length || turn.userCreatedAtMs === null) return undefined;
  const startMs = turn.userCreatedAtMs;
  const endMs =
    nextTurn?.userCreatedAtMs !== undefined && nextTurn.userCreatedAtMs !== null
      ? nextTurn.userCreatedAtMs
      : (turn.replyCreatedAtMs ?? turn.userCreatedAtMs) + 1000;
  let matched: GameRunRecord | undefined;
  for (const r of runs) {
    if (r.startedAtMs >= startMs && r.startedAtMs < endMs) matched = r;
  }
  return matched;
}

/** Evaluates tool_events strictly within a scoped list without exposing command/input text. */
function analyzeTools(rows: readonly ToolEventRow[]): ToolAnalysis {
  let humanWait = false;
  const providers = new Set<ProviderId>();
  for (const r of rows) {
    if (r.decision === 'allowed' || r.decision === 'denied') humanWait = true;
    if (r.provider) providers.add(r.provider);
  }

  let changedSince = false;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (r.decision === 'denied') continue;
    if (EDIT_TOOLS.has(r.tool)) changedSince ||= r.ok !== 0;
    if (r.ok === null || !r.input.includes('"command"')) continue;
    let command: string;
    try {
      command = commandOf(JSON.parse(r.input));
    } catch {
      continue;
    }
    if (!runsTests(command)) continue;
    const failed = r.ok === 0 || SAYS_FAILED.some((x) => x.test((r.result ?? '').slice(-END_SNIPPET)));
    return { humanWait, testRun: { passed: !failed, changedSince }, providers };
  }
  return { humanWait, testRun: null, providers };
}

/**
 * Compares all independent provider evidence sources against each other and any saved pin.
 * Any disagreement yields provider=null and conflict=true (never silently prefers one source).
 */
function reconcileProviders(sources: {
  pinned?: ProviderId | null;
  usageProviders?: Iterable<ProviderId>;
  toolProviders?: Iterable<ProviderId>;
  replyAuthors?: Iterable<string>;
}): { provider: ProviderId | null; conflict: boolean } {
  const exact = new Set<ProviderId>();
  if (sources.pinned) exact.add(sources.pinned);
  if (sources.usageProviders) for (const p of sources.usageProviders) exact.add(p);
  if (sources.toolProviders) for (const p of sources.toolProviders) exact.add(p);

  if (exact.size > 1) return { provider: null, conflict: true };

  const replies = new Set<string>();
  if (sources.replyAuthors) {
    for (const r of sources.replyAuthors) {
      if (r && r !== 'affluent' && r !== 'app') replies.add(r);
    }
  }
  if (replies.size > 1) return { provider: null, conflict: true };

  const onlyReply = replies.size === 1 ? [...replies][0]! : null;
  if (exact.size === 1) {
    const only = [...exact][0]!;
    if (onlyReply !== null && (!isAuthor(onlyReply) || !isReplyAuthor(only, onlyReply))) {
      return { provider: null, conflict: true };
    }
    return { provider: only, conflict: false };
  }

  if (onlyReply !== null && isProvider(onlyReply)) return { provider: onlyReply, conflict: false };
  return { provider: null, conflict: false };
}

/**
 * Compares all independent model evidence sources against each other and any saved pin.
 * Any contradiction yields model=null and conflict=true (never credits a contradicted pin or hides usage mismatch).
 */
function reconcileModels(sources: {
  pinned?: string | null;
  replyModels?: Iterable<string>;
  usageModels?: Iterable<string>;
}): { model: string | null; conflict: boolean; pinnedMatchesAll: boolean } {
  const actual = new Set<string>();
  if (sources.replyModels) for (const m of sources.replyModels) actual.add(m);
  if (sources.usageModels) for (const m of sources.usageModels) actual.add(m);

  if (actual.size > 1) {
    return { model: null, conflict: true, pinnedMatchesAll: false };
  }

  const pinned = sources.pinned ?? null;
  if (pinned !== null) {
    if (actual.size === 1 && [...actual][0]! !== pinned) {
      return { model: null, conflict: true, pinnedMatchesAll: false };
    }
    return { model: pinned, conflict: false, pinnedMatchesAll: true };
  }

  return { model: actual.size === 1 ? [...actual][0]! : null, conflict: false, pinnedMatchesAll: false };
}

function summarizeUsage(events: readonly UsageEventRow[]): {
  tokens: number | null;
  exactCostUsd: number | null;
  unpricedPlan: boolean;
} {
  if (!events.length) return { tokens: null, exactCostUsd: null, unpricedPlan: false };
  let tokens = 0;
  let exactCostSum = 0;
  let hasExact = false;
  let unpricedPlan = false;
  for (const ev of events) {
    tokens += ev.tokens;
    if (ev.exactCostUsd !== null) {
      hasExact = true;
      exactCostSum += ev.exactCostUsd;
    }
    if (ev.unpricedPlan) unpricedPlan = true;
  }
  return { tokens, exactCostUsd: hasExact ? exactCostSum : null, unpricedPlan };
}

function turnUsageProviders(events: readonly UsageEventRow[]): ProviderId[] {
  const out: ProviderId[] = [];
  for (const ev of events) if (ev.provider) out.push(ev.provider);
  return out;
}

function turnUsageModels(events: readonly UsageEventRow[]): string[] {
  const out: string[] = [];
  for (const ev of events) if (ev.model) out.push(ev.model);
  return out;
}

/** Jobs Nightport does for a chat, never its answer: the classifier that routes a message, and pictures. */
const HELPER_ROWS = new Set(['router', 'images']);
/** Providers that also do small jobs inside another model's turn: ask_local, and the classifier on the API key. */
const SIDE_JOB_PROVIDERS = new Set<ProviderId>(['ollama', 'claude-api']);

/**
 * The rows of a turn that are side jobs. Only when the model that replied has its own row there too:
 * without one, a foreign row may mean another model answered, and that stays a conflict.
 */
function sideJobs(events: readonly UsageEventRow[], replyAuthors: readonly string[]): UsageEventRow[] {
  const replied = (p: ProviderId | null) => p !== null && replyAuthors.some((a) => isAuthor(a) && isReplyAuthor(p, a));
  return events.filter(
    (ev) =>
      ev.provider !== null &&
      SIDE_JOB_PROVIDERS.has(ev.provider) &&
      events.some(
        (own) =>
          own.provider !== ev.provider &&
          replied(own.provider) &&
          // Claude Code and the API key both write as Claude: beside Claude Code's row, the key's is the classifier.
          (!replied(ev.provider) || own.provider === 'claude'),
      ),
  );
}

/**
 * Builds immutable per-chat turn timelines from messages, tool_events and usage_events.
 * Never selects messages.text or messages.raw.
 */
function buildChatTimelines(db: DatabaseSync, tables: ReadonlySet<string>): Map<number, ChatTimeline> {
  const out = new Map<number, ChatTimeline>();
  const ensure = (chatId: number): { msgs: MessageRow[]; tools: ToolEventRow[]; usage: UsageEventRow[] } => {
    let bucket = rawByChat.get(chatId);
    if (!bucket) {
      bucket = { msgs: [], tools: [], usage: [] };
      rawByChat.set(chatId, bucket);
    }
    return bucket;
  };
  const rawByChat = new Map<number, { msgs: MessageRow[]; tools: ToolEventRow[]; usage: UsageEventRow[] }>();

  if (tables.has('messages')) {
    const cols = columnSet(db, 'messages');
    const ordCol = cols.has('ord') ? 'COALESCE(ord, id) AS ord' : 'id AS ord';
    const heldCol = cols.has('held_at') ? 'held_at' : 'NULL AS held_at';
    const modelCol = cols.has('model') ? 'model' : 'NULL AS model';
    const rows = db
      .prepare(
        `SELECT id, chat_id, ${ordCol}, author, ${modelCol}, kind, ${heldCol}, created_at
           FROM messages ORDER BY chat_id ASC, COALESCE(ord, id) ASC, id ASC`,
      )
      .all() as {
      id: number;
      chat_id: number;
      ord: number;
      author: string;
      model: string | null;
      kind: string;
      held_at: string | null;
      created_at: string;
    }[];
    for (const r of rows) {
      ensure(r.chat_id).msgs.push({
        id: r.id,
        ord: r.ord,
        author: r.author,
        model: cleanModel(r.model),
        kind: r.kind,
        held: r.held_at !== null,
        createdAtMs: parseSqlUtcMs(r.created_at),
      });
    }
  }

  if (tables.has('tool_events')) {
    const cols = columnSet(db, 'tool_events');
    if (cols.has('result') && cols.has('ok')) {
      const ordCol = cols.has('ord') ? 'COALESCE(ord, id) AS ord' : 'id AS ord';
      const createdCol = cols.has('created_at') ? 'created_at' : 'NULL AS created_at';
      const rows = db
        .prepare(
          `SELECT id, chat_id, ${ordCol}, provider, tool,
                  CASE WHEN length(input) < 40000 THEN input ELSE '{}' END AS input,
                  decision, result, ok, ${createdCol}
             FROM tool_events ORDER BY chat_id ASC, COALESCE(ord, id) ASC, id ASC`,
        )
        .all() as {
        id: number;
        chat_id: number;
        ord: number;
        provider: string;
        tool: string;
        input: string;
        decision: string;
        result: string | null;
        ok: number | null;
        created_at: string | null;
      }[];
      for (const r of rows) {
        ensure(r.chat_id).tools.push({
          id: r.id,
          ord: r.ord,
          provider: isProvider(r.provider) ? r.provider : null,
          tool: r.tool,
          input: r.input,
          decision: r.decision,
          result: r.result,
          ok: r.ok,
          createdAtMs: parseSqlUtcMs(r.created_at),
        });
      }
    }
  }

  if (tables.has('usage_events')) {
    const cols = columnSet(db, 'usage_events');
    const exactCol = cols.has('exact') ? 'exact' : '0 AS exact';
    const createdCol = cols.has('created_at') ? 'created_at' : 'NULL AS created_at';
    const rows = db
      .prepare(
        `SELECT id, chat_id, provider, model, input_tokens, output_tokens, cost_usd, ${exactCol}, ${createdCol}
           FROM usage_events ORDER BY chat_id ASC, id ASC`,
      )
      .all() as {
      id: number;
      chat_id: number;
      provider: string;
      model: string | null;
      input_tokens: number;
      output_tokens: number;
      cost_usd: number;
      exact: number;
      created_at: string | null;
    }[];
    for (const r of rows) {
      if (HELPER_ROWS.has(r.provider)) continue;
      ensure(r.chat_id).usage.push({
        id: r.id,
        chatId: r.chat_id,
        provider: isProvider(r.provider) ? r.provider : null,
        model: cleanModel(r.model),
        tokens: Math.max(0, r.input_tokens) + Math.max(0, r.output_tokens),
        exactCostUsd: r.exact === 1 ? Math.max(0, r.cost_usd) : null,
        unpricedPlan: r.exact === 0,
        createdAtMs: parseSqlUtcMs(r.created_at),
      });
    }
  }

  for (const [chatId, raw] of rawByChat) {
    const userIndices: number[] = [];
    for (let i = 0; i < raw.msgs.length; i++) {
      if (raw.msgs[i]!.author === 'affluent' && raw.msgs[i]!.kind === 'text') userIndices.push(i);
    }

    const turns: ChatTurn[] = [];
    for (let u = 0; u < userIndices.length; u++) {
      const startIdx = userIndices[u]!;
      const endIdx = u + 1 < userIndices.length ? userIndices[u + 1]! : raw.msgs.length;
      const userMsg = raw.msgs[startIdx]!;
      const nextUserOrd = u + 1 < userIndices.length ? raw.msgs[userIndices[u + 1]!]!.ord : Number.MAX_SAFE_INTEGER;
      const slice = raw.msgs.slice(startIdx + 1, endIdx);
      const replies = slice.filter(
        (m) => m.author !== 'affluent' && m.author !== 'app' && (m.kind === 'text' || m.kind === 'review'),
      );
      const replyMsg = replies[0];
      const replyAuthors = replies.map((m) => m.author);
      const replyModels = replies.flatMap((m) => (m.model ? [m.model] : []));
      const errorMsg = slice.find((m) => m.author === 'app' && m.kind === 'error');
      const tools = raw.tools.filter((t) => t.ord > userMsg.ord && t.ord < nextUserOrd);

      turns.push({
        turnIndex: u,
        userOrd: userMsg.ord,
        nextUserOrd,
        userCreatedAtMs: userMsg.createdAtMs,
        held: userMsg.held,
        replyAuthor: replyMsg?.author ?? null,
        replyAuthors,
        replyModels,
        replyCreatedAtMs: replyMsg?.createdAtMs ?? null,
        hasError: Boolean(errorMsg),
        tools,
        toolAnalysis: analyzeTools(tools),
        usageEvents: [],
      });
    }

    // Match ALL usage_events inside each turn's timestamp window (without filtering by provider so conflicts surface).
    const claimedUsageIds = new Set<number>();
    let timestampMatches = 0;
    for (let u = 0; u < turns.length; u++) {
      const turn = turns[u]!;
      if (turn.userCreatedAtMs === null) continue;
      const nextStart = u + 1 < turns.length ? turns[u + 1]!.userCreatedAtMs : null;
      const upper = nextStart !== null ? nextStart : (turn.replyCreatedAtMs ?? turn.userCreatedAtMs) + 5000;
      const matches = raw.usage.filter(
        (ev) =>
          !claimedUsageIds.has(ev.id) &&
          ev.createdAtMs !== null &&
          ev.createdAtMs >= turn.userCreatedAtMs! &&
          ev.createdAtMs < upper,
      );
      if (matches.length > 0) {
        turn.usageEvents = matches;
        for (const m of matches) claimedUsageIds.add(m.id);
        timestampMatches += matches.length;
      }
    }

    // Fallback when timestamps are synthetic (e.g. default now() on usage_events): align 1-to-1 ONLY
    // if every replied turn has a corresponding usage row in order (conflicts are then caught by reconciliation).
    if (timestampMatches === 0 && raw.usage.length > 0) {
      const repliedTurns = turns.filter((t) => t.replyAuthor !== null);
      if (repliedTurns.length === raw.usage.length) {
        repliedTurns.forEach((t, idx) => {
          t.usageEvents = [raw.usage[idx]!];
        });
      }
    }

    const side = new Set<UsageEventRow>();
    for (const t of turns) for (const ev of sideJobs(t.usageEvents, t.replyAuthors)) side.add(ev);
    if (side.size > 0) for (const t of turns) t.usageEvents = t.usageEvents.filter((ev) => !side.has(ev));

    out.set(chatId, { turns, usageEvents: raw.usage.filter((ev) => !side.has(ev)), allTools: raw.tools });
  }

  return out;
}

function reconcileTurnEvidence(
  turn: ChatTurn,
  pins?: { provider?: ProviderId | null; model?: string | null },
): {
  provider: ProviderId | null;
  model: string | null;
  providerConflict: boolean;
  modelConflict: boolean;
  conflict: boolean;
  pinnedModelMatchesAll: boolean;
} {
  const pRes = reconcileProviders({
    pinned: pins?.provider ?? null,
    usageProviders: turnUsageProviders(turn.usageEvents),
    toolProviders: turn.toolAnalysis.providers,
    replyAuthors: turn.replyAuthors,
  });
  const mRes = reconcileModels({
    pinned: pins?.model ?? null,
    replyModels: turn.replyModels,
    usageModels: turnUsageModels(turn.usageEvents),
  });
  return {
    provider: pRes.provider,
    model: mRes.model,
    providerConflict: pRes.conflict,
    modelConflict: mRes.conflict,
    conflict: pRes.conflict || mRes.conflict,
    pinnedModelMatchesAll: mRes.pinnedMatchesAll && !pRes.conflict,
  };
}

function resolveDomainFromRole(
  chat: ChatMeta | undefined,
  domains: ReadonlyMap<string, TaskDomain>,
): TaskDomain | null {
  if (!chat?.teamRoleName) return null;
  return domains.get(chat.teamRoleName.toLowerCase()) ?? null;
}

function passOutcomeForRetries(retries: number | null): OutcomeState {
  if (retries === null) return 'verified_pass_retry_unknown';
  return retries === 0 ? 'verified_first_pass' : 'verified_after_retry';
}

function claimTurn(map: Map<number, Set<number>>, chatId: number, turnIndex: number): void {
  let set = map.get(chatId);
  if (!set) {
    set = new Set<number>();
    map.set(chatId, set);
  }
  set.add(turnIndex);
}

/**
 * Resolves immutable evidence for one Compare attempt strictly from the saved compare entry
 * and Turn 0 of its chat, independently comparing EVERY available source (entry, reply, usage, tools).
 * Contradictory sources report Unknown/conflict and are excluded from controlled verdicts.
 */
function resolveCompareEntry(
  entry: StoredCompareEntry,
  dispatchIds: readonly string[],
  timeline: ChatTimeline | undefined,
  broadcastAttempts: ReadonlyMap<string, number>,
): ResolvedCompareEntry | null {
  if (!isProvider(entry.provider)) return null;
  const savedProvider = entry.provider;
  const pinnedModel = cleanModel(entry.model);
  const effort = isEffort(entry.effort) ? entry.effort : null;
  const ultra = typeof entry.ultra === 'boolean' ? entry.ultra : null;
  const verifierId = typeof entry.verifierId === 'string' && entry.verifierId.trim() ? entry.verifierId.trim() : null;
  const skippedTests =
    typeof entry.skippedTests === 'number' && Number.isInteger(entry.skippedTests) && entry.skippedTests >= 0
      ? entry.skippedTests
      : null;

  const firstTurn = timeline?.turns[0];
  let provider: ProviderId | null;
  let observedModel: string | null;
  let attributionConflict: boolean;
  let pinnedModelMatchesAll: boolean;
  let scopedTools: ToolEventRow[];
  let usageEvents: UsageEventRow[];

  if (firstTurn) {
    const rec = reconcileTurnEvidence(firstTurn, { provider: savedProvider, model: pinnedModel });
    provider = rec.provider;
    observedModel = rec.model;
    attributionConflict = rec.conflict;
    pinnedModelMatchesAll = rec.pinnedModelMatchesAll;
    scopedTools = firstTurn.tools;
    usageEvents = firstTurn.usageEvents;
  } else {
    // Minimal DB without messages rows: compare saved entry against all chat usage_events and tool_events.
    const allTools = timeline?.allTools ?? [];
    const allUsage = timeline?.usageEvents ?? [];
    const toolProviders = analyzeTools(allTools).providers;
    const pRes = reconcileProviders({
      pinned: savedProvider,
      usageProviders: turnUsageProviders(allUsage),
      toolProviders,
    });
    const mRes = reconcileModels({
      pinned: pinnedModel,
      usageModels: turnUsageModels(allUsage),
    });
    provider = pRes.provider;
    observedModel = mRes.model;
    attributionConflict = pRes.conflict || mRes.conflict;
    pinnedModelMatchesAll = mRes.pinnedMatchesAll && !pRes.conflict;
    scopedTools = allTools;
    usageEvents = allUsage;
  }

  const pinnedArm =
    provider !== null &&
    pinnedModel !== null &&
    effort !== null &&
    !attributionConflict &&
    pinnedModelMatchesAll &&
    verifierId !== null &&
    skippedTests !== null;

  let attempt: number | null = null;
  for (const dId of dispatchIds) {
    const found = broadcastAttempts.get(`${dId}:${entry.chatId}`);
    if (found !== undefined) attempt = found;
  }
  const retries = attempt !== null ? Math.max(0, attempt - 1) : null;

  const interrupted =
    !entry.end ||
    (entry.end.failed !== null && (/nightport closed/i.test(entry.end.failed) || /stopped/i.test(entry.end.failed)));
  const providerFailed = Boolean(entry.end?.failed && !interrupted);
  const status: ControlledRunRecord['status'] = !entry.end
    ? 'interrupted'
    : interrupted
      ? 'interrupted'
      : providerFailed
        ? 'failed'
        : 'completed';

  const toolAnalysis = analyzeTools(scopedTools);
  const latencyConfounded = Boolean(firstTurn?.held) || toolAnalysis.humanWait;
  const latencyMs =
    status !== 'interrupted' && !latencyConfounded && entry.end && Number.isFinite(entry.end.ms) && entry.end.ms > 0
      ? entry.end.ms
      : null;

  return {
    chatId: entry.chatId,
    provider,
    observedModel,
    pinnedModel,
    effort,
    ultra,
    verifierId,
    skippedTests,
    pinnedArm,
    attributionConflict,
    claimsFirstTurn: Boolean(firstTurn),
    status,
    tests: status === 'completed' ? toolAnalysis.testRun : null,
    latencyMs,
    latencyConfounded,
    retries,
    usageEvents,
  };
}

function buildPinnedCompareProtocolResults(
  resolvedRuns: readonly { runIdx: number; base: string | null; entries: readonly ResolvedCompareEntry[] }[],
  minCases: number,
): { comparisons: ControlledComparisonResult[]; unpinnedExcluded: number } {
  interface PairEntry {
    base: string;
    verifierId: string;
    armA: { provider: ProviderId; model: string; effort: EffortLevel; ultra: boolean };
    armB: { provider: ProviderId; model: string; effort: EffortLevel; ultra: boolean };
    recA: ControlledRunRecord;
    recB: ControlledRunRecord;
  }
  const byPair = new Map<string, PairEntry[]>();
  let unpinnedExcluded = 0;

  const armKey = (a: { provider: ProviderId; model: string; effort: EffortLevel; ultra: boolean }) =>
    `${a.provider}|${a.model}|${a.effort}|${a.ultra ? '1' : '0'}`;

  for (const run of resolvedRuns) {
    if (run.entries.length < 2) continue;
    if (!run.base) {
      unpinnedExcluded += 1;
      continue;
    }
    let runHadUnpinned = false;
    for (let i = 0; i < run.entries.length; i++) {
      for (let j = i + 1; j < run.entries.length; j++) {
        const left = run.entries[i]!;
        const right = run.entries[j]!;
        if (
          !left.pinnedArm ||
          !right.pinnedArm ||
          !left.provider ||
          !right.provider ||
          !left.pinnedModel ||
          !left.effort ||
          !right.pinnedModel ||
          !right.effort ||
          !left.verifierId ||
          !right.verifierId ||
          left.verifierId !== right.verifierId ||
          left.skippedTests === null ||
          right.skippedTests === null
        ) {
          runHadUnpinned = true;
          continue;
        }
        const armL = {
          provider: left.provider,
          model: left.pinnedModel,
          effort: left.effort,
          ultra: Boolean(left.ultra),
        };
        const armR = {
          provider: right.provider,
          model: right.pinnedModel,
          effort: right.effort,
          ultra: Boolean(right.ultra),
        };
        const kL = armKey(armL);
        const kR = armKey(armR);
        if (kL === kR) continue;
        const [first, firstArm, second, secondArm] =
          kL < kR ? ([left, armL, right, armR] as const) : ([right, armR, left, armL] as const);
        const pairKey = `${armKey(firstArm)}__vs__${armKey(secondArm)}`;
        const taskId = `compare-${String(run.runIdx + 1).padStart(3, '0')}`;
        const list = byPair.get(pairKey) ?? [];
        list.push({
          base: run.base,
          verifierId: first.verifierId!,
          armA: firstArm,
          armB: secondArm,
          recA: {
            taskId,
            arm: 'baseline',
            runIndex: 0,
            baseCommit: run.base,
            provider: firstArm.provider,
            model: firstArm.model,
            effort: firstArm.effort,
            ultra: firstArm.ultra,
            status: first.status,
            verifiedPassed: first.tests ? first.tests.passed : null,
            skippedTests: first.skippedTests,
            changedSinceTests: first.tests?.changedSince ?? false,
            latencyMs: first.latencyMs,
            retries: first.retries,
            verifierId: first.verifierId,
          },
          recB: {
            taskId,
            arm: 'candidate',
            runIndex: 0,
            baseCommit: run.base,
            provider: secondArm.provider,
            model: secondArm.model,
            effort: secondArm.effort,
            ultra: secondArm.ultra,
            status: second.status,
            verifiedPassed: second.tests ? second.tests.passed : null,
            skippedTests: second.skippedTests,
            changedSinceTests: second.tests?.changedSince ?? false,
            latencyMs: second.latencyMs,
            retries: second.retries,
            verifierId: second.verifierId,
          },
        });
        byPair.set(pairKey, list);
      }
    }
    if (runHadUnpinned) unpinnedExcluded += 1;
  }

  const comparisons: ControlledComparisonResult[] = [];
  let suiteNum = 0;
  for (const [, entries] of [...byPair.entries()].sort(
    (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
  )) {
    suiteNum += 1;
    const first = entries[0]!;
    const tasks: ControlledTaskSpec[] = entries.map((e) => ({
      taskId: e.recA.taskId,
      baseCommit: e.base,
      verifierId: e.verifierId,
      mustPass: false,
    }));
    const records: ControlledRunRecord[] = entries.flatMap((e) => [e.recA, e.recB]);
    comparisons.push(
      evaluateControlledComparison(
        {
          protocolVersion: CONTROLLED_PROTOCOL_VERSION,
          suiteId: `local-compare-${suiteNum}`,
          taskCategory: 'compare',
          baseline: first.armA,
          candidate: first.armB,
          tasks,
          budget: {
            maxWallMsPerRun: MAX_PLAUSIBLE_WALL_MS,
            maxRetriesAllowed: 10,
            sameToolPolicy: true,
            sameKnowledgeBase: true,
          },
          thresholds: {
            minGain: 0.05,
            maxLoss: 0.02,
            minCases,
            rounds: 4000,
            seed: 1,
          },
        },
        records,
      ),
    );
  }
  return { comparisons, unpinnedExcluded };
}

/** Resolves single consistent immutable provider and model across a chat's timeline (or within a time window). */
function immutableChatSummary(
  timeline: ChatTimeline | undefined,
  window?: { startMs?: number | null; endMs?: number | null },
): { provider: ProviderId | null; model: string | null; conflict: boolean } {
  if (!timeline) return { provider: null, model: null, conflict: false };
  const inWindow = (ms: number | null): boolean => {
    if (!window) return true;
    if (ms === null) return false;
    if (window.startMs !== undefined && window.startMs !== null && ms < window.startMs) return false;
    if (window.endMs !== undefined && window.endMs !== null && ms > window.endMs) return false;
    return true;
  };

  const providers = new Set<ProviderId>();
  const models = new Set<string>();
  let providerConflict = false;
  let modelConflict = false;

  for (const t of timeline.turns) {
    const tMs = t.replyCreatedAtMs ?? t.userCreatedAtMs;
    if (!inWindow(tMs)) continue;
    const rec = reconcileTurnEvidence(t);
    if (rec.providerConflict) providerConflict = true;
    if (rec.modelConflict) modelConflict = true;
    if (rec.provider) providers.add(rec.provider);
    if (rec.model) models.add(rec.model);
  }
  for (const u of timeline.usageEvents) {
    if (!inWindow(u.createdAtMs)) continue;
    if (u.provider) providers.add(u.provider);
    if (u.model) models.add(u.model);
  }
  for (const tool of timeline.allTools) {
    if (!inWindow(tool.createdAtMs)) continue;
    if (tool.provider) providers.add(tool.provider);
  }

  if (providers.size > 1) providerConflict = true;
  if (models.size > 1) modelConflict = true;
  return {
    provider: !providerConflict && providers.size === 1 ? [...providers][0]! : null,
    model: !modelConflict && models.size === 1 ? [...models][0]! : null,
    conflict: providerConflict || modelConflict,
  };
}

/** Latest immutable provider and model recorded at or before a deliverable's submission timestamp. */
function immutableLatestAtOrBefore(
  timeline: ChatTimeline | undefined,
  cutoffMs: number | null,
): { provider: ProviderId | null; model: string | null; conflict: boolean } {
  if (!timeline) return { provider: null, model: null, conflict: false };
  const okTime = (ms: number | null) => cutoffMs === null || (ms !== null && ms <= cutoffMs);

  let latestTurn: ChatTurn | null = null;
  for (const t of timeline.turns) {
    const tMs = t.replyCreatedAtMs ?? t.userCreatedAtMs;
    if (okTime(tMs) && (t.replyAuthor || t.usageEvents.length > 0 || t.toolAnalysis.providers.size > 0)) {
      latestTurn = t;
    }
  }
  if (latestTurn) {
    const rec = reconcileTurnEvidence(latestTurn);
    return { provider: rec.provider, model: rec.model, conflict: rec.conflict };
  }

  let latestUsage: UsageEventRow | null = null;
  for (const u of timeline.usageEvents) {
    if (okTime(u.createdAtMs) && (u.provider || u.model)) latestUsage = u;
  }
  if (latestUsage) return { provider: latestUsage.provider, model: latestUsage.model, conflict: false };

  let latestTool: ToolEventRow | null = null;
  for (const tool of timeline.allTools) {
    if (okTime(tool.createdAtMs) && tool.provider) latestTool = tool;
  }
  return { provider: latestTool?.provider ?? null, model: null, conflict: false };
}

function aggregateObservations(
  observations: readonly RawObservation[],
  lowSampleThreshold: number,
  unpinnedCompareRunsExcluded: number,
): { cells: ModelPerformanceCell[]; unknowns: UnknownBreakdown } {
  const unknowns: UnknownBreakdown = {
    missingProvider: 0,
    missingModel: 0,
    missingEffort: 0,
    missingTaskCategory: 0,
    missingLatency: 0,
    coarseLatencyOnly: 0,
    confoundedLatencyExcluded: 0,
    missingRetryCount: 0,
    unverifiedOutcomes: 0,
    staleTestsAfterEdit: 0,
    incompleteRuns: 0,
    unpricedPlanTurns: 0,
    unpinnedCompareRunsExcluded,
    conflictingAttribution: 0,
  };

  const groups = new Map<string, RawObservation[]>();
  for (const obs of observations) {
    if (obs.provider === null) unknowns.missingProvider += 1;
    if (obs.model === null) unknowns.missingModel += 1;
    if (obs.effort === null) unknowns.missingEffort += 1;
    if (obs.task === 'unknown') unknowns.missingTaskCategory += 1;
    if (obs.latencyMs === null) {
      unknowns.missingLatency += 1;
      if (obs.latencyConfounded) unknowns.confoundedLatencyExcluded += 1;
    } else if (obs.latencyPrecision === 'coarse_wall_sec') {
      unknowns.coarseLatencyOnly += 1;
    }
    if (obs.retries === null) unknowns.missingRetryCount += 1;
    if (obs.outcome === 'unverified') unknowns.unverifiedOutcomes += 1;
    if (obs.staleTestsAfterEdit) unknowns.staleTestsAfterEdit += 1;
    if (obs.outcome === 'incomplete') unknowns.incompleteRuns += 1;
    if (obs.unpricedPlan) unknowns.unpricedPlanTurns += 1;
    if (obs.attributionConflict) unknowns.conflictingAttribution += 1;

    const key = [obs.provider ?? 'unknown', obs.model ?? 'unknown', obs.effort ?? 'unknown', obs.task].join('|');
    const list = groups.get(key) ?? [];
    list.push(obs);
    groups.set(key, list);
  }

  const cells: ModelPerformanceCell[] = [];
  for (const [key, list] of groups) {
    const sample = list[0]!;
    const latencies: number[] = [];
    let exactMsCount = 0;
    let coarseWallCount = 0;
    let unknownLatencyCount = 0;

    let measuredRetries = 0;
    let unknownRetries = 0;
    let zeroRetryCount = 0;
    let retriedCount = 0;
    let totalRetries = 0;

    let verifiedFirstPass = 0;
    let verifiedAfterRetry = 0;
    let verifiedPassRetryUnknown = 0;
    let verifiedFail = 0;
    let unverified = 0;
    let incomplete = 0;
    const verificationSources: Partial<Record<VerificationSource, number>> = {};

    const tokensList: number[] = [];
    let unknownTokens = 0;
    let exactCostCount = 0;
    let exactCostSum = 0;
    let unpricedPlanCount = 0;
    const recordSources: Partial<Record<RecordSource, number>> = {};

    let ultraTrue = 0;
    let ultraFalse = 0;

    for (const o of list) {
      if (o.ultra === true) ultraTrue += 1;
      else if (o.ultra === false) ultraFalse += 1;

      if (o.latencyMs !== null && Number.isFinite(o.latencyMs) && o.latencyMs > 0) {
        latencies.push(o.latencyMs);
        if (o.latencyPrecision === 'exact_ms') exactMsCount += 1;
        else if (o.latencyPrecision === 'coarse_wall_sec') coarseWallCount += 1;
      } else {
        unknownLatencyCount += 1;
      }

      if (o.retries !== null && Number.isInteger(o.retries) && o.retries >= 0) {
        measuredRetries += 1;
        totalRetries += o.retries;
        if (o.retries === 0) zeroRetryCount += 1;
        else retriedCount += 1;
      } else {
        unknownRetries += 1;
      }

      switch (o.outcome) {
        case 'verified_first_pass':
          verifiedFirstPass += 1;
          break;
        case 'verified_after_retry':
          verifiedAfterRetry += 1;
          break;
        case 'verified_pass_retry_unknown':
          verifiedPassRetryUnknown += 1;
          break;
        case 'verified_fail':
          verifiedFail += 1;
          break;
        case 'unverified':
          unverified += 1;
          break;
        case 'incomplete':
          incomplete += 1;
          break;
      }
      verificationSources[o.verificationSource] = (verificationSources[o.verificationSource] ?? 0) + 1;
      recordSources[o.source] = (recordSources[o.source] ?? 0) + 1;

      if (o.tokens !== null && Number.isFinite(o.tokens) && o.tokens >= 0) tokensList.push(o.tokens);
      else unknownTokens += 1;

      if (o.exactCostUsd !== null && Number.isFinite(o.exactCostUsd) && o.exactCostUsd >= 0) {
        exactCostCount += 1;
        exactCostSum += o.exactCostUsd;
      }
      if (o.unpricedPlan) unpricedPlanCount += 1;
    }

    const verifiedPasses = verifiedFirstPass + verifiedAfterRetry + verifiedPassRetryUnknown;
    const verifiedTotal = verifiedPasses + verifiedFail;
    const knownRetryVerifiedTotal = list.filter(
      (o) =>
        o.retries !== null &&
        (o.outcome === 'verified_first_pass' || o.outcome === 'verified_after_retry' || o.outcome === 'verified_fail'),
    ).length;

    const ultra: ModelPerformanceCell['ultra'] =
      ultraTrue > 0 && ultraFalse > 0 ? 'mixed' : ultraTrue > 0 ? true : ultraFalse > 0 ? false : null;

    cells.push({
      key,
      provider: sample.provider,
      model: sample.model,
      effort: sample.effort,
      ultra,
      task: sample.task,
      sampleCount: list.length,
      lowSample: list.length < lowSampleThreshold,
      latency: {
        measuredCount: latencies.length,
        exactMsCount,
        coarseWallCount,
        unknownCount: unknownLatencyCount,
        medianMs: median(latencies),
        p95Ms: percentile(latencies, 0.95),
        minMs: latencies.length ? Math.min(...latencies) : null,
        maxMs: latencies.length ? Math.max(...latencies) : null,
      },
      retries: {
        measuredCount: measuredRetries,
        unknownCount: unknownRetries,
        zeroRetryCount,
        retriedCount,
        totalRetries: measuredRetries > 0 ? totalRetries : null,
        meanRetries: measuredRetries > 0 ? totalRetries / measuredRetries : null,
        retryRate: measuredRetries > 0 ? retriedCount / measuredRetries : null,
      },
      outcomes: {
        verifiedFirstPass,
        verifiedAfterRetry,
        verifiedPassRetryUnknown,
        verifiedFail,
        unverified,
        incomplete,
        verifiedTotal,
        verifiedPassRateAll: list.length > 0 ? verifiedPasses / list.length : null,
        verifiedPassRateAmongVerified: verifiedTotal > 0 ? verifiedPasses / verifiedTotal : null,
        firstPassRate: knownRetryVerifiedTotal > 0 ? verifiedFirstPass / knownRetryVerifiedTotal : null,
        verifiedPassWilson95: verifiedTotal > 0 ? wilson95(verifiedPasses, verifiedTotal) : null,
        sources: verificationSources,
      },
      tokens: {
        measuredCount: tokensList.length,
        unknownCount: unknownTokens,
        medianTokens: median(tokensList),
        exactCostCount,
        totalExactCostUsd: exactCostCount > 0 ? exactCostSum : null,
        unpricedPlanCount,
      },
      recordSources,
    });
  }

  cells.sort((a, b) => b.sampleCount - a.sampleCount || a.key.localeCompare(b.key));
  return { cells, unknowns };
}

/**
 * Reads an existing Nightport SQLite database without mutating it and produces an aggregated
 * ModelPerformanceReport with explicit unknowns, immutable attribution and zero prompt leakage.
 */
export function measureLocalDatabase(db: DatabaseSync, options: MeasureOptions = {}): ModelPerformanceReport {
  const now = options.now ?? new Date();
  const lowSampleThreshold = Math.max(1, Math.floor(options.lowSampleThreshold ?? DEFAULT_LOW_SAMPLE_THRESHOLD));
  const tables = tableSet(db);
  const chats = loadChats(db, tables);
  const timelines = buildChatTimelines(db, tables);
  const gameRunsByChat = loadGameRunsByChat(db, tables);
  const domains = loadOrchestratorDomains(db, tables);

  const observations: RawObservation[] = [];
  const claimedWholeChats = new Set<number>();
  const claimedTurnIndices = new Map<number, Set<number>>();
  const compareChatIds = new Set<number>();
  const compareDispatchIds = new Set<string>();
  const broadcastAttempts = new Map<string, number>();

  // Pre-load broadcast snapshots so compare:runs can read exact attempt counts when present.
  const rawBroadcasts = readSettingJson<unknown>(db, tables, 'broadcast:dispatches');
  const broadcastSnapshots: StoredBroadcastSnapshot[] = Array.isArray(rawBroadcasts)
    ? (rawBroadcasts as StoredBroadcastSnapshot[]).filter(
        (s) => s && typeof s.dispatchId === 'string' && Array.isArray(s.rows),
      )
    : [];
  for (const snap of broadcastSnapshots) {
    for (const row of snap.rows) {
      if (typeof row.chatId === 'number' && typeof row.attempt === 'number' && row.attempt >= 1) {
        broadcastAttempts.set(`${snap.dispatchId}:${row.chatId}`, row.attempt);
      }
    }
  }

  // 1. Compare runs (settings['compare:runs']): immutable entry + Turn 0 evidence only.
  const rawCompares = readSettingJson<unknown>(db, tables, 'compare:runs');
  const compareRuns: StoredCompareRun[] = Array.isArray(rawCompares)
    ? (rawCompares as StoredCompareRun[]).filter((r) => r && typeof r.id === 'string' && Array.isArray(r.entries))
    : [];
  let compareCount = 0;
  const resolvedCompareRuns: { runIdx: number; base: string | null; entries: ResolvedCompareEntry[] }[] = [];

  compareRuns.forEach((run, runIdx) => {
    compareDispatchIds.add(run.id);
    if (Array.isArray(run.more)) for (const id of run.more) compareDispatchIds.add(id);
    const dispatchIds = [run.id, ...(Array.isArray(run.more) ? run.more : [])];
    const resolvedEntries: ResolvedCompareEntry[] = [];

    for (const entry of run.entries) {
      if (typeof entry.chatId !== 'number') continue;
      const timeline = timelines.get(entry.chatId);
      const resolved = resolveCompareEntry(entry, dispatchIds, timeline, broadcastAttempts);
      if (!resolved) continue;
      resolvedEntries.push(resolved);
      compareChatIds.add(entry.chatId);
      // Claim ONLY Turn 0 when it belongs to this trial so later unrelated turns still group under chat_turn.
      if (resolved.claimsFirstTurn) claimTurn(claimedTurnIndices, entry.chatId, 0);

      let outcome: OutcomeState;
      let verificationSource: VerificationSource;
      let staleTestsAfterEdit = false;

      if (resolved.status === 'interrupted') {
        outcome = 'incomplete';
        verificationSource = 'none';
      } else if (resolved.status === 'failed') {
        outcome = 'verified_fail';
        verificationSource = 'provider_error';
      } else if (resolved.tests && !resolved.tests.changedSince && resolved.tests.passed) {
        outcome = passOutcomeForRetries(resolved.retries);
        verificationSource = 'automated_tests';
      } else if (resolved.tests && !resolved.tests.passed) {
        outcome = 'verified_fail';
        verificationSource = 'automated_tests';
      } else if (resolved.tests && resolved.tests.changedSince) {
        outcome = 'unverified';
        verificationSource = 'none';
        staleTestsAfterEdit = true;
      } else if (run.kept === entry.chatId) {
        outcome = passOutcomeForRetries(resolved.retries);
        verificationSource = 'compare_kept';
      } else {
        outcome = 'unverified';
        verificationSource = 'none';
      }

      const usageSummary = summarizeUsage(resolved.usageEvents);
      observations.push({
        source: 'compare_run',
        provider: resolved.provider,
        model: resolved.observedModel,
        effort: resolved.effort,
        ultra: resolved.ultra,
        task: 'compare',
        latencyMs: resolved.latencyMs,
        latencyPrecision: resolved.latencyMs !== null ? 'exact_ms' : 'unknown',
        latencyConfounded: resolved.latencyConfounded,
        retries: resolved.retries,
        outcome,
        verificationSource,
        staleTestsAfterEdit,
        attributionConflict: resolved.attributionConflict,
        tokens: usageSummary.tokens,
        exactCostUsd: usageSummary.exactCostUsd,
        unpricedPlan: usageSummary.unpricedPlan,
      });
      compareCount += 1;
    }

    resolvedCompareRuns.push({
      runIdx,
      base: typeof run.base === 'string' && run.base.trim() ? run.base.trim() : null,
      entries: resolvedEntries,
    });
  });

  // 2. Team tasks (team_tasks joined with optional game_proofs)
  let teamTaskCount = 0;
  const hasTeamTasks = tables.has('team_tasks');
  const proofByTask = new Map<
    string,
    { rounds: number; verdict: 'holds' | 'fails' | 'open' | 'yours' | null; createdAt: number; endedAt: number | null }
  >();
  if (tables.has('game_proofs')) {
    const proofRows = db
      .prepare(
        'SELECT team_id, task, rounds, sealed, created_at, ended_at FROM game_proofs WHERE team_id IS NOT NULL AND task IS NOT NULL',
      )
      .all() as {
      team_id: number;
      task: number;
      rounds: number;
      sealed: string | null;
      created_at: number;
      ended_at: number | null;
    }[];
    for (const p of proofRows) {
      let verdict: 'holds' | 'fails' | 'open' | 'yours' | null = null;
      if (p.sealed) {
        try {
          const pts = JSON.parse(p.sealed) as ProofPoint[];
          if (Array.isArray(pts) && pts.length > 0) verdict = proofVerdict(pts);
        } catch {
          verdict = null;
        }
      }
      proofByTask.set(`${p.team_id}:${p.task}`, {
        rounds: Math.max(0, p.rounds),
        verdict,
        createdAt: p.created_at,
        endedAt: p.ended_at,
      });
    }
  }
  if (hasTeamTasks) {
    // Select only structural metadata (never title, brief, work, or note text).
    const teamCols = columnSet(db, 'team_tasks');
    const updatedCol = teamCols.has('updated_at') ? 'updated_at' : 'NULL AS updated_at';
    const rows = db
      .prepare(`SELECT team_id, n, chat_id, state, ${updatedCol} FROM team_tasks WHERE chat_id IS NOT NULL`)
      .all() as {
      team_id: number;
      n: number;
      chat_id: number;
      state: string;
      updated_at: string | null;
    }[];
    const tasksPerChat = new Map<number, number>();
    for (const r of rows) tasksPerChat.set(r.chat_id, (tasksPerChat.get(r.chat_id) ?? 0) + 1);
    for (const r of rows) {
      const chat = chats.get(r.chat_id);
      if (!chat) continue;
      const timeline = timelines.get(r.chat_id);
      const proof = proofByTask.get(`${r.team_id}:${r.n}`);
      const taskUpdatedAtMs = parseSqlUtcMs(r.updated_at);
      const retries = proof ? proof.rounds : null;
      const taskCat: TaskCategory = resolveDomainFromRole(chat, domains) ?? 'team_build';
      const singleTaskChat = (tasksPerChat.get(r.chat_id) ?? 0) === 1;

      // Scope attribution strictly to the task's own window so later unrelated turns cannot rewrite it.
      let idSummary: { provider: ProviderId | null; model: string | null; conflict: boolean };
      let boundTurn: ChatTurn | undefined;
      let boundNextTurn: ChatTurn | undefined;

      if (proof) {
        const proofWindow = {
          startMs: proof.createdAt - 1000,
          endMs: proof.endedAt !== null ? proof.endedAt + 1000 : null,
        };
        const windowed = immutableChatSummary(timeline, proofWindow);
        // Only fall back to full-chat summary when no turns exist outside the proof window (e.g. legacy synthetic rows).
        const hasTurnsOutside = Boolean(
          timeline &&
          proof.endedAt !== null &&
          timeline.turns.some((t) => {
            const ms = t.userCreatedAtMs ?? t.replyCreatedAtMs;
            return ms !== null && ms > proof.endedAt! + 1000;
          }),
        );
        idSummary =
          windowed.provider || windowed.model || windowed.conflict || hasTurnsOutside
            ? windowed
            : immutableChatSummary(timeline);
        if (timeline && proof.endedAt !== null) {
          for (const t of timeline.turns) {
            const ms = t.userCreatedAtMs ?? t.replyCreatedAtMs;
            if (ms === null || ms <= proof.endedAt + 1000) claimTurn(claimedTurnIndices, r.chat_id, t.turnIndex);
          }
        } else {
          claimedWholeChats.add(r.chat_id);
        }
      } else if (singleTaskChat && timeline && timeline.turns.length > 0 && taskUpdatedAtMs !== null) {
        const turnsBefore = timeline.turns.filter((t) => {
          const ms = t.userCreatedAtMs ?? t.replyCreatedAtMs;
          return ms !== null && ms <= taskUpdatedAtMs + 1000;
        });
        if (turnsBefore.length === 1) {
          boundTurn = turnsBefore[0]!;
          boundNextTurn = timeline.turns[boundTurn.turnIndex + 1];
          const rec = reconcileTurnEvidence(boundTurn);
          idSummary = { provider: rec.provider, model: rec.model, conflict: rec.conflict };
          // Claim ONLY the bound task turn so later unrelated Turn 2+ flows into chat_turn without rewriting this task.
          claimTurn(claimedTurnIndices, r.chat_id, boundTurn.turnIndex);
        } else {
          // Ambiguous multi-turn history before updated_at: do not guess which turn belonged to the task.
          idSummary = immutableChatSummary(timeline, { endMs: taskUpdatedAtMs + 1000 });
          claimedWholeChats.add(r.chat_id);
        }
      } else {
        idSummary =
          taskUpdatedAtMs !== null
            ? immutableChatSummary(timeline, { endMs: taskUpdatedAtMs + 1000 })
            : immutableChatSummary(timeline);
        claimedWholeChats.add(r.chat_id);
      }

      let outcome: OutcomeState;
      let verificationSource: VerificationSource;
      let staleTestsAfterEdit = false;

      if (r.state === 'waiting' || r.state === 'doing' || r.state === 'check' || r.state === 'dropped') {
        outcome = 'incomplete';
        verificationSource = 'none';
      } else if (r.state === 'stuck') {
        outcome = 'verified_fail';
        verificationSource = 'provider_error';
      } else if (proof?.verdict === 'holds') {
        outcome = passOutcomeForRetries(retries);
        verificationSource = 'game_proof';
      } else if (proof?.verdict === 'fails') {
        outcome = 'verified_fail';
        verificationSource = 'game_proof';
      } else if (boundTurn) {
        // Bind checks strictly to the task's own turn (never unbounded timeline.allTools or past/future game_runs).
        const turnProvider = idSummary.provider;
        const scopedTools = turnProvider
          ? boundTurn.tools.filter((t) => t.provider === null || t.provider === turnProvider)
          : boundTurn.tools;
        const tests = analyzeTools(scopedTools).testRun;
        const gameCheck = gameRunForTurn(gameRunsByChat.get(r.chat_id), boundTurn, boundNextTurn)?.passed;
        if (tests && !tests.changedSince && tests.passed) {
          outcome = passOutcomeForRetries(retries);
          verificationSource = 'automated_tests';
        } else if (tests && !tests.passed) {
          outcome = 'verified_fail';
          verificationSource = 'automated_tests';
        } else if (tests && tests.changedSince) {
          outcome = 'unverified';
          verificationSource = 'none';
          staleTestsAfterEdit = true;
        } else if (gameCheck === true) {
          outcome = passOutcomeForRetries(retries);
          verificationSource = 'game_checks';
        } else if (gameCheck === false) {
          outcome = 'verified_fail';
          verificationSource = 'game_checks';
        } else {
          outcome = 'unverified';
          verificationSource = 'none';
        }
      } else {
        // No per-task proof and no unambiguous single bound turn: leave explicitly unverified.
        outcome = 'unverified';
        verificationSource = 'none';
      }

      observations.push({
        source: 'team_task',
        provider: idSummary.provider,
        model: idSummary.model,
        effort: null,
        ultra: null,
        task: taskCat,
        latencyMs: null,
        latencyPrecision: 'unknown',
        latencyConfounded: false,
        retries,
        outcome,
        verificationSource,
        staleTestsAfterEdit,
        attributionConflict: idSummary.conflict,
        tokens: null,
        exactCostUsd: null,
        unpricedPlan: false,
      });
      teamTaskCount += 1;
    }
  }

  // 3. Deliverables (review feed)
  let deliverableCount = 0;
  const hasDeliverables = tables.has('deliverables');
  if (hasDeliverables) {
    // Never select title, summary, files_json, or reviewer_note.
    const rows = db.prepare('SELECT id, chat_id, kind, status, checks_json, created_at FROM deliverables').all() as {
      id: number;
      chat_id: number;
      kind: string;
      status: string;
      checks_json: string | null;
      created_at: string;
    }[];
    for (const r of rows) {
      const chat = chats.get(r.chat_id);
      if (!chat) continue;
      claimedWholeChats.add(r.chat_id);
      const timeline = timelines.get(r.chat_id);
      const cutoffMs = parseSqlUtcMs(r.created_at);
      // Attribute strictly from immutable evidence at or before the deliverable was created.
      const beforeSubmit = immutableLatestAtOrBefore(timeline, cutoffMs);
      const taskCat: TaskCategory =
        r.kind === 'build'
          ? 'deliverable_build'
          : r.kind === 'design_doc'
            ? 'deliverable_design'
            : r.kind === 'asset'
              ? 'deliverable_asset'
              : 'unknown';

      let hasFailedCheck = false;
      if (r.checks_json) {
        try {
          const parsed = JSON.parse(r.checks_json) as { checks?: { passed?: boolean }[] };
          if (Array.isArray(parsed.checks) && parsed.checks.some((c) => c.passed === false)) {
            hasFailedCheck = true;
          }
        } catch {
          // Ignore malformed checks_json
        }
      }

      let outcome: OutcomeState;
      let verificationSource: VerificationSource;
      if (r.status === 'pending') {
        outcome = 'incomplete';
        verificationSource = 'none';
      } else if (r.status === 'changes_asked') {
        outcome = 'verified_fail';
        verificationSource = 'deliverable_review';
      } else if (r.status === 'approved') {
        outcome = hasFailedCheck ? 'verified_fail' : 'verified_pass_retry_unknown';
        verificationSource = 'deliverable_review';
      } else {
        outcome = 'unverified';
        verificationSource = 'none';
      }

      observations.push({
        source: 'deliverable',
        provider: beforeSubmit.provider,
        model: beforeSubmit.model,
        effort: null,
        ultra: null,
        task: taskCat,
        latencyMs: null,
        latencyPrecision: 'unknown',
        latencyConfounded: false,
        retries: null,
        outcome,
        verificationSource,
        staleTestsAfterEdit: false,
        attributionConflict: beforeSubmit.conflict,
        tokens: null,
        exactCostUsd: null,
        unpricedPlan: false,
      });
      deliverableCount += 1;
    }
  }

  // 4. Broadcast dispatches not owned by compare:runs
  let broadcastCount = 0;
  for (const snap of broadcastSnapshots) {
    if (compareDispatchIds.has(snap.dispatchId)) continue;
    for (const row of snap.rows) {
      if (typeof row.chatId !== 'number' || !isProvider(row.provider)) continue;
      const timeline = timelines.get(row.chatId);

      // Match the specific turn dispatched by this broadcast, if message records exist.
      let matchedTurn: ChatTurn | undefined;
      if (timeline && timeline.turns.length > 0) {
        if (typeof snap.createdAt === 'number' && Number.isFinite(snap.createdAt)) {
          let bestDiff = Infinity;
          for (const t of timeline.turns) {
            if (t.userCreatedAtMs === null) continue;
            const diff = Math.abs(t.userCreatedAtMs - snap.createdAt);
            if (diff <= BROADCAST_MATCH_WINDOW_MS && diff < bestDiff) {
              bestDiff = diff;
              matchedTurn = t;
            }
          }
        }
        if (!matchedTurn && timeline.turns.length === 1) matchedTurn = timeline.turns[0];
        if (matchedTurn) claimTurn(claimedTurnIndices, row.chatId, matchedTurn.turnIndex);
      }

      // Reconcile immutable dispatch row against matched turn evidence without hiding conflicts.
      const savedProvider = row.provider;
      const pinnedModel = cleanModel(row.model);
      let provider: ProviderId | null;
      let model: string | null;
      let attributionConflict: boolean;
      let scopedTools: ToolEventRow[];
      let usageEvents: UsageEventRow[];

      if (matchedTurn) {
        const rec = reconcileTurnEvidence(matchedTurn, { provider: savedProvider, model: pinnedModel });
        provider = rec.provider;
        model = rec.model;
        attributionConflict = rec.conflict;
        scopedTools = matchedTurn.tools;
        usageEvents = matchedTurn.usageEvents;
      } else {
        const allTools = timeline?.allTools ?? [];
        const allUsage = timeline?.usageEvents ?? [];
        const pRes = reconcileProviders({
          pinned: savedProvider,
          usageProviders: turnUsageProviders(allUsage),
          toolProviders: analyzeTools(allTools).providers,
        });
        const mRes = reconcileModels({
          pinned: pinnedModel,
          usageModels: turnUsageModels(allUsage),
        });
        provider = pRes.provider;
        model = mRes.model;
        attributionConflict = pRes.conflict || mRes.conflict;
        scopedTools = allTools;
        usageEvents = allUsage;
      }

      const effort = isEffort(row.effort) ? row.effort : null;
      const ultra = typeof row.ultra === 'boolean' ? row.ultra : null;

      const retries = typeof row.attempt === 'number' && row.attempt >= 1 ? Math.floor(row.attempt) - 1 : null;
      const toolAnalysis = analyzeTools(scopedTools);
      const latencyConfounded = Boolean(matchedTurn?.held) || toolAnalysis.humanWait;

      const singleAttemptWall =
        retries === 0 &&
        !latencyConfounded &&
        (row.phase === 'done' || row.phase === 'failed') &&
        typeof row.updatedAt === 'number' &&
        typeof snap.createdAt === 'number' &&
        row.updatedAt > snap.createdAt &&
        row.updatedAt - snap.createdAt <= MAX_PLAUSIBLE_WALL_MS
          ? row.updatedAt - snap.createdAt
          : null;

      let outcome: OutcomeState;
      let verificationSource: VerificationSource;
      let staleTestsAfterEdit = false;

      if (row.phase === 'queued' || row.phase === 'streaming' || row.phase === 'cancelled') {
        outcome = 'incomplete';
        verificationSource = 'none';
      } else if (row.phase === 'failed') {
        outcome = 'verified_fail';
        verificationSource = 'provider_error';
      } else if (row.phase === 'done') {
        const tests = toolAnalysis.testRun;
        if (tests && !tests.changedSince && tests.passed) {
          outcome = passOutcomeForRetries(retries);
          verificationSource = 'automated_tests';
        } else if (tests && !tests.passed) {
          outcome = 'verified_fail';
          verificationSource = 'automated_tests';
        } else if (tests && tests.changedSince) {
          outcome = 'unverified';
          verificationSource = 'none';
          staleTestsAfterEdit = true;
        } else {
          outcome = 'unverified';
          verificationSource = 'none';
        }
      } else {
        outcome = 'unverified';
        verificationSource = 'none';
      }

      const usageSummary = summarizeUsage(usageEvents);
      observations.push({
        source: 'broadcast',
        provider,
        model,
        effort,
        ultra,
        task: 'broadcast',
        latencyMs: singleAttemptWall,
        latencyPrecision: singleAttemptWall !== null ? 'exact_ms' : 'unknown',
        latencyConfounded,
        retries,
        outcome,
        verificationSource,
        staleTestsAfterEdit,
        attributionConflict,
        tokens: usageSummary.tokens,
        exactCostUsd: usageSummary.exactCostUsd,
        unpricedPlan: usageSummary.unpricedPlan,
      });
      broadcastCount += 1;
    }
  }

  // 5. Ordinary non-temp chat turns (including later unrelated follow-up turns in compare/broadcast chats!)
  let chatTurnCount = 0;
  const hasMessages = tables.has('messages');
  if (hasMessages) {
    for (const chat of chats.values()) {
      if (chat.temp || claimedWholeChats.has(chat.id)) continue;
      const timeline = timelines.get(chat.id);
      if (!timeline || timeline.turns.length === 0) continue;
      const claimed = claimedTurnIndices.get(chat.id);

      const isCompareChat = compareChatIds.has(chat.id);
      const taskCat: TaskCategory = isCompareChat
        ? 'unknown'
        : (resolveDomainFromRole(chat, domains) ??
          (chat.role === 'review' ? 'code_review' : chat.role === 'build' ? 'code_build' : 'unknown'));

      for (const turn of timeline.turns) {
        if (claimed?.has(turn.turnIndex)) continue;

        // Attribute strictly by reconciling all independent per-turn sources (never mutable chats.*).
        const turnRec = reconcileTurnEvidence(turn);
        const provider = turnRec.provider;
        const model = turnRec.model;

        let latencyMs: number | null = null;
        let latencyPrecision: LatencyPrecision = 'unknown';
        let latencyConfounded = false;

        if (turn.held || turn.toolAnalysis.humanWait) {
          latencyConfounded = true;
        } else if (turn.replyAuthor && turn.userCreatedAtMs !== null && turn.replyCreatedAtMs !== null) {
          const delta = turn.replyCreatedAtMs - turn.userCreatedAtMs;
          if (delta > 0 && delta <= MAX_PLAUSIBLE_WALL_MS) {
            latencyMs = delta;
            latencyPrecision = 'coarse_wall_sec';
          }
        }

        let outcome: OutcomeState;
        let verificationSource: VerificationSource;
        let staleTestsAfterEdit = false;

        const turnGameRun = gameRunForTurn(gameRunsByChat.get(chat.id), turn, timeline.turns[turn.turnIndex + 1]);

        if (!turn.replyAuthor && turn.hasError) {
          outcome = 'verified_fail';
          verificationSource = 'provider_error';
        } else if (!turn.replyAuthor) {
          outcome = 'incomplete';
          verificationSource = 'none';
        } else if (
          turn.toolAnalysis.testRun &&
          !turn.toolAnalysis.testRun.changedSince &&
          turn.toolAnalysis.testRun.passed
        ) {
          outcome = 'verified_pass_retry_unknown';
          verificationSource = 'automated_tests';
        } else if (turn.toolAnalysis.testRun && !turn.toolAnalysis.testRun.passed) {
          outcome = 'verified_fail';
          verificationSource = 'automated_tests';
        } else if (turn.toolAnalysis.testRun && turn.toolAnalysis.testRun.changedSince) {
          outcome = 'unverified';
          verificationSource = 'none';
          staleTestsAfterEdit = true;
        } else if (turnGameRun) {
          if (turnGameRun.passed === true) {
            outcome = 'verified_pass_retry_unknown';
            verificationSource = 'game_checks';
          } else if (turnGameRun.passed === false) {
            outcome = 'verified_fail';
            verificationSource = 'game_checks';
          } else {
            outcome = 'unverified';
            verificationSource = 'none';
          }
        } else {
          outcome = 'unverified';
          verificationSource = 'none';
        }

        const usageSummary = summarizeUsage(turn.usageEvents);
        observations.push({
          source: 'chat_turn',
          provider,
          model,
          // Effort and ultra are mutable settings on chats and not stored per turn in SQLite.
          effort: null,
          ultra: null,
          task: taskCat,
          latencyMs,
          latencyPrecision,
          latencyConfounded,
          retries: null,
          outcome,
          verificationSource,
          staleTestsAfterEdit,
          attributionConflict: turnRec.conflict,
          tokens: usageSummary.tokens,
          exactCostUsd: usageSummary.exactCostUsd,
          unpricedPlan: usageSummary.unpricedPlan,
        });
        chatTurnCount += 1;
      }
    }
  }

  const extracted =
    options.evaluatePairedCompareRuns === false
      ? { comparisons: [], unpinnedExcluded: 0 }
      : buildPinnedCompareProtocolResults(resolvedCompareRuns, options.compareProtocolMinCases ?? 20);

  const { cells, unknowns } = aggregateObservations(observations, lowSampleThreshold, extracted.unpinnedExcluded);

  const sourcesScanned: SourceScanStatus[] = [
    {
      source: 'compare_run',
      recordsFound: compareCount,
      available: tables.has('settings'),
      note: 'Side-by-side worktree attempts attributed strictly from saved compare entries and Turn-1 matching evidence.',
    },
    {
      source: 'team_task',
      recordsFound: teamTaskCount,
      available: hasTeamTasks,
      note: 'Team work-list tasks paired with game_proofs rounds and consistent immutable turn evidence.',
    },
    {
      source: 'deliverable',
      recordsFound: deliverableCount,
      available: hasDeliverables,
      note: 'Review-feed deliverables attributed from immutable evidence recorded at or before submission.',
    },
    {
      source: 'broadcast',
      recordsFound: broadcastCount,
      available: tables.has('settings'),
      note: 'Standalone broadcast dispatches using immutable row providers and attempt counts (excluding compare runs).',
    },
    {
      source: 'chat_turn',
      recordsFound: chatTurnCount,
      available: hasMessages,
      note: 'Non-temp turns (including follow-up turns after compare or broadcast); attributed strictly per turn, never from mutable chat settings.',
    },
  ];

  const caveats: string[] = [
    'Local history is observational: harder tasks may be routed to different models or efforts, so row averages are not head-to-head proof.',
    'Mutable chat settings (chats.provider, chats.model, chats.effort, chats.ultra) are never used to rewrite historical trials or turns; unpinned fields stay Unknown.',
    'Saved compare runs without immutable pinned model and effort are excluded from controlled verdicts.',
    'Ordinary chat retries rewind messages in SQLite without persisting a retry counter, so their retry counts stay marked Unknown rather than 0.',
    'Chat turn timestamps use 1-second SQLite UTC resolution and exclude turns with paused messages or human permission waits.',
    'Tests followed by later file edits are marked Unverified (stale), never counted as verified passes.',
    'No prompt text, chat titles, task briefs, tool commands or file paths are read into this report.',
  ];

  return {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    measurementMode: 'observational_local',
    totalObservations: observations.length,
    totalChatsScanned: chats.size,
    lowSampleThreshold,
    cells,
    unknowns,
    sourcesScanned,
    controlledComparisons: [...(options.controlledComparisons ?? []), ...extracted.comparisons],
    protocolRequirements: [...PROTOCOL_REQUIREMENTS],
    caveats,
  };
}

/** Opens a local SQLite database strictly read-only, runs measureLocalDatabase, and closes it. */
export function measureLocalDatabaseFile(dbPath: string, options: MeasureOptions = {}): ModelPerformanceReport {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return measureLocalDatabase(db, options);
  } finally {
    db.close();
  }
}

export { TASK_CATEGORIES };
