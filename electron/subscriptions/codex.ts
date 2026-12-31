// Codex through the Codex SDK, which runs its own codex.exe signed in with `codex login` (ChatGPT plan).
// Codex changes files like Claude and Gemini.
// It can't ask on a card (the SDK has no approval requests), so its two modes are: Auto, no sandbox
// at all; Ask first, it writes in the project's parent folder and the chat's own folder, and
// anything else fails. Network on in both; no web search. Never touches the Codex credential.
import { goAheadNote } from '../chat/go-ahead';
import path from 'node:path';
import type { ThreadEvent, ThreadItem, ThreadOptions } from '@openai/codex-sdk';
import {
  isAutoMode,
  type ChatPermissionMode,
  type EffortLevel,
  type ModelOption,
  type PlanUsage,
  type RewindPreview,
} from '../shared/types';
import type {
  SendAttachment,
  ChatEvent,
  PermissionAnswer,
  Provider,
  ProviderSession,
  StartOptions,
} from '../providers/types';
import type { MemoryService } from '../memory/service';
import { Asides } from '../knowledge/chat';
import { ChatSeat, type PipeAccess } from '../chat/seat';
import { artifactsOf, chatFolderNote, isInlineImage, listFolderNote, withAttachments } from '../providers/attachments';
import { sharedMediaNote } from '../chat/shared-media';
import { askedAt, keepReading } from './plan-reading';
import { NoAnswerError, codexModelOptions, codexPlanUsage, listCodexModels, readCodexLimits } from './codex-models';

type CodexSdk = typeof import('@openai/codex-sdk');
let sdk: Promise<CodexSdk> | null = null;
const loadCodex = (): Promise<CodexSdk> => (sdk ??= import('@openai/codex-sdk'));

/** What to do when there is no Codex program: the SDK's own message is about an npm package. */
export const CODEX_NOT_FOUND =
  "Codex isn't installed. Install the Codex app, or run npm i -g @openai/codex, then send again.";

/** The SDK's Codex, with that message when it can't find a Codex program. */
function openCodex(Codex: CodexSdk['Codex'], options: ConstructorParameters<CodexSdk['Codex']>[0]) {
  try {
    return new Codex(options);
  } catch (err) {
    if (err instanceof Error && /Unable to locate Codex CLI/.test(err.message)) throw new Error(CODEX_NOT_FOUND);
    throw err;
  }
}

const EFFORT: Record<EffortLevel, ThreadOptions['modelReasoningEffort']> = {
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'max',
};

/**
 * Codex thread options. No approvals (Codex can't ask). Read-only only
 * for a caller that says so (a review). Auto: no sandbox. Ask first: it writes in the project's
 * parent folder and in [writable] (the chat's artifacts folder); anything else fails. Network on
 * when it edits; no web search.
 */
/** The environment for Codex on one of my accounts: this process's, with that account's CODEX_HOME. */
export function codexEnv(home: string, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (typeof v === 'string') out[k] = v;
  out.CODEX_HOME = home;
  return out;
}

export function threadOptions(
  cwd: string,
  model?: string | null,
  effort?: EffortLevel | null,
  readOnly = true,
  mode: ChatPermissionMode = 'default',
  writable: string[] = [],
  ultra = false,
): ThreadOptions {
  const parent = path.dirname(cwd);
  const extra = [...(parent !== cwd ? [parent] : []), ...writable];
  return {
    workingDirectory: cwd,
    model: model ?? undefined,
    modelReasoningEffort: ultra ? 'ultra' : effort ? EFFORT[effort] : undefined,
    sandboxMode: readOnly ? 'read-only' : isAutoMode(mode) ? 'danger-full-access' : 'workspace-write',
    approvalPolicy: 'never',
    networkAccessEnabled: !readOnly,
    webSearchMode: 'disabled',
    skipGitRepoCheck: true,
    ...(!readOnly && !isAutoMode(mode) && extra.length ? { additionalDirectories: extra } : {}),
  };
}

/**
 * An MCP tool's name for the chat's steps. Nightport's own are named as Claude's are, and a Settings
 * server's tool it passes on (`github__create_issue`) as that server's (mcp__github__create_issue).
 */
export function codexToolName(server: string, tool: string): string {
  if (server !== 'switchboard') return `${server}.${tool}`;
  const i = tool.indexOf('__');
  return i > 0 ? `mcp__${tool.slice(0, i)}__${tool.slice(i + 2)}` : `mcp__switchboard__${tool}`;
}

const toolOf = (item: ThreadItem): { tool: string; input: unknown } | null => {
  switch (item.type) {
    case 'command_execution':
      return { tool: 'Shell', input: { command: item.command } };
    case 'file_change':
      return { tool: 'Patch', input: { changes: item.changes } };
    case 'mcp_tool_call':
      // Nightport's own tools are named as Claude's are, so the chat labels and shows them the same way.
      return { tool: codexToolName(item.server, item.tool), input: item.arguments };
    case 'web_search':
      return { tool: 'WebSearch', input: { query: item.query } };
    default:
      return agentStep(item);
  }
};

/** Codex starting or waiting for agents of its own (Ultra). Its SDK sends these steps and has no type for them. */
function agentStep(item: { type: string }): { tool: string; input: unknown } | null {
  if (item.type !== 'collab_tool_call') return null;
  const { tool, prompt } = item as { tool?: unknown; prompt?: unknown };
  const task = typeof prompt === 'string' ? prompt.trim().split('\n')[0]!.slice(0, 200) : '';
  return { tool: 'Agent', input: { description: task || (tool === 'wait' ? 'Waiting for its agents' : 'Its agents') } };
}

/** Maps Codex SDK thread events onto ChatEvents. Stateful per turn (streamed message text). */
/** What a read-only sandbox says when a command tries to write. */
const SANDBOX_REFUSAL = /read-only file system|access is denied|permission denied|operation not permitted|sandbox/i;

export class CodexMapper {
  private seenText = new Map<string, number>();
  /** Something failed because Codex may not edit, this turn. */
  private refusedWrite = false;

  /**
   * readOnly: say so on the notice line when a write fails, with the switch that allows it; lookOnly:
   * this chat only looks, whatever my setting says, so there is no switch.
   */
  constructor(
    private readonly readOnly = false,
    private readonly lookOnly = false,
  ) {}
  private started = new Set<string>();

  map(e: ThreadEvent, model?: string | null): ChatEvent[] {
    switch (e.type) {
      case 'thread.started':
        return [
          {
            kind: 'session',
            providerSessionId: e.thread_id,
            model: model ?? undefined,
            credential: 'codex login',
            version: 'codex',
          },
        ];
      case 'item.started':
      case 'item.updated':
      case 'item.completed':
        return this.item(e.type, e.item, model);
      case 'turn.completed':
        return [
          ...(this.refusedWrite
            ? [
                this.lookOnly
                  ? {
                      kind: 'notice' as const,
                      text: "Codex can't change files or run commands that do here: it only looks.",
                    }
                  : {
                      kind: 'notice' as const,
                      text: "Codex can't change files or run commands that do: editing is off for Codex.",
                      action: { kind: 'allow-editing' as const, provider: 'codex' as const },
                    },
              ]
            : []),
          {
            kind: 'usage',
            model: model ?? undefined,
            // Codex's input already holds the cached part and its output the reasoning: fresh input
            // is the rest, and the cache goes in its own fields.
            inputTokens: Math.max(0, e.usage.input_tokens - e.usage.cached_input_tokens),
            outputTokens: e.usage.output_tokens,
            cacheReadTokens: e.usage.cached_input_tokens,
            cacheWriteTokens: e.usage.cache_write_input_tokens ?? 0,
            costUsd: 0,
          },
          { kind: 'done', reason: 'completed', isError: false },
        ];
      case 'turn.failed':
        return [
          { kind: 'error', message: `Codex: ${e.error.message}` },
          { kind: 'done', reason: 'error', isError: true },
        ];
      case 'error':
        return [{ kind: 'error', message: `Codex: ${e.message}` }];
      default:
        return [];
    }
  }

  private item(
    phase: 'item.started' | 'item.updated' | 'item.completed',
    item: ThreadItem,
    model?: string | null,
  ): ChatEvent[] {
    if (item.type === 'agent_message') {
      const seen = this.seenText.get(item.id) ?? 0;
      const out: ChatEvent[] = [];
      if (item.text.length > seen) {
        out.push({ kind: 'text-delta', text: item.text.slice(seen) });
        this.seenText.set(item.id, item.text.length);
      }
      if (phase === 'item.completed' && item.text.trim())
        out.push({ kind: 'message', text: item.text, model: model ?? undefined });
      return out;
    }
    if (item.type === 'error')
      return phase === 'item.completed' ? [{ kind: 'error', message: `Codex: ${item.message}` }] : [];
    const tool = toolOf(item);
    if (!tool) return [];
    const out: ChatEvent[] = [];
    if (!this.started.has(item.id)) {
      this.started.add(item.id);
      out.push({ kind: 'tool-start', toolUseId: item.id, tool: tool.tool, input: tool.input });
    }
    if (phase === 'item.completed') {
      let ok = true;
      let output = '';
      if (item.type === 'command_execution') {
        ok = item.status === 'completed' && (item.exit_code ?? 0) === 0;
        output = item.aggregated_output;
      } else if (item.type === 'file_change') {
        ok = item.status === 'completed';
        output = item.changes.map((c) => `${c.kind} ${c.path}`).join('\n');
      } else if (item.type === 'mcp_tool_call') {
        ok = item.status === 'completed' && !item.error;
        output = item.error?.message ?? JSON.stringify(item.result?.content ?? '');
      }
      if (!ok && this.readOnly && (item.type === 'file_change' || SANDBOX_REFUSAL.test(output)))
        this.refusedWrite = true;
      out.push({ kind: 'tool-end', toolUseId: item.id, ok, output });
    }
    return out;
  }
}

export class CodexSession implements ProviderSession {
  private thread: Awaited<ReturnType<CodexSession['makeThread']>> | null = null;
  private abort: AbortController | null = null;
  private model: string | null;
  private effort: EffortLevel | null;
  private ultra: boolean;
  private mode: ChatPermissionMode;
  private isAlive = true;
  /** Codex's own id for this chat: a thread made again (another model or effort) carries on from it. */
  private threadId: string | null;
  private notesSent: boolean;
  private readonly asides: Asides;
  /**
   * The hint for a conversation that began before it existed: it goes with the next message, once.
   * With no tool server (Node isn't there) each message brings the entry that fits it instead.
   */
  private hintDue: boolean;
  /**
   * Its seat on Nightport's pipe, in a chat (not a one-off answer): the other chats, and the MCP
   * servers from Settings. Cards for what needs my OK come from it.
   */
  private readonly seat: ChatSeat | null;

  constructor(
    private readonly opts: StartOptions,
    private readonly memory?: MemoryService,
    /** Where Codex is, asked as a thread is made. */
    private readonly program?: () => Promise<string | undefined>,
    pipe?: PipeAccess,
  ) {
    this.model = opts.model ?? null;
    this.effort = opts.effort ?? null;
    this.ultra = opts.ultra ?? false;
    this.mode = opts.permissionMode;
    this.threadId = opts.resume ?? null;
    this.notesSent = Boolean(opts.resume);
    this.asides = new Asides(opts.knowledge);
    this.hintDue = opts.knowledge?.unheard ?? false;
    this.seat =
      pipe && opts.scope.chatId !== undefined
        ? new ChatSeat(pipe, opts.scope.chatId, (e) => opts.onEvent(e), opts.scope.projectId)
        : null;
  }

  get alive(): boolean {
    return this.isAlive;
  }

  private async makeThread() {
    const { Codex } = await loadCodex();
    const program = await this.program?.();
    const server = this.memory?.serverCommand(this.opts.scope, 'codex');
    // The crew tools and my Settings servers reach Nightport over its pipe with this chat's key;
    // message_chat can wait up to 10 minutes for the other chat, past Codex's usual 60-second limit.
    const crewKey = server && this.seat ? this.seat.register() : null;
    // Codex (0.169) refuses an MCP tool that would need approval when approvals are off, which they
    // are here (D1). Nightport's own tools are approved at Codex's level: they read, propose a note
    // that waits for my approval, ask the local model, or wait for my OK on Nightport's own card
    // (message_chat, and a Settings tool not marked read-only). My other Codex servers keep their own
    // settings.
    const base = { command: server?.command ?? '', default_tools_approval_mode: 'approve' };
    const switchboard: Record<string, string | number | string[] | Record<string, string>> | null = !server
      ? null
      : crewKey
        ? {
            ...base,
            args: [...server.args, '--crew', this.seat!.address],
            env: { NIGHTPORT_CREW_KEY: crewKey },
            tool_timeout_sec: 660,
          }
        : { ...base, args: server.args, tool_timeout_sec: 60 };
    // A chat on one of my Codex accounts runs with that account's CODEX_HOME. The SDK's env replaces
    // the process's, so it is the process's own plus that one.
    const home = this.opts.configDir ?? null;
    const codex = openCodex(Codex, {
      codexPathOverride: program,
      config: switchboard ? { mcp_servers: { switchboard } } : undefined,
      ...(home ? { env: codexEnv(home) } : {}),
    });
    const artifacts = [
      ...(this.opts.chatFolder ? [artifactsOf(this.opts.chatFolder)] : []),
      ...(this.opts.listFolder?.shared ? [this.opts.listFolder.shared] : []),
      ...(this.opts.sharedMedia ? [this.opts.sharedMedia] : []),
    ];
    const options = threadOptions(
      this.opts.cwd,
      this.model,
      this.effort,
      this.opts.readOnly,
      this.mode,
      artifacts,
      this.ultra,
    );
    return this.threadId ? codex.resumeThread(this.threadId, options) : codex.startThread(options);
  }

  send(text: string, _messageId?: string, attachments: SendAttachment[] = []): void {
    void this.turn(text, attachments);
  }

  private async turn(text: string, attachments: SendAttachment[] = []): Promise<void> {
    const abort = new AbortController();
    this.abort = abort;
    const mapper = new CodexMapper(this.opts.readOnly, this.opts.lookOnly);
    let done = false;
    try {
      this.thread ??= await this.makeThread();
      const server = this.memory?.serverCommand(this.opts.scope, 'codex');
      const tools = Boolean(server);
      // The other chats are reached through that server too: without Node there is no way to them.
      const chats = tools && this.seat !== null;
      const hint = tools ? (this.opts.knowledge?.hint ?? '') : '';
      const preamble = this.notesSent
        ? this.hintDue
          ? hint
          : ''
        : [
            this.opts.preamble,
            this.opts.toolNote?.({ tools, chats, askLocal: server?.args.includes('--ask-local') }),
            hint,
            tools ? this.opts.skills?.note : '',
            chatFolderNote(this.opts.chatFolder, !this.opts.readOnly, !this.opts.readOnly),
            sharedMediaNote(this.opts.sharedMedia, !this.opts.readOnly),
            listFolderNote(this.opts.listFolder, chats),
            chats ? goAheadNote(this.opts.goAheadCode) : '',
            this.opts.teamRoleNote?.({ tools, chats }) ?? '',
            this.opts.recap,
          ]
            .filter(Boolean)
            .join('\n\n');
      this.notesSent = true;
      this.hintDue = false;
      const own = withAttachments(text, attachments);
      const body = tools ? own : this.asides.before(own, text);
      const prompt = preamble ? `${preamble}\n\n${body}` : body;
      const images = attachments.filter(isInlineImage);
      const input = images.length
        ? [
            { type: 'text' as const, text: prompt },
            ...images.map((a) => ({ type: 'local_image' as const, path: a.path })),
          ]
        : prompt;
      const { events } = await this.thread.runStreamed(input, { signal: abort.signal });
      for await (const e of events) {
        if (e.type === 'thread.started') this.threadId = e.thread_id;
        for (const ev of mapper.map(e, this.model)) {
          if (ev.kind === 'done') done = true;
          this.opts.onEvent(ev);
        }
      }
    } catch (e) {
      if (abort.signal.aborted) {
        if (!done) this.opts.onEvent({ kind: 'done', reason: 'interrupted', isError: false });
        return;
      }
      const message = e instanceof Error ? e.message : String(e);
      this.opts.onEvent({
        kind: 'error',
        message: /not logged in|login|unauthorized|401/i.test(message)
          ? "Codex isn't signed in. In a terminal, run `npx @openai/codex login`, sign in with ChatGPT, then try again."
          : `Codex stopped: ${message}`,
      });
      if (!done) this.opts.onEvent({ kind: 'done', reason: 'error', isError: true });
      return;
    } finally {
      this.abort = null;
    }
    if (!done) this.opts.onEvent({ kind: 'done', reason: 'completed', isError: false });
  }

  answerPermission(requestId: string, answer: PermissionAnswer): boolean {
    return this.seat?.answer(requestId, answer) ?? false;
  }

  async interrupt(): Promise<void> {
    this.seat?.declineAll();
    this.abort?.abort();
  }

  async setModel(model: string | null): Promise<void> {
    this.model = model;
    this.thread = null; // Thread options are fixed per thread; the next turn resumes with the new ones.
  }

  async setEffort(effort: EffortLevel | null, ultra = false): Promise<void> {
    this.effort = effort;
    this.ultra = ultra;
    this.thread = null;
  }

  async setPermissionMode(mode: ChatPermissionMode): Promise<void> {
    this.mode = mode;
    this.thread = null; // Thread options are fixed per thread; the next turn resumes with the new ones.
  }

  async rewind(): Promise<RewindPreview> {
    return {
      canRewind: false,
      error: "Codex chats can't rewind files: Codex keeps no checkpoints of its edits.",
      filesChanged: [],
      insertions: 0,
      deletions: 0,
    };
  }

  close(): void {
    this.isAlive = false;
    this.seat?.close();
    this.abort?.abort();
  }
}

/** How long a Codex that didn't say its limits is left alone, unless they are asked for afresh. */
const PLAN_RETRY_MS = 2 * 60_000;

/** Codex saying that nobody is signed in with a plan, among the errors it gives for its limits. */
const SIGNED_OUT = /authentication required|not logged in|unauthorized|\b401\b|sign in again/i;

const noCodex = (): PlanUsage => ({
  available: false,
  plan: null,
  windows: [],
  note: 'Codex is not available.',
  checkedAt: Date.now(),
});

export class CodexProvider implements Provider {
  readonly id = 'codex' as const;

  constructor(
    private readonly memory?: MemoryService,
    /** The Codex program, or how to find it (asked each time, so one installed later is used). */
    private readonly codex?: string | (() => Promise<string | null>),
    private readonly pipe?: PipeAccess,
  ) {}

  private readonly program = async (): Promise<string | undefined> =>
    (typeof this.codex === 'function' ? await this.codex() : this.codex) ?? undefined;

  start(opts: StartOptions): ProviderSession {
    return new CodexSession(opts, this.memory, this.program, this.pipe);
  }

  private modelList: { at: number; list: Promise<ModelOption[]> } | null = null;

  /**
   * Codex's own list for this sign-in (`model/list` from its app server), kept for 10 minutes.
   * If Codex can't answer, the picker keeps "Default model" (Codex's choice from its config).
   */
  async models(): Promise<ModelOption[]> {
    const command = await this.program();
    if (!command) return [];
    if (!this.modelList || Date.now() - this.modelList.at > 10 * 60_000) {
      const list = listCodexModels({ command, args: ['app-server'] }).then(codexModelOptions);
      this.modelList = { at: Date.now(), list };
      // A failure isn't kept: the next look asks again.
      list.catch(() => {
        if (this.modelList?.list === list) this.modelList = null;
      });
    }
    const pending = this.modelList;
    const models = await pending.list.catch(() => []);
    if (!models.length && this.modelList === pending) this.modelList = null;
    return models;
  }

  /**
   * Each account's plan (by its CODEX_HOME; '' for the codex command's own): the last reading, the
   * question on its way (whoever asks meanwhile gets its answer too), and the last question when no
   * answer came in time: without it, a Codex that hangs is started at every turn. One that says no at
   * once (not signed in) is asked again, so signing in shows right away.
   */
  private readonly plans = new Map<
    string,
    { plan: PlanUsage | null; ask: Promise<PlanUsage> | null; failed: { at: number; error: unknown } | null }
  >();

  private planFor(home: string | null) {
    const known = this.plans.get(home ?? '');
    if (known) return known;
    const fresh = { plan: null, ask: null, failed: null };
    this.plans.set(home ?? '', fresh);
    return this.plans.get(home ?? '')!;
  }

  /** The ChatGPT plan's 5-hour and weekly limits, as Codex reports them (account/rateLimits/read). */
  async planUsage(maxAgeMs: number, home: string | null = null): Promise<PlanUsage> {
    const own = this.planFor(home);
    if (own.plan && Date.now() - askedAt(own.plan) < maxAgeMs) return own.plan;
    if (own.ask) return own.ask;
    if (own.failed && Date.now() - own.failed.at < Math.min(maxAgeMs, PLAN_RETRY_MS)) {
      const { error } = own.failed;
      if (!(await this.program())) return noCodex();
      return this.lastGood(home, error);
    }
    own.ask = this.askPlan(home).finally(() => (own.ask = null));
    return own.ask;
  }

  private async askPlan(home: string | null): Promise<PlanUsage> {
    const command = await this.program();
    if (!command) return noCodex();
    const own = this.planFor(home);
    try {
      const limits = await readCodexLimits({
        command,
        args: ['app-server'],
        ...(home ? { env: codexEnv(home) } : {}),
      });
      own.failed = null;
      return (own.plan = keepReading(own.plan, codexPlanUsage(limits)));
    } catch (error) {
      own.failed = error instanceof NoAnswerError ? { at: Date.now(), error } : null;
      // Signed out is an answer, and those numbers go. Anything else (offline, a server's error) isn't one.
      if (SIGNED_OUT.test(error instanceof Error ? error.message : String(error))) {
        own.plan = null;
        throw error;
      }
      return this.lastGood(home, error);
    }
  }

  /** No answer this once: the last reading stands while it still says something, else the error does. */
  private lastGood(home: string | null, error: unknown): PlanUsage {
    const none: PlanUsage = { available: false, plan: null, windows: [], note: null, checkedAt: Date.now() };
    const kept = keepReading(this.planFor(home).plan, none);
    if (!kept.available) throw error;
    return kept;
  }

  lastPlanUsage(home: string | null = null): PlanUsage | null {
    return this.plans.get(home ?? '')?.plan ?? null;
  }

  async oneShot(prompt: string, opts: { cwd: string; model?: string | null }): Promise<string> {
    const { Codex } = await loadCodex();
    const thread = openCodex(Codex, { codexPathOverride: await this.program() }).startThread(
      threadOptions(opts.cwd, opts.model),
    );
    const turn = await thread.run(prompt);
    return turn.finalResponse.trim();
  }
}
