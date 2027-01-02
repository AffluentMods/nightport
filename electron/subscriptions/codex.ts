// Codex through the Codex SDK, which runs its own codex.exe signed in with `codex login` (ChatGPT plan).
// Codex changes files like Claude and Gemini.
// It can't ask on a card (the SDK has no approval requests), so its two modes are: Auto, no sandbox
// at all; Ask first, it writes in the project's parent folder and the chat's own folder, and
// anything else fails. Network on in both; no web search. Never touches the Codex credential.
// On Looks only its sandbox is read-only, and on Windows, where that lets deletes through, it has no shell at all.
// What Windows needs for each level is in codex-windows.ts.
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
import { appFamily, chatFamily, type Family, inFamily, whenNoted } from '../process-tree';
import { askedAt, keepReading } from './plan-reading';
import type { StepCopies } from '../edition-layer';
import { STEP_KEY, STEP_PIPE } from '../undo/step-names';
import { CodexSteps, type Reach } from './codex-hook';
import { LOOKS_NOTE, ReadingTools, WORKS_NOTE } from './codex-reading';
import { NO_SHELL, OUR_SANDBOX, ownTemp, type Protection, protection, settingsStamp } from './codex-windows';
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

/** The chat's key on Nightport's pipe, as its tool server reads it (memory/stdio-server.ts). */
const CREW_KEY = 'NIGHTPORT_CREW_KEY';
/** What is set for each Codex anew, and never taken from Nightport's own environment. */
const OURS = new Set([CREW_KEY, STEP_PIPE, STEP_KEY]);

const WINDOWS = process.platform === 'win32';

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
/**
 * The environment for Codex: this process's (the SDK's own option replaces all of it), with the CODEX_HOME of one of
 * my accounts and the chat's key on Nightport's pipe when there are any.
 */
export function codexEnv(
  home: string | null,
  env: NodeJS.ProcessEnv = process.env,
  crewKey: string | null = null,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (typeof v === 'string' && !OURS.has(k)) out[k] = v;
  if (home) out.CODEX_HOME = home;
  if (crewKey) out[CREW_KEY] = crewKey;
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
  // On Looks only the sandbox holds it to that: it has no questions to ask, so nothing else would.
  const looks = readOnly || mode === 'plan';
  const parent = path.dirname(cwd);
  const extra = [...(parent !== cwd ? [parent] : []), ...writable];
  return {
    workingDirectory: cwd,
    model: model ?? undefined,
    modelReasoningEffort: ultra ? 'ultra' : effort ? EFFORT[effort] : undefined,
    sandboxMode: looks ? 'read-only' : isAutoMode(mode) ? 'danger-full-access' : 'workspace-write',
    approvalPolicy: 'never',
    networkAccessEnabled: !looks,
    webSearchMode: 'disabled',
    skipGitRepoCheck: true,
    ...(!looks && !isAutoMode(mode) && extra.length ? { additionalDirectories: extra } : {}),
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
const SANDBOX_REFUSAL =
  /read-only file system|access is denied|access to the path .{1,400} is denied|permission denied|operation not permitted|sandbox/i;

export class CodexMapper {
  private seenText = new Map<string, number>();
  /** Something failed because Codex may not edit, this turn. */
  private refusedWrite = false;

  /**
   * readOnly: say so on the notice line when a write fails, with the switch that allows it; lookOnly:
   * this chat only looks, whatever my setting says, so there is no switch. `within`: the folder it may
   * change files in, when it may in one.
   */
  constructor(
    private readonly readOnly = false,
    private readonly lookOnly = false,
    private readonly within: string | null = null,
  ) {}

  /** Codex refused a step, which none of its events tells of. */
  refused(): void {
    this.refusedWrite = true;
  }

  private refusal(): ChatEvent {
    if (this.lookOnly)
      return { kind: 'notice', text: "ChatGPT can't change files or run commands that do here: it only looks." };
    if (this.readOnly)
      return {
        kind: 'notice',
        text: "ChatGPT can't change files or run commands that do: editing is off for ChatGPT.",
        action: { kind: 'allow-editing', provider: 'codex' },
      };
    return {
      kind: 'notice',
      text: this.within
        ? `A step of ChatGPT was refused. On "Stays in the folder" it may change files in ${this.within} and in its chat folder, and nowhere else.`
        : "A step of ChatGPT was refused by ChatGPT's own program, so it wasn't done.",
    };
  }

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
          ...(this.refusedWrite ? [this.refusal()] : []),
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
          { kind: 'error', message: `ChatGPT: ${e.error.message}` },
          { kind: 'done', reason: 'error', isError: true },
        ];
      case 'error':
        return [{ kind: 'error', message: `ChatGPT: ${e.message}` }];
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
    if (item.type === 'todo_list') {
      let sawActive = false;
      const steps = item.items
        .map((t) => {
          const text = typeof t.text === 'string' ? t.text.trim() : '';
          if (!text) return null;
          const status: 'completed' | 'in_progress' | 'pending' = t.completed
            ? 'completed'
            : !sawActive && phase !== 'item.completed'
              ? ((sawActive = true), 'in_progress')
              : 'pending';
          return { text, doing: null, status };
        })
        .filter((s): s is { text: string; doing: null; status: 'completed' | 'in_progress' | 'pending' } => s !== null);
      return [{ kind: 'plan', steps }];
    }
    if (item.type === 'error')
      return phase === 'item.completed' ? [{ kind: 'error', message: `ChatGPT: ${item.message}` }] : [];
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
      const held = this.readOnly || this.within !== null;
      if (!ok && held && ((this.readOnly && item.type === 'file_change') || SANDBOX_REFUSAL.test(output)))
        this.refusedWrite = true;
      out.push({ kind: 'tool-end', toolUseId: item.id, ok, output });
    }
    return out;
  }
}

/** What a chat's steps need for undo: where they are told, and the program Codex runs before each. */
export interface UndoSteps {
  steps?: StepCopies;
  hook?: string;
}

/** So long after a step is let go, a Codex that tells nothing of it is still getting its folders ready. */
const SETTING_UP_MS = 12_000;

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
  /** Its Codex (one each turn), and what that starts. */
  private readonly family: Family;
  /** A copy before each of its steps, for undo, and which of them Codex refused. */
  private readonly steps: CodexSteps | null;
  /** What it reads with while it only looks, on Windows. */
  private readonly reading: ReadingTools;
  /** What the AI was last told about its tools: that it only reads, or that it works. */
  private toldLooks = false;
  /** Whose sandbox this thread has on Windows, and the settings file it was asked of. */
  private sandbox: { is: Protection; stamp: string } | null = null;
  /** What was said in the chat already, once for each session. */
  private readonly saidOnce = new Set<string>();
  private settingUp: NodeJS.Timeout | null = null;
  /** A step of it ran since this session started: its folders are ready. */
  private ready = false;

  constructor(
    private readonly opts: StartOptions,
    private readonly memory?: MemoryService,
    /** Where Codex is, asked as a thread is made. */
    private readonly program?: () => Promise<string | undefined>,
    pipe?: PipeAccess,
    undo?: UndoSteps,
  ) {
    this.family = chatFamily(opts.scope.chatId);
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
        ? new ChatSeat(
            pipe,
            opts.scope.chatId,
            (e) => opts.onEvent(e),
            opts.scope.projectId,
            // By its level now, not the turn's: a setting of Looks only ends the turn at once anyway.
            () => (this.noShell ? this.reading : null),
          )
        : null;
    this.reading = new ReadingTools(
      opts.cwd,
      [
        path.dirname(opts.cwd),
        opts.chatFolder,
        opts.listFolder?.dir,
        opts.listFolder?.shared,
        opts.sharedMedia,
        ...(opts.projectFolders ?? []),
      ],
      opts.denyRules ?? [],
    );
    this.steps =
      undo && opts.scope.chatId !== undefined
        ? new CodexSteps({
            chatId: opts.scope.chatId,
            cwd: opts.cwd,
            steps: undo.steps,
            script: undo.hook,
            pipe,
            goes: (command) => this.goes(command),
          })
        : null;
  }

  /** It changes nothing: a setting of this chat's, or its level. */
  private get looks(): boolean {
    return this.opts.readOnly || this.mode === 'plan';
  }

  /** On Windows no sandbox of Codex's that we may use holds deletes, so there it gets no shell while it looks. */
  private get noShell(): boolean {
    return WINDOWS && this.looks;
  }

  private say(text: string): void {
    if (this.saidOnce.has(text)) return;
    this.saidOnce.add(text);
    this.opts.onEvent({ kind: 'notice', text });
  }

  /**
   * Before its first command on our sandbox Codex opens every file of the folders it may write in, which takes long
   * in a big one, and tells of the command only after that.
   */
  private goes(command: boolean): void {
    if (!command || this.ready || this.settingUp || this.sandbox?.is !== 'ours') return;
    this.settingUp = setTimeout(
      () =>
        this.say(
          'Windows is getting the folders ready for the first command of ChatGPT. With very many files in them this can take some minutes. It happens once.',
        ),
      SETTING_UP_MS,
    );
  }

  private stopWaiting(): void {
    if (this.settingUp) clearTimeout(this.settingUp);
    this.settingUp = null;
  }

  /** The folders besides the project's parent that it may write in. */
  private get writable(): string[] {
    const { chatFolder, listFolder, sharedMedia } = this.opts;
    return [chatFolder ? artifactsOf(chatFolder) : null, listFolder?.shared, sharedMedia].filter((d): d is string =>
      Boolean(d),
    );
  }

  private get reach(): Reach {
    if (this.looks) return 'looks';
    return { within: isAutoMode(this.mode) ? null : [path.dirname(this.opts.cwd), ...this.writable] };
  }

  /** What its level needs on Windows, for this run only: on its command line and in its environment. */
  private async forWindows(program: string | undefined, env: Record<string, string>) {
    this.sandbox = null;
    if (!WINDOWS) return { flags: [], env: {} };
    if (this.noShell) return { flags: [NO_SHELL], env: {} };
    if (isAutoMode(this.mode) || !program) return { flags: [], env: {} };
    const stamp = settingsStamp(env);
    const is = await protection({ program, cwd: this.opts.cwd, env });
    this.sandbox = { is, stamp };
    if (is === 'none')
      this.say(
        "Windows' protection for ChatGPT is not set up, and Nightport could not turn it on for this chat. ChatGPT may not be able to change files or run commands here. Send again, or set it up in the Codex app.",
      );
    return is === 'ours' ? { flags: [OUR_SANDBOX], env: ownTemp() } : { flags: [], env: {} };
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
            // By name only: what is set here ends up on Codex's command line, which every program can read.
            env_vars: [CREW_KEY],
            tool_timeout_sec: 660,
          }
        : { ...base, args: server.args, tool_timeout_sec: 60 };
    // A chat on one of my Codex accounts runs with that account's CODEX_HOME.
    const env = codexEnv(this.opts.configDir ?? null, process.env, crewKey);
    const [hook, own] = [(await this.steps?.start(program, env)) ?? null, await this.forWindows(program, env)];
    // Codex gives its own environment to the commands it runs: for them the keys and the way to them are empty.
    const empty = { ...(crewKey ? { [CREW_KEY]: '' } : {}), ...(hook ? { [STEP_KEY]: '', [STEP_PIPE]: '' } : {}) };
    const overrides = [...(hook?.flags ?? []), ...own.flags];
    const codex = openCodex(Codex, {
      codexPathOverride: program,
      config: {
        ...(switchboard ? { mcp_servers: { switchboard } } : {}),
        ...(Object.keys(empty).length ? { shell_environment_policy: { set: empty } } : {}),
      },
      ...(overrides.length ? { configOverrides: overrides } : {}),
      env: { ...env, ...own.env, ...hook?.env },
    });
    const options = threadOptions(
      this.opts.cwd,
      this.model,
      this.effort,
      this.opts.readOnly,
      this.mode,
      this.writable,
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
    const { looks, noShell } = this;
    const stays = !looks && !isAutoMode(this.mode);
    const mapper = new CodexMapper(
      looks,
      this.opts.lookOnly || this.mode === 'plan',
      stays ? path.dirname(this.opts.cwd) : null,
    );
    let done = false;
    const told = new Set<string>();
    this.steps?.begins(this.threadId, this.reach);
    // They may have chosen a sandbox of their own since, or there may be one now where there was none.
    const { sandbox } = this;
    if (sandbox && sandbox.is !== 'theirs')
      if (sandbox.is === 'none' || sandbox.stamp !== settingsStamp(codexEnv(this.opts.configDir ?? null)))
        this.thread = null;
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
            chatFolderNote(this.opts.chatFolder, !looks, !looks),
            sharedMediaNote(this.opts.sharedMedia, !looks),
            listFolderNote(this.opts.listFolder, chats),
            chats ? goAheadNote(this.opts.goAheadCode) : '',
            this.opts.teamRoleNote?.({ tools, chats }) ?? '',
            this.opts.recap,
          ]
            .filter(Boolean)
            .join('\n\n');
      this.notesSent = true;
      this.hintDue = false;
      const level = noShell && !this.toldLooks && chats ? LOOKS_NOTE : !noShell && this.toldLooks ? WORKS_NOTE : '';
      this.toldLooks = noShell && chats;
      if (noShell && !chats)
        this.say(
          "ChatGPT can't open files in this chat. On Windows it reads with tools of Nightport while it only looks, and those need Node.js. Install it from nodejs.org, then start Nightport again. It can still answer.",
        );
      const own = withAttachments(text, attachments);
      const body = tools ? own : this.asides.before(own, text);
      const prompt = [preamble, level, body].filter(Boolean).join('\n\n');
      const images = attachments.filter(isInlineImage);
      const input = images.length
        ? [
            { type: 'text' as const, text: prompt },
            ...images.map((a) => ({ type: 'local_image' as const, path: a.path })),
          ]
        : prompt;
      const { events } = await this.thread.runStreamed(input, { signal: abort.signal });
      // The SDK starts Codex when the first event is asked for, and keeps it to itself.
      const heard: AsyncIterable<ThreadEvent> = {
        [Symbol.asyncIterator]: () => ({
          next: () => inFamily(this.family, () => events.next()),
          return: () => events.return(undefined),
        }),
      };
      for await (const e of heard) {
        this.opts.onSign?.();
        if (e.type === 'thread.started') {
          this.threadId = e.thread_id;
          this.steps?.heard(e.thread_id);
        }
        if ((e.type === 'item.started' || e.type === 'item.completed') && !told.has(e.item.id)) {
          const { item } = e;
          if (item.type === 'command_execution' || item.type === 'file_change') {
            told.add(item.id);
            this.steps?.told(
              item.type === 'file_change' ? { files: item.changes.map((c) => c.path) } : { command: item.command },
            );
            this.ready = true;
            this.stopWaiting();
          }
          // It was given no shell. If a Codex ever runs a command all the same, it doesn't go on.
          if (noShell && item.type === 'command_execution') {
            this.opts.onEvent({
              kind: 'error',
              message: 'ChatGPT ran a command although this chat only looks, so Nightport stopped it.',
            });
            this.stopTurn();
          }
        }
        if (e.type === 'item.completed' && e.item.type === 'file_change')
          this.steps?.done(e.item.changes.map((c) => c.path));
        if (e.type === 'turn.completed' && this.steps?.refused()) mapper.refused();
        // Codex ends after each turn. What it leaves running on macOS and Linux is known only until then.
        if (e.type === 'turn.completed' && process.platform !== 'win32') void this.family.remember();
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
          ? "ChatGPT isn't signed in. In a terminal, run `npx @openai/codex login`, sign in with ChatGPT, then try again."
          : `ChatGPT stopped: ${message}`,
      });
      if (!done) this.opts.onEvent({ kind: 'done', reason: 'error', isError: true });
      return;
    } finally {
      this.abort = null;
      this.stopWaiting();
      // Its hook wasn't called: the next message starts a Codex that is asked about it again.
      if (this.steps?.wasMissed()) this.thread = null;
      this.family.settle();
    }
    if (!done) this.opts.onEvent({ kind: 'done', reason: 'completed', isError: false });
  }

  answerPermission(requestId: string, answer: PermissionAnswer): boolean {
    return this.seat?.answer(requestId, answer) ?? false;
  }

  async interrupt(): Promise<void> {
    this.seat?.declineAll();
    this.stopTurn();
  }

  /** Ends the turn's Codex. What it wrote of the conversation so far is saved: it does that as it goes. */
  private stopTurn(): void {
    const { abort } = this;
    if (abort) whenNoted(this.family, () => abort.abort());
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
    const rank = () => (this.looks ? 0 : isAutoMode(this.mode) ? 2 : 1);
    const was = rank();
    this.mode = mode;
    this.thread = null; // Thread options are fixed per thread; the next turn resumes with the new ones.
    // The Codex of an answer on its way keeps what it was started with.
    if (rank() >= was || !this.abort) return;
    this.opts.onEvent({
      kind: 'notice',
      text: 'This answer was stopped: it had begun when ChatGPT was allowed more. Your next message goes by the new choice.',
    });
    this.seat?.declineAll();
    this.stopTurn();
  }

  async rewind(): Promise<RewindPreview> {
    return {
      canRewind: false,
      error: "ChatGPT chats can't rewind files: ChatGPT keeps no checkpoints of its edits.",
      filesChanged: [],
      insertions: 0,
      deletions: 0,
    };
  }

  close(): void {
    this.isAlive = false;
    this.seat?.close();
    this.steps?.close();
    this.stopTurn();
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
  note: 'ChatGPT is not available.',
  checkedAt: Date.now(),
});

export class CodexProvider implements Provider {
  readonly id = 'codex' as const;

  constructor(
    private readonly memory?: MemoryService,
    /** The Codex program, or how to find it (asked each time, so one installed later is used). */
    private readonly codex?: string | (() => Promise<string | null>),
    private readonly pipe?: PipeAccess,
    private readonly undo?: UndoSteps,
  ) {}

  private readonly program = async (): Promise<string | undefined> =>
    (typeof this.codex === 'function' ? await this.codex() : this.codex) ?? undefined;

  start(opts: StartOptions): ProviderSession {
    return new CodexSession(opts, this.memory, this.program, this.pipe, this.undo);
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
    const own = WINDOWS ? { configOverrides: [NO_SHELL] } : {};
    const thread = openCodex(Codex, { codexPathOverride: await this.program(), ...own }).startThread(
      threadOptions(opts.cwd, opts.model),
    );
    const turn = await inFamily(appFamily, () => thread.run(prompt));
    return turn.finalResponse.trim();
  }
}
