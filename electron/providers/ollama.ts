// Local models through Ollama on this PC (http://127.0.0.1:11434). Nothing runs: in Tier 1 it gets
// the answer tier's tools (when the model supports tool calls), and that's all.
import { randomUUID } from 'node:crypto';
import type { EffortLevel, ModelOption, RewindPreview } from '../shared/types';
import { readFileSync } from 'node:fs';
import { ANSWERS_AT_ONCE } from '../free-ai/catalog';
import type { MemoryScope } from '../memory/tools';
import type { ChatEvent, PermissionAnswer, Provider, ProviderSession, SendAttachment, StartOptions } from './types';
import { imageBase64, isInlineImage } from './attachments';
import { Asides } from '../knowledge/chat';
import { MAX_TOOL_CALLS, type Tier2ToolDeps, runTier2Tool, tier2ToolsFor } from './tier2';
import { CLASSIFIER_SCHEMA, CLASSIFIER_SYSTEM, type Classifier } from '../router/classifier';

export const OLLAMA_URL = 'http://127.0.0.1:11434';

export interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** Base64 images, for vision models. */
  images?: string[];
  tool_calls?: { function: { name: string; arguments: unknown } }[];
  tool_name?: string;
}

/** Tier 1 tools for one reply, with callbacks so they show as tool cards. */
export interface OllamaTools {
  deps: Tier2ToolDeps;
  scope: MemoryScope;
  onStart(id: string, name: string, input: unknown): void;
  onEnd(id: string, ok: boolean, text: string, unknown?: boolean): void;
}

export interface Completion {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** How full the context is after this reply: the last request's prompt and answer. */
  contextUsed?: number;
}

/** Small text files go in the message itself; Ollama has no way to read files. */
const INLINE_TEXT_MAX = 100_000;
const isText = (a: SendAttachment) => a.mime.startsWith('text/') || a.mime === 'application/json';

export function ollamaUserMessage(text: string, attachments: SendAttachment[] = []): OllamaMessage {
  const images = attachments.filter(isInlineImage);
  const inline = attachments.filter((a) => !isInlineImage(a) && isText(a) && a.size <= INLINE_TEXT_MAX);
  const other = attachments.filter((a) => !images.includes(a) && !inline.includes(a));
  const parts = [text];
  for (const a of inline) parts.push(`File ${a.name}:\n\n\`\`\`\n${readFileSync(a.path, 'utf8')}\n\`\`\``);
  if (images.length) parts.push(`Attached images: ${images.map((a) => a.name).join(', ')}.`);
  if (other.length) parts.push(`Also attached, but you can't read these here: ${other.map((a) => a.name).join(', ')}.`);
  return { role: 'user', content: parts.join('\n\n'), ...(images.length ? { images: images.map(imageBase64) } : {}) };
}

export const OLLAMA_SYSTEM =
  'You are a local coding assistant in the Nightport app. You cannot run tools or see files unless their ' +
  'contents are in the conversation. Say so when you would need to see a file.';

async function* ndjson(body: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, unknown>> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) yield JSON.parse(line) as Record<string, unknown>;
    }
  }
  if (buf.trim()) yield JSON.parse(buf) as Record<string, unknown>;
}

const offline = (e: unknown) =>
  `Ollama isn't reachable at ${OLLAMA_URL}. Start Ollama and try again. (${e instanceof Error ? e.message : String(e)})`;

export class OllamaSession implements ProviderSession {
  private readonly messages: OllamaMessage[];
  private abort: AbortController | null = null;
  private model: string | null;
  private isAlive = true;
  /** For a model without tools: the entry that fits a message goes in front of it. */
  private readonly asides: Asides;

  constructor(
    private readonly opts: StartOptions,
    private readonly provider: OllamaProvider,
  ) {
    this.model = opts.model ?? null;
    this.asides = new Asides(opts.knowledge);
    this.messages = [{ role: 'system', content: this.system(true) }, ...(opts.history ?? [])];
    setTimeout(() => {
      this.opts.onEvent({
        kind: 'session',
        providerSessionId: '',
        model: this.model ?? undefined,
        credential: 'local',
        version: 'ollama',
      });
    }, 0);
  }

  get alive(): boolean {
    return this.isAlive;
  }

  private system(tools: boolean): string {
    const { preamble, teamRoleNote, knowledge, tier2, toolNote } = this.opts;
    const about = tools && tier2 ? [toolNote?.({ tools: true }), tier2.knowledge ? knowledge?.hint : ''] : [];
    return [OLLAMA_SYSTEM, preamble, ...about, teamRoleNote?.({ tools: false })].filter(Boolean).join('\n\n');
  }

  private emit(e: ChatEvent): void {
    this.opts.onEvent(e);
  }

  send(text: string, _messageId?: string, attachments: SendAttachment[] = []): void {
    void this.turn(text, attachments);
  }

  private async turn(text: string, attachments: SendAttachment[] = []): Promise<void> {
    const mark = this.messages.length;
    this.messages.push(ollamaUserMessage(text, attachments));
    const abort = new AbortController();
    this.abort = abort;
    let reply = '';
    try {
      const r = await this.provider.complete({
        messages: this.messages,
        model: this.model,
        signal: abort.signal,
        onDelta: (t) => {
          reply += t;
          this.emit({ kind: 'text-delta', text: t });
        },
        onNoTools: () => {
          this.messages[0] = { role: 'system', content: this.system(false) };
          const mine = this.messages[mark]!;
          mine.content = this.asides.before(mine.content, text);
        },
        tools: this.opts.tier2
          ? {
              deps: this.opts.tier2,
              scope: this.opts.scope,
              onStart: (id, name, input) => this.emit({ kind: 'tool-start', toolUseId: id, tool: name, input }),
              onEnd: (id, ok, out, unknown) => {
                if (unknown)
                  this.emit({
                    kind: 'denied',
                    toolUseId: id,
                    tool: 'unknown',
                    reason: 'There is no such tool.',
                    byRule: true,
                  });
                this.emit({ kind: 'tool-end', toolUseId: id, ok, output: out });
              },
            }
          : undefined,
      });
      if (r.text.trim()) this.emit({ kind: 'message', text: r.text, model: r.model });
      const contextMax = r.contextUsed ? await this.provider.contextLength(r.model) : null;
      this.emit({
        kind: 'usage',
        model: r.model,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        costUsd: 0,
        ...(r.contextUsed && contextMax ? { contextUsed: r.contextUsed, contextMax } : {}),
      });
      this.emit({ kind: 'done', reason: 'completed', isError: false });
    } catch (e) {
      if (abort.signal.aborted) {
        this.messages.length = mark + 1;
        if (reply) this.messages.push({ role: 'assistant', content: reply });
        this.emit({ kind: 'done', reason: 'interrupted', isError: false });
        return;
      }
      this.messages.length = mark;
      this.asides.failed();
      const message =
        e instanceof TypeError || /fetch failed|ECONNREFUSED/i.test(String(e))
          ? offline(e)
          : String(e instanceof Error ? e.message : e);
      this.emit({ kind: 'error', message });
      this.emit({ kind: 'done', reason: 'error', isError: true });
    } finally {
      this.abort = null;
    }
  }

  answerPermission(_requestId: string, _answer: PermissionAnswer): boolean {
    return false;
  }

  async interrupt(): Promise<void> {
    this.abort?.abort();
  }

  async setModel(model: string | null): Promise<void> {
    this.model = model;
  }

  async setEffort(_effort: EffortLevel | null): Promise<void> {}

  async setPermissionMode(): Promise<void> {}

  async rewind(): Promise<RewindPreview> {
    return {
      canRewind: false,
      error: 'Local models never change files, so there is nothing to rewind.',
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

export class OllamaProvider implements Provider {
  readonly id = 'ollama' as const;
  readonly statelessHistory = true;

  /**
   * The window a loaded model runs with (its num_ctx, from /api/ps), which is what fills up. Null
   * when Ollama doesn't say (an older version, or the model was already unloaded).
   */
  async contextLength(model: string): Promise<number | null> {
    try {
      const res = await fetch(`${OLLAMA_URL}/api/ps`, { signal: AbortSignal.timeout(2000) });
      if (!res.ok) return null;
      const body = (await res.json()) as { models?: { name?: string; model?: string; context_length?: unknown }[] };
      const m = body.models?.find((x) => x.name === model || x.model === model);
      return typeof m?.context_length === 'number' && m.context_length > 0 ? m.context_length : null;
    } catch {
      return null;
    }
  }
  /** Models that answered "does not support tools": asked without them from then on. */
  private readonly noTools = new Set<string>();

  /**
   * One reply, with the Tier 1 tool loop when tools are given: at most MAX_TOOL_CALLS calls, an
   * unknown tool name is refused, and a model without tool support is asked again without tools.
   * Appends the assistant's messages and tool results to `messages`.
   */
  async complete(o: {
    messages: OllamaMessage[];
    model?: string | null;
    signal?: AbortSignal;
    onDelta?(text: string): void;
    tools?: OllamaTools;
    /**
     * Called once, before the model is asked, when it gets no tools at all for this reply: none were
     * given, it takes none, or the reply's calls were used up before it came here.
     */
    onNoTools?(): void;
    /** Tool calls already made for this reply (by Claude through the API, before it fell back). */
    callsUsed?: number;
  }): Promise<Completion> {
    const model = o.model ?? (await this.defaultModel());
    if (!model)
      throw new Error(
        'No local AI model is installed yet. Download the free AI in Settings, Your AIs, or pick a model in Ollama.',
      );
    let calls = Math.max(0, o.callsUsed ?? 0);
    let input = 0;
    let output = 0;
    let context = 0;
    let told = false;
    let hadTools = false;
    for (;;) {
      const withTools = Boolean(o.tools) && calls < MAX_TOOL_CALLS && !this.noTools.has(model);
      if (!told && !withTools && !hadTools) {
        told = true;
        o.onNoTools?.();
      }
      const res = await fetch(`${OLLAMA_URL}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: o.messages,
          stream: true,
          ...(ANSWERS_AT_ONCE.has(model) ? { think: false } : {}),
          ...(withTools
            ? {
                tools: tier2ToolsFor(o.tools?.deps).map((t) => ({
                  type: 'function',
                  function: { name: t.name, description: t.description, parameters: t.schema },
                })),
              }
            : {}),
        }),
        signal: o.signal,
      });
      if (!res.ok || !res.body) {
        const detail = await res.text().catch(() => '');
        if (withTools && res.status === 400 && /support tools/i.test(detail)) {
          this.noTools.add(model);
          continue;
        }
        throw new Error(`Ollama answered ${res.status}: ${detail}`);
      }
      hadTools ||= withTools;
      let content = '';
      const toolCalls: NonNullable<OllamaMessage['tool_calls']> = [];
      for await (const chunk of ndjson(res.body)) {
        if (typeof chunk.error === 'string') throw new Error(chunk.error);
        const message = chunk.message as { content?: string; tool_calls?: OllamaMessage['tool_calls'] } | undefined;
        if (message?.content) {
          content += message.content;
          o.onDelta?.(message.content);
        }
        if (message?.tool_calls?.length) toolCalls.push(...message.tool_calls);
        if (chunk.done) {
          const p = typeof chunk.prompt_eval_count === 'number' ? chunk.prompt_eval_count : 0;
          const e = typeof chunk.eval_count === 'number' ? chunk.eval_count : 0;
          input += p;
          output += e;
          context = p + e;
        }
      }
      if (toolCalls.length && o.tools) {
        o.messages.push({ role: 'assistant', content, tool_calls: toolCalls });
        for (const call of toolCalls) {
          calls++;
          const id = `ollama_${randomUUID()}`;
          const name = String(call.function?.name ?? '');
          o.tools.onStart(id, name, call.function?.arguments);
          const r =
            calls > MAX_TOOL_CALLS
              ? { ok: false, text: `Only ${MAX_TOOL_CALLS} tool calls per reply. Answer now.` }
              : await runTier2Tool(name, call.function?.arguments, o.tools.deps, o.tools.scope);
          o.tools.onEnd(id, r.ok, r.text, 'unknown' in r ? r.unknown : undefined);
          o.messages.push({ role: 'tool', content: r.text, tool_name: name });
        }
        continue;
      }
      o.messages.push({ role: 'assistant', content });
      return { text: content, model, inputTokens: input, outputTokens: output, contextUsed: context || undefined };
    }
  }

  start(opts: StartOptions): ProviderSession {
    return new OllamaSession(opts, this);
  }

  async models(): Promise<ModelOption[]> {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
    const data = (await res.json()) as {
      models?: { name: string; details?: { parameter_size?: string; family?: string } }[];
    };
    return (data.models ?? []).map((m) => ({
      value: m.name,
      displayName: m.name,
      description: [m.details?.family, m.details?.parameter_size].filter(Boolean).join(', '),
      efforts: [],
    }));
  }

  async defaultModel(): Promise<string | null> {
    return (await this.models())[0]?.value ?? null;
  }

  async status(): Promise<{ ok: boolean; detail: string }> {
    try {
      const models = await this.models();
      return {
        ok: models.length > 0,
        detail: models.length
          ? `${models.length} model${models.length === 1 ? '' : 's'}: ${models.map((m) => m.value).join(', ')}`
          : 'Running, but no models pulled',
      };
    } catch (e) {
      return { ok: false, detail: offline(e) };
    }
  }

  async oneShot(prompt: string, opts: { model?: string | null }): Promise<string> {
    const model = opts.model ?? (await this.defaultModel());
    if (!model) throw new Error('No Ollama models are installed.');
    let res: Response;
    try {
      res = await fetch(`${OLLAMA_URL}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: OLLAMA_SYSTEM },
            { role: 'user', content: prompt },
          ],
          stream: false,
          ...(ANSWERS_AT_ONCE.has(model) ? { think: false } : {}),
        }),
      });
    } catch (e) {
      throw new Error(offline(e));
    }
    if (!res.ok) throw new Error(`Ollama answered ${res.status}: ${await res.text().catch(() => '')}`);
    const data = (await res.json()) as { message?: { content?: string } };
    return data.message?.content?.trim() ?? '';
  }
}

/**
 * The router's classifier on Ollama (Phase 10.5), tried first: it runs on this PC and costs
 * nothing. Structured output with the answer's schema; the router still checks it strictly.
 */
export function ollamaClassifier(ollama: OllamaProvider): Classifier {
  return {
    name: 'ollama',
    available: () => true,
    run: async (input, signal) => {
      const model = await ollama.defaultModel();
      if (!model) throw new Error('no Ollama model');
      const res = await fetch(`${OLLAMA_URL}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal,
        body: JSON.stringify({
          model,
          stream: false,
          format: CLASSIFIER_SCHEMA,
          // Thinking models (Qwen 3 and the like) reason first unless told not to: 16 seconds and
          // more on this PC, far past the 3-second limit, so every message fell back to the default tier.
          // Without it, 0.2 to 0.8 seconds. Models that don't think ignore it.
          think: false,
          options: { temperature: 0 },
          messages: [
            { role: 'system', content: CLASSIFIER_SYSTEM },
            { role: 'user', content: input },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Ollama ${res.status}`);
      const body = (await res.json()) as { message?: { content?: string } };
      return { text: body.message?.content ?? '' };
    },
  };
}
