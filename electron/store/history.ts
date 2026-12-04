import type { DatabaseSync } from 'node:sqlite';
import type {
  AttachmentInfo,
  Author,
  ChatUsage,
  HistoryItem,
  MessageMeta,
  MessageRoute,
  ProviderId,
  RouteRule,
  Tier,
  ToolDecision,
} from '../shared/types';
import { Attachments } from './attachments';
import { redactText, redactValue } from './redact';

/** Tool output kept per call. Long outputs keep their start and end. */
export const MAX_TOOL_RESULT = 20_000;

export function truncateMiddle(text: string, max = MAX_TOOL_RESULT): string {
  if (text.length <= max) return text;
  const half = Math.floor(max / 2);
  return `${text.slice(0, half)}\n\n[... ${text.length - max} characters cut ...]\n\n${text.slice(-half)}`;
}

interface MessageRow {
  id: number;
  ord: number | null;
  author: Author;
  model: string | null;
  kind: 'text' | 'review' | 'note' | 'error';
  text: string;
  provider_message_id: string | null;
  held_at: string | null;
  meta: string | null;
  created_at: string;
}

interface ToolRow {
  id: number;
  ord: number | null;
  provider: ProviderId;
  tool_use_id: string | null;
  tool: string;
  input: string;
  decision: ToolDecision;
  result: string | null;
  ok: number | null;
  created_at: string;
}

const toMessage = (r: MessageRow): HistoryItem => ({
  type: 'message',
  id: r.id,
  ord: r.ord ?? r.id,
  author: r.author,
  model: r.model,
  kind: r.kind,
  text: r.text,
  providerMessageId: r.provider_message_id,
  createdAt: r.created_at,
  ...(r.held_at ? { held: true } : {}),
  ...(r.meta ? { meta: parseMeta(r.meta) } : {}),
});

/** A message's meta, as Nightport wrote it: only the fields it knows. */
function parseMeta(s: string): MessageMeta | undefined {
  try {
    const v = JSON.parse(s) as { handoff?: unknown };
    return typeof v.handoff === 'number' ? { handoff: v.handoff } : undefined;
  } catch {
    return undefined;
  }
}

const parseJson = (s: string): unknown => {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
};

const toTool = (r: ToolRow): HistoryItem => ({
  type: 'tool',
  id: r.id,
  ord: r.ord ?? r.id,
  provider: r.provider,
  toolUseId: r.tool_use_id,
  tool: r.tool,
  input: parseJson(r.input),
  decision: r.decision,
  result: r.result,
  ok: r.ok === null ? null : r.ok === 1,
  createdAt: r.created_at,
});

const MESSAGE_COLUMNS = 'id, ord, author, model, kind, text, provider_message_id, held_at, meta, created_at';
const TOOL_COLUMNS = 'id, ord, provider, tool_use_id, tool, input, decision, result, ok, created_at';

/** Chat history: messages, tool calls and usage. Everything is redacted on the way in. */
export class History {
  private readonly attachments: Attachments;

  constructor(private readonly db: DatabaseSync) {
    this.attachments = new Attachments(db);
  }

  /** Puts each message's attachments on it, and how the router placed it. */
  private withAttachments(chatId: number, items: HistoryItem[]): HistoryItem[] {
    const byMessage = new Map<number, AttachmentInfo[]>();
    for (const a of this.attachments.sentInChat(chatId)) {
      const list = byMessage.get(a.messageId!) ?? [];
      list.push(a);
      byMessage.set(a.messageId!, list);
    }
    const routes = this.routes(chatId);
    if (!byMessage.size && !routes.size) return items;
    return items.map((i) => {
      if (i.type !== 'message') return i;
      const files = byMessage.get(i.id);
      const route = routes.get(i.id);
      return files || route ? { ...i, ...(files ? { attachments: files } : {}), ...(route ? { route } : {}) } : i;
    });
  }

  /** The router's placement of my messages in this chat, by message id. */
  private routes(chatId: number): Map<number, MessageRoute> {
    const rows = this.db
      .prepare(
        `SELECT id, message_id, rule, final_tier, provider, suggested_tier, suggested_provider, reason
         FROM routing_events WHERE to_chat_id = ? AND message_id IS NOT NULL ORDER BY id`,
      )
      .all(chatId) as {
      id: number;
      message_id: number;
      rule: RouteRule;
      final_tier: Tier | null;
      provider: ProviderId;
      suggested_tier: Tier | null;
      suggested_provider: ProviderId | null;
      reason: string;
    }[];
    return new Map(
      rows.map((r) => [
        r.message_id,
        {
          eventId: r.id,
          rule: r.rule,
          tier: r.final_tier,
          provider: r.provider,
          suggestedTier: r.suggested_tier,
          suggestedProvider: r.suggested_provider,
          reason: r.reason,
        },
      ]),
    );
  }

  private nextOrd(chatId: number): number {
    const row = this.db
      .prepare(
        `SELECT MAX(o) AS o FROM (
           SELECT MAX(ord) AS o FROM messages WHERE chat_id = ?
           UNION ALL SELECT MAX(ord) FROM tool_events WHERE chat_id = ?)`,
      )
      .get(chatId, chatId) as { o: number | null };
    return (row.o ?? 0) + 1;
  }

  addMessage(m: {
    chatId: number;
    author: Author;
    kind: 'text' | 'review' | 'note' | 'error';
    text: string;
    model?: string | null;
    raw?: unknown;
    providerMessageId?: string | null;
    /** Written while the chat is paused: kept, not sent to the model yet. */
    held?: boolean;
    /** Only Nightport sets this (a handoff I sent), never from model output. */
    meta?: MessageMeta;
  }): HistoryItem {
    const text = redactText(m.text);
    const raw = m.raw === undefined ? null : redactValue(m.raw);
    const row = this.db
      .prepare(
        `INSERT INTO messages (chat_id, ord, author, model, kind, text, raw, redacted, provider_message_id, held_at, meta)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ${m.held ? "datetime('now')" : 'NULL'}, ?) RETURNING ${MESSAGE_COLUMNS}`,
      )
      .get(
        m.chatId,
        this.nextOrd(m.chatId),
        m.author,
        m.model ?? null,
        m.kind,
        text.value,
        raw ? JSON.stringify(raw.value) : null,
        text.redacted || raw?.redacted ? 1 : 0,
        m.providerMessageId ?? null,
        m.meta ? JSON.stringify({ handoff: m.meta.handoff }) : null,
      ) as unknown as MessageRow;
    // The sidebar lists chats by their last message.
    this.db.prepare('UPDATE chats SET active_at = ? WHERE id = ?').run(row.created_at, m.chatId);
    return toMessage(row);
  }

  /** Forgets a chat's provider sessions (a chat that changed who answers before its first message). */
  clearProviderSessions(chatId: number): void {
    this.db.prepare('DELETE FROM provider_sessions WHERE chat_id = ?').run(chatId);
  }

  /** How many messages a chat has, of any kind. */
  messageCount(chatId: number): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ?').get(chatId) as { n: number }).n;
  }

  addToolEvent(t: {
    chatId: number;
    provider: ProviderId;
    toolUseId: string;
    tool: string;
    input: unknown;
    decision?: ToolDecision;
  }): HistoryItem {
    const input = redactValue(t.input ?? null);
    const row = this.db
      .prepare(
        `INSERT INTO tool_events (chat_id, ord, provider, tool_use_id, tool, input, decision)
         VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING ${TOOL_COLUMNS}`,
      )
      .get(
        t.chatId,
        this.nextOrd(t.chatId),
        t.provider,
        t.toolUseId,
        t.tool,
        JSON.stringify(input.value),
        t.decision ?? 'auto',
      ) as unknown as ToolRow;
    return toTool(row);
  }

  updateToolEvent(
    chatId: number,
    toolUseId: string,
    patch: { decision?: ToolDecision; result?: string; ok?: boolean; onlyFrom?: ToolDecision },
  ): HistoryItem | null {
    const current = this.db
      .prepare(`SELECT ${TOOL_COLUMNS} FROM tool_events WHERE chat_id = ? AND tool_use_id = ? ORDER BY id DESC LIMIT 1`)
      .get(chatId, toolUseId) as unknown as ToolRow | undefined;
    if (!current) return null;
    if (patch.onlyFrom && current.decision !== patch.onlyFrom) return null;
    // A rule denial is final; a later generic "denied" doesn't overwrite it.
    const decision = current.decision === 'rule_denied' ? 'rule_denied' : (patch.decision ?? current.decision);
    const result = patch.result === undefined ? current.result : redactText(truncateMiddle(patch.result)).value;
    const ok = patch.ok === undefined ? current.ok : patch.ok ? 1 : 0;
    const row = this.db
      .prepare(`UPDATE tool_events SET decision = ?, result = ?, ok = ? WHERE id = ? RETURNING ${TOOL_COLUMNS}`)
      .get(decision, result, ok, current.id) as unknown as ToolRow;
    return toTool(row);
  }

  list(chatId: number): HistoryItem[] {
    const messages = (
      this.db
        .prepare(`SELECT ${MESSAGE_COLUMNS} FROM messages WHERE chat_id = ?`)
        .all(chatId) as unknown as MessageRow[]
    ).map(toMessage);
    const tools = (
      this.db.prepare(`SELECT ${TOOL_COLUMNS} FROM tool_events WHERE chat_id = ?`).all(chatId) as unknown as ToolRow[]
    ).map(toTool);
    return this.withAttachments(
      chatId,
      [...messages, ...tools].sort((a, b) => a.ord - b.ord || a.id - b.id),
    );
  }

  /**
   * Up to `limit` messages before the message `before` (or the newest), oldest first, and whether
   * there are older ones. Only that page is read, however long the chat.
   */
  messagePage(
    chatId: number,
    before: number | null,
    limit: number,
  ): { messages: Extract<HistoryItem, { type: 'message' }>[]; more: boolean } | null {
    let ord = Number.MAX_SAFE_INTEGER;
    let id = Number.MAX_SAFE_INTEGER;
    if (before !== null) {
      const at = this.db.prepare('SELECT ord, id FROM messages WHERE chat_id = ? AND id = ?').get(chatId, before) as
        | { ord: number; id: number }
        | undefined;
      if (!at) return null;
      ({ ord, id } = at);
    }
    const rows = this.db
      .prepare(
        `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE chat_id = ? AND (ord < ? OR (ord = ? AND id < ?))
         ORDER BY ord DESC, id DESC LIMIT ?`,
      )
      .all(chatId, ord, ord, id, limit + 1) as unknown as MessageRow[];
    const more = rows.length > limit;
    const page = rows.slice(0, limit).reverse().map(toMessage);
    return {
      messages: this.withAttachments(chatId, page) as Extract<HistoryItem, { type: 'message' }>[],
      more,
    };
  }

  /** My messages written while the chat was paused and not sent yet, oldest first. */
  held(chatId: number): Extract<HistoryItem, { type: 'message' }>[] {
    return this.list(chatId).filter(
      (i): i is Extract<HistoryItem, { type: 'message' }> => i.type === 'message' && i.held === true,
    );
  }

  /**
   * Takes out everything in a chat from `ord` on: messages and tool calls. Files attached to those
   * messages stay in the chat's folder, unlinked, so a resent message can take them again. Usage
   * stays: what was spent was spent.
   */
  cutFrom(chatId: number, ord: number): number {
    const gone = `SELECT id FROM messages WHERE chat_id = ? AND ord >= ?`;
    this.db.exec('SAVEPOINT cut_from');
    try {
      this.db.prepare(`UPDATE attachments SET message_id = NULL WHERE message_id IN (${gone})`).run(chatId, ord);
      this.db.prepare(`UPDATE tool_events SET message_id = NULL WHERE message_id IN (${gone})`).run(chatId, ord);
      const tools = this.db.prepare('DELETE FROM tool_events WHERE chat_id = ? AND ord >= ?').run(chatId, ord);
      const messages = this.db.prepare('DELETE FROM messages WHERE chat_id = ? AND ord >= ?').run(chatId, ord);
      this.db.exec('RELEASE cut_from');
      return Number(tools.changes) + Number(messages.changes);
    } catch (e) {
      this.db.exec('ROLLBACK TO cut_from');
      this.db.exec('RELEASE cut_from');
      throw e;
    }
  }

  /** Marks held messages as sent. */
  release(chatId: number, ids: number[]): void {
    const stmt = this.db.prepare('UPDATE messages SET held_at = NULL WHERE chat_id = ? AND id = ?');
    for (const id of ids) stmt.run(chatId, id);
  }

  getMessage(chatId: number, id: number): HistoryItem | null {
    const row = this.db
      .prepare(`SELECT ${MESSAGE_COLUMNS} FROM messages WHERE chat_id = ? AND id = ?`)
      .get(chatId, id) as unknown as MessageRow | undefined;
    return row ? (this.withAttachments(chatId, [toMessage(row)])[0] ?? null) : null;
  }

  getProviderSession(chatId: number, provider: ProviderId): string | null {
    const row = this.db
      .prepare('SELECT session_id FROM provider_sessions WHERE chat_id = ? AND provider = ?')
      .get(chatId, provider) as { session_id: string } | undefined;
    return row?.session_id ?? null;
  }

  setProviderSession(chatId: number, provider: ProviderId, sessionId: string): void {
    this.db
      .prepare(
        `INSERT INTO provider_sessions (chat_id, provider, session_id) VALUES (?, ?, ?)
         ON CONFLICT (chat_id, provider) DO UPDATE SET session_id = excluded.session_id`,
      )
      .run(chatId, provider, sessionId);
  }

  clearProviderSession(chatId: number, provider: ProviderId): void {
    this.db.prepare('DELETE FROM provider_sessions WHERE chat_id = ? AND provider = ?').run(chatId, provider);
  }

  /** Provider session ids already linked to a chat (so an import isn't offered twice). */
  linkedSessionIds(provider: ProviderId): Set<string> {
    const rows = this.db
      .prepare(
        `SELECT ps.session_id FROM provider_sessions ps JOIN chats c ON c.id = ps.chat_id
         WHERE ps.provider = ? AND c.archived_at IS NULL`,
      )
      .all(provider) as { session_id: string }[];
    return new Set(rows.map((r) => r.session_id));
  }

  addUsage(u: {
    chatId: number;
    /** router: the classifier's own usage (Phase 10.5). images: one row per image made. */
    provider: ProviderId | 'router' | 'images';
    model?: string | null;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
    contextUsed?: number | null;
    contextMax?: number | null;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    /** The provider reported every token (the Anthropic API); otherwise an estimate. */
    exact?: boolean;
  }): void {
    const nonNeg = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);
    this.db
      .prepare(
        `INSERT INTO usage_events (chat_id, provider, model, input_tokens, output_tokens, cost_usd, context_used, context_max,
                                   cache_read_tokens, cache_write_tokens, exact)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        u.chatId,
        u.provider,
        u.model ?? null,
        Math.round(nonNeg(u.inputTokens)),
        Math.round(nonNeg(u.outputTokens)),
        nonNeg(u.costUsd),
        u.contextUsed == null ? null : Math.round(nonNeg(u.contextUsed)),
        u.contextMax == null ? null : Math.round(nonNeg(u.contextMax)),
        Math.round(nonNeg(u.cacheReadTokens ?? 0)),
        Math.round(nonNeg(u.cacheWriteTokens ?? 0)),
        u.exact ? 1 : 0,
      );
  }

  /** What a provider cost since a time (SQLite UTC, "YYYY-MM-DD HH:MM:SS"), across every chat. */
  spentSince(provider: ProviderId | 'router', since: string): number {
    const row = this.db
      .prepare('SELECT COALESCE(SUM(cost_usd), 0) AS c FROM usage_events WHERE provider = ? AND created_at >= ?')
      .get(provider, since) as { c: number };
    return row.c;
  }

  usage(chatId: number): ChatUsage {
    const sum = this.db
      .prepare(
        `SELECT COALESCE(SUM(input_tokens), 0) AS i, COALESCE(SUM(output_tokens), 0) AS o, COALESCE(SUM(cost_usd), 0) AS c
         FROM usage_events WHERE chat_id = ?`,
      )
      .get(chatId) as { i: number; o: number; c: number };
    const last = this.db
      .prepare(
        `SELECT context_used, context_max FROM usage_events
         WHERE chat_id = ? AND context_used IS NOT NULL ORDER BY id DESC LIMIT 1`,
      )
      .get(chatId) as { context_used: number; context_max: number | null } | undefined;
    return {
      inputTokens: sum.i,
      outputTokens: sum.o,
      costUsd: sum.c,
      contextUsed: last?.context_used ?? null,
      contextMax: last?.context_max ?? null,
    };
  }
}
