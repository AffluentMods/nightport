// The router (Phase 10.5). When I press Send, before anything is stored, it fixes which chat a
// message goes to. Each chat has one model, so routing picks or starts a chat in the same project.
// Only a prefix moves a message; the classifier only suggests (D2).
//
// The router only picks a chat. It never changes permission modes, deny rules, editing switches,
// waiting approvals or budgets: it has no access to any of them.
import type { DatabaseSync } from 'node:sqlite';
import type { Logger } from '../log';
import { PROVIDER_NAMES, type Chat, type ProviderId, type RouteRule, type Tier } from '../shared/types';
import type { History } from '../store/history';
import { Store, UserError } from '../store/repo';
import type { Tiers } from '../store/tiers';
import { classify, type Classification, type Classifier } from './classifier';

/** The names I can type after @. */
export const MENTIONS: Record<string, ProviderId> = {
  claude: 'claude',
  sonnet: 'claude-api',
  codex: 'codex',
  gemini: 'gemini',
  ollama: 'ollama',
};

export type Decision =
  | { kind: 'command'; name: string; args: string }
  | {
      kind: 'send';
      /** 'none': no prefix; the message stays where I typed it and the classifier suggests. */
      rule: 'mention' | 'tier' | 'route' | 'none';
      text: string;
      provider: ProviderId;
      /** null: a model outside the tiers (Gemini). */
      tier: Tier | null;
      /** The chat it goes to, or null when a new chat with that model has to be started. */
      chat: Chat | null;
      reason: string;
    };

export interface RouterDeps {
  db: DatabaseSync;
  store: Store;
  tiers: Tiers;
  history: History;
  /** Whether a model can take a message now (signed in, has a key, not resting). */
  ready(provider: ProviderId): boolean;
  /** In order: the first available one answers. */
  classifiers(): Classifier[];
  /** Whether a message with no prefix gets a suggested model (off until `/route suggest on`); absent: always. */
  suggests?: { on(): boolean; set(on: boolean): void };
  log: Logger;
  /** The tool log, when it's on. Gets no message text. */
  toolLog?(entry: Record<string, unknown>): void;
  classifierTimeoutMs?: number;
}

export interface RouteEvent {
  fromChatId: number;
  toChatId: number;
  messageId: number;
  rule: RouteRule;
  finalTier: Tier | null;
  provider: ProviderId;
  suggestedTier?: Tier | null;
  suggestedProvider?: ProviderId | null;
  reason?: string;
  classifier?: Classification['by'] | null;
  latencyMs?: number;
  override?: boolean;
}

export class Router {
  /** A /route override for the next message I send from a chat. */
  private readonly overrides = new Map<number, Tier>();

  constructor(private readonly deps: RouterDeps) {}

  /** A model's tier now; null for one outside the tiers (Gemini). */
  tierOf(provider: ProviderId): Tier | null {
    return this.deps.tiers.get(provider)?.tier ?? null;
  }

  /** The chat a model's messages go to: the one I'm in if it's that model's, else its most recent one. */
  chatFor(projectId: number, provider: ProviderId, from?: Chat): Chat | null {
    if (from && from.projectId === projectId && from.provider === provider) return from;
    const row = this.deps.db
      .prepare(
        `SELECT id FROM chats
         WHERE project_id = ? AND provider = ? AND archived_at IS NULL AND temp = 0
         ORDER BY (SELECT MAX(id) FROM messages WHERE chat_id = chats.id) DESC, id DESC LIMIT 1`,
      )
      .get(projectId, provider) as { id: number } | undefined;
    return row ? this.deps.store.getChat(row.id) : null;
  }

  /** The highest-priority model in a tier that is on and ready, and its chat (or null for a new one). */
  pickInTier(projectId: number, tier: Tier, from?: Chat): { provider: ProviderId; chat: Chat | null } | null {
    const provider = this.deps.tiers.inTier(tier, (p) => this.deps.ready(p))[0];
    if (!provider) return null;
    return { provider, chat: this.chatFor(projectId, provider, from) };
  }

  /** Whether a message with no prefix is read by a small model that may suggest another tier. */
  get suggesting(): boolean {
    return this.deps.suggests?.on() ?? true;
  }

  setSuggesting(on: boolean): void {
    this.deps.suggests?.set(on);
  }

  setOverride(chatId: number, tier: Tier): void {
    this.overrides.set(chatId, tier);
  }

  /** The /route a chat still has, taken from it: the chat goes, and the next one gets it. */
  takeOverride(chatId: number): Tier | null {
    const tier = this.overrides.get(chatId) ?? null;
    this.overrides.delete(chatId);
    return tier;
  }

  /** Rules 1 to 4, in order. Rule 5 (the classifier) runs after the message is sent: see suggest. */
  decide(from: Chat, text: string): Decision {
    const t = text.trimStart();
    // 1. A command. Never stored as a message, never seen by a model. Only a / that is the very
    // first character, followed by a name that starts with a letter and ends at a space: "// a
    // note", "/ ", "/2" and a path like "/usr/bin" are messages.
    const command = /^\/([A-Za-z][\w:.-]*)(?:\s+([\s\S]*))?$/.exec(text);
    if (command) return { kind: 'command', name: command[1]!.toLowerCase(), args: (command[2] ?? '').trim() };
    // 2. @name: that model's chat, with the name taken off.
    const mention = /^@([a-z]+)\b[\s,:]*/i.exec(t);
    if (mention && MENTIONS[mention[1]!.toLowerCase()]) {
      const provider = MENTIONS[mention[1]!.toLowerCase()]!;
      const rest = t.slice(mention[0].length).trim();
      if (!rest) throw new UserError(`Write your message after @${mention[1]}.`);
      const chat = this.chatFor(from.projectId, provider, from);
      if (!chat)
        throw new UserError(
          `There's no ${PROVIDER_NAMES[provider]} chat in this project to send that to. Start one first; nothing was sent.`,
          'sb_no_chat',
        );
      return {
        kind: 'send',
        rule: 'mention',
        text: rest,
        provider,
        tier: this.tierOf(provider),
        chat,
        reason: `you wrote @${mention[1]!.toLowerCase()}`,
      };
    }
    // 3. !1, !2, !3: the first model in that tier that is on and ready.
    if (/^!4(?=\s|$)/.test(t))
      throw new UserError(
        'There are three tiers now, and Claude builds in Tier 3. Use !3; nothing was sent.',
        'sb_no_model',
      );
    const bang = /^!([123])(?=\s|$)\s*/.exec(t);
    if (bang) {
      const tier = Number(bang[1]) as Tier;
      const rest = t.slice(bang[0].length).trim();
      if (!rest) throw new UserError(`Write your message after !${tier}.`);
      return this.toTier(from, tier, rest, 'tier', `you wrote !${tier}`);
    }
    // 4. A /route override for this message.
    const override = this.overrides.get(from.id);
    if (override) {
      this.overrides.delete(from.id);
      return this.toTier(from, override, t.trimEnd(), 'route', `you set /route ${override}`);
    }
    // 5 and 6: it stays here; the classifier's tier becomes a suggestion. The escaping space goes.
    return {
      kind: 'send',
      rule: 'none',
      text: t.trimEnd(),
      provider: from.provider,
      tier: this.tierOf(from.provider),
      chat: from,
      reason: '',
    };
  }

  private toTier(
    from: Chat,
    tier: Tier,
    text: string,
    rule: 'tier' | 'route',
    reason: string,
  ): Extract<Decision, { kind: 'send' }> {
    const pick = this.pickInTier(from.projectId, tier, from);
    if (!pick) throw new UserError(`No model in Tier ${tier} is on and ready, so nothing was sent.`, 'sb_no_model');
    return { kind: 'send', rule, text, provider: pick.provider, tier, chat: pick.chat, reason };
  }

  /** Records where a message went, in the database and (without its text) the tool log. */
  record(e: RouteEvent): number {
    const row = this.deps.db
      .prepare(
        `INSERT INTO routing_events (from_chat_id, to_chat_id, message_id, rule, suggested_tier, suggested_provider,
           final_tier, provider, reason, classifier, latency_ms, override)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .get(
        e.fromChatId,
        e.toChatId,
        e.messageId,
        e.rule,
        e.suggestedTier ?? null,
        e.suggestedProvider ?? null,
        e.finalTier,
        e.provider,
        (e.reason ?? '').slice(0, 120),
        e.classifier ?? null,
        e.latencyMs ?? null,
        e.override ? 1 : 0,
      ) as { id: number };
    const entry = {
      event: 'routing',
      id: row.id,
      rule: e.rule,
      fromChat: e.fromChatId,
      toChat: e.toChatId,
      suggestedTier: e.suggestedTier ?? null,
      finalTier: e.finalTier,
      provider: e.provider,
      classifier: e.classifier ?? null,
      latencyMs: e.latencyMs ?? null,
      override: Boolean(e.override),
    };
    this.deps.log.info('routed', entry);
    this.deps.toolLog?.(entry);
    return row.id;
  }

  /**
   * Rule 5 (D2): after an unprefixed message is sent where I typed it, the classifier suggests a
   * tier. Down, slower than 3 seconds or invalid: Tier 1 (rule 6). Returns the event's id.
   */
  async suggest(from: Chat, messageId: number, text: string): Promise<{ eventId: number; result: Classification }> {
    const result = await classify(text, this.deps.classifiers(), this.deps.classifierTimeoutMs);
    if (result.usage)
      this.deps.history.addUsage({
        chatId: from.id,
        // On the Tier 2 key, the classifier's spend is that key's spend: it counts toward its cap.
        provider: result.usage.paidBy === 'tier2' ? 'claude-api' : 'router',
        model: result.usage.model,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        costUsd: result.usage.costUsd,
        exact: true,
      });
    const suggested: Tier = result.ok ? result.tier : 1;
    const eventId = this.record({
      fromChatId: from.id,
      toChatId: from.id,
      messageId,
      rule: result.ok ? 'classifier' : 'fallback',
      finalTier: this.tierOf(from.provider),
      provider: from.provider,
      suggestedTier: suggested,
      suggestedProvider: this.pickInTier(from.projectId, suggested, from)?.provider ?? null,
      reason: result.ok ? result.reason : `the classifier was ${result.why}, so Tier 1`,
      classifier: result.by ?? null,
      latencyMs: result.latencyMs,
    });
    return { eventId, result };
  }

  /** "Change": the same text to the tier I pick. Returns where it goes; the caller sends it. */
  change(eventId: number, tier: Tier): { text: string; from: Chat; provider: ProviderId; chat: Chat | null } {
    const e = this.deps.db.prepare('SELECT to_chat_id, message_id FROM routing_events WHERE id = ?').get(eventId) as
      | { to_chat_id: number | null; message_id: number | null }
      | undefined;
    if (!e?.to_chat_id || !e.message_id) throw new UserError('That message is gone.');
    const from = this.deps.store.getChat(e.to_chat_id);
    const message = this.deps.history.getMessage(from.id, e.message_id);
    if (!message || message.type !== 'message' || message.author !== 'affluent')
      throw new UserError('That message is gone.');
    const pick = this.pickInTier(from.projectId, tier);
    if (!pick) throw new UserError(`No model in Tier ${tier} is on and ready, so nothing was sent.`, 'sb_no_model');
    if (pick.chat?.id === from.id) throw new UserError(`This chat is already Tier ${tier}.`);
    return { text: message.text, from, provider: pick.provider, chat: pick.chat };
  }
}
