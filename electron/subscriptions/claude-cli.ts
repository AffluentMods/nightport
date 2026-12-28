// Protocol as implemented by claude-agent-sdk-python, MIT License, Copyright (c) 2025 Anthropic, PBC
// (the licence is in THIRD_PARTY_NOTICES.md)
//
// The public edition's own client for Claude Code: it runs the `claude` program the person
// installed and talks to it over its stream-json control protocol (one JSON object per line on
// stdin and stdout). It offers the calls claude.ts makes (query, createSdkMcpServer, tool,
// listSessions, getSessionMessages), so a chat behaves the same in both editions. Nightport's own
// tools run in this process as MCP servers that Claude Code reaches over the same pipe.
// No Electron imports.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { runGit } from '../git';
import type {
  AccountInfo,
  CallToolResult,
  HookCallback,
  InProcessMcpServer,
  McpSdkServerConfigWithInstance,
  McpServerConfig,
  McpSetServersResult,
  ModelInfo,
  Options,
  PermissionMode,
  PermissionResult,
  Query,
  RewindFilesResult,
  SDKMessage,
  SDKSessionInfo,
  SDKUserMessage,
  SdkMcpToolDefinition,
  SessionMessage,
  SlashCommand,
} from './claude-types';
import { INSTALLED_ONLY, programCommand } from './exe';

type Json = Record<string, unknown>;

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** How long Claude Code has to answer initialize (its MCP servers may take a while to start). */
const INITIALIZE_TIMEOUT_MS = 60_000;
/** After stdin closes, how long Claude Code has to write its session file before it is stopped. */
const EXIT_GRACE_MS = 5_000;

// ---- The command line and environment ----

/** One `--flag=value` argument, so a value starting with a dash is never read as an option. */
const flag = (name: string, value: string) => `${name}=${value}`;

/** What an in-process server looks like on Claude Code's command line: its name, never its code. */
function serverForCli(config: McpServerConfig): Json {
  if (config.type === 'sdk') return { type: 'sdk', name: config.name };
  return config as Json;
}

/** Windows refuses a command line over 32,767 characters, and the other arguments need their share. */
const APPEND_ARG_MAX = 16_000;
/** A long addition to the system prompt (my memory grows) goes with the first message over the pipe instead. */
const appendInMessage = (options: Options): string | null => {
  const sp = options.systemPrompt;
  return typeof sp === 'object' &&
    !Array.isArray(sp) &&
    sp.type === 'preset' &&
    (sp.append?.length ?? 0) > APPEND_ARG_MAX
    ? sp.append!
    : null;
};

/** The arguments Claude Code is started with for these options (after the program itself). */
export function buildArgs(options: Options): string[] {
  const args = ['--output-format', 'stream-json', '--verbose'];
  const sp = options.systemPrompt;
  if (sp === undefined) args.push(flag('--system-prompt', ''));
  else if (typeof sp === 'string') args.push(flag('--system-prompt', sp));
  else if (sp.type === 'preset' && sp.append !== undefined && !appendInMessage(options))
    args.push(flag('--append-system-prompt', sp.append));
  if (options.allowedTools?.length) args.push(flag('--allowedTools', options.allowedTools.join(',')));
  if (options.maxTurns) args.push(flag('--max-turns', String(options.maxTurns)));
  if (options.disallowedTools?.length) args.push(flag('--disallowedTools', options.disallowedTools.join(',')));
  if (options.model) args.push(flag('--model', options.model));
  // Permission requests come back over the pipe, to canUseTool.
  if (options.canUseTool) args.push(flag('--permission-prompt-tool', 'stdio'));
  if (options.permissionMode) args.push(flag('--permission-mode', options.permissionMode));
  if (options.resume) args.push(flag('--resume', options.resume));
  if (options.sessionId) args.push(flag('--session-id', options.sessionId));
  for (const dir of options.additionalDirectories ?? []) args.push(flag('--add-dir', dir));
  const servers = Object.entries(options.mcpServers ?? {});
  if (servers.length)
    args.push(
      '--mcp-config',
      JSON.stringify({ mcpServers: Object.fromEntries(servers.map(([name, c]) => [name, serverForCli(c)])) }),
    );
  if (options.includePartialMessages) args.push('--include-partial-messages');
  if (options.forkSession) args.push('--fork-session');
  if (options.resumeSessionAt) args.push(flag('--resume-session-at', options.resumeSessionAt));
  if (options.persistSession === false) args.push('--no-session-persistence');
  if (options.settingSources) args.push(flag('--setting-sources', options.settingSources.join(',')));
  for (const p of options.plugins ?? [])
    args.push(flag(p.skipMcpDiscovery ? '--plugin-dir-no-mcp' : '--plugin-dir', p.path));
  if (options.effort) args.push(flag('--effort', options.effort));
  if (options.settings) args.push(flag('--settings', JSON.stringify(options.settings)));
  args.push('--input-format', 'stream-json');
  return args;
}

/** The environment Claude Code runs with: the options' own (or this process's), and the protocol's. */
export function buildEnv(options: Options): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(options.env ?? process.env)) if (typeof v === 'string') env[k] = v;
  // Started from inside a Claude Code terminal, it must not think it runs inside one.
  delete env.CLAUDECODE;
  // The way in Claude Code knows for a program that speaks this protocol from TypeScript. Its own SDK
  // says the same, and with another word some answers come in another shape.
  env.CLAUDE_CODE_ENTRYPOINT ??= 'sdk-ts';
  if (options.enableFileCheckpointing) env.CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING = 'true';
  if (options.cwd) env.PWD = options.cwd;
  return env;
}

// ---- A queue of messages for the reader ----

type Item = { message: SDKMessage } | { error: Error } | { end: true };

class Channel {
  private readonly items: Item[] = [];
  private waiting: ((item: Item) => void) | null = null;
  private done = false;

  put(item: Item): void {
    if (this.done) return;
    if ('error' in item || 'end' in item) this.done = true;
    const w = this.waiting;
    if (w) {
      this.waiting = null;
      w(item);
    } else this.items.push(item);
  }

  take(): Promise<Item> {
    const item = this.items.shift();
    if (item) return Promise.resolve(item);
    if (this.done) return Promise.resolve({ end: true });
    return new Promise((resolve) => (this.waiting = resolve));
  }
}

// ---- The running session ----

interface Pending {
  resolve(response: Json): void;
  reject(error: Error): void;
}

class AbortError extends Error {
  override name = 'AbortError';
}

class CliQuery implements Query {
  private readonly channel = new Channel();
  private readonly child: ChildProcess | null = null;
  private readonly pending = new Map<string, Pending>();
  /** Requests from Claude Code still being answered, by id, so a cancel can stop one. */
  private readonly inflight = new Map<string, AbortController>();
  private readonly hookCallbacks = new Map<string, HookCallback>();
  private readonly servers = new Map<string, InProcessMcpServer>();
  private readonly initialized: Promise<Json>;
  private readonly gen: AsyncGenerator<SDKMessage, void>;
  private requestCounter = 0;
  private stdinOpen = false;
  private closed = false;
  private exited = false;
  private lastErrorResult: Json | null = null;
  /** User messages written, and results read: stdin may close once every turn has its result. */
  private written = 0;
  private results = 0;
  private inputDone = false;

  constructor(
    prompt: string | AsyncIterable<SDKUserMessage>,
    private readonly options: Options,
  ) {
    this.gen = this.read();
    for (const [name, c] of Object.entries(options.mcpServers ?? {}))
      if (c.type === 'sdk') this.servers.set(name, c.instance);
    const exe = options.pathToClaudeCodeExecutable ?? INSTALLED_ONLY.claude.now();
    if (!exe) {
      this.initialized = Promise.reject(new Error("Claude Code isn't installed."));
      this.initialized.catch(() => undefined);
      this.finish(new Error("Claude Code isn't installed. Install it, then try again."));
      return;
    }
    if (/\.(cmd|bat)$/i.test(exe)) {
      // A batch file only runs through cmd.exe, which would read the arguments as commands.
      this.initialized = Promise.reject(new Error('Claude Code must be a program, not a batch file.'));
      this.initialized.catch(() => undefined);
      this.finish(new Error(`Refusing to run ${path.basename(exe)}: Claude Code must be a program, not a batch file.`));
      return;
    }
    const [file, args] = programCommand(exe, buildArgs(options));
    const child = spawn(file, args, {
      cwd: options.cwd,
      env: buildEnv(options),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    this.stdinOpen = true;
    child.stdin?.on('error', () => (this.stdinOpen = false));
    child.on('error', (e) => {
      this.exited = true;
      this.finish(this.closed ? null : new Error(`Claude Code didn't start: ${e.message}`));
    });
    const out = createInterface({ input: child.stdout!, crlfDelay: Infinity });
    out.on('line', (line) => this.onLine(line));
    const err = createInterface({ input: child.stderr!, crlfDelay: Infinity });
    err.on('line', (line) => {
      const text = line.trimEnd();
      if (!text || !this.options.stderr) return;
      try {
        this.options.stderr(text);
      } catch {
        // A failing stderr callback must not stop the session.
      }
    });
    // 'close' comes after stdout has been read to its end, so every message is in first.
    child.on('close', (code, signal) => {
      this.exited = true;
      if (this.closed) return this.finish(null);
      // A clean exit is the end only after my input is over and every turn has its result; before
      // that (still starting, a prompt not yet written, a turn owed) it is a turn that never finishes.
      if (code === 0 && this.inputDone && this.results >= this.written) return this.finish(null);
      if (code === 0) return this.finish(new Error('Claude Code exited before it finished the turn.'));
      const reason = this.lastErrorResult
        ? `Claude Code returned an error result: ${errorResultText(this.lastErrorResult)}`
        : `Claude Code process exited with code ${code ?? signal ?? 'unknown'}`;
      this.finish(new Error(reason));
    });
    const abort = options.abortController;
    if (abort) {
      if (abort.signal.aborted) this.abortNow();
      else abort.signal.addEventListener('abort', () => this.abortNow(), { once: true });
    }
    this.initialized = this.initialize();
    this.initialized.catch(() => undefined);
    void this.feed(prompt);
  }

  // ---- Lines from Claude Code ----

  private onLine(raw: string): void {
    const line = raw.trim();
    if (!line.startsWith('{')) return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      // Not a whole message (a debug line, say): skipped, as the protocol's readers do.
      return;
    }
    if (!isObj(message)) return;
    switch (message.type) {
      case 'control_response':
        return this.onControlResponse(isObj(message.response) ? message.response : {});
      case 'control_request':
        if (!this.closed) void this.onControlRequest(message);
        return;
      case 'control_cancel_request': {
        const id = typeof message.request_id === 'string' ? message.request_id : '';
        this.inflight.get(id)?.abort();
        this.inflight.delete(id);
        return;
      }
      case 'keep_alive':
      case 'transcript_mirror':
        return;
    }
    if (message.type === 'result') {
      this.results += 1;
      this.lastErrorResult = message.is_error === true ? message : null;
    } else if (!(message.type === 'system' && message.subtype === 'session_state_changed')) {
      this.lastErrorResult = null;
    }
    this.channel.put({ message: message as SDKMessage });
    if (message.type === 'result') this.maybeEndInput();
  }

  private onControlResponse(response: Json): void {
    const id = typeof response.request_id === 'string' ? response.request_id : '';
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    if (response.subtype === 'error') p.reject(new Error(String(response.error ?? 'Unknown error')));
    else p.resolve(isObj(response.response) ? response.response : {});
  }

  private async onControlRequest(message: Json): Promise<void> {
    const requestId = typeof message.request_id === 'string' ? message.request_id : '';
    const request = isObj(message.request) ? message.request : {};
    const abort = new AbortController();
    this.inflight.set(requestId, abort);
    try {
      const response = await this.answer(request, requestId, abort.signal);
      if (abort.signal.aborted) return;
      this.write({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } });
    } catch (e) {
      // Cancelled by Claude Code: it no longer waits for an answer.
      if (abort.signal.aborted) return;
      this.write({
        type: 'control_response',
        response: { subtype: 'error', request_id: requestId, error: e instanceof Error ? e.message : String(e) },
      });
    } finally {
      this.inflight.delete(requestId);
    }
  }

  private async answer(request: Json, requestId: string, signal: AbortSignal): Promise<Json> {
    switch (request.subtype) {
      case 'can_use_tool': {
        const canUseTool = this.options.canUseTool;
        if (!canUseTool) throw new Error('canUseTool callback is not provided');
        const tool = String(request.tool_name ?? '');
        const input = isObj(request.input) ? request.input : {};
        const opt = (k: string) => (typeof request[k] === 'string' ? (request[k] as string) : undefined);
        const r: PermissionResult = await canUseTool(tool, input, {
          signal,
          suggestions: Array.isArray(request.permission_suggestions)
            ? (request.permission_suggestions as never[])
            : undefined,
          blockedPath: opt('blocked_path'),
          decisionReason: opt('decision_reason'),
          title: opt('title'),
          displayName: opt('display_name'),
          description: opt('description'),
          toolUseID: opt('tool_use_id') ?? '',
          agentID: opt('agent_id'),
          requestId,
        });
        if (r.behavior === 'allow')
          return {
            behavior: 'allow',
            updatedInput: r.updatedInput ?? input,
            ...(r.updatedPermissions ? { updatedPermissions: r.updatedPermissions } : {}),
          };
        // Claude Code can put the message in an error tool result, and the API refuses an empty one.
        const message = r.message?.trim() ? r.message : `Permission to use ${tool} has been denied.`;
        return { behavior: 'deny', message, ...(r.interrupt ? { interrupt: true } : {}) };
      }
      case 'hook_callback': {
        const id = String(request.callback_id ?? '');
        const callback = this.hookCallbacks.get(id);
        if (!callback) throw new Error(`No hook callback found for ID: ${id}`);
        const input = isObj(request.input) ? request.input : {};
        const toolUseId = typeof request.tool_use_id === 'string' ? request.tool_use_id : undefined;
        return (await callback(input as never, toolUseId, { signal })) ?? {};
      }
      case 'mcp_message': {
        const name = typeof request.server_name === 'string' ? request.server_name : '';
        const message = request.message;
        if (!name || !isObj(message)) throw new Error('Missing server_name or message for MCP request');
        const server = this.servers.get(name);
        if (!server)
          return {
            mcp_response: {
              jsonrpc: '2.0',
              id: message.id ?? null,
              error: { code: -32601, message: `Server '${name}' not found` },
            },
          };
        try {
          // A notification gets no reply, but the request that carried it still wants an answer.
          return { mcp_response: (await server.handle(message)) ?? { jsonrpc: '2.0', result: {} } };
        } catch (e) {
          return {
            mcp_response: {
              jsonrpc: '2.0',
              id: message.id ?? null,
              error: { code: -32603, message: e instanceof Error ? e.message : String(e) },
            },
          };
        }
      }
      default:
        throw new Error(`Unsupported control request subtype: ${String(request.subtype)}`);
    }
  }

  // ---- Lines to Claude Code ----

  private write(message: unknown): void {
    if (!this.stdinOpen || !this.child?.stdin || this.child.stdin.destroyed) return;
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  /** Sends a control request and waits for its answer (or the process's end). */
  private send(request: Json, timeoutMs?: number): Promise<Json> {
    if (this.closed || this.exited || !this.stdinOpen)
      return Promise.reject(new Error('The Claude Code session has ended.'));
    this.requestCounter += 1;
    const id = `req_${this.requestCounter}_${randomBytes(4).toString('hex')}`;
    return new Promise<Json>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done =
        <T>(f: (v: T) => void) =>
        (v: T) => {
          clearTimeout(timer);
          f(v);
        };
      this.pending.set(id, { resolve: done(resolve), reject: done(reject) });
      if (timeoutMs)
        timer = setTimeout(() => {
          if (!this.pending.delete(id)) return;
          reject(new Error(`Control request timeout: ${String(request.subtype)}`));
        }, timeoutMs);
      this.write({ type: 'control_request', request_id: id, request });
    });
  }

  /** Other control requests wait for initialize, as the session isn't set up before it. */
  private async control(request: Json): Promise<Json> {
    await this.initialized;
    return this.send(request);
  }

  private initialize(): Promise<Json> {
    const hooks: Record<string, Json[]> = {};
    let next = 0;
    for (const [event, matchers] of Object.entries(this.options.hooks ?? {})) {
      if (!matchers?.length) continue;
      hooks[event] = matchers.map((m) => {
        const ids = m.hooks.map((callback) => {
          const id = `hook_${next++}`;
          this.hookCallbacks.set(id, callback);
          return id;
        });
        return {
          matcher: m.matcher ?? null,
          hookCallbackIds: ids,
          ...(m.timeout !== undefined ? { timeout: m.timeout } : {}),
        };
      });
    }
    const append = appendInMessage(this.options);
    return this.send(
      {
        subtype: 'initialize',
        hooks: Object.keys(hooks).length ? hooks : null,
        ...(append !== null ? { appendSystemPrompt: append } : {}),
      },
      INITIALIZE_TIMEOUT_MS,
    );
  }

  /** Writes my messages as they come, once Claude Code is set up. */
  private async feed(prompt: string | AsyncIterable<SDKUserMessage>): Promise<void> {
    try {
      await this.initialized;
    } catch {
      // The reader reports why (the process ended, or never answered). One that never answered is
      // stopped, so a hung program doesn't outlive the session.
      if (!this.exited) {
        this.finish(new Error("Claude Code didn't answer when it started."));
        this.closed = true;
        this.stdinOpen = false;
        this.child?.kill();
      }
      return;
    }
    try {
      if (typeof prompt === 'string') {
        this.written += 1;
        this.write({
          type: 'user',
          session_id: '',
          message: { role: 'user', content: prompt },
          parent_tool_use_id: null,
        });
      } else {
        for await (const m of prompt) {
          if (this.closed) break;
          this.written += 1;
          this.write(m);
        }
      }
    } catch {
      // A failed prompt stream ends the input like a finished one.
    }
    this.inputDone = true;
    this.maybeEndInput();
  }

  /** Once my input is over and every turn has its result, stdin closes and Claude Code exits. */
  private maybeEndInput(): void {
    if (!this.inputDone || this.results < this.written) return;
    this.endInput();
  }

  private endInput(): void {
    if (!this.stdinOpen) return;
    this.stdinOpen = false;
    this.child?.stdin?.end();
    const child = this.child;
    if (child) {
      const timer = setTimeout(() => {
        if (!this.exited) child.kill();
      }, EXIT_GRACE_MS);
      timer.unref?.();
    }
  }

  private abortNow(): void {
    if (this.exited && this.closed) return;
    this.closed = true;
    this.stdinOpen = false;
    this.child?.kill();
    this.finish(new AbortError('Claude Code process aborted by user'));
  }

  /** The session is over: the reader ends (with the error, if any), and nothing waits any more. */
  private finish(error: Error | null): void {
    const why = error ?? new Error('The Claude Code session has ended.');
    for (const p of this.pending.values()) p.reject(why);
    this.pending.clear();
    for (const a of this.inflight.values()) a.abort();
    this.inflight.clear();
    this.channel.put(error ? { error } : { end: true });
  }

  private async *read(): AsyncGenerator<SDKMessage, void> {
    for (;;) {
      const item = await this.channel.take();
      if ('end' in item) return;
      if ('error' in item) throw item.error;
      yield item.message;
    }
  }

  // ---- AsyncGenerator ----

  next(...args: [] | [unknown]): Promise<IteratorResult<SDKMessage, void>> {
    return this.gen.next(...args);
  }

  return(value?: void | PromiseLike<void>): Promise<IteratorResult<SDKMessage, void>> {
    this.close();
    return this.gen.return(value as void);
  }

  throw(e?: unknown): Promise<IteratorResult<SDKMessage, void>> {
    this.close();
    return this.gen.throw(e);
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    this.close();
  }

  // ---- Controls ----

  async interrupt(): Promise<void> {
    await this.control({ subtype: 'interrupt' });
  }

  async setModel(model?: string): Promise<void> {
    await this.control({ subtype: 'set_model', model: model ?? null });
  }

  async setPermissionMode(mode: PermissionMode): Promise<void> {
    await this.control({ subtype: 'set_permission_mode', mode });
  }

  async supportedModels(): Promise<ModelInfo[]> {
    const r = await this.initialized;
    return Array.isArray(r.models) ? (r.models as ModelInfo[]) : [];
  }

  async supportedCommands(): Promise<SlashCommand[]> {
    const r = await this.initialized;
    return Array.isArray(r.commands) ? (r.commands as SlashCommand[]) : [];
  }

  async accountInfo(): Promise<AccountInfo> {
    const r = await this.initialized;
    return isObj(r.account) ? (r.account as AccountInfo) : {};
  }

  async setMcpServers(servers: Record<string, McpServerConfig>): Promise<McpSetServersResult> {
    // The set replaces the old one: an in-process server left out stops answering.
    this.servers.clear();
    for (const [name, c] of Object.entries(servers)) if (c.type === 'sdk') this.servers.set(name, c.instance);
    const r = await this.control({
      subtype: 'mcp_set_servers',
      servers: Object.fromEntries(Object.entries(servers).map(([name, c]) => [name, serverForCli(c)])),
    });
    return {
      added: Array.isArray(r.added) ? (r.added as string[]) : [],
      removed: Array.isArray(r.removed) ? (r.removed as string[]) : [],
      errors: isObj(r.errors) ? (r.errors as Record<string, string>) : {},
    };
  }

  async rewindFiles(userMessageId: string, options?: { dryRun?: boolean }): Promise<RewindFilesResult> {
    const r = await this.control({
      subtype: 'rewind_files',
      user_message_id: userMessageId,
      ...(options?.dryRun !== undefined ? { dry_run: options.dryRun } : {}),
    });
    return { ...r, canRewind: r.canRewind === true } as RewindFilesResult;
  }

  async stopTask(taskId: string): Promise<void> {
    await this.control({ subtype: 'stop_task', task_id: taskId });
  }

  async applyFlagSettings(settings: Record<string, unknown>): Promise<void> {
    await this.control({ subtype: 'apply_flag_settings', settings });
  }

  async getSettings(): Promise<{ applied?: { ultracode?: boolean; ultracodeAvailable?: boolean } }> {
    return this.control({ subtype: 'get_settings' });
  }

  async usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(options?: {
    skipBehaviors?: boolean;
  }): Promise<unknown> {
    return this.control({
      subtype: 'get_usage',
      ...(options?.skipBehaviors !== undefined ? { skip_behaviors: options.skipBehaviors } : {}),
    });
  }

  /** Ends the session: stdin closes (Claude Code saves its session and exits), then it is stopped. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.endInput();
    if (this.exited) return;
    this.finish(null);
  }
}

/** The most telling text of an error result: its errors, its result, or its subtype. */
function errorResultText(m: Json): string {
  const errors = Array.isArray(m.errors)
    ? m.errors.filter((e): e is string => typeof e === 'string' && !!e.trim())
    : [];
  if (errors.length) return errors.join('; ');
  if (typeof m.result === 'string' && m.result.trim()) return m.result.trim();
  if (typeof m.subtype === 'string' && m.subtype && m.subtype !== 'success') return m.subtype;
  return 'unknown error';
}

export function query(args: { prompt: string | AsyncIterable<SDKUserMessage>; options?: Options }): Query {
  return new CliQuery(args.prompt, args.options ?? {});
}

// ---- In-process MCP servers ----

const MCP_PROTOCOL_VERSION = '2025-06-18';

const rpcResult = (id: unknown, result: Json): Json => ({ jsonrpc: '2.0', id, result });
const rpcError = (id: unknown, code: number, message: string): Json => ({
  jsonrpc: '2.0',
  id,
  error: { code, message },
});
const toolError = (text: string): CallToolResult => ({ content: [{ type: 'text', text }], isError: true });

/** A tool's arguments as JSON Schema, from its zod shape (zod's own converter). */
export function toolInputSchema(shape: z.ZodRawShape): Json {
  const schema = z.toJSONSchema(z.object(shape), { target: 'draft-7', io: 'input', unrepresentable: 'any' }) as Json;
  delete schema.$schema;
  return schema;
}

class ToolServer implements InProcessMcpServer {
  private readonly tools: Map<string, SdkMcpToolDefinition>;

  constructor(
    readonly name: string,
    readonly version: string,
    tools: SdkMcpToolDefinition[],
  ) {
    this.tools = new Map(tools.map((t) => [t.name, t]));
  }

  async handle(message: Json): Promise<Json | null> {
    const id = message.id;
    const method = typeof message.method === 'string' ? message.method : '';
    // Notifications (no id) and responses (no method) get no reply.
    if (id === undefined || id === null || !method) return null;
    const params = isObj(message.params) ? message.params : {};
    switch (method) {
      case 'initialize':
        return rpcResult(id, {
          protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : MCP_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: this.name, version: this.version },
        });
      case 'ping':
        return rpcResult(id, {});
      case 'tools/list':
        return rpcResult(id, {
          tools: [...this.tools.values()].map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: toolInputSchema(t.inputSchema),
          })),
        });
      case 'tools/call': {
        const name = typeof params.name === 'string' ? params.name : '';
        const tool = this.tools.get(name);
        if (!tool) return rpcResult(id, { ...toolError(`Tool ${name} not found`) });
        const parsed = z.object(tool.inputSchema).safeParse(params.arguments ?? {});
        if (!parsed.success) {
          const issues = parsed.error.issues
            .map((i) => `${i.path.length ? i.path.join('.') : '(arguments)'}: ${i.message}`)
            .join('; ');
          return rpcResult(id, {
            ...toolError(`Input validation error: Invalid arguments for tool ${name}: ${issues}`),
          });
        }
        try {
          return rpcResult(id, { ...(await tool.handler(parsed.data, {})) });
        } catch (e) {
          return rpcResult(id, { ...toolError(e instanceof Error ? e.message : String(e)) });
        }
      }
      default:
        return rpcError(id, -32601, `Method not found: ${method}`);
    }
  }
}

export function createSdkMcpServer(o: {
  name: string;
  version?: string;
  tools?: SdkMcpToolDefinition<any>[];
}): McpSdkServerConfigWithInstance {
  return { type: 'sdk', name: o.name, instance: new ToolServer(o.name, o.version ?? '1.0.0', o.tools ?? []) };
}

export function tool<Shape extends z.ZodRawShape>(
  name: string,
  description: string,
  inputSchema: Shape,
  handler: (args: z.infer<z.ZodObject<Shape>>, extra: unknown) => Promise<CallToolResult>,
): SdkMcpToolDefinition<Shape> {
  return { name, description, inputSchema, handler };
}

// ---- Stored sessions ----
// Claude Code keeps each session as a JSONL file under its config folder:
// <CLAUDE_CONFIG_DIR or ~/.claude>/projects/<the folder's path, every other character a dash>/<id>.jsonl

const configDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const LONG_PATH = 200;

/** A folder's name under projects/: every character that isn't a letter or digit becomes a dash. */
export const projectKey = (dir: string) => path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-');

/** The session folder for a project folder, when there is one (a long path's name is cut and tagged). */
async function projectFolder(dir: string): Promise<string | null> {
  const root = path.join(configDir(), 'projects');
  const key = projectKey(dir);
  const exact = path.join(root, key);
  if (existsSync(exact)) return exact;
  if (key.length <= LONG_PATH) return null;
  try {
    const hit = (await readdir(root)).find((n) => n.startsWith(key.slice(0, LONG_PATH)));
    return hit ? path.join(root, hit) : null;
  } catch {
    return null;
  }
}

/** The project's git worktrees (its own folder first), or just the folder when git can't say. */
async function worktrees(dir: string): Promise<string[]> {
  const ran = await runGit(['worktree', 'list', '--porcelain'], { cwd: dir, timeout: 10_000 }).catch(() => null);
  if (!ran || ran.error) return [dir];
  const found = ran.stdout
    .split(/\r?\n/)
    .filter((l) => l.startsWith('worktree '))
    .map((l) => l.slice('worktree '.length).trim());
  return [dir, ...found.filter((d) => path.resolve(d) !== path.resolve(dir))];
}

const HEAD_BYTES = 64 * 1024;
const TAIL_BYTES = 64 * 1024;

/** The first and last part of a file (all of it when small), as lines that parse. */
async function headAndTail(file: string, size: number): Promise<{ head: Json[]; tail: Json[] }> {
  const parse = (text: string, dropFirst: boolean, dropLast: boolean) => {
    const lines = text.split('\n');
    if (dropFirst) lines.shift();
    if (dropLast) lines.pop();
    const out: Json[] = [];
    for (const l of lines) {
      if (!l.trim().startsWith('{')) continue;
      try {
        const v = JSON.parse(l) as unknown;
        if (isObj(v)) out.push(v);
      } catch {
        // A line cut mid-way, or not JSON.
      }
    }
    return out;
  };
  if (size <= HEAD_BYTES + TAIL_BYTES) {
    const all = parse(await readFile(file, 'utf8'), false, false);
    return { head: all, tail: all };
  }
  const fh = await open(file, 'r');
  try {
    const head = Buffer.alloc(HEAD_BYTES);
    await fh.read(head, 0, HEAD_BYTES, 0);
    const tail = Buffer.alloc(TAIL_BYTES);
    await fh.read(tail, 0, TAIL_BYTES, size - TAIL_BYTES);
    return { head: parse(head.toString('utf8'), false, true), tail: parse(tail.toString('utf8'), true, false) };
  } finally {
    await fh.close();
  }
}

/** A user line's text, unless it's Claude Code's own (a command's output, a caveat, a meta note). */
function promptText(e: Json): string | null {
  if (e.type !== 'user' || e.isMeta === true || e.isSidechain === true) return null;
  const msg = isObj(e.message) ? e.message : {};
  const c = msg.content;
  const text =
    typeof c === 'string'
      ? c
      : Array.isArray(c)
        ? c
            .filter((b): b is Json => isObj(b) && b.type === 'text' && typeof b.text === 'string')
            .map((b) => b.text as string)
            .join('\n')
        : '';
  const t = text.trim();
  if (!t || t.startsWith('<') || t.startsWith('Caveat:')) return null;
  return t.replace(/\s+/g, ' ').slice(0, 200);
}

async function sessionInfo(file: string): Promise<SDKSessionInfo | null> {
  const s = await stat(file);
  const { head, tail } = await headAndTail(file, s.size);
  let firstPrompt: string | undefined;
  for (const e of head) {
    const t = promptText(e);
    if (t) {
      firstPrompt = t;
      break;
    }
  }
  const last = <T>(pick: (e: Json) => T | undefined): T | undefined => {
    for (const list of [tail, head])
      for (let i = list.length - 1; i >= 0; i--) {
        const v = pick(list[i]!);
        if (v !== undefined) return v;
      }
    return undefined;
  };
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  const customTitle = last((e) => (e.type === 'custom-title' ? str(e.customTitle) : undefined));
  const autoSummary = last((e) => (e.type === 'summary' ? str(e.summary) : undefined));
  const sessionId = path.basename(file, '.jsonl');
  if (!firstPrompt && !customTitle && !autoSummary) return null;
  return {
    sessionId,
    summary: customTitle ?? autoSummary ?? firstPrompt ?? '',
    lastModified: Math.round(s.mtimeMs),
    fileSize: s.size,
    customTitle,
    firstPrompt,
    gitBranch: last((e) => str(e.gitBranch)),
    cwd: head.map((e) => str(e.cwd)).find(Boolean),
  };
}

export async function listSessions(o: {
  dir?: string;
  includeWorktrees?: boolean;
  limit?: number;
}): Promise<SDKSessionInfo[]> {
  const dir = o.dir ?? process.cwd();
  const dirs = o.includeWorktrees ? await worktrees(dir) : [dir];
  const found = new Map<string, SDKSessionInfo>();
  for (const d of dirs) {
    const folder = await projectFolder(d);
    if (!folder) continue;
    let names: string[];
    try {
      names = await readdir(folder);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.endsWith('.jsonl') || name.startsWith('agent-')) continue;
      try {
        const info = await sessionInfo(path.join(folder, name));
        const have = info && found.get(info.sessionId);
        if (info && (!have || have.lastModified < info.lastModified)) found.set(info.sessionId, info);
      } catch {
        // A file being written or removed right now.
      }
    }
  }
  const all = [...found.values()].sort((a, b) => b.lastModified - a.lastModified);
  return o.limit ? all.slice(0, o.limit) : all;
}

/** A session's file: under the folder's own key, else in whichever project folder holds it. */
async function sessionFile(sessionId: string, dir?: string): Promise<string | null> {
  if (!/^[A-Za-z0-9-]+$/.test(sessionId)) return null;
  const name = `${sessionId}.jsonl`;
  if (dir) {
    const folder = await projectFolder(dir);
    if (folder && existsSync(path.join(folder, name))) return path.join(folder, name);
  }
  const root = path.join(configDir(), 'projects');
  try {
    for (const d of await readdir(root)) if (existsSync(path.join(root, d, name))) return path.join(root, d, name);
  } catch {
    // No projects folder.
  }
  return null;
}

/** Transcript lines that sit in the parentUuid chain (system notes and progress lines link turns too). */
const CHAIN_TYPES = new Set(['user', 'assistant', 'system', 'progress', 'attachment']);
const isTurn = (e: Json) => (e.type === 'user' || e.type === 'assistant') && e.isSidechain !== true;

/**
 * A stored session's user and assistant messages, in conversation order: the chain from its last
 * message back through each parentUuid (so a branch left behind by an edit isn't included). The
 * chain runs through system and progress lines too, and across a compaction by logicalParentUuid.
 */
export async function getSessionMessages(sessionId: string, o: { dir?: string } = {}): Promise<SessionMessage[]> {
  const file = await sessionFile(sessionId, o.dir);
  if (!file) return [];
  const entries: Json[] = [];
  for (const l of (await readFile(file, 'utf8')).split('\n')) {
    if (!l.trim().startsWith('{')) continue;
    try {
      const v = JSON.parse(l) as unknown;
      if (isObj(v) && CHAIN_TYPES.has(String(v.type)) && typeof v.uuid === 'string') entries.push(v);
    } catch {
      // A line cut mid-way.
    }
  }
  const byId = new Map(entries.map((e) => [e.uuid as string, e]));
  const parentOf = (e: Json): Json | undefined => {
    const id = typeof e.parentUuid === 'string' ? e.parentUuid : null;
    if (id) return byId.get(id);
    return typeof e.logicalParentUuid === 'string' ? byId.get(e.logicalParentUuid) : undefined;
  };
  const chain: Json[] = [];
  const seen = new Set<string>();
  for (let e = entries.findLast(isTurn); e && !seen.has(e.uuid as string); e = parentOf(e)) {
    seen.add(e.uuid as string);
    chain.push(e);
  }
  chain.reverse();
  return chain
    .filter((e) => isTurn(e) && e.isMeta !== true)
    .map((e) => ({
      type: e.type as 'user' | 'assistant',
      uuid: e.uuid as string,
      session_id: sessionId,
      message: e.message,
      parent_tool_use_id: null,
    }));
}
