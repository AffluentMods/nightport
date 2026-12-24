// Nightport's own types for talking to Claude Code: the options a session starts with, the messages
// it streams, and the running session's controls. Both editions use them. The public edition
// implements them itself (./claude-cli.ts, over Claude Code's stream-json protocol); the private
// edition hands the same calls to the package its layer loads (electron/private/layer.ts).
// No Electron imports.
import type { z } from 'zod';

export type PermissionMode = 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk' | 'auto';

/** A rule change Claude Code suggests with a permission request, handed back when I allow it. */
export interface PermissionUpdate {
  type: string;
  destination: 'userSettings' | 'projectSettings' | 'localSettings' | 'session' | 'cliArg';
  [key: string]: unknown;
}

export type PermissionResult =
  | {
      behavior: 'allow';
      updatedInput?: Record<string, unknown>;
      updatedPermissions?: PermissionUpdate[];
      toolUseID?: string;
    }
  | { behavior: 'deny'; message: string; interrupt?: boolean; toolUseID?: string };

export type CanUseTool = (
  toolName: string,
  input: Record<string, unknown>,
  options: {
    signal: AbortSignal;
    suggestions?: PermissionUpdate[];
    blockedPath?: string;
    decisionReason?: string;
    title?: string;
    displayName?: string;
    description?: string;
    toolUseID: string;
    agentID?: string;
    requestId: string;
  },
) => Promise<PermissionResult>;

/** What a PreToolUse hook is given. */
export interface PreToolUseHookInput {
  hook_event_name: 'PreToolUse';
  session_id: string;
  cwd: string;
  tool_name: string;
  tool_input: unknown;
  tool_use_id: string;
  [key: string]: unknown;
}

/** Any other hook event, with its own fields. */
export interface OtherHookInput {
  hook_event_name:
    | 'PostToolUse'
    | 'PostToolUseFailure'
    | 'Notification'
    | 'UserPromptSubmit'
    | 'SessionStart'
    | 'SessionEnd'
    | 'Stop'
    | 'SubagentStart'
    | 'SubagentStop'
    | 'PreCompact'
    | 'PermissionRequest';
  [key: string]: unknown;
}

export type HookInput = PreToolUseHookInput | OtherHookInput;

export interface HookOutput {
  continue?: boolean;
  decision?: 'approve' | 'block';
  reason?: string;
  systemMessage?: string;
  hookSpecificOutput?: {
    hookEventName: string;
    permissionDecision?: 'allow' | 'deny' | 'ask';
    permissionDecisionReason?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export type HookCallback = (
  input: HookInput,
  toolUseID: string | undefined,
  options: { signal: AbortSignal },
) => Promise<HookOutput>;

export interface HookCallbackMatcher {
  matcher?: string;
  hooks: HookCallback[];
  timeout?: number;
}

/** A tool's answer, in MCP's CallToolResult shape. */
export interface CallToolResult {
  content: Array<{ type: 'text'; text: string } | { type: string; [key: string]: unknown }>;
  isError?: boolean;
  [key: string]: unknown;
}

export interface SdkMcpToolDefinition<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  description: string;
  inputSchema: Shape;
  handler: (args: z.infer<z.ZodObject<Shape>>, extra: unknown) => Promise<CallToolResult>;
}

/** An MCP server that runs inside Nightport and is reached over Claude Code's own pipe. */
export interface InProcessMcpServer {
  readonly name: string;
  readonly version: string;
  /** Answers one JSON-RPC message; null for a notification. */
  handle(message: Record<string, unknown>): Promise<Record<string, unknown> | null>;
}

export interface McpSdkServerConfigWithInstance {
  type: 'sdk';
  name: string;
  instance: InProcessMcpServer;
}

export type McpServerConfig =
  | { type?: 'stdio'; command: string; args?: string[]; env?: Record<string, string> }
  | { type: 'http' | 'sse'; url: string; headers?: Record<string, string> }
  | McpSdkServerConfigWithInstance;

export interface McpSetServersResult {
  added: string[];
  removed: string[];
  errors: Record<string, string>;
}

export interface ModelInfo {
  value: string;
  displayName: string;
  description: string;
  supportsEffort?: boolean;
  supportedEffortLevels?: ('low' | 'medium' | 'high' | 'xhigh' | 'max')[];
  resolvedModel?: string;
  [key: string]: unknown;
}

export interface SlashCommand {
  name: string;
  description: string;
  argumentHint?: string;
  builtin?: boolean;
  [key: string]: unknown;
}

export interface AccountInfo {
  email?: string;
  organization?: string;
  subscriptionType?: string;
  tokenSource?: string;
  apiKeySource?: string;
  [key: string]: unknown;
}

export interface RewindFilesResult {
  canRewind: boolean;
  error?: string;
  filesChanged?: string[];
  insertions?: number;
  deletions?: number;
}

export type SystemPrompt = string | { type: 'preset'; preset: 'claude_code'; append?: string };

export interface Options {
  cwd?: string;
  model?: string;
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  /** Claude Code's settings for this session only. */
  settings?: { ultracode?: boolean };
  permissionMode?: PermissionMode;
  resume?: string;
  resumeSessionAt?: string;
  forkSession?: boolean;
  sessionId?: string;
  persistSession?: boolean;
  includePartialMessages?: boolean;
  systemPrompt?: SystemPrompt;
  settingSources?: ('user' | 'project' | 'local')[];
  enableFileCheckpointing?: boolean;
  additionalDirectories?: string[];
  plugins?: { type: 'local'; path: string; skipMcpDiscovery?: boolean }[];
  mcpServers?: Record<string, McpServerConfig>;
  allowedTools?: string[];
  disallowedTools?: string[];
  maxTurns?: number;
  hooks?: Partial<Record<string, HookCallbackMatcher[]>>;
  canUseTool?: CanUseTool;
  abortController?: AbortController;
  env?: Record<string, string | undefined>;
  pathToClaudeCodeExecutable?: string;
  stderr?: (data: string) => void;
}

// ---- Messages ----

export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

export type UserContent =
  | string
  | Array<
      | { type: 'text'; text: string }
      | { type: 'image'; source: { type: 'base64'; media_type: ImageMediaType; data: string } }
    >;

export interface SDKUserMessage {
  type: 'user';
  message: { role: 'user'; content: UserContent };
  parent_tool_use_id: string | null;
  uuid?: string;
  session_id?: string;
}

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'thinking' | 'redacted_thinking' | 'server_tool_use' | 'web_search_tool_result' | 'image' };

export interface SDKAssistantMessage {
  type: 'assistant';
  message: { content: ContentBlock[]; model?: string; [key: string]: unknown };
  parent_tool_use_id: string | null;
  error?: string;
  uuid: string;
  session_id: string;
}

/** Every other message Claude Code streams; claude-map.ts reads them field by field. */
export interface SDKOtherMessage {
  type: 'user' | 'result' | 'system' | 'stream_event' | 'tool_progress' | 'auth_status' | 'rate_limit_event';
  [key: string]: unknown;
}

export type SDKMessage = SDKAssistantMessage | SDKOtherMessage;

/** A running Claude Code session: its messages, and the controls it answers. */
export interface Query extends AsyncGenerator<SDKMessage, void> {
  interrupt(): Promise<void>;
  setModel(model?: string): Promise<void>;
  setPermissionMode(mode: PermissionMode): Promise<void>;
  supportedModels(): Promise<ModelInfo[]>;
  supportedCommands(): Promise<SlashCommand[]>;
  accountInfo(): Promise<AccountInfo>;
  setMcpServers(servers: Record<string, McpServerConfig>): Promise<McpSetServersResult>;
  rewindFiles(userMessageId: string, options?: { dryRun?: boolean }): Promise<RewindFilesResult>;
  stopTask(taskId: string): Promise<void>;
  applyFlagSettings(settings: Record<string, unknown>): Promise<void>;
  /** What is in force now (get_settings): `applied` says whether Ultracode can run here. */
  getSettings?(): Promise<{ applied?: { ultracode?: boolean; ultracodeAvailable?: boolean } }>;
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(options?: { skipBehaviors?: boolean }): Promise<unknown>;
  close(): void;
}

// ---- Stored sessions ----

export interface SDKSessionInfo {
  sessionId: string;
  summary: string;
  lastModified: number;
  fileSize?: number;
  customTitle?: string;
  firstPrompt?: string;
  gitBranch?: string;
  cwd?: string;
  archived?: boolean;
}

export interface SessionMessage {
  type: 'user' | 'assistant';
  uuid: string;
  session_id: string;
  message: unknown;
  parent_tool_use_id: string | null;
}

/** What Nightport asks of a Claude Code client: the public edition's own, or the private edition's. */
export interface ClaudeSdk {
  query(args: { prompt: string | AsyncIterable<SDKUserMessage>; options?: Options }): Query;
  createSdkMcpServer(o: {
    name: string;
    version?: string;
    // Each tool keeps its own argument shape; the list holds them all.
    tools?: SdkMcpToolDefinition<any>[];
  }): McpSdkServerConfigWithInstance;
  tool<Shape extends z.ZodRawShape>(
    name: string,
    description: string,
    inputSchema: Shape,
    handler: (args: z.infer<z.ZodObject<Shape>>, extra: unknown) => Promise<CallToolResult>,
  ): SdkMcpToolDefinition<Shape>;
  listSessions(o: { dir?: string; includeWorktrees?: boolean; limit?: number }): Promise<SDKSessionInfo[]>;
  getSessionMessages(sessionId: string, o?: { dir?: string }): Promise<SessionMessage[]>;
}
