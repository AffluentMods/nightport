// Tier 2: Claude through the Anthropic API with my API key (Phase 10.2). It answers with three
// read-only tools and never acts. Usage is exact. When the API can't answer (no key, a revoked
// key, rate limits or outages after the SDK's own retries, two failures in a row, or the monthly
// cap), the model is busy for 10 minutes and Ollama answers instead. No error text goes into the
// chat: a notice outside the transcript says who answered and why.
import Anthropic from '@anthropic-ai/sdk';
import type { Logger } from '../log';
import type { EffortLevel, ModelOption, RewindPreview } from '../shared/types';
import { EFFORT_LEVELS } from '../shared/types';
import { imageBase64, isInlineImage } from './attachments';
import { OLLAMA_SYSTEM, ollamaUserMessage, type OllamaMessage, type OllamaProvider } from './ollama';
import { Asides } from '../knowledge/chat';
import { MAX_TOOL_CALLS, TRUST_RULES, runTier2Tool, tier2ToolsFor } from './tier2';
import type {
  OneShotUsage,
  ChatEvent,
  PermissionAnswer,
  Provider,
  ProviderSession,
  SendAttachment,
  StartOptions,
} from './types';
import { CLASSIFIER_SCHEMA, CLASSIFIER_SYSTEM, type Classifier } from '../router/classifier';

export const DEFAULT_TIER2_MODEL = 'claude-sonnet-5-5';
const BUSY_MS = 10 * 60_000;

/**
 * Published prices in US dollars per million tokens (checked 18 Nov 2026 against the Claude API
 * reference, and the 5.6 ones on 22 Dec 2026). Cache writes are 1.25 times input (5-minute cache).
 */
const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  'claude-sonnet-5-6': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  'claude-opus-5-6': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

export function apiCost(
  model: string,
  u: { input: number; output: number; cacheRead: number; cacheWrite: number },
): number {
  const p = PRICES[model] ?? PRICES[DEFAULT_TIER2_MODEL]!;
  return (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite) / 1e6;
}

type Message = Anthropic.Beta.BetaMessage;
type MessageParam = Anthropic.Beta.BetaMessageParam;
type Content = Anthropic.Beta.Messages.BetaMessageContentParam;

const EPHEMERAL = { type: 'ephemeral' } as const;

/**
 * Prompt caching for a chat turn. The tools and the system prompt rarely change, so one breakpoint
 * goes on the last tool and one on the system prompt; a third goes on the newest message, so every
 * step of a turn (and the next turn) reads the conversation so far from the cache at a tenth of the
 * price. The stored messages stay as they were: only the copy sent carries the marker.
 */
export function cachedRequest(
  system: string,
  tools: Anthropic.Beta.BetaTool[],
  messages: MessageParam[],
): { system: Anthropic.Beta.BetaTextBlockParam[]; tools: Anthropic.Beta.BetaTool[]; messages: MessageParam[] } {
  const lastTool = tools.length - 1;
  const out = messages.slice();
  const i = out.length - 1;
  if (i >= 0) {
    const m = out[i]!;
    type Block = Anthropic.Beta.BetaContentBlockParam;
    const blocks: Block[] =
      typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : ([...(m.content ?? [])] as Block[]);
    const j = blocks.length - 1;
    // Thinking blocks can't carry a marker; a turn always ends on something that can.
    const last = blocks[j];
    if (last && last.type !== 'thinking' && last.type !== 'redacted_thinking') {
      blocks[j] = { ...last, cache_control: EPHEMERAL } as Block;
      out[i] = { ...m, content: blocks } as MessageParam;
    }
  }
  return {
    system: [{ type: 'text', text: system, cache_control: EPHEMERAL }],
    tools: tools.map((t, k) => (k === lastTool ? { ...t, cache_control: EPHEMERAL } : t)),
    messages: out,
  };
}
type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

/** The one call this provider makes. Tests pass a fake. */
export interface ApiClient {
  create(params: CreateParams, signal?: AbortSignal): Promise<Message>;
  /** The model's input window, from the Models API. */
  contextWindow?(model: string): Promise<number | null>;
}

/**
 * The official SDK, for every request on the Claude API key: to Anthropic's own address, whatever
 * ANTHROPIC_BASE_URL says in the environment (a leftover from Claude Code behind a proxy would send the
 * key there), and never on to another one by a redirect. The key is passed in, never read from there.
 * ANTHROPIC_CUSTOM_HEADERS is for that proxy too, and a token in it would go to Anthropic in the key's
 * place: the SDK reads it only while a client is made, so it isn't there for that moment.
 */
export function anthropicOnly(apiKey: string): Anthropic {
  const headers = process.env.ANTHROPIC_CUSTOM_HEADERS;
  delete process.env.ANTHROPIC_CUSTOM_HEADERS;
  try {
    return new Anthropic({
      apiKey,
      authToken: null,
      baseURL: 'https://api.anthropic.com',
      fetchOptions: { redirect: 'error' },
      maxRetries: 2,
    });
  } finally {
    if (headers !== undefined) process.env.ANTHROPIC_CUSTOM_HEADERS = headers;
  }
}

/** The real client. */
export function sdkClient(apiKey: string): ApiClient {
  const client = anthropicOnly(apiKey);
  return {
    create: (params, signal) => client.beta.messages.create(params, { signal }),
    contextWindow: async (model) => (await client.models.retrieve(model)).max_input_tokens ?? null,
  };
}

export interface FallbackReply {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

type FallbackHistory = { role: 'user' | 'assistant'; content: string }[];

export interface FallbackRequest {
  system: string;
  history: FallbackHistory;
  /** The same for a model that gets no tools: no hint about them, and the entry that fits instead. */
  withoutTools(): { system: string; history: FallbackHistory };
  signal: AbortSignal;
  onDelta(text: string): void;
  tools?: StartOptions['tier2'];
  scope: StartOptions['scope'];
  onToolStart(id: string, name: string, input: unknown): void;
  onToolEnd(id: string, ok: boolean, text: string, unknown?: boolean): void;
  /** Tool calls this reply already made through the API: the cap is per reply, not per model. */
  callsUsed: number;
}

/** Ollama answering in Claude's place, with the same tools and the same instructions. */
export function ollamaInstead(ollama: Pick<OllamaProvider, 'complete'>) {
  return (o: FallbackRequest): Promise<FallbackReply> => {
    const asked = (from: { system: string; history: FallbackHistory }): OllamaMessage[] => [
      { role: 'system', content: `${OLLAMA_SYSTEM}\n\n${from.system}` },
      ...from.history,
    ];
    const messages = asked(o);
    return ollama.complete({
      messages,
      signal: o.signal,
      onDelta: o.onDelta,
      // Told before the model has said anything, so there is only what was asked to replace.
      onNoTools: () => {
        messages.splice(0, messages.length, ...asked(o.withoutTools()));
      },
      tools: o.tools ? { deps: o.tools, scope: o.scope, onStart: o.onToolStart, onEnd: o.onToolEnd } : undefined,
      callsUsed: o.callsUsed,
    });
  };
}

interface Deps {
  log: Logger;
  /** The key, or null when none is set. Read on each turn, so a new key takes effect at once. */
  key(): string | null;
  client?(key: string): ApiClient;
  /** This month's spend and the cap in Settings (null: no cap). */
  budget?(): { spent: number; cap: number | null };
  /** Ollama answering in its place (ollamaInstead). */
  fallback?(o: FallbackRequest): Promise<FallbackReply>;
  now?(): number;
}

type FailureKind = 'auth' | 'rate' | 'server' | 'other';

function failureKind(e: unknown): FailureKind {
  const status = (e as { status?: unknown }).status;
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate';
  if (typeof status === 'number' && status >= 500) return 'server';
  if (e instanceof Anthropic.APIConnectionError) return 'server';
  return 'other';
}

const textOf = (content: Content | undefined): string =>
  !content
    ? ''
    : typeof content === 'string'
      ? content
      : content
          .map((b) => (b.type === 'text' ? b.text : ''))
          .filter(Boolean)
          .join('\n');

export class ClaudeApiSession implements ProviderSession {
  private readonly messages: MessageParam[] = [];
  private abort: AbortController | null = null;
  private model: string;
  private effort: EffortLevel | null;
  private isAlive = true;
  /** What I asked in the messages that went to a model without tools: those bring their entry along. */
  private readonly guided = new Map<MessageParam, string>();

  constructor(
    private readonly opts: StartOptions,
    private readonly provider: ClaudeApiProvider,
  ) {
    this.model = opts.model ?? DEFAULT_TIER2_MODEL;
    this.effort = opts.effort ?? null;
    for (const h of opts.history ?? []) this.messages.push({ role: h.role, content: h.content });
    setTimeout(() => {
      this.emit({ kind: 'session', providerSessionId: '', model: this.model, credential: 'api key', version: 'api' });
    }, 0);
  }

  get alive(): boolean {
    return this.isAlive;
  }

  private emit(e: ChatEvent): void {
    this.opts.onEvent(e);
  }

  /** The preamble carries the trust rules and the tier's job (tierLine); they're added if it doesn't. */
  private get system(): string {
    return this.systemFor(true);
  }

  private systemFor(tools: boolean): string {
    const p = this.opts.preamble;
    const { tier2, toolNote, knowledge, teamRoleNote } = this.opts;
    const about = tools && tier2 ? [toolNote?.({ tools: true }), tier2.knowledge ? knowledge?.hint : ''] : [];
    // None of its tools reach the other chats, nor Ollama's when it answers instead: its role comes without them.
    const role = teamRoleNote?.({ tools: false });
    return [p.includes(TRUST_RULES) ? '' : TRUST_RULES, p, ...about, role].filter(Boolean).join('\n\n');
  }

  send(text: string, _messageId?: string, attachments: SendAttachment[] = []): void {
    void this.turn(text, attachments);
  }

  private userContent(text: string, attachments: SendAttachment[]): Content {
    // Same reading as Ollama: small text files inline, images shown, anything else named.
    const body = ollamaUserMessage(text, attachments).content;
    const images = attachments.filter(isInlineImage);
    if (!images.length) return body;
    return [
      { type: 'text', text: body },
      ...images.map((a) => ({
        type: 'image' as const,
        source: {
          type: 'base64' as const,
          media_type: a.mime as 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp',
          data: imageBase64(a),
        },
      })),
    ];
  }

  private async turn(text: string, attachments: SendAttachment[]): Promise<void> {
    const abort = new AbortController();
    this.abort = abort;
    const mine: MessageParam = { role: 'user', content: this.userContent(text, attachments) };
    this.messages.push(mine);
    const guide = () => void this.guided.set(mine, text);
    const why = this.provider.unavailable();
    if (why) return this.fallback(why, abort, guide);
    const client = this.provider.client();
    this.provider.contextWindow(this.model);
    let calls = 0;
    try {
      for (;;) {
        const cached = cachedRequest(
          this.system,
          tier2ToolsFor(this.opts.tier2).map((t) => ({
            name: t.name,
            description: t.description,
            input_schema: t.schema as Anthropic.Beta.BetaTool.InputSchema,
          })),
          this.messages,
        );
        const resp = await client!.create(
          {
            model: this.model,
            max_tokens: 16000,
            system: cached.system,
            messages: cached.messages,
            tools: cached.tools,
            tool_choice: calls >= MAX_TOOL_CALLS ? { type: 'none' } : { type: 'auto' },
            output_config: { effort: this.effort ?? 'low' },
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
          },
          abort.signal,
        );
        this.provider.succeeded();
        this.emitUsage(resp);
        // The response goes back unchanged, thinking blocks included, as the API asks.
        this.messages.push({ role: 'assistant', content: resp.content as Content });
        if (resp.stop_reason === 'refusal') {
          this.answer('Claude declined to answer this one.', resp.model);
          break;
        }
        const uses = resp.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
        if (resp.stop_reason === 'max_tokens' && uses.length) {
          // Cut off in the middle of a tool call. A tool_use with no tool_result would make every
          // later request in this chat fail, so the half-made call goes and only the text stays.
          this.messages.pop();
          const partial = textOf(resp.content as Content).trim();
          this.messages.push({ role: 'assistant', content: partial || '(cut off)' });
          if (partial) this.answer(partial, resp.model);
          this.emit({
            kind: 'notice',
            text: 'The reply reached its length limit in the middle of a tool call, so that call was dropped. Ask for something shorter.',
          });
          break;
        }
        if (resp.stop_reason === 'tool_use' && uses.length) {
          const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
          for (const u of uses) {
            calls++;
            const r = await this.runTool(u.id, u.name, u.input, calls);
            results.push({ type: 'tool_result', tool_use_id: u.id, content: r.text, is_error: !r.ok });
          }
          this.messages.push({ role: 'user', content: results });
          continue;
        }
        const out = resp.content
          .map((b) => (b.type === 'text' ? b.text : ''))
          .join('')
          .trim();
        if (out) this.answer(out, resp.model);
        break;
      }
      this.emit({ kind: 'done', reason: 'completed', isError: false });
    } catch (e) {
      if (abort.signal.aborted) {
        this.emit({ kind: 'done', reason: 'interrupted', isError: false });
        return;
      }
      const kind = failureKind(e);
      this.provider.failed(kind, (e as { status?: number }).status);
      return this.fallback(kind === 'auth' ? 'key refused' : 'api', abort, guide, calls);
    } finally {
      if (this.abort === abort) this.abort = null;
    }
  }

  private answer(text: string, model: string): void {
    this.emit({ kind: 'text-delta', text });
    this.emit({ kind: 'message', text, model });
  }

  /** One tool call: a known tool runs; an unknown name is refused, logged and shown as blocked. */
  private async runTool(
    id: string,
    name: string,
    input: unknown,
    calls: number,
  ): Promise<{ ok: boolean; text: string }> {
    this.emit({ kind: 'tool-start', toolUseId: id, tool: name, input });
    let r: { ok: boolean; text: string; unknown?: boolean };
    if (calls > MAX_TOOL_CALLS) r = { ok: false, text: `Only ${MAX_TOOL_CALLS} tool calls per reply. Answer now.` };
    else if (!this.opts.tier2) r = { ok: false, text: 'No tools are available in this chat.' };
    else r = await runTier2Tool(name, input, this.opts.tier2, this.opts.scope);
    if (r.unknown) {
      this.provider.log.warn('tier2_unknown_tool', { chatId: this.opts.scope.chatId, tool: name.slice(0, 80) });
      this.emit({ kind: 'denied', toolUseId: id, tool: name, reason: 'There is no such tool.', byRule: true });
    }
    this.emit({ kind: 'tool-end', toolUseId: id, ok: r.ok, output: r.text });
    return r;
  }

  private emitUsage(resp: Message): void {
    const u = {
      input: resp.usage.input_tokens,
      output: resp.usage.output_tokens,
      cacheRead: resp.usage.cache_read_input_tokens ?? 0,
      cacheWrite: resp.usage.cache_creation_input_tokens ?? 0,
    };
    // Everything the model read this request, plus what it wrote: the conversation's size now.
    const contextMax = this.provider.contextWindow(resp.model) ?? this.provider.contextWindow(this.model);
    this.emit({
      kind: 'usage',
      model: resp.model,
      inputTokens: u.input,
      outputTokens: u.output,
      cacheReadTokens: u.cacheRead,
      cacheWriteTokens: u.cacheWrite,
      costUsd: apiCost(resp.model, u),
      exact: true,
      ...(contextMax ? { contextUsed: u.input + u.cacheRead + u.cacheWrite + u.output, contextMax } : {}),
    });
  }

  /**
   * The conversation as text. With `guides`, the messages a model without tools answered carry the
   * entry that fits each: picked anew every time, so none comes twice and what the project may see now
   * is what counts. The kept messages never carry one, so Claude doesn't get them.
   */
  private asText(guides: boolean): FallbackHistory {
    const asides = new Asides(this.opts.knowledge);
    return this.messages.flatMap((m) => {
      const content = textOf(m.content);
      if ((m.role !== 'user' && m.role !== 'assistant') || !content.trim()) return [];
      const asked = guides ? this.guided.get(m) : undefined;
      return [{ role: m.role, content: asked === undefined ? content : asides.before(content, asked) }];
    });
  }

  /** Ollama answers in Claude's place. The notice names why, never the error text. */
  private async fallback(why: string, abort: AbortController, guide: () => void, callsUsed = 0): Promise<void> {
    const reasons: Record<string, string> = {
      'no key': 'Claude (API) has no key yet, so Ollama answered.',
      busy: 'Claude (API) is resting after errors, so Ollama answered.',
      cap: 'Claude (API) reached its monthly cap, so Ollama answered.',
      'key refused': 'The API key was refused, so Ollama answered. Claude (API) rests for 10 minutes.',
      api: "Claude (API) didn't answer, so Ollama did.",
    };
    const fallback = this.provider.deps.fallback;
    if (!fallback) {
      this.emit({ kind: 'notice', text: `${(reasons[why] ?? '').split(',')[0]}, and no other model can answer here.` });
      this.emit({ kind: 'done', reason: 'unavailable', isError: true });
      return;
    }
    this.emit({ kind: 'notice', text: reasons[why] ?? 'Ollama answered.' });
    try {
      const r = await fallback({
        system: this.system,
        history: this.asText(false),
        withoutTools: () => {
          guide();
          return { system: this.systemFor(false), history: this.asText(true) };
        },
        signal: abort.signal,
        onDelta: (t) => this.emit({ kind: 'text-delta', text: t }),
        // Ollama answering in Claude's place can search, but not propose a handoff as this chat's model.
        tools: this.opts.tier2 ? { ...this.opts.tier2, proposeHandoff: undefined } : undefined,
        scope: this.opts.scope,
        callsUsed,
        onToolStart: (id, name, input) => this.emit({ kind: 'tool-start', toolUseId: id, tool: name, input }),
        onToolEnd: (id, ok, text, unknown) => {
          if (unknown)
            this.emit({
              kind: 'denied',
              toolUseId: id,
              tool: 'unknown',
              reason: 'There is no such tool.',
              byRule: true,
            });
          this.emit({ kind: 'tool-end', toolUseId: id, ok, output: text });
        },
      });
      this.messages.push({ role: 'assistant', content: r.text || '(no answer)' });
      if (r.text.trim()) this.emit({ kind: 'message', text: r.text, model: r.model, author: 'ollama' });
      this.emit({
        kind: 'usage',
        provider: 'ollama',
        model: r.model,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        costUsd: 0,
      });
      this.emit({ kind: 'done', reason: 'completed', isError: false });
    } catch {
      if (abort.signal.aborted) {
        this.emit({ kind: 'done', reason: 'interrupted', isError: false });
        return;
      }
      this.emit({ kind: 'notice', text: 'Neither Claude (API) nor Ollama could answer. Try again later.' });
      this.emit({ kind: 'done', reason: 'unavailable', isError: true });
    }
  }

  answerPermission(_r: string, _a: PermissionAnswer): boolean {
    return false;
  }

  async interrupt(): Promise<void> {
    this.abort?.abort();
  }

  async setModel(model: string | null): Promise<void> {
    this.model = model ?? DEFAULT_TIER2_MODEL;
  }

  async setEffort(effort: EffortLevel | null): Promise<void> {
    this.effort = effort;
  }

  async setPermissionMode(): Promise<void> {}

  async rewind(): Promise<RewindPreview> {
    return {
      canRewind: false,
      error: 'Tier 2 never changes files, so there is nothing to rewind.',
      filesChanged: [],
      insertions: 0,
      deletions: 0,
    };
  }

  close(): void {
    this.isAlive = false;
    this.abort?.abort();
  }
}

export class ClaudeApiProvider implements Provider {
  readonly id = 'claude-api' as const;
  readonly statelessHistory = true;
  private busyUntil = 0;
  private failuresInARow = 0;

  constructor(readonly deps: Deps) {}

  get log(): Logger {
    return this.deps.log;
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  /** Why the API can't be used right now, or null. */
  unavailable(): 'no key' | 'busy' | 'cap' | null {
    if (!this.deps.key()) return 'no key';
    if (this.now() < this.busyUntil) return 'busy';
    const b = this.deps.budget?.();
    if (b && b.cap !== null && b.spent >= b.cap) return 'cap';
    return null;
  }

  /** True while resting after errors (for /status and the router). */
  get busy(): boolean {
    return this.now() < this.busyUntil;
  }

  client(): ApiClient {
    const key = this.deps.key()!;
    return (this.deps.client ?? sdkClient)(key);
  }

  private readonly windows = new Map<string, number | null>();
  private readonly asking = new Set<string>();

  /**
   * A model's input window, once the Models API has said (asked once per model, in the background,
   * when a turn starts). Null until then, or when there's no key.
   */
  contextWindow(model: string): number | null {
    const known = this.windows.get(model);
    if (known !== undefined) return known;
    if (!this.asking.has(model) && this.deps.key()) {
      this.asking.add(model);
      const ask = this.client().contextWindow?.(model) ?? Promise.resolve(null);
      void ask
        .then((n) => this.windows.set(model, n))
        .catch(() => undefined)
        .finally(() => this.asking.delete(model));
    }
    return null;
  }

  succeeded(): void {
    this.failuresInARow = 0;
  }

  /** A refused key, rate limits or an outage (after the SDK's retries), or two failures in a row: rest 10 minutes. */
  failed(kind: FailureKind, status?: number): void {
    this.failuresInARow++;
    this.deps.log.warn('tier2_api_failed', { kind, status: status ?? null, inARow: this.failuresInARow });
    if (kind !== 'other' || this.failuresInARow >= 2) {
      this.busyUntil = this.now() + BUSY_MS;
      this.deps.log.warn('tier2_busy', { minutes: BUSY_MS / 60_000 });
    }
  }

  start(opts: StartOptions): ProviderSession {
    return new ClaudeApiSession(opts, this);
  }

  async models(): Promise<ModelOption[]> {
    return [
      {
        value: 'claude-sonnet-5-5',
        displayName: 'Sonnet 5.5',
        description: 'Tier 2 default',
        efforts: [...EFFORT_LEVELS],
      },
      {
        value: 'claude-sonnet-5-6',
        displayName: 'Sonnet 5.6',
        description: 'The newest Sonnet, at the same price',
        efforts: [...EFFORT_LEVELS],
      },
      {
        value: 'claude-haiku-5-5',
        displayName: 'Haiku 5.5',
        description: 'Fastest and cheapest',
        efforts: [...EFFORT_LEVELS],
      },
      {
        value: 'claude-opus-5-6',
        displayName: 'Opus 5.6',
        description: 'Most capable, costs more',
        efforts: [...EFFORT_LEVELS],
      },
      {
        value: 'claude-opus-5-5',
        displayName: 'Opus 5.5',
        description: 'The one before, at the same price',
        efforts: [...EFFORT_LEVELS],
      },
    ];
  }

  /** One answer with no tools (second opinions). Errors are thrown for the banner, never put in a chat. */
  async oneShot(prompt: string, opts: { model?: string | null; onUsage?(u: OneShotUsage): void }): Promise<string> {
    const why = this.unavailable();
    if (why)
      throw new Error(why === 'no key' ? 'Claude (API) has no key yet.' : `Claude (API) is unavailable (${why}).`);
    try {
      const resp = await this.client().create({
        model: opts.model ?? DEFAULT_TIER2_MODEL,
        max_tokens: 16000,
        system: TRUST_RULES,
        messages: [{ role: 'user', content: prompt }],
        output_config: { effort: 'low' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });
      this.succeeded();
      // Second opinions cost money like any reply: they count toward the monthly cap.
      const tokens = {
        input: resp.usage.input_tokens,
        output: resp.usage.output_tokens,
        cacheRead: resp.usage.cache_read_input_tokens ?? 0,
        cacheWrite: resp.usage.cache_creation_input_tokens ?? 0,
      };
      opts.onUsage?.({
        model: resp.model,
        inputTokens: tokens.input,
        outputTokens: tokens.output,
        cacheReadTokens: tokens.cacheRead,
        cacheWriteTokens: tokens.cacheWrite,
        costUsd: apiCost(resp.model, tokens),
        exact: true,
      });
      return resp.content
        .map((b) => (b.type === 'text' ? b.text : ''))
        .join('')
        .trim();
    } catch (e) {
      const kind = failureKind(e);
      this.failed(kind, (e as { status?: number }).status);
      throw new Error(kind === 'auth' ? 'The API key was refused.' : "Claude (API) didn't answer.");
    }
  }
}

/** The router's model through the API: small, fast, and only ever asked for a tier. */
export const ROUTER_MODEL = 'claude-haiku-5-5';

/**
 * The router's classifier through the Anthropic API (Phase 10.5): Haiku with structured output,
 * on the router key if one is set, otherwise the Tier 2 key while Tier 2 can use it. Its answer
 * is still checked strictly by the router; this only asks.
 */
export function routerClassifier(deps: {
  key(): string | null;
  /** Which key key() gives now: the router's own, or the Tier 2 key it borrows (whose cap it then counts toward). */
  paidBy?(): 'router' | 'tier2';
  client?(key: string): ApiClient;
}): Classifier {
  return {
    name: 'api',
    available: () => Boolean(deps.key()),
    run: async (input, signal) => {
      const key = deps.key();
      if (!key) throw new Error('no key');
      const client = (deps.client ?? sdkClient)(key);
      const resp = (await client.create(
        {
          model: ROUTER_MODEL,
          max_tokens: 200,
          system: CLASSIFIER_SYSTEM,
          messages: [{ role: 'user', content: input }],
          output_config: { format: { type: 'json_schema', schema: { ...CLASSIFIER_SCHEMA } } },
        },
        signal,
      )) as Message;
      const text = resp.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
      const u = resp.usage;
      const tokens = {
        input: u.input_tokens,
        output: u.output_tokens,
        cacheRead: u.cache_read_input_tokens ?? 0,
        cacheWrite: u.cache_creation_input_tokens ?? 0,
      };
      return {
        text,
        usage: {
          model: resp.model ?? ROUTER_MODEL,
          inputTokens: u.input_tokens,
          outputTokens: u.output_tokens,
          costUsd: apiCost(resp.model ?? ROUTER_MODEL, tokens),
          paidBy: deps.paidBy?.() ?? 'router',
        },
      };
    },
  };
}
