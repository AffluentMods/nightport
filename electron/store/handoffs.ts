// Approved handoffs (Phase 10.4). A model never instructs another model: it proposes a handoff, and
// only I send it, as my own message, or reject it. The guards were Postgres roles and triggers in the
// VM version; here they're checks in this store with the same error names, plus two SQLite triggers
// (migration 010) that keep a draft unchanged and decided once.
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { PROVIDER_IDS, type Chat, type Handoff, type HandoffStatus, type ProviderId, type Tier } from '../shared/types';
import type { History } from './history';
import { redactText } from './redact';
import { UserError } from './repo';
import type { Tiers } from './tiers';

/** At most this many proposals per model in RATE_WINDOW_MINUTES. */
export const RATE_LIMIT = 5;
export const RATE_WINDOW_MINUTES = 10;
/** Drafts older than this expire. */
export const EXPIRE_DAYS = 7;
export const MAX_SUMMARY = 200;
export const MAX_DRAFT = 60_000;

const CUT_NOTE = '\n\n[Cut here: the draft was longer than 60,000 characters.]';

/** Who is deciding: only my UI says 'affluent'. */
export type Decider = 'affluent' | ProviderId;

interface Row {
  id: number;
  chat_id: number;
  chat_title: string;
  project_id: number;
  proposer: ProviderId;
  from_tier: Tier;
  target_tier: 2 | 3;
  target_provider: ProviderId | null;
  source_message_id: number | null;
  question_message_id: number | null;
  summary: string;
  draft: string;
  redacted: number;
  status: HandoffStatus;
  target_chat_id: number | null;
  final_text: string | null;
  sent_message_id: number | null;
  confirmed: number;
  created_at: string;
  decided_at: string | null;
}

const COLUMNS = `h.id, h.chat_id, c.title AS chat_title, c.project_id, h.proposer, h.from_tier, h.target_tier,
  h.target_provider, h.source_message_id, h.question_message_id, h.summary, h.draft, h.redacted, h.status,
  h.target_chat_id, h.final_text, h.sent_message_id, h.confirmed, h.created_at, h.decided_at`;

const toHandoff = (r: Row): Handoff => ({
  id: r.id,
  chatId: r.chat_id,
  chatTitle: r.chat_title,
  projectId: r.project_id,
  proposer: r.proposer,
  fromTier: r.from_tier,
  targetTier: r.target_tier,
  targetProvider: r.target_provider,
  sourceMessageId: r.source_message_id,
  questionMessageId: r.question_message_id,
  summary: r.summary,
  draft: r.draft,
  redacted: r.redacted === 1,
  status: r.status,
  targetChatId: r.target_chat_id,
  finalText: r.final_text,
  sentMessageId: r.sent_message_id,
  confirmed: r.confirmed === 1,
  createdAt: r.created_at,
  decidedAt: r.decided_at,
});

/** Names a proposal may use for a model, besides the ids themselves. */
const ALIASES: Record<string, ProviderId> = {
  sonnet: 'claude-api',
  api: 'claude-api',
  'claude-code': 'claude',
};

const isProvider = (s: string): s is ProviderId => (PROVIDER_IDS as readonly string[]).includes(s);

/** SQLite's own time format, for comparing with created_at. */
const sqliteTime = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');

export class Handoffs {
  constructor(
    private readonly db: DatabaseSync,
    private readonly history: History,
    private readonly tiers: Tiers,
    /** Tests only: runs between storing my message and marking the handoff sent. */
    private readonly hooks: { afterMessage?(): void } = {},
  ) {}

  /** Where a proposal's `to` points: a tier, or a model and its tier now. */
  resolveTarget(to: string): { tier: Tier; provider: ProviderId | null } {
    const t = to.trim().toLowerCase();
    const tier = /^(?:tier[\s-]?)?([123])$/.exec(t);
    if (tier) return { tier: Number(tier[1]) as Tier, provider: null };
    const provider = ALIASES[t] ?? (isProvider(t) ? t : null);
    const entry = provider ? this.tiers.get(provider) : null;
    if (!provider || !entry)
      throw new UserError(
        `"${to.slice(0, 40)}" isn't a tier or a model. Use 2, 3, codex or claude.`,
        'sb_unknown_target',
      );
    return { tier: entry.tier, provider };
  }

  /**
   * Stores a model's proposal as a draft. The proposer is the session's own model, bound by the
   * caller, never taken from what the model wrote.
   */
  propose(p: {
    chat: Chat;
    proposer: string;
    to: string;
    summary: string;
    body: string;
    sourceMessageId?: number | null;
  }): Handoff {
    if (p.proposer === 'affluent')
      throw new UserError("You don't make drafts; you just send messages.", 'sb_web_uses_messages');
    if (!isProvider(p.proposer)) throw new UserError('Only a model can propose a handoff.', 'sb_unknown_role');
    const proposer = p.proposer;
    if (p.chat.provider !== proposer)
      throw new UserError('A model can only propose from its own chat.', 'sb_not_a_member');
    const from = this.tiers.get(proposer);
    if (!from) throw new UserError('This model has no tier.', 'sb_unknown_role');
    const target = this.resolveTarget(p.to);
    if (target.tier <= from.tier || target.provider === proposer)
      throw new UserError(
        `A handoff can only go up a tier: ${proposer} is in Tier ${from.tier}, and "${p.to}" is Tier ${target.tier}.`,
        'sb_handoff_must_go_up',
      );
    const recent = this.db
      .prepare(`SELECT COUNT(*) AS n FROM handoffs WHERE proposer = ? AND created_at > datetime('now', ?)`)
      .get(proposer, `-${RATE_WINDOW_MINUTES} minutes`) as { n: number };
    if (recent.n >= RATE_LIMIT)
      throw new UserError(
        `${proposer} has proposed ${RATE_LIMIT} handoffs in the last ${RATE_WINDOW_MINUTES} minutes. Try again later.`,
        'sb_handoff_rate',
      );

    const summary = redactText(p.summary.trim().replace(/\s+/g, ' ').slice(0, MAX_SUMMARY));
    let body = redactText(p.body.trim());
    if (body.value.length > MAX_DRAFT)
      body = { ...body, value: body.value.slice(0, MAX_DRAFT - CUT_NOTE.length) + CUT_NOTE };
    if (!summary.value || !body.value) throw new UserError('A handoff needs a summary and a body.');
    const question = this.db
      .prepare(
        "SELECT id FROM messages WHERE chat_id = ? AND author = 'affluent' AND held_at IS NULL ORDER BY ord DESC, id DESC LIMIT 1",
      )
      .get(p.chat.id) as { id: number } | undefined;
    const row = this.db
      .prepare(
        `INSERT INTO handoffs (chat_id, proposer, from_tier, target_tier, target_provider, source_message_id,
           question_message_id, summary, draft, redacted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .get(
        p.chat.id,
        proposer,
        from.tier,
        target.tier,
        target.provider,
        p.sourceMessageId ?? null,
        question?.id ?? null,
        summary.value,
        body.value,
        summary.redacted || body.redacted ? 1 : 0,
      ) as { id: number };
    return this.get(row.id);
  }

  get(id: number): Handoff {
    const row = this.db
      .prepare(`SELECT ${COLUMNS} FROM handoffs h JOIN chats c ON c.id = h.chat_id WHERE h.id = ?`)
      .get(id) as Row | undefined;
    if (!row) throw new UserError('That handoff no longer exists.');
    return toHandoff(row);
  }

  list(filter: { status?: HandoffStatus; chatId?: number } = {}): Handoff[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (filter.status) {
      where.push('h.status = ?');
      args.push(filter.status);
    }
    if (filter.chatId !== undefined) {
      where.push('h.chat_id = ?');
      args.push(filter.chatId);
    }
    const rows = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM handoffs h JOIN chats c ON c.id = h.chat_id
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY h.id DESC LIMIT 200`,
      )
      .all(...args) as unknown as Row[];
    return rows.map(toHandoff);
  }

  /** Drafts waiting for me. */
  waiting(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM handoffs WHERE status = 'draft'").get() as { n: number }).n;
  }

  private decide(id: number, by: Decider): Handoff {
    if (by !== 'affluent') throw new UserError('Only affluent decides a handoff.', 'sb_only_human_decides');
    const h = this.get(id);
    if (h.status !== 'draft') throw new UserError(`This handoff was already ${h.status}.`, 'sb_bad_transition');
    return h;
  }

  /**
   * Sends my final text into the target chat as my message, with meta saying it's this handoff,
   * and marks the handoff sent: one transaction, so either both happen or neither does. The
   * caller starts the target model's turn afterwards.
   */
  send(
    id: number,
    by: Decider,
    s: { text: string; target: Chat; confirmed: boolean },
  ): { handoff: Handoff; messageId: number } {
    const h = this.decide(id, by);
    const text = s.text.trim();
    if (!text) throw new UserError('There is nothing to send.');
    // I vouch for every line: the model's draft goes out only once I've edited it or confirmed it.
    if (!s.confirmed && text === h.draft.trim())
      throw new UserError('Edit the draft, or confirm it as it is, before sending it.', 'sb_unconfirmed');
    if (s.target.projectId !== h.projectId)
      throw new UserError('A handoff goes to a chat in the same project.', 'sb_bad_target');
    const targetTier = this.tiers.get(s.target.provider)?.tier;
    if (targetTier !== h.targetTier)
      throw new UserError(`That chat's model isn't in Tier ${h.targetTier}.`, 'sb_bad_target');
    this.db.exec('SAVEPOINT handoff_send');
    try {
      const message = this.history.addMessage({
        chatId: s.target.id,
        author: 'affluent',
        kind: 'text',
        text,
        providerMessageId: randomUUID(),
        meta: { handoff: id },
      });
      this.hooks.afterMessage?.();
      const done = this.db
        .prepare(
          `UPDATE handoffs SET status = 'sent', target_chat_id = ?, final_text = ?, sent_message_id = ?,
             confirmed = ?, decided_at = datetime('now')
           WHERE id = ? AND status = 'draft'`,
        )
        .run(s.target.id, message.type === 'message' ? message.text : text, message.id, s.confirmed ? 1 : 0, id);
      if (done.changes !== 1) throw new UserError('This handoff was decided meanwhile.', 'sb_bad_transition');
      this.db.exec('RELEASE handoff_send');
      return { handoff: this.get(id), messageId: message.id };
    } catch (e) {
      this.db.exec('ROLLBACK TO handoff_send');
      this.db.exec('RELEASE handoff_send');
      throw e;
    }
  }

  reject(id: number, by: Decider): Handoff {
    this.decide(id, by);
    this.db
      .prepare(
        "UPDATE handoffs SET status = 'rejected', decided_at = datetime('now') WHERE id = ? AND status = 'draft'",
      )
      .run(id);
    return this.get(id);
  }

  /** Drafts older than seven days expire. Returns the chats they came from. */
  expire(now = new Date()): number[] {
    const cutoff = sqliteTime(new Date(now.getTime() - EXPIRE_DAYS * 86_400_000));
    const rows = this.db
      .prepare(
        `UPDATE handoffs SET status = 'expired', decided_at = datetime('now')
         WHERE status = 'draft' AND created_at < ? RETURNING chat_id`,
      )
      .all(cutoff) as { chat_id: number }[];
    return [...new Set(rows.map((r) => r.chat_id))];
  }
}
