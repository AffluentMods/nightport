import type { SessionHas } from '../projects-note';
import type { Tier2ToolDeps } from './tier2';
import type { ApiTarget } from './api-chat';
import type { SessionKnowledge } from '../knowledge/chat';
import type {
  Author,
  ChatPermissionMode,
  EffortLevel,
  ExternalSession,
  ModelOption,
  PermissionRequest,
  ClaudeCatalog,
  AccountUsage,
  PlanStep,
  PlanUsage,
  ProviderId,
  RewindPreview,
  NoticeAction,
  WorkflowAgent,
} from '../shared/types';

/** What a provider session reports. The chat manager turns these into stored items and UI events. */
export type ChatEvent =
  | { kind: 'session'; providerSessionId: string; model?: string; credential?: string; version?: string }
  /** The model's program ended without being closed: its tasks, and any turn still open, went with it. */
  | { kind: 'session-ended' }
  | { kind: 'busy'; busy: boolean }
  | { kind: 'text-delta'; text: string }
  | {
      kind: 'message';
      text: string;
      model?: string;
      providerMessageId?: string;
      raw?: unknown;
      /** Who answered, when it isn't the chat's own model (Tier 2 falling back to Ollama). */
      author?: Author;
    }
  | { kind: 'tool-start'; toolUseId: string; tool: string; input: unknown }
  | { kind: 'tool-end'; toolUseId: string; ok: boolean; output: string }
  | { kind: 'permission'; request: PermissionRequest }
  | { kind: 'permission-resolved'; requestId: string; toolUseId: string; allowed: boolean }
  | {
      kind: 'denied';
      toolUseId: string;
      tool: string;
      reason: string;
      byRule: boolean;
      /** From the turn's result: applies only to a call nothing has decided yet (not one I denied). */
      onlyIfUndecided?: boolean;
    }
  | {
      kind: 'usage';
      /** Who used the tokens, when it isn't the chat's own model (a Tier 2 fallback). */
      provider?: ProviderId;
      model?: string;
      inputTokens: number;
      outputTokens: number;
      costUsd: number;
      contextUsed?: number;
      contextMax?: number;
      cacheReadTokens?: number;
      cacheWriteTokens?: number;
      /** Every token as the provider reported it (the Anthropic API), not an estimate. */
      exact?: boolean;
    }
  | { kind: 'done'; reason: string; isError: boolean }
  | { kind: 'error'; message: string }
  /** A status line outside the transcript, never stored: who answered and why, without error text. */
  | { kind: 'notice'; text: string; action?: NoticeAction }
  /** Claude Code's own work beside the turn (a shell command, a subagent): started, progress, ended. */
  | {
      kind: 'task';
      taskId: string;
      status: 'running' | 'completed' | 'failed' | 'stopped';
      description?: string;
      /** The SDK's task_type (local_bash, local_agent, ...). */
      taskType?: string;
      background?: boolean;
      lastTool?: string;
      /** What it is on right now, in words ("Reading notes.txt"). */
      doing?: string;
      /** A subagent's progress so far. */
      tokens?: number;
      toolUses?: number;
      summary?: string;
      /** What a subagent was asked. */
      asked?: string;
      /** A shell task's command. */
      command?: string;
      /** The subagent that started it. */
      parentId?: string;
      /** A subagent's or a workflow agent's own; only a subagent's says whose (`parentId`). */
      owned?: boolean;
      /** A workflow's agents by their number in it; what is left out stays as it was. */
      agents?: ({ index: number } & Partial<WorkflowAgent>)[];
    }
  /** Every live background task now. Replaces the set, so a missed end can't leave one showing. */
  | { kind: 'tasks-live'; tasks: { taskId: string; description: string; taskType?: string }[] }
  /** The AI's own current-turn step list (Codex todo_list, ACP plan updates). */
  | { kind: 'plan'; steps: PlanStep[]; left?: number };

export interface PermissionAnswer {
  allow: boolean;
  message?: string;
  remember?: boolean;
  /** Always allow the file this request is about, in every chat (Settings, Privacy removes it). */
  always?: boolean;
  /** A tool server's card on Auto: open the server for this chat until the job is done, or for good. */
  server?: 'once' | 'always';
  /** A browser card on a non-guarded site: add request.browserSite to browserAllowedSites for future steps. */
  browserSite?: boolean;
}

export interface StartOptions {
  cwd: string;
  model?: string | null;
  effort?: EffortLevel | null;
  /** Claude's Ultracode or Codex's Ultra (shared/types.ts, Chat.ultra). */
  ultra?: boolean;
  permissionMode: ChatPermissionMode;
  /** Provider session to continue. */
  resume?: string | null;
  /**
   * The sign-in folder of the chat's account: Claude's CLAUDE_CONFIG_DIR or Codex's CODEX_HOME; none for
   * the CLI's own sign-in.
   */
  configDir?: string | null;
  /** Provider session id to use for a brand-new session (Claude accepts a UUID). */
  newSessionId?: string;
  /** Claude: resume only up to this reply of its own (a fork), after I edited or retried a message. */
  resumeAt?: string | null;
  /**
   * A new session after I edited or retried a message: the chat so far, as text, for the model to
   * pick up from. Goes in with the first message.
   */
  recap?: string;
  /** Scoped deny rules, enforced by the provider in every permission mode. */
  denyRules: string[];
  readOnly: boolean;
  /** Read-only because of what this chat is (a guest of a huddle for ideas), not by my setting. */
  lookOnly?: boolean;
  /** Which project and chat this session belongs to (memory tools are scoped to the project). */
  scope: { projectId: number; chatId: number };
  /**
   * Given to the model at the start: about me, my rules (the vault's memory folder) and the notes
   * I approved for the project. Empty when there is nothing.
   */
  preamble: string;
  /**
   * How to use Nightport's tools (the vault, the graph, the other chats). The session says which it really
   * got, and is told of no other.
   */
  toolNote?(has: SessionHas): string;
  /** The vault's skills: Claude loads `plugin`; the others are told about them (`note`) and read them. */
  skills?: SessionSkills;
  /** The built-in development knowledge: the hint that it is there, and the ways to it. */
  knowledge?: SessionKnowledge;
  /** My about-me and rules, absolute: a change to one always asks, in every mode (memory-guard.ts). */
  memoryFiles?: string[];
  /** The tool servers that don't ask once per chat on Auto, by name, as they are now (mcp-grants.ts). */
  trustedServers?(): string[];
  /** The vault's chats folder, absolute: a step touching a chat folder's records asks (chat-folder-guard.ts). */
  chatsDir?: string;
  /** Tier 2 only: the three read-only tools, bound to this chat and this model. */
  tier2?: Tier2ToolDeps;
  /** The chat's own folder (files I attach, artifacts it makes). Readable by the session. */
  chatFolder?: string;
  /**
   * The sidebar folder the chat is filed in: its name, its directory in the vault (where its chats'
   * folders sit side by side), and the README.md there listing them. Readable by the session.
   */
  listFolder?: ListFolderInfo;
  /** This chat's code for the user's go-ahead in messages from other chats (go-ahead.ts). */
  goAheadCode?: string;
  /**
   * This chat's role, team and job, delivered on its first turn (never grants permissions). The session says what it
   * got, as with toolNote: without the other chats the note names none of their tools and says so.
   */
  teamRoleNote?(has: SessionHas): string;
  /** Shared inside Assets: media for every project (chat/shared-media.ts). */
  sharedMedia?: string;
  /** My other projects' folders: readable without asking, so "check skylark" works from any chat. */
  projectFolders?: string[];
  /** API chats (provider 'api'): the profile's connection, key and model, resolved for this session. */
  api?: ApiTarget;
  /**
   * API chats: the project folder I've let this chat read, asked again before every step and tool
   * call (electron/chat/workspace-grant.ts). Absent or null: no project access.
   */
  workspace?: () => string | null;
  /** Earlier turns, for providers that keep no history of their own (Ollama). */
  history?: { role: 'user' | 'assistant'; content: string }[];
  onEvent(event: ChatEvent): void;
  /** Its program said anything at all, also what makes no event (a thought): it is alive (chat/silence.ts). */
  onSign?(): void;
}

export interface ListFolderInfo {
  name: string;
  dir: string;
  note: string;
  /** The folder every chat here may write in without asking. */
  shared?: string;
}

export interface SessionSkills {
  /** A Claude Code plugin folder holding a copy of the vault's skills, or null when there are none. */
  plugin: string | null;
  /** For models that can't load skills from the vault: the list, and to read a SKILL.md when a task matches. */
  note: string;
  /** The vault's skills folder (Gemini is given it to read). */
  folder: string;
}

/** A file attached to a turn: a copy in the chat folder's files\. */
export interface SendAttachment {
  name: string;
  /** Full path. */
  path: string;
  mime: string;
  size: number;
}

/** What a one-shot answer used, for providers that report it exactly (the Anthropic API). */
export interface OneShotUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  exact: boolean;
}

export interface ProviderSession {
  /**
   * Sends one user turn. `messageId` lets the provider tie the turn to its own ids (Claude rewind).
   * `ultraOnce`: I wrote "ultracode" in this message myself, so Claude uses it for this turn.
   */
  send(text: string, messageId: string, attachments?: SendAttachment[], ultraOnce?: boolean): void;
  interrupt(): Promise<void>;
  answerPermission(requestId: string, answer: PermissionAnswer): boolean;
  setModel(model: string | null): Promise<void>;
  /** Both at once: Claude Code turns Ultracode off when it hears of a new effort alone. */
  setEffort(effort: EffortLevel | null, ultra?: boolean): Promise<void>;
  setPermissionMode(mode: ChatPermissionMode): Promise<void>;
  rewind(messageId: string, dryRun: boolean): Promise<RewindPreview>;
  /** Stops one of the session's own tasks (Claude Code's shell commands and subagents). */
  stopTask?(taskId: string): Promise<void>;
  readonly alive: boolean;
  close(): void;
}

export interface ImportedTurn {
  author: 'affluent' | 'assistant';
  text?: string;
  model?: string;
  providerMessageId?: string;
  toolUse?: { toolUseId: string; tool: string; input: unknown };
  toolResult?: { toolUseId: string; ok: boolean; output: string };
}

export interface Provider {
  readonly id: ProviderId;
  /** True when the provider keeps no conversation itself and needs history on every start. */
  readonly statelessHistory?: boolean;
  start(opts: StartOptions): ProviderSession;
  models(): Promise<ModelOption[]>;
  /** Sessions the provider's own tools started for this folder (Claude Code CLI and app). */
  listSessions?(dir: string): Promise<ExternalSession[]>;
  readSession?(sessionId: string, dir: string): Promise<ImportedTurn[]>;
  /**
   * The plan's usage windows (Claude Code, Codex, Antigravity), for the account in that folder
   * (Claude's config folder, Codex's CODEX_HOME; null: its own). maxAgeMs: a reading this recent is reused.
   */
  planUsage?(maxAgeMs: number, configDir?: string | null): Promise<PlanUsage>;
  /** Account & Usage for one Claude account (null: the default): who, its windows, what's using them. */
  accountUsage?(configDir?: string | null): Promise<AccountUsage>;
  /** What's known about an account already (its last plan reading, account, scan), without asking. */
  lastAccountUsage?(configDir?: string | null): AccountUsage | null;
  /** The last plan reading, without asking again. */
  lastPlanUsage?(configDir?: string | null): PlanUsage | null;
  /** Skills and commands Claude Code loads (Claude only). Asks a running chat, or starts Claude Code in cwd. */
  catalog?(o: { cwd: string; projectId: number | null; plugin: string | null }): Promise<ClaudeCatalog | null>;
  /** The last catalog a Claude chat reported, without asking. */
  lastCatalog?(): ClaudeCatalog | null;
  /** Picks up a change to my MCP servers or the lab in open chats (Claude). */
  refreshMcp?(): void;
  /**
   * One tool-free answer outside any chat (commit messages, reviews). Not saved as a session.
   * Providers that charge money report what the answer cost through onUsage.
   */
  oneShot?(
    prompt: string,
    opts: {
      cwd: string;
      model?: string | null;
      /** The rules a chat gets on what may not be read, for a provider whose answer can read files. */
      denyRules?: readonly string[];
      onUsage?(u: OneShotUsage): void;
    },
  ): Promise<string>;
}
