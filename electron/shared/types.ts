import type { ZestSshIpcHandlers } from '../zestssh/ipc';
import type { Lines, NotKept, PlannedFile } from '../undo/types';
type ZestSshApi = {
  [K in keyof ZestSshIpcHandlers as K extends `zestssh:${infer N}` ? N : never]: (
    ...args: Parameters<ZestSshIpcHandlers[K]>
  ) => Promise<Result<Awaited<ReturnType<ZestSshIpcHandlers[K]>>>>;
};
import type { RecordingState, RedactLevel } from './recording';
// Types shared by the main process, the preload script and the renderer.
// Type-only apart from a few constant lists: nothing here may import runtime code, so the renderer
// bundle stays free of Node modules.
import type {
  BroadcastPhase,
  BroadcastRetryInput,
  BroadcastRow,
  BroadcastSnapshot,
  BroadcastStartInput,
} from './broadcast';
import type { ComparePick, CompareRun, CompareStart, CompareSummary } from './compare';
export type { BroadcastPhase, BroadcastRetryInput, BroadcastRow, BroadcastSnapshot, BroadcastStartInput };
import type { McpOAuthSignInResult, McpProbeResult, McpServerInput, McpState, McpTransport } from './mcp';
import type { McpPluginAuth, McpPluginMaintainer, McpRegistryEntry } from './mcp-catalog';
import type { GameCheckId, GameStatus } from './game';
import type { ProofView } from './proof';
import type {
  StudioApplied,
  StudioApply,
  StudioChoices,
  StudioPreview,
  StudioRollback,
  StudioRun,
  StudioStatus,
} from './game-studio';
import type { ProjectProfileId } from './project-profiles';
import type { KnowledgeMap, KnowledgeTopics } from '../knowledge/catalog';
import type { KnowledgeRead, KnowledgeSearch } from '../knowledge/retrieve';
import type { ComputersStatus } from '../computers/service';
import type { WorkspaceId } from './workspace';
import type { Risk } from './risk';
import type { AddKeyResult, AiReady, HelloInput, HelloResult, SignInAi, SignInStatus } from './sign-in';
export type { SignInStatus } from './sign-in';
export type { ProjectProfileId };
import type { NewChatAi } from './new-chat-ai';
import type {
  Connection,
  ConnectionInput,
  Crew,
  CrewMemberRole,
  CrewSaveInput,
  Edition,
  ModelProfile,
  AiVersion,
  AiVersionInput,
  ModelProfileInput,
} from './profiles';

/** A model a connection offers (connections.models). */
export interface CatalogModel {
  id: string;
  name: string;
  contextMax?: number;
}

/** claude is Claude through Claude Code (Tier 3); claude-api is Claude through the Anthropic API (off: no key). */
export const PROVIDER_IDS = ['claude', 'codex', 'gemini', 'ollama', 'claude-api', 'api'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

/** How each model is named to the user, on every screen. The program ChatGPT runs on is Codex: that name is only for it. */
export const PROVIDER_NAMES: Record<ProviderId, string> = {
  claude: 'Claude',
  codex: 'ChatGPT',
  gemini: 'Gemini',
  ollama: 'Ollama',
  'claude-api': 'Claude (API)',
  // A chat on a model profile (docs/contracts.md): shown by the profile's own name.
  api: 'Model',
};

/** Who a provider's replies are from: Claude through the API is still Claude. */
export const authorOf = (p: ProviderId): Author => (p === 'claude-api' ? 'claude' : p === 'api' ? 'codex' : p);

/**
 * Who an API chat's replies are stored as (messages.author has a fixed list): the model family of
 * its connection. The page shows the profile's own name and color, not this.
 */
export const authorOfKind = (kind: string): Author =>
  kind === 'anthropic' ? 'claude' : kind === 'gemini' ? 'gemini' : kind === 'ollama' ? 'ollama' : 'codex';

/** Whether a stored message is the model's reply in a chat on this provider (any model, for API chats). */
export const isReplyAuthor = (p: ProviderId, a: Author): boolean =>
  p === 'api' ? a !== 'affluent' && a !== 'app' : a === authorOf(p);

export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

export type EffortLevel = (typeof EFFORT_LEVELS)[number];

/** The permission modes the UI offers. Never bypassPermissions. */
export const PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'auto', 'fullAuto'] as const;
export type ChatPermissionMode = (typeof PERMISSION_MODES)[number];
/** True for Auto and Full auto. */
export const isAutoMode = (mode: ChatPermissionMode): boolean => mode === 'auto' || mode === 'fullAuto';

export const AUTHORS = ['affluent', 'claude', 'codex', 'gemini', 'ollama', 'app'] as const;
export type Author = (typeof AUTHORS)[number];

const ME_SHOWN = 'the user'; // shown: my name where a model or a file reads who said something
/** An author as shown to a model or written in a file. The stored id never changes. */
export const authorShown = (author: string): string => (author === AUTHORS[0] ? ME_SHOWN : author);

/**
 * Every model that can sit in a tier: Tier 1 Local (Ollama), Tier 2 Plan (Codex), Tier 3 Build (Claude).
 * Gemini is outside the tiers (it makes images). claude-api stays in Tier 1, off, while there's no key.
 */
export const TIER_PROVIDERS = ['claude-api', 'ollama', 'codex', 'claude'] as const;
export type TierProvider = (typeof TIER_PROVIDERS)[number];
export const TIER_ROLES = ['answer', 'plan', 'review', 'build'] as const;
export type TierRole = (typeof TIER_ROLES)[number];
export const TIERS = [1, 2, 3] as const;
export type Tier = (typeof TIERS)[number];

/** One row of the tier map. Lower priority is tried first inside a tier. */
export interface TierEntry {
  provider: TierProvider;
  tier: Tier;
  role: TierRole;
  priority: number;
  enabled: boolean;
}

/** What a message is beyond its text. Only Nightport writes it, never from model output. */
export interface MessageMeta {
  /** This message of mine is a handoff I sent: its id. */
  handoff: number;
}

export const HANDOFF_STATUSES = ['draft', 'sent', 'rejected', 'expired'] as const;
export type HandoffStatus = (typeof HANDOFF_STATUSES)[number];

/** A model's proposal to move work up a tier. Only I send it, as my own message, or reject it. */
export interface Handoff {
  id: number;
  /** The chat it was proposed in. */
  chatId: number;
  chatTitle: string;
  projectId: number;
  proposer: ProviderId;
  fromTier: Tier;
  targetTier: 2 | 3;
  /** The model the proposal named, if it named one rather than a tier. */
  targetProvider: ProviderId | null;
  /** The model's reply that proposed it (Tier 2), if any. */
  sourceMessageId: number | null;
  /** My last message before it, for "send my original question". */
  questionMessageId: number | null;
  summary: string;
  draft: string;
  /** Something that looked like a secret was taken out of the summary or draft. */
  redacted: boolean;
  status: HandoffStatus;
  targetChatId: number | null;
  finalText: string | null;
  sentMessageId: number | null;
  /** I ticked "I've read every line" rather than editing. */
  confirmed: boolean;
  createdAt: string;
  decidedAt: string | null;
}

export const DELIVERABLE_KINDS = ['design_doc', 'build', 'asset'] as const;
export type DeliverableKind = (typeof DELIVERABLE_KINDS)[number];
export const DELIVERABLE_STATUSES = ['pending', 'approved', 'changes_asked'] as const;
export type DeliverableStatus = (typeof DELIVERABLE_STATUSES)[number];

/** One check of a playtest or build run, by name: passed or failed, with an optional line of detail. */
export interface DeliverableCheck {
  name: string;
  passed: boolean;
  detail: string | null;
}

/**
 * A playtest's (or a build check's) result, attached to the build it tested: never a deliverable of
 * its own. Counts are null when the run didn't report them.
 */
export interface DeliverableChecks {
  checks: DeliverableCheck[];
  consoleErrors: number | null;
  consoleWarnings: number | null;
  /** The first console error in full. */
  firstError: string | null;
  /** How many local players the playtest ran with. */
  players: number | null;
  /** A screenshot on disk (absolute), in the chat's project or its own folder. */
  screenshot: string | null;
  /** Tool name to version, as the run reported them (Studio, Rojo, ...). */
  tools: Record<string, string>;
  /** When it was attached (SQLite UTC). */
  at: string;
}

/**
 * Something a chat handed in for my review (submit_for_review): a design doc, a build or an asset. It
 * only points at files already on disk and a commit; a chat can never set its verdict. Approving it
 * records my OK and tells the chat: it never allows a tool, uploads, publishes or merges.
 */
export interface Deliverable {
  id: number;
  projectId: number;
  projectName: string;
  chatId: number;
  chatTitle: string;
  provider: ProviderId;
  kind: DeliverableKind;
  title: string;
  summary: string;
  /** Absolute paths, checked to exist when it was handed in. */
  files: string[];
  commitSha: string | null;
  branch: string | null;
  checks: DeliverableChecks | null;
  status: DeliverableStatus;
  /** My note: with Ask for changes (sent to the chat as my message), or with Approve. */
  reviewerNote: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A chat's waiting permission cards, for Needs you. */
export interface PendingCards {
  chatId: number;
  chatTitle: string;
  projectId: number;
  projectName: string;
  provider: ProviderId;
  claudeAccount: string | null;
  /** The model profile it runs on (provider 'api'), so the card can say who asks. */
  profileId: string | null;
  /** The folder its tools work in (worktree or project). */
  cwd: string;
  /** What this chat's AI may do by itself: why a card came up at all. */
  permissionMode: ChatPermissionMode;
  /** When each of them was asked, in milliseconds, by its id. */
  askedAt: Record<string, number>;
  pending: PermissionRequest[];
}

/**
 * Whether Undo could take back a step that waits for a yes, by the copies the store really has.
 * yes: all it changes or deletes. part: some of it. no: none of it. some files: a command, where only the project's
 * files are sure. not files: it changes no files, so Undo has nothing to do with it. no copies: nothing is kept here.
 */
export type UndoVerdict = 'yes' | 'part' | 'no' | 'some files' | 'not files' | 'no copies';

/** Which router rule placed a message (Phase 10.5). */
export const ROUTE_RULES = ['mention', 'tier', 'route', 'classifier', 'fallback', 'override'] as const;
export type RouteRule = (typeof ROUTE_RULES)[number];

/** How a message of mine was routed: shown as a chip on it. */
export interface MessageRoute {
  eventId: number;
  rule: RouteRule;
  /** The tier of the chat it went to; null for a model outside the tiers (Gemini). */
  tier: Tier | null;
  provider: ProviderId;
  /** What the classifier suggested (D2: it only suggests), or null. */
  suggestedTier: Tier | null;
  /** The model the suggested tier would go to first, if any is ready. */
  suggestedProvider: ProviderId | null;
  reason: string;
}

/** Where a line on an operator card leads. */
export type CardLink =
  | { kind: 'chat'; projectId: number; chatId: number; messageId?: number }
  | { kind: 'note'; path: string }
  | { kind: 'handoff'; id: number }
  /** A file in this chat's own folder, by its path there (artifacts/...). */
  | { kind: 'chatFile'; path: string }
  /** A page; for Settings, `at` is the id of the part to show (lab-for-claude, mcp-servers). */
  | { kind: 'page'; page: 'handoffs' | 'notes' | 'settings'; at?: 'lab-for-claude' | 'mcp-servers' };

// ---- The orchestrator and its budgets ----

export const BUDGET_TIER_IDS = ['tier_20', 'tier_100', 'tier_200', 'api_usd', 'ollama_local', 'custom'] as const;
export type BudgetTierId = (typeof BUDGET_TIER_IDS)[number];
export const BUDGET_WINDOWS = ['five_hour', 'weekly', 'monthly'] as const;
export type BudgetWindow = (typeof BUDGET_WINDOWS)[number];
export const LIMIT_POLICIES = ['pause', 'downgrade_effort', 'reroute_fallback'] as const;
export type LimitPolicy = (typeof LIMIT_POLICIES)[number];
export const TASK_DOMAINS = [
  'coding',
  'architecture',
  'ui_vision',
  'art_3d',
  'audio',
  'playtest',
  'security_review',
  'boilerplate',
] as const;
export type TaskDomain = (typeof TASK_DOMAINS)[number];

/** A provider's plan and where its usage stands, projected locally between real checks. */
export interface ProviderTierView {
  provider: ProviderId;
  tierId: BudgetTierId;
  /** api_usd and custom: the monthly spend the percent is measured against. */
  monthlyUsdCap: number | null;
  /** Weighted tokens between real usage checks. */
  probeDeltaTokens: number;
  /** Weighted tokens that make up 100% of the plan's window, as estimated so far. */
  estimatedWindowTokens: number;
  lastProbedPercent: number | null;
  lastProbedAt: string | null;
  tokensSinceProbe: number;
  /** Where usage stands now: the last real reading plus what was spent since. Null: unlimited. */
  projectedPercent: number | null;
  tokensUntilProbe: number;
  /** A real reading has been applied at least once (until then the percent is a rough estimate). */
  calibrated: boolean;
}

export interface GameBudget {
  gameId: string;
  windowKind: BudgetWindow;
  /** The most of the plans (all models together) this project may use, or null for no limit. */
  globalMaxPercent: number | null;
  /** The most of one provider's plan this project may use. */
  perProvider: Partial<Record<ProviderId, number>>;
  onLimitReached: LimitPolicy;
  paused: boolean;
  updatedAt: string | null;
}

export interface GameUsageSummary {
  gameId: string;
  windowKind: BudgetWindow;
  /** The project's average share across the metered plans. */
  globalPercent: number;
  providers: {
    provider: ProviderId;
    weightedTokens: number;
    costUsd: number;
    /** This project's share of that provider's plan in the window (null: unlimited). */
    percent: number | null;
  }[];
  turns: number;
}

export interface BudgetDecision {
  allowed: boolean;
  action: 'allow' | LimitPolicy;
  downgradedEffort?: EffortLevel;
  reason: string;
}

/** A model a role may run on: a provider and, optionally, one of its models. */
export interface ModelRef {
  provider: ProviderId;
  model?: string | null;
}

export interface OrchestratorRole {
  id: string;
  name: string;
  taskDomain: TaskDomain;
  /** What the specialist is told; at most 1200 characters. A job description: it grants nothing. */
  instruction: string;
  defaultProvider: ProviderId | null;
  defaultModel: string | null;
  effort: EffortLevel | null;
  /** MCP servers the role is meant to use, by name. Tools that ask still ask. */
  allowedMcps: string[];
  fallbackChain: ModelRef[];
  isBuiltin: boolean;
  updatedAt: string;
}

export interface CapabilityRow {
  taskDomain: TaskDomain;
  ranking: ModelRef[];
}

/** Where one role was routed for a project. */
export interface RoleAssignment {
  roleId: string;
  roleName: string;
  taskDomain: TaskDomain;
  status: 'assigned' | 'paused' | 'unavailable';
  provider: ProviderId | null;
  model: string | null;
  effort: EffortLevel | null;
  /** The reviewer was moved to another model family than the builder's. */
  crossModelApplied: boolean;
  /** Why, step by step, in words. */
  reasons: string[];
}

export interface SubOrchestrator {
  gameId: string;
  gameName: string;
  goal: string;
  status: 'idle' | 'active' | 'paused' | 'blocked';
  assignments: RoleAssignment[];
  budget: GameBudget;
  usage: GameUsageSummary;
  updatedAt: string | null;
}

export interface OrchestratorState {
  roles: OrchestratorRole[];
  matrix: CapabilityRow[];
  crossModelReview: boolean;
  /** Providers that can take work right now. */
  connected: ProviderId[];
  games: SubOrchestrator[];
}

export type ResourceLockState = 'free' | 'held' | 'reconciling';

export interface ResourceLockSnapshot {
  resource: string;
  state: ResourceLockState;
  holderChatId: number | null;
  holderLabel: string | null;
  gameId: string | null;
  gameName: string | null;
  worktreePath: string | null;
  instanceId: string | null;
  note: string | null;
  generation: number;
  acquiredAt: number | null;
  updatedAt: number | null;
  holdingThroughCleanup: boolean;
  reconcileReason: string | null;
  waitingChatIds: number[];
}

/** What a command I type shows. Never stored as a message, never sent to a model. */
export interface OperatorCard {
  command: string;
  title: string;
  sections: {
    heading?: string;
    rows: { text: string; link?: CardLink }[];
    /** Text shown as it is, in a scrolling block (a lab tool's result). */
    pre?: string;
    /** A small preview picture, as a data: URL (an image /image made). */
    image?: string;
  }[];
}

/** One tier's week (the source's experiment 11): my messages, tokens, cost, reroutes, overrides. */
export interface TierWeek {
  tier: Tier;
  messages: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** Messages a prefix, /route or Change sent to this tier. */
  reroutes: number;
  /** Of those, the ones where I overrode the router (/route, Change). */
  overrides: number;
}

/** A chat's role inside its tier: a second Claude chat can be the reviewer. */
export const CHAT_ROLES = ['build', 'review'] as const;
export type ChatRole = (typeof CHAT_ROLES)[number];

export interface Project {
  id: number;
  path: string;
  name: string;
  /** The folder of mine it sits in (Phase 11.1), or null at the top level. */
  folderId: number | null;
  /** Its place among the projects next to it. */
  ord: number;
  /** Kept at the top on the phone and in project pickers. */
  pinned?: boolean;
  /** The chat I picked to lead it, or null: then its team or workspace says (project-lead.ts). */
  leadChatId?: number | null;
  /** "Chats": where a chat goes that isn't about a project. */
  general?: boolean;
  createdAt: string;
}

/** How a project's folder is, looked at when its page or the list opens. */
export interface ProjectFolderState {
  projectId: number;
  /** 'unknown': the disk gave no answer in time, or wouldn't say. */
  state: 'here' | 'gone' | 'unknown';
  /** Git keeps a history of it, in the folder itself or one above it. */
  git: boolean;
  /** In OneDrive, Dropbox, iCloud or another cloud drive. */
  cloud: boolean;
  empty: boolean;
}

/** A folder of mine for projects, in the sidebar (Phase 11.1). */
export interface ProjectFolder {
  id: number;
  name: string;
  ord: number;
  collapsed: boolean;
  /** #rrggbb: picked at random when the folder is made, or chosen by me. */
  color: string;
}

/** The colors a new folder picks from (vivid on the dark theme). The same list is in migration 019. */
/** The most files one message (or one huddle message, per member) takes. */
export const MAX_MESSAGE_FILES = 30;

/** The longest topic or message a huddle takes, in characters. */
export const HUDDLE_TEXT_MAX = 20_000;

export const FOLDER_COLORS = [
  '#ff5d8f',
  '#38d9e8',
  '#a77bff',
  '#7bdc65',
  '#ffb347',
  '#4d9bff',
  '#ff6bd6',
  '#2ee6a6',
  '#ffe066',
  '#ff7a59',
] as const;

/** A folder's color, for a row from before colors (or a bad value): from the palette, by id. */
export const folderColorOf = (id: number, color?: string | null): string =>
  color && /^#[0-9a-f]{6}$/.test(color) ? color : FOLDER_COLORS[id % FOLDER_COLORS.length]!;

/** Settings, Storage and backup: old working files (attachments and artifacts) moving to the vault's trash. */
export interface WorkingCleanupInfo {
  enabled: boolean;
  keepDays: number;
  /** The newest batch Undo can put back. */
  last: { at: number; files: number; chats: number } | null;
}

export interface Chat {
  id: number;
  projectId: number;
  title: string;
  provider: ProviderId;
  worktreePath: string | null;
  branch: string | null;
  model: string | null;
  effort: EffortLevel | null;
  /**
   * Claude's Ultracode or Codex's Ultra: the model splits bigger jobs across several agents by itself, and
   * uses more of the plan. Only ever turned on by me, in this chat.
   */
  ultra: boolean;
  permissionMode: ChatPermissionMode;
  /** The branch a worktree chat started from. */
  baseBranch: string | null;
  /** Codex and Gemini only: may change files in this chat's worktree. */
  allowEdits: boolean;
  /** Chats started together by "Compare models". */
  groupId: string | null;
  /** The chat's folder name under the Nightport folder's chats\, once made. */
  folder: string | null;
  /** Its role inside its tier; null means the tier's own role. */
  role: ChatRole | null;
  /** Set while I've paused the chat: no model turn starts until I resume it. */
  pausedAt: string | null;
  /** Starred chats show under Favorites in the sidebar (Phase 11.1). */
  starred: boolean;
  /** When I last opened it, for Recents. */
  openedAt: string | null;
  createdAt: string;
  /** Claude only: which of my Claude accounts it runs on (null: the default one). */
  claudeAccount: string | null;
  /** Codex only: which of my Codex accounts it runs on (null: the codex command's own sign-in). */
  codexAccount: string | null;
  /** A helper: the chat whose /helper started it. */
  helperOf: number | null;
  /** The folder of mine it's filed in, in the sidebar (null: the list itself). */
  listFolderId: number | null;
  /** Its place in that folder, as I dragged it (null: not placed yet, shows first). */
  listOrd: number | null;
  /** The model profile it runs on (provider 'api'), or null (docs/contracts.md). */
  profileId: string | null;
  /** Optional team role name remembered when created from a crew or team (never grants permissions). */
  teamRoleName?: string | null;
  /** Optional team role job description (at most 600 chars) sent on first turn or huddle. */
  teamRolePrompt?: string | null;
  /** I gave it its name: shown as it is, even when it's also the project's or folder's name. */
  named?: boolean;
  /** Its last message, for the sidebar's order (null: none yet). */
  activeAt: string | null;
  /** When set to a future ISO timestamp, hides the chat from the active inbox until then. */
  snoozedUntil?: string | null;
}

export interface KeepAwakeStatus {
  enabled: boolean;
  active: boolean;
}

export interface SleepWorktreeResult {
  terminalsClosed: number;
  /** Live terminals still running when `forceTerminals` was not set (nothing was closed yet). */
  liveTerminals: number;
}

export interface WorktreeSetupResult {
  linkedDirs: string[];
  copiedFiles: string[];
  skipped: string[];
  /** Why a folder that is there wasn't linked. */
  refused?: string;
}

export interface PickedElement {
  url: string;
  title: string;
  text: string;
}

/** One of my Claude sign-ins (Settings, Your AIs). */
export interface ClaudeAccount {
  id: string;
  name: string;
  /** The `claude` command's own sign-in. */
  isDefault: boolean;
  /** The one /helper uses. */
  isHelper: boolean;
}

/** The models whose CLIs keep one sign-in per folder, so I can keep several accounts. */
export type AccountProvider = 'claude' | 'codex';

/** One of my accounts on a model's own CLI, in Settings (Your AIs). */
export interface ProviderAccountInfo {
  id: string;
  provider: AccountProvider;
  name: string;
  /** The CLI's own sign-in (its own folder), which every chat used before I added others. */
  builtIn: boolean;
  /** New chats on this model start on this account. */
  forNewChats: boolean;
  /** Claude only: the account /helper uses. */
  isHelper: boolean;
  /** Where its sign-in folder is, to show (null: the CLI's own, wherever it keeps it). */
  folder: string | null;
  /** Asked of the CLI when the list was asked with status. */
  signedIn?: boolean;
  detail?: string;
}

export interface ClaudeAccountStatus extends ClaudeAccount {
  signedIn: boolean;
  /** How it's signed in, or why it isn't. */
  detail: string;
}

/** A helper chat, as the chat that started it sees it. */
export interface HelperInfo {
  chatId: number;
  projectId: number;
  title: string;
  accountName: string;
  branch: string;
  base: string;
  busy: boolean;
  /** Its commits the base doesn't have yet, newest first. */
  commits: GitCommit[];
}

/** A file I attached to a chat. `path` is relative to the chat folder (files/...). */
export interface AttachmentInfo {
  id: number;
  chatId: number;
  messageId: number | null;
  name: string;
  path: string;
  mime: string;
  size: number;
}

/** One file in a chat folder, for the Files panel. `path` is relative to the chat folder. */
export interface ChatFileEntry {
  path: string;
  name: string;
  size: number;
  modifiedAt: string;
}

/** My browser through the Nightport extension (Settings, Extra tools). */
export interface BrowserStatus {
  /** Chats may use it (off by default). */
  enabled: boolean;
  /** The extension asked for work in the last minute. */
  connected: boolean;
  /** When it last did (ms since 1970), 0 for never this run. */
  lastSeen: number;
  /** What the extension said it runs in (browser and version). */
  agent: string;
  /** The port this run listens on (127.0.0.1 only), 0 when off. */
  port: number;
  /** Sites it may click and type on without a card (never mail, money, sign-ins or settings pages). */
  allowedSites: string[];
  /** The extension's fixed ID, to check in the browser's extensions page. */
  extensionId: string;
  /** Version reported by the connected extension (empty if unknown/older). */
  extensionVersion?: string;
  /** Version of the extension bundled with this build of Nightport. */
  bundledVersion?: string;
}

/** A file a huddle made; `path` is absolute. `by`: the members that wrote it (empty: found in the huddle's folder). */
export interface HuddleFile extends ChatFileEntry {
  by: number[];
}

export interface ChatFiles {
  /** The chat folder's full path. */
  folder: string;
  /** My notes on this chat (notes.md), relative to the vault, to open and edit in Nightport. */
  notesRel?: string;
  artifacts: ChatFileEntry[];
  files: ChatFileEntry[];
  /** Files the chat wrote outside those two (its project, another folder): `path` is absolute. */
  made: ChatFileEntry[];
  /**
   * When the chat is filed in a sidebar folder: what the folder's chats share, and what each of
   * the other chats there made or was given. Every `path` is absolute.
   */
  inFolder?: {
    name: string;
    /** The folder every chat here may write in. */
    sharedDir: string;
    shared: ChatFileEntry[];
    chats: { chatId: number; title: string; entries: ChatFileEntry[] }[];
  };
}

export type FilePreview =
  | { kind: 'media'; dataUrl: string; video: boolean; size: number }
  | { kind: 'markdown' | 'text' | 'html'; text: string; size: number }
  | { kind: 'image'; dataUrl: string; size: number }
  /** The PDF's bytes, base64: the viewer shows them from memory in Chromium's PDF viewer. */
  | { kind: 'pdf'; data: string; size: number }
  | { kind: 'none'; reason: string; size: number };

export type ToolDecision = 'auto' | 'allowed' | 'denied' | 'rule_denied';

export type HistoryItem =
  | {
      type: 'message';
      id: number;
      ord: number;
      author: Author;
      model: string | null;
      kind: 'text' | 'review' | 'note' | 'error';
      text: string;
      providerMessageId: string | null;
      createdAt: string;
      /** Files I attached to this message. */
      attachments?: AttachmentInfo[];
      /** Written while the chat was paused, and not sent to the model yet. */
      held?: boolean;
      /** Set by Nightport: this message of mine is a handoff I sent. */
      meta?: MessageMeta;
      /** How the router placed this message of mine. */
      route?: MessageRoute;
    }
  | {
      type: 'tool';
      id: number;
      ord: number;
      provider: ProviderId;
      toolUseId: string | null;
      tool: string;
      input: unknown;
      decision: ToolDecision;
      result: string | null;
      ok: boolean | null;
      createdAt: string;
    };

/**
 * Why a step waits for the person in every permission mode, Auto and Full auto included: it changes about-me or
 * rules, or the provider itself says a person has to answer.
 */
export type MustAsk = 'memory' | 'provider';

export interface PermissionRequest {
  requestId: string;
  toolUseId: string;
  tool: string;
  input: unknown;
  title?: string;
  description?: string;
  /** Who wrote `description`: 'app' for Nightport's own explanation (memory, browser, MCP, Android, whyAsks), 'provider' for the AI/CLI. */
  descriptionSource?: 'app' | 'provider';
  /** Exact plain-word scope of what "Allow for this chat" (`remember: true`) will allow in this session. */
  rememberSummary?: string;
  /** Whether "allow for this chat" can be offered (the provider suggested a rule). */
  canRemember: boolean;
  /** Set by the provider: no permission mode answers this one, only the person. */
  mustAsk?: MustAsk;
  /** The one file it's about, absolute (Nightport fills it in): "Always allow this file" is offered. */
  file?: string;
  /** A chat on Auto asking to use a tool server I added: Allow once and Always allow are offered. */
  mcpServer?: string;
  /** Non-guarded site host for a browser step: "Always allow <site>" is offered and saved to browserAllowedSites. */
  browserSite?: string;
  /** What Nightport's own rules say the command does (shared/risk.ts), never the model's words. */
  risk?: Risk;
}

/** A request I answered, for Needs you: kept while Nightport runs, the newest first. */
export interface AnsweredCard {
  chatId: number;
  chatTitle: string;
  projectId: number;
  projectName: string;
  provider: ProviderId;
  claudeAccount: string | null;
  request: PermissionRequest;
  allowed: boolean;
  /** What the yes covers: this one time, the rest of the chat, or for good. */
  scope: 'once' | 'chat' | 'always';
  /** What I said with a no. */
  message: string | null;
  /** When, in milliseconds. */
  at: number;
}

export interface SessionInfo {
  /** Which credential is paying, as reported by the provider (Claude: apiKeySource). */
  credential: string | null;
  model: string | null;
  version: string | null;
}

export interface ChatUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  contextUsed: number | null;
  contextMax: number | null;
}

export interface ChatSnapshot {
  chat: Chat;
  items: HistoryItem[];
  /** True when a tailed snapshot omitted older items that can be loaded on demand. */
  hasEarlier?: boolean;
  /** The app stopped while this chat was mid-turn. */
  interrupted: boolean;
  busy: boolean;
  draft: string;
  pending: PermissionRequest[];
  session: SessionInfo;
  usage: ChatUsage;
  /** The latest status line from the model (a Tier 2 fallback), shown outside the transcript. */
  notice?: string | null;
  /** The notice's button, when it says something was refused that a switch allows. */
  noticeAction?: NoticeAction | null;
  /** Messages I queued while it worked, sent one at a time as turns end. */
  queue: QueuedMessage[];
  /** The number of the last event that is in this state (ChatEventEnvelope). */
  seq?: number;
}

/** An archived chat, for the Archived chats page. */
export interface ArchivedChat extends Chat {
  archivedAt: string;
  projectName: string;
  /** The start of the first message I wrote in it, on one line, so I can tell which chat it is. */
  preview?: string | null;
}

/** One chat archived automatically by Nightport, kept so it can be reviewed or brought back. */
export interface AutoArchivedItem {
  chatId: number;
  title: string;
  projectId: number;
  projectName: string;
  provider: ProviderId;
  claudeAccount: string | null;
  archivedAt: string;
}

export interface AutoArchiveSettings {
  enabled: boolean;
  /** Days without activity before a quiet chat is archived (default 30). */
  days: number;
}

export interface AutoArchiveInfo extends AutoArchiveSettings {
  /** Chats archived automatically that are still in Archived chats, newest first. */
  recent: AutoArchivedItem[];
}

export interface AutoArchiveRunResult {
  archived: AutoArchivedItem[];
  skipped: number;
}

/**
 * How soon a message from another chat should be read: at the chat's next step, when its turn ends,
 * or along with whatever it reads next (one like that never wakes an idle chat).
 */
export type QueuePriority = 'now' | 'normal' | 'later';

/** A message waiting for the chat's current turn to end. Editable until it's sent. */
export interface QueuedMessage {
  id: number;
  chatId: number;
  text: string;
  /** The chat that sent it; null for mine and Nightport's own. */
  fromChat: number | null;
  /** That chat, as it's shown (absent when it's gone). */
  from?: { title: string; provider: ProviderId; claudeAccount: string | null };
  priority: QueuePriority;
  /** What it's about, when its sender said so: its next message on that replaces this one. */
  topic: string | null;
  /** My own words to the sending chat go along with it. */
  goAhead?: boolean;
  /** When its sender last changed it. */
  editedAt?: string;
  /** The chat read it early, and asked for it once more to get my go-ahead. */
  readAt?: string;
  /** What that chat answered to a message this one left it. */
  answer?: boolean;
  attachmentIds: number[];
  /** The files it takes along, for showing in the queue. */
  attachments?: AttachmentInfo[];
  /** Open for editing: the queue waits at it until I'm done. */
  held?: boolean;
  createdAt: string;
}

/** What the main process pushes to the renderer while a chat runs. */
export type UiEvent =
  | { kind: 'item'; item: HistoryItem }
  | { kind: 'draft'; text: string }
  | { kind: 'draft-clear' }
  | { kind: 'permission'; request: PermissionRequest }
  /** `toolUseId` and `allowed` say what was decided, when the sender knows (the phone link passes them on). */
  | { kind: 'permission-resolved'; requestId: string; toolUseId?: string; allowed?: boolean }
  | { kind: 'busy'; busy: boolean }
  | { kind: 'usage'; usage: ChatUsage }
  | { kind: 'session'; session: SessionInfo }
  /** A status line shown outside the transcript and never stored (who answered when Tier 2 fell back). */
  | { kind: 'notice'; text: string; action?: NoticeAction }
  /** A handoff from this chat was proposed, sent, rejected or expired: refresh counts and banners. */
  | { kind: 'handoffs' }
  /** A schedule was asked for, accepted or changed, or a reminder was set: the Schedules page reads again. */
  | { kind: 'schedules' }
  /** The assistant did something: its list of what it did grew. */
  | { kind: 'assistant-did' }
  /** The assistant made or moved something the sidebar shows: reload the folders and chats. */
  | { kind: 'assistant-changed' }
  /** The assistant wants something shown in the window: a chat, or a page. */
  | { kind: 'assistant-open'; chatId: number | null; projectId: number | null; page: string | null }
  /** A deliverable from this chat was handed in, decided or given a playtest: refresh Needs you. */
  | { kind: 'deliverables' }
  /** A team this chat is on changed (its work list, its chats, paused): read the teams again. */
  | { kind: 'team' }
  /** This chat's running turn or tasks changed (11.3): refresh Tasks. */
  | { kind: 'tasks' }
  /** A new reading of Claude's plan windows (11.4): refresh the usage line. */
  | { kind: 'plan' }
  /** The chat itself changed (its title, say): the header and the sidebar follow. */
  | { kind: 'chat'; chat: Chat }
  /** Chats were archived or restored in the background: reload these projects' lists and Recents. */
  | { kind: 'chats-changed'; projectIds: number[] }
  /** The messages queued in this chat, as they are now. */
  | { kind: 'queue'; queue: QueuedMessage[] }
  /** The chat was cut back to before a message I edited or retried: everything from `ord` on is gone. */
  | { kind: 'cut'; ord: number };

export interface ChatEventEnvelope {
  chatId: number;
  event: UiEvent;
  /** Its number, counted over all chats: a chat's state says the last one it holds (ChatSnapshot.seq). */
  seq?: number;
}

/** A folder's first copy for undo, while it is made. */
export interface FirstCopy {
  id: number;
  projectId: number;
  /** The chat whose own copy of the project this is, or null for the project's folder. */
  chatId: number | null;
  done: number;
  /** Null while the folder is still being read. */
  all: number | null;
  /** The chats whose message waits for it. */
  waiting: number[];
}

/**
 * What may be said about undo in a folder. ready: its first copy is done. big: too big to copy whole, so only what an
 * AI opens to change is copied. not yet: nothing is promised.
 */
export type FolderPromise = 'ready' | 'big' | 'not yet';

/** The room the saved copies take, and how long and how much is kept. */
export interface SavedCopies {
  bytes: number;
  days: number;
  gb: number;
  /** False: what the folders hold now is over the limit already. */
  fits: boolean;
  /** Big files that were deleted since, and still hold their room on the drive. */
  big: { files: number; bytes: number };
  projects: SavedCopiesOf[];
}

export interface SavedCopiesOf {
  /** Null: folders that belong to no project in the list. */
  projectId: number | null;
  name: string;
  files: number;
  /** Messages that changed files and can still be undone. */
  messages: number;
}

/** A message whose AI changed files. */
export interface MessageChanges {
  turn: number;
  messageId: number;
  /** Its first words, or null when it was taken out of the chat since. */
  words: string | null;
  at: number;
  /** The AI is still at it: the list grows. */
  running: boolean;
  files: number;
  undone: boolean;
}

export interface ChangedFile {
  /** Below the chat's folder, with slashes. `outside`: its full path. */
  file: string;
  outside: boolean;
  kind: 'made' | 'changed' | 'deleted';
  /** A file tool of this chat did it. Otherwise a command did, or somebody else meanwhile. */
  sure: boolean;
}

/** What the last answer changed, where there is no Git: from the saved copies. */
export interface AnswerChanges {
  /** no copies: nothing was saved before it. running: its list isn't done yet. */
  state: 'ready' | 'running' | 'no copies';
  /** Its newest turn. */
  turn: number | null;
  /** What still stands of it. None after an undo, or when it changed nothing. */
  files: AnswerFile[];
}

export interface AnswerFile {
  /** Its full path. */
  file: string;
  /** To show: below the chat's folder with slashes, or the full path outside of it. */
  name: string;
  kind: 'made' | 'changed' | 'deleted';
  /** Why undo can't take it back, or null when it can. */
  stays: NotKept | null;
  /** Other chats that were at work meanwhile: it may be theirs. */
  chats: string[];
}

/** A message of a chat as a point to go back to, or an undo (`undoes`). The newest first. */
export interface UndoPoint {
  turn: number;
  /** The message, or for an undo the one it went back to. */
  messageId: number;
  /** What I asked: its first words, or '' when the message was taken out of the chat since. */
  label: string;
  at: number;
  /** Null while it runs. */
  ended: number | null;
  files: number;
  /** The turn this one is the undo of, or the first of those. */
  undoes: number | null;
  /** All its files were put back, and that was not taken back. Those that had no copy don't count. */
  undone: boolean;
  /** An undo that was cut off in the middle: `finish` or `bringBack` it. */
  halfway: boolean;
}

/** What undo knows of one file. `file` is its full path: it goes back in `also` and `only` as it is. */
export type UndoFile = Omit<PlannedFile, 'chats'> & {
  /** To show: below the chat's folder with slashes, or the full path outside of it. */
  name: string;
  /** The names of the other chats that changed it too. */
  chats: string[];
};

export interface UndoResult {
  /** This undo is a turn too: `bringBack` takes it back. */
  turn: number;
  files: (UndoFile & { done: boolean })[];
}

export interface ModelOption {
  value: string;
  displayName: string;
  description: string;
  efforts: EffortLevel[];
  /** It can work with Ultracode (Claude) or Ultra (Codex). */
  ultra?: true;
  /** Shown under this heading in the picker, under More models; none: with the usual ones. */
  group?: string;
  /** The model the provider uses when the chat names none. */
  isDefault?: boolean;
  /** The model id an alias stands for ('opus' is 'claude-opus-5-5'), to match what a session reports. */
  resolvedModel?: string;
}

export interface ExternalSession {
  sessionId: string;
  title: string;
  lastModified: number;
  gitBranch: string | null;
}

export interface RewindPreview {
  canRewind: boolean;
  error: string | null;
  filesChanged: string[];
  insertions: number;
  deletions: number;
}

/** Something that can be shown beside a chat: an address on this computer, or a page in the chat's folder. */
export type PreviewPlace =
  | {
      kind: 'address';
      url: string;
      /** Something listens there now. */
      answers: boolean;
    }
  | {
      kind: 'page';
      file: string;
      /** Its source: it only works once its program runs. */
      needsProgram: boolean;
    };

export type PreviewSize = 'phone' | 'computer';

/** Where the page goes, in the window's own points. */
export interface PreviewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

export interface PreviewState {
  chatId: number;
  status: 'loading' | 'ready' | 'failed';
  /** With failed: nothing listens there, the page's program stopped, or something else. */
  why?: 'no-answer' | 'stopped' | 'other';
  /** The address as it stands now, or the page's file in the project. */
  address: string;
  title: string;
  /** Something to say beside it: an error the page answered with, or a place it may not go to. */
  note: string | null;
  /** Goes up when F6 brought the keyboard back out of the page. */
  left?: number;
}

/** A part of the page I pointed at, in the page's own words (cut, on one line). */
export interface PreviewPick {
  tag: string;
  role: string;
  type: string;
  text: string;
  /** The heading above it. */
  heading: string;
  place: string;
  page: string;
  width: number;
  height: number;
  shownAs: PreviewSize;
}

export interface GitFile {
  path: string;
  /** Porcelain status letters: index and worktree columns. */
  index: string;
  worktree: string;
  untracked: boolean;
  origPath: string | null;
  /** Lines added and removed against HEAD, staged and not (a new file: all its lines). null: binary. */
  added?: number | null;
  removed?: number | null;
}

export interface GitCommit {
  sha: string;
  subject: string;
}

export interface GitStatus {
  cwd: string;
  branch: string;
  base: string | null;
  ahead: number;
  behind: number;
  files: GitFile[];
  /** Commits on this branch that the base doesn't have (worktree chats). */
  commits: GitCommit[];
  isWorktree: boolean;
  installHint: string | null;
  /** The project's own filters that weren't started for this look (electron/git-look.ts); left out when there are none. */
  filtersOff?: string[];
  /** Only for a phone: whether files changed that `files` leaves out, because they may hold a key or a sign-in. */
  hiddenChanges?: boolean;
}

/** A changed file as a paired phone may see it (electron/link/phone-changes.ts). */
export interface PhoneChange {
  path: string;
  name: string;
  kind: 'new' | 'changed' | 'deleted' | 'renamed';
  added: number | null;
  removed: number | null;
  origPath: string | null;
}

export interface PhoneChanges {
  branch: string;
  base: string | null;
  ahead: number;
  behind: number;
  isWorktree: boolean;
  files: PhoneChange[];
  /** With the ones past the end of the list. */
  total: number;
  hiddenCount: number;
  /** As in GitStatus. */
  filtersOff?: string[];
  /** Says which state of these files this is: another one once any of them is written again. */
  seen: string;
}

/** One file of an undo, as a phone may see it: never a path of the PC. */
export interface PhoneUndoFile {
  /** Its place in the plan, to say yes to it. */
  id: string;
  name: string;
  /** Not in the chat's folder: only its own name is told. */
  outside: boolean;
  what: 'back' | 'ask' | 'cannot';
  does: 'write' | 'delete';
  why: string;
  /** Why it can't go back, to say after "because". */
  because: string | null;
  chats: string[];
}

export interface PhoneUndoList {
  /** Points to go back to, the newest first. */
  points: { turn: number; label: string; at: number; files: number }[];
  /** The last undo, as long as nothing came after it: it can be taken back. */
  recent: { turn: number; label: string; at: number } | null;
  /** An undo that was cut off in the middle. */
  halfway: number | null;
  /** Of an undo that could be finished or brought back, only files outside the folder are left: not from a phone. */
  onComputer: boolean;
  notKept: { name: string; outside: boolean; because: string }[];
  notKeptMore: number;
  /** Files without a copy that are not named on a phone. */
  hiddenCount: number;
  seen: string;
}

export interface PhoneUndoPlan {
  turn: number;
  /** So many go back by themselves, the ones that aren't named with them. */
  back: number;
  files: PhoneUndoFile[];
  /** More files than are named. */
  more: number;
  hiddenBack: number;
  /** Not named, and they stay as they are: they need a look on the PC. */
  hiddenStays: number;
  beyond: string[];
  seen: string;
}

export interface PhoneUndoDone {
  how: 'undoTo' | 'bringBack' | 'finish';
  turn: number;
  moved: number;
  /** What stayed as it is. */
  left: PhoneUndoFile[];
  more: number;
  hiddenLeft: number;
  /** How it stands now. */
  list: PhoneUndoList;
}

/** How a chat's copy was at a moment, to put back. */
export interface SavePoint {
  /** When it was kept, in milliseconds. */
  id: number;
  label: string;
}

export interface PrCheck {
  id: string;
  name: string;
  state: 'passed' | 'failed' | 'running';
  url: string | null;
  detail: string | null;
}

export interface PrComment {
  id: string;
  author: string;
  /** May write to the repository. On a public one, anybody can comment. */
  insider: boolean;
  body: string;
  url: string | null;
  at: string | null;
  /** The file and line it stands on; null for a comment on the whole. */
  path: string | null;
  line: number | null;
  outdated: boolean;
  /** A review that asked for changes. */
  asksChanges: boolean;
}

export interface PullRequest {
  number: number;
  url: string;
  title: string;
  state: 'open' | 'draft' | 'merged' | 'closed';
  base: string;
  /** The commit it is at. */
  head: string;
  conflicts: boolean;
  review: 'approved' | 'changes' | 'needed' | null;
  checks: PrCheck[];
  comments: PrComment[];
}

/** How a chat's branch stands on GitHub, or why that can't be said. */
export type PullRequestView =
  /** No remote on GitHub, gh isn't installed or signed in, or no branch is checked out. */
  | { kind: 'no-github' | 'missing' | 'signed-out' | 'no-branch' }
  | {
      kind: 'ready';
      /** Where the pull request goes, and the repository the branch is pushed to (another one for a fork). */
      repo: string;
      head: string;
      isPrivate: boolean;
      headPrivate: boolean;
      branch: string;
      base: string;
      /** This is the main branch itself. */
      isMain: boolean;
      pushed: boolean;
      /** The branch here is not what GitHub has. */
      unpushed: boolean;
      pr: PullRequest | null;
    };

/** Lines added and removed, like GitHub's +12 −3 (Phase 11.2). */
/** What a running turn is doing right now (Phase 11.3). */
export type TurnActivity =
  | { kind: 'starting' }
  | { kind: 'thinking' }
  | { kind: 'writing' }
  | { kind: 'tool'; tool: string }
  | { kind: 'waiting'; tool: string }
  /**
   * No sign of life for long (electron/chat/silence.ts): since when, and what it was on then. `again`: my message can
   * be sent once more, as the turn is for one.
   */
  | { kind: 'quiet'; since: number; was: 'starting' | 'thinking' | 'writing' | 'tool'; tool?: string; again: boolean };

/** How a turn or a task ended. */
export type TaskOutcome = 'done' | 'stopped' | 'error';

/** A chat whose model is mid-turn. Times are milliseconds since 1970. */
export interface RunningTurn {
  chatId: number;
  provider: ProviderId;
  startedAt: number;
  activity: TurnActivity;
  activitySince: number;
  /** How many tools it has used so far. */
  toolUses: number;
  /** Where it is in the steps it wrote down for this message, when it did and one is under way. */
  step?: { at: number; of: number; text: string } | null;
}

/** Claude Code's own work beside a turn: a shell command or a subagent, from the Agent SDK's task events. */
export interface RunningTask {
  chatId: number;
  taskId: string;
  /** `shell`, `agent`, `workflow` or `other`. */
  kind: 'shell' | 'agent' | 'workflow' | 'other';
  description: string;
  /** Running in the background, so it outlives the turn that started it. */
  background: boolean;
  startedAt: number;
  lastTool: string | null;
  /** What it is on right now, as Claude Code words it: "Reading notes.txt". */
  doing?: string | null;
  summary: string | null;
  /** A subagent's tokens and tool uses so far, as Claude Code reports its progress. */
  tokens?: number | null;
  toolUses?: number | null;
  /** The subagent that started it, for a command (or an agent) of a subagent's own. */
  parentId?: string | null;
  /** A workflow's agents: how many it has so far, and how many are done. */
  agents?: { done: number; total: number } | null;
}

export interface FinishedTask {
  /** Unique in the list (a turn's or a task's). */
  id: string;
  /** Which task it was; none for a turn. */
  taskId?: string;
  /** A command (or an agent) another agent waited for: a chat's own list leaves it out. */
  inner?: boolean;
  /** What it said at its end is known (in a chat's own list only). It can come a moment after the end itself. */
  answered?: boolean;
  chatId: number;
  provider: ProviderId;
  kind: 'turn' | RunningTask['kind'];
  /** A task's description; null for a turn (its chat's title is shown). */
  description: string | null;
  startedAt: number;
  endedAt: number;
  outcome: TaskOutcome;
  /** How many tools it used; none when that isn't known (a command). */
  toolUses?: number;
  /** Why a turn ended with an error, as its chat says it. */
  reason?: string;
}

export interface TasksSnapshot {
  turns: RunningTurn[];
  tasks: RunningTask[];
  /** Today's, newest first. */
  finished: FinishedTask[];
  /** Messages that wait for their chat to be free, in every chat. */
  waiting: QueuedMessage[];
}

/** One step of a chat's current plan (TodoWrite / TaskCreate / TaskUpdate). */
export interface PlanStep {
  text: string;
  doing: string | null;
  status: 'pending' | 'in_progress' | 'completed';
  id?: string;
}

/** A chat's plan steps for its running turn. */
export interface ChatPlan {
  steps: PlanStep[];
  /** How many more steps exist beyond those kept. */
  left: number;
  /** Map from toolUseId to the plan step index that was in_progress when that tool began. */
  toolSteps?: Record<string, number>;
}

/** One chat's part of the board: its turn, its tasks running now, and those over since its last turn began. */
export interface ChatWork {
  turn: RunningTurn | null;
  /** Without the commands a subagent waits for: they are what that subagent is doing. */
  running: RunningTask[];
  /** Newest first. */
  finished: FinishedTask[];
  /** The running turn's plan steps, if the model kept a list. */
  plan?: ChatPlan | null;
}

/** An agent inside a workflow. */
export interface WorkflowAgent {
  label: string;
  phase: string | null;
  state: 'waiting' | 'running' | 'done' | 'stopped' | 'error';
  /** What it was asked, and what it answered: the start of each. */
  asked: string | null;
  result: string | null;
  doing: string | null;
  tokens: number | null;
  toolUses: number | null;
  startedAt: number | null;
  endedAt: number | null;
}

/** Everything known about one of a chat's tasks, running or over. */
export interface TaskDetail extends Omit<RunningTask, 'agents'> {
  endedAt: number | null;
  outcome: TaskOutcome | null;
  /** What a subagent was asked. */
  asked: string | null;
  /** A shell task's command. */
  command: string | null;
  /** What it did so far, oldest first; the first ones go when there are many. */
  steps: { at: number; text: string }[];
  agents: WorkflowAgent[];
  /** What it said at its end. */
  result: string | null;
}

/** A command the message box offers when I type /. */
export interface SlashCommandInfo {
  name: string;
  /** "[model]", "<words>", or "". */
  args: string;
  description: string;
  /** nightport: run by Nightport, never sent to a model; claude: Claude Code's own; skill: a skill, for any model. */
  source: 'nightport' | 'claude' | 'skill';
}

/** One chat in the City: numbers and names, never what was said. Times are ms since 1970. */
export interface CityWorkChat {
  id: number;
  projectId: number;
  title: string;
  provider: ProviderId;
  model: string | null;
  /** The model profile it runs on (provider 'api'), or null. */
  profileId: string | null;
  createdAt: number;
  /** Its last message (or when it began). */
  lastAt: number;
  words: number;
  messages: number;
  tokens: number;
  starred: boolean;
  /** Chats that ran one prompt side by side share it. */
  groupId: string | null;
  role: 'build' | 'review' | null;
  /** My approved notes (memories) this chat proposed. */
  memories: number;
}

/** A real link between two chats: a handoff I sent, or a comparison of one prompt. */
export interface CityWorkLink {
  from: number;
  to: number;
  kind: 'handoff' | 'compare';
}

/** Every chat with its project: what the City draws. */
export interface CityWork {
  projects: { id: number; name: string }[];
  chats: CityWorkChat[];
  links: CityWorkLink[];
  /** Notes the models may read (approved), ones waiting for my OK, and how many are for every project. */
  memory: { approved: number; pending: number; global: number };
}

/** What's waiting for me, for the City's lighthouse (12.3), straight from Nightport. */
export interface CityApprovals {
  handoffs: number;
  permissions: number;
  notes: number;
}

/** A skill or command Claude Code loaded, from the Agent SDK (never from its files). */
export interface ClaudeSkill {
  name: string;
  description: string;
  argumentHint: string;
  /** vault: our own skills plugin; plugin: another plugin's; own: the user's user or project skills. */
  source: 'vault' | 'plugin' | 'own';
}

/** One of Claude Code's own commands (/compact, /context), as it reports them. */
export interface ClaudeCommand {
  name: string;
  description: string;
  argumentHint: string;
}

export interface ClaudeCatalog {
  skills: ClaudeSkill[];
  /** Claude Code's own commands; missing in a catalog saved before they were kept. */
  builtins?: ClaudeCommand[];
  /** The project whose folder Claude Code started in (project skills depend on it). */
  projectId: number | null;
  checkedAt: number;
}

/** always: told to every new chat; fits: found when a task asks for it; off: never used. */
export type SkillMode = 'always' | 'fits' | 'off';
export type SkillGroup = 'Plan' | 'Build' | 'Check' | 'Design' | 'Ship' | 'Research' | 'Games';

/** One skill as the Skills page shows it, wherever it comes from. */
export interface SkillCard {
  name: string;
  title: string;
  group: SkillGroup | 'Yours' | 'Claude Code';
  /** What models read to decide whether it fits. */
  description: string;
  does: string;
  /** When it runs, for Nightport's own; '' for the others, whose description says it. */
  when: string;
  mode: SkillMode;
  /** nightport: came with the app; yours: in the vault; claude: Claude Code's own on this PC. */
  source: 'nightport' | 'yours' | 'claude';
  /** Its folder in the vault, for mine. */
  folder: string | null;
}

export interface SkillCardUse extends SkillCard {
  /** Things I can say that ask for it, a few of them; none when only its description tells. */
  asks: string[];
  /** How often a chat read it, as far as Nightport kept track, and when and where last. */
  uses: number;
  lastUsedAt: string | null;
  lastChatId: number | null;
  /** The only projects whose chats have it (the ones for Roblox games); left out when every chat does. */
  projects?: number[];
}

/** What a request would set off, found the way a chat finds it: on this computer, without a model. */
export interface SkillPick {
  /** The skill it asks for; null when none clearly fits. */
  name: string | null;
  /** Ones your AI could still find by itself, best first; only when none clearly fits. */
  near: string[];
}

export interface VaultSkill extends SkillInfo {
  /** When a chat last used it (SQLite UTC), and which chat. */
  lastUsedAt: string | null;
  lastChatId: number | null;
}

export interface SkillsReport {
  vault: VaultSkill[];
  claude: ClaudeCatalog | null;
  /** Every skill a chat here can use. */
  cards: SkillCardUse[];
  /** About how many tokens the ones set to always add to a new chat. */
  listTokens: number;
}

/** Why a chat stands still after its last turn, and what it is set to do about it. */
export interface ChatTrouble {
  /** plan: its plan is used up. stopped: any other error. */
  kind: 'plan' | 'stopped';
  /** When the plan is back, if its AI says so. */
  backAt: number | null;
  /** It goes on by itself then: the reminder that does it. */
  goesOn: { id: number; at: number } | null;
}

export interface UsageTotals {
  /** Turns answered. */
  messages: number;
  /** New text read. What came from the cache is apart: a long chat reads all of itself again on every turn. */
  inputTokens: number;
  /** Read again from the cache, which plans and prices count at about a tenth. Not kept in today's quick total. */
  cachedTokens?: number;
  outputTokens: number;
  /** As the providers reported it (Claude Code: the API price of its tokens, which a plan covers). */
  costUsd: number;
  /** Money actually charged: what the Anthropic API reported for Tier 2 and the router. */
  spentUsd: number;
}

export interface UsageRow extends UsageTotals {
  /** images: pictures Gemini or ComfyUI made, one row each. */
  provider: ProviderId | 'router' | 'images';
  /** Every token was reported by the provider (the Anthropic API), not estimated. */
  exact: boolean;
}

export interface UsagePeriod {
  key: 'today' | 'week' | 'month';
  /** Milliseconds since 1970. */
  since: number;
  rows: UsageRow[];
  total: UsageTotals;
}

export interface UsageReport {
  periods: UsagePeriod[];
  /** `hasKey`: a Claude API key is saved, or an Anthropic connection has one. */
  tier2: { spentUsd: number; capUsd: number | null; hasKey: boolean };
}

export interface PlanWindow {
  id: string;
  label: string;
  /** 0 to 100. */
  usedPercent: number;
  /** ISO time, or null when not reported. */
  resetsAt: string | null;
}

/** Claude's plan windows, as Claude Code reports them (an experimental call, D6). */
export interface PlanUsage {
  available: boolean;
  /** pro, max, team or enterprise, when known. */
  plan: string | null;
  windows: PlanWindow[];
  /** Why there's nothing to show, in words. */
  note: string | null;
  checkedAt: number;
  /** A later try that got no answer: the numbers are still those of `checkedAt`. */
  triedAt?: number;
}

/** What's using a Claude plan's limits, from Claude Code's own scan of this PC's transcripts. */
export interface UsageInsights {
  requests: number;
  sessions: number;
  /** Largest share first: what to do about it, a few words of what was seen, and its share (0 to 100). */
  items: { title: string; detail: string | null; pct: number }[];
  /** Named sources (agents, skills, plugins, MCP servers) and their share. */
  sources: { kind: 'Agent' | 'Skill' | 'Plugin' | 'MCP server'; name: string; pct: number }[];
}

/** Account & Usage for one Claude account: who's signed in, the plan's windows, what's using them. */
export interface AccountUsage {
  account: { email: string | null; organization: string | null; plan: string | null; auth: string | null } | null;
  plan: PlanUsage;
  /** Null when Claude Code didn't scan (not a plan sign-in, or the scan failed). */
  insights: { day: UsageInsights | null; week: UsageInsights | null } | null;
}

export interface UsageSummary {
  today: UsageTotals;
  /** The last plan reading, if any; never fetched just for this. */
  plan: PlanUsage | null;
  /** Whose plan it is, when there's more than one Claude account. */
  account?: string | null;
}

export interface DiffStat {
  files: number;
  added: number;
  removed: number;
}

export interface FileDiff {
  path: string;
  diff: string;
  binary: boolean;
  tooLarge: boolean;
  untracked: boolean;
}

export interface ArchiveCheck {
  isWorktree: boolean;
  uncommitted: string[];
  /** Null: git couldn't say, so there may be some. */
  unmerged: GitCommit[] | null;
  /** What was kept of this copy before a discard or a restore: it goes with the copy. */
  checkpoints: string[];
}

export interface SearchHit {
  messageId: number;
  chatId: number;
  chatTitle: string;
  chatProvider: ProviderId;
  projectId: number;
  projectName: string;
  author: Author;
  model: string | null;
  kind: string;
  createdAt: string;
  /** Excerpt with matches wrapped in [[ and ]]. */
  snippet: string;
}

/** A file a chat changed, or one saved in a project's assets, whose name or folder has the words. */
export interface FileHit {
  /** Its id on the Brain's map, which opens it. */
  id: string;
  name: string;
  /** In the project. */
  path: string;
  projectId: number;
  projectName: string;
  /** Milliseconds since 1970. */
  changedAt: number;
  /** The chat that changed it last, when that one is still in the list. */
  chatId: number | null;
  chatTitle: string | null;
}

/** An archived chat's messages, the newest at the end. */
export interface ArchivedText {
  messages: { id: number; author: Author; model: string | null; text: string; createdAt: string }[];
  /** How many older ones were left out. */
  earlier: number;
}

/** A message or tool step Ctrl+F found the words in, and how many times. */
export interface FindHit {
  /** 'tool' for a tool step (tool_events.id); absent or 'message' for a message (messages.id). */
  kind?: 'message' | 'tool';
  messageId: number;
  /** Its place in the chat. */
  ord: number;
  n: number;
}

export interface NoteItem {
  id: number;
  projectId: number | null;
  projectName: string | null;
  text: string;
  source: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  /** The chat that suggested it, while it is still there. */
  chatTitle?: string | null;
}

/** What a note in the vault is, from where it lives. */
export const NOTE_KINDS = [
  'chat-note',
  'artifact',
  'attachment',
  'library',
  'research',
  'memory',
  'claude-ai',
  'skill',
  'handoff',
  'note',
] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

/** A vault note that matched a search. `path` is relative to the vault, with forward slashes. */
export interface VaultHit {
  path: string;
  kind: NoteKind;
  title: string;
  chatId: number | null;
  chatTitle: string | null;
  projectId: number | null;
  projectName: string | null;
  /** ISO time the file last changed. */
  modifiedAt: string;
  /** Excerpt with matches wrapped in [[ and ]]. */
  snippet: string;
}

/** A vault note shown read-only in the app. */
export interface VaultNote {
  path: string;
  kind: NoteKind;
  title: string;
  /** The note's properties (front matter). */
  props: Record<string, string | string[]>;
  /** The text after the properties. */
  body: string;
  chatId: number | null;
  /** The claude.ai conversation, for imported chats and research that names one. */
  url: string | null;
  size: number;
  modifiedAt: string;
  /** Came from the web or another app (research, claude.ai): shown as such. */
  fromWeb: boolean;
}

/** A research note or claude.ai conversation that links back to a chat. */
export interface LinkedNote {
  path: string;
  kind: NoteKind;
  title: string;
  url: string | null;
  modifiedAt: string;
}

/** A Claude skill in the vault's skills folder (a folder with SKILL.md). */
export interface SkillInfo {
  name: string;
  description: string;
  /** The skill's folder, relative to the vault. */
  folder: string;
}

export interface VaultInfo {
  /** The vault (the Nightport folder). */
  root: string;
  /** Obsidian is installed (its obsidian:// link handler is registered). */
  obsidian: boolean;
  /** The Claude desktop app is installed (its claude:// link handler is registered). */
  claudeDesktop: boolean;
  skills: SkillInfo[];
  /** The entry for the Claude desktop app's MCP settings, or null when Node.js wasn't found. */
  desktopConfig: string | null;
  /** Notes in the search index. */
  indexed: number;
}

export interface ResearchBrief {
  /** The text typed into the new Claude chat. */
  text: string;
  /** Where it opens: the desktop app when installed, otherwise claude.ai in the browser. */
  target: 'desktop' | 'browser';
}

export interface ImportSummary {
  conversations: number;
  /** Conversations that name a Nightport chat (started from its Research button). */
  linked: number;
}

/** How I appear in Nightport: a display name and a picture (a PNG data URL), shown only. */
/** Who makes an image: Gemini (on a key, paid, or without one on the Google plan), or ComfyUI on this PC (free). */
export type ImageMaker = 'gemini' | 'local';

/** Settings, Extra tools. The Gemini key itself never reaches the page: only whether it's set. */
export interface ImageSettings {
  geminiKey: boolean;
  /** Gemini's own program is here: without a key, chats' pictures are made on the plan it is signed in with. */
  geminiPlan: boolean;
  geminiModel: string;
  /** Gemini images allowed a day, by anyone; and how many were made today. */
  geminiDailyLimit: number;
  geminiToday: number;
  /** What Google asks for one picture of the chosen model, in USD: its published price. */
  geminiPriceUsd: number;
  /** The portable ComfyUI folder (found or chosen), or null. */
  comfyFolder: string | null;
  comfyRunning: boolean;
  /** Nightport started the running ComfyUI and will stop it. */
  comfyOurs: boolean;
  /** A workflow file I chose, or null for the built-in one. */
  workflow: string | null;
  builtInWorkflow: string;
  /** The model ask_local uses. */
  localModel: string | null;
}

/** An image that was made and saved in a chat's artifacts folder. */
export interface MadeImage {
  path: string;
  maker: ImageMaker;
  model: string;
  aspect: string;
  costUsd: number;
  /** Made on the Google plan, without a key: it has no price. */
  onPlan?: boolean;
}

export interface Profile {
  name: string;
  picture: string | null;
}

export interface ProviderStatus {
  id: ProviderId;
  ok: boolean;
  detail: string;
  signIn: string;
  /** Not set up on purpose (Claude through the API with no key): left out of Settings' table. */
  unused?: boolean;
  /** The executable or script the app runs for this provider, when there is one. */
  path?: string | null;
}

/** Settings, Extra tools: speech to text in the message box. */
/** Why speech to text can't work now, and the Settings part (its id) that fixes it. */
export interface VoiceProblem {
  message: string;
  at: 'voice-settings' | 'settings-connections';
}

/** Dictation on this computer: the speech program and its model, downloaded once when I ask. */
export interface LocalVoiceStatus {
  state: 'unsupported' | 'absent' | 'downloading' | 'checking' | 'ready' | 'removing' | 'failed';
  /** Bytes here so far, while it downloads. */
  received: number;
  /** Bytes to download: what is still missing, or all of the download that runs. */
  total: number;
  /** Why the last download didn't work. */
  error: string | null;
  /** Windows, which has voice typing of its own (Win+H). */
  windows: boolean;
}

/** Where my recordings are turned into words: on this computer, or by a connection. */
export type VoiceEngine = 'local' | 'connection';

export interface VoiceSettings {
  /** The one in use. What I picked; before I pick, a connection that works, else this computer. */
  engine: VoiceEngine;
  local: LocalVoiceStatus;
  /** What stands in the way of using it; null: ready. */
  problem: VoiceProblem | null;
  /** The connection that transcribes; null: the first OpenAI connection with a key. */
  connectionId: string | null;
  /** The transcription model (gpt-transcribe for OpenAI; a local server takes its own name). */
  model: string;
  /** My own words to listen for, one per line. */
  words: string;
  /** The connections that can transcribe (OpenAI, and servers that speak its API). */
  connections: { id: string; label: string; kind: string; hasKey: boolean }[];
}

/**
 * A folder closed to AIs. closed: Nightport's search passes it by, and the AIs that take read rules have one for it.
 * search-only: its name or the Nightport folder's can't be put in a rule. outside and missing: it does nothing.
 */
export interface ClosedFolder {
  folder: string;
  state: 'closed' | 'search-only' | 'missing' | 'outside';
}

export interface AppSettings {
  denyRules: string[];
  defaultDenyRules: string[];
  /** Rules Nightport always adds for Claude (the vault's .obsidian and the notes models must not write). */
  fixedDenyRules: string[];
  /** Vault folders models never search or read (Journal and Private by default). */
  vaultExcluded: string[];
  /** The same folders, with what each one does now. */
  closedFolders: ClosedFolder[];
  /** Which API keys are saved. The keys themselves never come back to the page. */
  apiKeys: { tier2: boolean; router: boolean; lab: boolean; gemini: boolean };
  /** The monthly cap on Tier 2 API spend, and this month's spend so far (exact, from the API's usage). */
  tier2CapUsd: number | null;
  tier2SpentUsd: number;
  defaults: Partial<Record<ProviderId, { model: string | null; effort: EffortLevel | null }>>;
  whenPlanEmpty: 'ask' | 'wait';
  toolEventLog: boolean;
  toolEventLogFile: string;
  /** Files I said "Always allow" for on a card: asked about again, they get yes without one. */
  alwaysAllowedFiles: string[];
  /** Optional workspace profile per project id (mobile, game, web). */
  projectProfiles?: Record<string, ProjectProfileId>;
  /** 2.0 Simple view: true on fresh installs, false on upgrades from 1.8, always user-toggleable. */
  simpleView?: boolean;
  /** What new Claude, ChatGPT and Gemini chats start on. Chats that are there already don't change. */
  newChatMode?: AppInfo['newChatMode'];
  /** Which notices this computer shows while Nightport isn't in front. */
  notices?: Notices;
  /** What "Tell me when" turns on again after it was off. */
  noticesBefore?: Notices;
}

/** "Tell me when", on this computer: an AI waits for me, and an AI is finished or stopped. */
export interface Notices {
  needsMe: boolean;
  finished: boolean;
}

/** One chat's own copy of its project (Settings, Storage and backup). */
export interface StorageCopy {
  chatId: number;
  title: string;
  projectName: string;
  path: string;
  bytes: number;
  /** False: measuring took too long, so it is at least this much. */
  whole: boolean;
  /** Only a finished one can go: nothing unsaved, all of it merged, and quiet for a day. */
  state: 'finished' | 'working' | 'unsaved' | 'unmerged' | 'checkpoint' | 'recent' | 'unknown';
  lastAt: string;
}

/** What a backup holds, in numbers and names: shown before it is put back. */
export interface BackupContents {
  /** Says which one to put back. */
  id: string;
  name: string;
  bytes: number;
  /** `database`: a copy of the database alone, as "Back up" made it before 2.0. It has no notes in it. */
  kind: 'backup' | 'database';
  made: string | null;
  /** The version of Nightport that made it; null when the file doesn't say. */
  app: string | null;
  chats: number;
  archivedChats: number;
  messages: number;
  lastMessageAt: string | null;
  projects: string[];
  settings: number;
  /** Whether it has what the window keeps too: colors, text size, shortcuts. An older one has not. */
  look: boolean;
  notes: number;
  /** What the AIs remember: the names of those notes. */
  memory: string[];
}

/** What could not go in, beyond what never does (keys, sign-ins, paired phones, files of chats). */
export interface BackupLeftOut {
  /** Notes with something in them that looks like a key, or named like a file with keys. */
  notesWithKeys: string[];
  largeNotes: string[];
  /** Folders left out whole, for their name: made for keys or sign-ins. */
  keyFolders: string[];
  /** Notes another program had open, or went on writing to, all the time the backup waited for them. */
  busyNotes: string[];
  /** Messages that waited for their turn. */
  waitingMessages: number;
}

export interface BackupMade {
  file: string;
  bytes: number;
  holds: Omit<BackupContents, 'id' | 'name' | 'bytes'>;
  leftOut: BackupLeftOut;
}

/** What is off after putting one back, until I say yes to it again. */
export interface BackupOff {
  schedules: string[];
  toolServers: string[];
  skills: string[];
  /** In the archive: adding the folder again brings them back. */
  networkProjects: string[];
  teams: number;
  reminders: number;
  /** Chats that were on Full auto, and are on Auto now. */
  fullAuto: number;
  /** Chats whose own copy of the project isn't on this computer: they work in the project itself. */
  copiesGone: number;
  /** Connections that need their key entered again. */
  connections: number;
  notesSkipped: number;
}

export interface BackupPutBack {
  /** False: everything is as it was. */
  ok: boolean;
  /** Why not. With `ok`: why what was here before could not be kept. */
  reason: string | null;
  name: string;
  made: string | null;
  at: string;
  /** The folder with what was here before; null when there is none. */
  kept: string | null;
  off: BackupOff | null;
}

export interface BackupStatus {
  last: { at: string; file: string; bytes: number } | null;
  busy: 'making' | 'looking' | 'preparing' | null;
  /** How putting one back went, until `seen`. */
  putBack: BackupPutBack | null;
}

export interface StorageReport {
  copies: StorageCopy[];
  databaseBytes: number;
  /** The copies of the database Nightport made before an update changed it. */
  updateCopies: { count: number; bytes: number };
  /** Working files of chats untouched for a month, which a clean-up moves to the trash. */
  oldFiles?: { bytes: number; whole: boolean };
}

export type FirstStartStep =
  | 'welcome'
  | 'practice'
  | 'ai'
  | 'signing'
  | 'download'
  | 'failed'
  | 'signin'
  | 'safety'
  | 'ready';

export type FirstStartAi = 'claude' | 'codex' | 'gemini' | 'free' | 'key';

export interface FirstStartFailure {
  title: string;
  text: string;
  button: string;
  step: string;
  cause?: string;
}

export interface FirstStartState {
  done: boolean;
  step: FirstStartStep;
  ai?: FirstStartAi;
  mode?: ChatPermissionMode;
  goal?: string;
  profileId?: string;
  helloAnswer?: string | null;
  helloUntested?: boolean;
  alreadySignedIn?: boolean;
  practiceStage?: number;
  failure?: FirstStartFailure | null;
}

export interface PracticeState {
  dir: string;
  filePath: string;
  applied: boolean;
  diff: string;
}

export interface AppInfo {
  version: string;
  packaged: boolean;
  /** True only in official release builds (NIGHTPORT_OFFICIAL=1). */
  officialBuild: boolean;
  /** Last app version the user has acknowledged in "What's new" (null if never recorded). */
  lastSeenVersion: string | null;
  /** What new Claude, Codex and Gemini chats start on here: Ask first (or what was chosen in setup), or Auto before 2.0. */
  newChatMode: 'default' | 'acceptEdits' | 'plan' | 'auto';
  /** Persistent 2.0 first-start state; done: true for anyone upgrading from 1.8. */
  firstStart?: FirstStartState;
  /** Set until the person has seen it: this data came over from the private build, and a backup made first is here. */
  movedFromPrivate?: { backup: string } | null;
  userData: string;
  database: string;
  electron: string;
  node: string;
  sqlite: string;
  fakeProviders: boolean;
  /** The Nightport folder: chats, library. */
  folder: string;
}

/** A failed call carries the guard's name (sb_paused and the like) when a guard refused it. */
export type Result<T> = { ok: true; data: T } | { ok: false; error: string; code?: string };

export type {
  ArtworkAssetRecord,
  ArtworkPackRecord,
  ArtworkSearchFilter,
  AssetFormat,
  AssetTier,
  StagedAssetResult,
} from '../assets/types';
export type { VaultFacets } from '../assets/vault';
export type {
  CreateAssetKind,
  CreateJobRecord,
  CreateJobStatus,
  CreateProvider,
  CreateProviderStatus,
  CreateSpendCap,
  RequestCreateJobInput,
} from '../create/types';

import type {
  ArtworkAssetRecord,
  ArtworkPackRecord,
  ArtworkSearchFilter,
  AssetFormat,
  StagedAssetResult,
} from '../assets/types';
import type { FreeAiSize, FreeAiStatus } from './free-ai';
import type { VaultFacets } from '../assets/vault';
import type { CatalogAdded, CatalogFormat, CatalogItem, CatalogSearch } from '../assets/catalog';
import type { CreateJobRecord, CreateProviderStatus, CreateSpendCap, RequestCreateJobInput } from '../create/types';

/** Whether Nightport may check a project as a Roblox game (electron/roblox). Off until I turn it on for that one. */
export interface RobloxState {
  on: boolean;
  /** What was agreed to, also while it is off again; null when it never was on. */
  gameId: string | null;
  name: string | null;
  /** null: nobody has said. */
  stage: string | null;
  placeId: number | null;
  /** It is on, and what lies there now isn't what was agreed to: why. Nothing is checked until that is settled. */
  refused: string | null;
  /** What Nightport doesn't do for a Roblox game, in words. Empty while it is off. */
  cannot: string[];
  /** The Roblox knowledge was added for this very game, and its notes are in the Brain. False while it is off. */
  knowledge: boolean;
}

/** The Roblox knowledge pack and a project: what is missing, what is there, and what the Brain has of it. */
export interface RobloxKnowledge {
  /** I said yes to it for this game. */
  added: boolean;
  /** Notes the pack has and the project doesn't, relative to the game's folder. Only these are ever written. */
  missing: string[];
  /** How many are there already. They stay as they are, edited or not. */
  kept: number;
  /** Why nothing can be added now. */
  blocked: string | null;
  /** The Brain's cards of this project's Roblox knowledge, and a few to begin with. */
  cards: { count: number; scope: string | null; examples: { id: string; title: string; type: BrainCardType }[] };
  /** Goes back with the yes, which counts only for what was shown. */
  fingerprint: string;
}

/** What a look at a project's Roblox game found. Nothing was changed for it. */
export interface RobloxLook {
  /** on: as agreed. choose: an answer is missing (`issues` that ask). blocked: it can't be turned on. */
  status: 'on' | 'ready' | 'choose' | 'blocked';
  name: string;
  dir: string;
  /** null: not settled, or a new one is made. */
  gameId: string | null;
  /** The ids known for a folder without a marker: one of these goes back as `useId`. */
  ids: string[];
  /** The one this look was made with. */
  useId?: string;
  marker: { state: 'none' } | { state: 'missing' | 'broken' | 'found'; file: string };
  stage: string | null;
  placeId: number | null;
  places: { id: number; from: string }[];
  notes: { human: number; agent: number; more: boolean };
  /** WeldBox's checkpoints in this repository; null without git. */
  checkpoints: number | null;
  /** Programs, scripts and settings that came with the project. None is used. */
  tools: { files: string[]; more: number };
  issues: { code: string; level: 'stop' | 'ask' | 'note'; text: string }[];
  /** Goes back with the yes, which counts only for what was shown. */
  fingerprint: string;
}

export interface NightportApi {
  app: {
    info(): Promise<Result<AppInfo>>;
    openDataFolder(): Promise<Result<null>>;
    /** claude.ai's usage page in the browser. */
    openClaudeUsage(): Promise<Result<null>>;
    /** Opens the website's support page. Official builds only. */
    openSupport(): Promise<Result<null>>;
    /** Undo, cut, copy, paste or select all, on what has focus (a text box's right-click menu). */
    edit(input: { action: 'undo' | 'cut' | 'copy' | 'paste' | 'selectAll' }): Promise<Result<null>>;
    /** Opens the Nightport folder in Explorer. */
    openFolder(): Promise<Result<null>>;
    /** Records the current app version as seen so the post-update "What's new" card stays dismissed. */
    markVersionSeen(): Promise<Result<string>>;
    /** The window's own buttons (minimize, maximize, close) in a theme's colors. */
    setTitleBarColors(input: { color: string; symbolColor: string }): Promise<Result<null>>;
    /** The "brought over from the private build" notice has been seen: it isn't shown again. */
    moveNoticeSeen(): Promise<Result<null>>;
    /** Keep the PC awake while chats or background tasks are running. */
    keepAwake(): Promise<Result<KeepAwakeStatus>>;
    setKeepAwake(input: { enabled: boolean }): Promise<Result<KeepAwakeStatus>>;
  };
  projects: {
    list(): Promise<Result<Project[]>>;
    /** "Chats", for chats that aren't about a project: made the first time it's asked for. */
    general(): Promise<Result<Project>>;
    pickFolder(): Promise<Result<string | null>>;
    add(input: { path: string }): Promise<Result<Project>>;
    /** Where new, empty projects and ones from GitHub go. */
    place(): Promise<Result<string>>;
    /** Opens a folder picker for that place; the answer is the place from now on. */
    pickPlace(): Promise<Result<string>>;
    /** A new, empty folder there, as a project. */
    create(input: { name: string }): Promise<Result<Project>>;
    /** Gets a project from GitHub into a folder there. Takes as long as the download does. */
    clone(input: { address: string }): Promise<Result<Project>>;
    stopClone(): Promise<Result<null>>;
    /** How each project's folder is. */
    folders(): Promise<Result<ProjectFolderState[]>>;
    remove(input: { id: number }): Promise<Result<null>>;
    /** Into a folder (or out, with null), just before another project there, or last. */
    move(input: { id: number; folderId: number | null; beforeId: number | null }): Promise<Result<Project>>;
    /** Pins or unpins a project. */
    setPinned(input: { id: number; pinned: boolean }): Promise<Result<Project>>;
    /** Which of its chats leads it: its row in the sidebar opens that one. null: none picked. */
    setLead(input: { id: number; chatId: number | null }): Promise<Result<Project>>;
  };
  projectFolders: {
    list(): Promise<Result<ProjectFolder[]>>;
    create(input: { name: string }): Promise<Result<ProjectFolder>>;
    rename(input: { id: number; name: string }): Promise<Result<ProjectFolder>>;
    setCollapsed(input: { id: number; collapsed: boolean }): Promise<Result<ProjectFolder>>;
    /** A color of my choosing (#rrggbb), or null for a new random one. */
    setColor(input: { id: number; color: string | null }): Promise<Result<ProjectFolder>>;
    /** Deletes the folder; its projects move out. */
    remove(input: { id: number }): Promise<Result<null>>;
    /**
     * Add Trio: a Gemini, a Codex and a Claude chat on each Claude account, on the repo the folder's
     * chats work in, filed in the folder. Only the missing ones; returns what it made.
     */
    addTrio(input: { id: number }): Promise<Result<Chat[]>>;
    /** Creates (or reuses) a folder and spawns 1 chat per chosen model/profile on a chosen project folder. */
    createHivemind(input: HivemindCreateInput): Promise<Result<HivemindCreateResult>>;
    move(input: { id: number; beforeId: number | null }): Promise<Result<null>>;
  };
  /** Teams on a folder: a lead that hands out the work, and the chats that build it. */
  teams: {
    list(): Promise<Result<Team[]>>;
    create(input: TeamCreateInput): Promise<Result<TeamCreateResult>>;
    /** Stops handing out work (turns going on finish), or goes on. */
    setPaused(input: { id: number; paused: boolean; startPlan?: true }): Promise<Result<Team>>;
    setIdeas(input: { id: number; ideas: boolean }): Promise<Result<Team>>;
    setLead(input: { id: number; chatId: number }): Promise<Result<Team>>;
    addBuilder(input: { id: number; seat: TeamSeat }): Promise<Result<Team>>;
    removeBuilder(input: { id: number; chatId: number }): Promise<Result<Team>>;
    /** The team is over: its chats stay as they are. */
    end(input: { id: number }): Promise<Result<null>>;
  };
  chats: {
    list(input: { projectId: number }): Promise<Result<Chat[]>>;
    setStarred(input: { id: number; starred: boolean }): Promise<Result<Chat>>;
    /** Snoozes a chat out of the active inbox until an ISO timestamp (null wakes it immediately). */
    setSnooze(input: { id: number; until: string | null }): Promise<Result<Chat>>;
    /** Stops idle terminals and model session for a chat to free RAM without deleting files or transcripts. */
    sleepWorktree(input: { chatId: number; forceTerminals?: boolean }): Promise<Result<SleepWorktreeResult>>;
    /** Links shared dependency directories (from nightport.json or node_modules) from the main repo into a worktree. */
    linkWorktreeDeps(input: { chatId: number }): Promise<Result<WorktreeSetupResult>>;
    /** Puts a chat in one of my folders (or out, with null), just before another chat there, or last. */
    place(input: { chatId: number; folderId: number | null; beforeId: number | null }): Promise<Result<Chat>>;
    /** Opens the chat's working folder (its repo or worktree) in Explorer or in a terminal. */
    openIn(input: { chatId: number; where: 'terminal' | 'explorer' }): Promise<Result<null>>;
    /** What typing / offers in this chat: Nightport's commands, and Claude Code's in a Claude chat. */
    commands(input: { chatId: number }): Promise<Result<SlashCommandInfo[]>>;
    /**
     * A link in a message to a file or folder, anywhere on this PC: a file comes back as `chatFile`
     * (its path for the Files panel's viewer), a folder opens in Explorer. `from` is the viewer path
     * of the file the link is written in, when it's in one (a page open in Files).
     */
    openLink(input: {
      chatId: number;
      target: string;
      from?: string;
    }): Promise<
      Result<{ kind: 'chatFile'; path: string } | { kind: 'opened' } | { kind: 'text'; path: string; text: string }>
    >;
    /** A step's file, for the Files panel's viewer; a step's folder opens in Explorer (chatFile is null). */
    openPath(input: { chatId: number; path: string; reveal?: boolean }): Promise<Result<{ chatFile: string | null }>>;
    markOpened(input: { id: number }): Promise<Result<null>>;
    /** Tells main which chats the desktop window is currently viewing so background drafts aren't pushed over IPC. */
    watchDrafts(input: { chatIds: number[] | null }): Promise<Result<null>>;
    /** Files a chat in one of my sidebar folders, or (null) takes it out. */
    setListFolder(input: { chatId: number; folderId: number | null }): Promise<Result<Chat>>;
    /** Before its first message: where a chat works, and who answers. */
    retarget(input: {
      chatId: number;
      projectId?: number;
      provider?: ProviderId;
      claudeAccount?: string | null;
    }): Promise<Result<Chat>>;
    /** What a model new to this chat would read with my next message (about how many tokens). */
    switchCost(input: {
      chatId: number;
      provider: ProviderId;
    }): Promise<Result<{ tokens: number; whole: boolean; everyMessage: boolean }>>;
    /** Moves the chat to another AI or account; it reads a recap with my next message. */
    switchTo(input: {
      chatId: number;
      provider: ProviderId;
      claudeAccount?: string | null;
      codexAccount?: string | null;
      profileId?: string | null;
    }): Promise<Result<Chat>>;
    /** Starred chats, and the ten I opened last. */
    /** The chats working now, and cards waiting for me: the sidebar's dots after a reload. */
    activity(): Promise<Result<{ chatId: number; busy: boolean; waiting: number }[]>>;
    moveProject(input: { chatId: number; from: number; projectId: number }): Promise<Result<Chat>>;
    setTabPinned(input: { id: number; pinned: boolean }): Promise<Result<number[]>>;
    pinned(): Promise<Result<{ tabPins?: number[]; starred: Chat[]; recent: Chat[] }>>;
    create(input: {
      projectId: number;
      title?: string;
      provider?: ProviderId;
      worktree?: boolean;
      /** Claude only: which Claude account (default: the default one). */
      claudeAccount?: string;
      /** A model-profile chat (provider 'api'), on this profile. */
      profileId?: string;
      /** Optional team role (job description only; never grants permissions). */
      teamRole?: CrewMemberRole | null;
    }): Promise<Result<Chat>>;
    /** Puts a model-profile chat on another profile; its session restarts on it. */
    setProfile(input: { id: number; profileId: string }): Promise<Result<Chat>>;
    /** The helpers this chat started with /helper, and what each has ready to merge. */
    helpers(input: { chatId: number }): Promise<Result<HelperInfo[]>>;
    archiveCheck(input: { id: number }): Promise<Result<ArchiveCheck>>;
    rename(input: { id: number; title: string }): Promise<Result<Chat>>;
    archive(input: { id: number }): Promise<Result<null>>;
    /** Archived chats, newest first. */
    archived(): Promise<Result<ArchivedChat[]>>;
    /** What was said in an archived chat, to read it without bringing it back. */
    archivedText(input: { id: number }): Promise<Result<ArchivedText>>;
    /** Automatic archiving setting (off by default, 30 days) and what it archived recently. */
    autoArchive(): Promise<Result<AutoArchiveInfo>>;
    setAutoArchive(input: { enabled?: boolean; days?: number }): Promise<Result<AutoArchiveInfo>>;
    /** Checks quiet chats now and archives those that pass every safety check. */
    runAutoArchive(): Promise<Result<AutoArchiveRunResult & { info: AutoArchiveInfo }>>;
    /** Clears one item (or all items) from the "Archived automatically" list without deleting the chats. */
    dismissAutoArchived(input?: { chatId?: number }): Promise<Result<AutoArchiveInfo>>;
    /** Brings an archived chat back into its project's list. */
    restore(input: { id: number }): Promise<Result<Chat>>;
    /** Deletes a chat for good (archiving it first if it isn't); its folder goes to the Recycle Bin. */
    deleteForever(input: { id: number }): Promise<Result<null>>;
    /**
     * A chat I've left: if nothing was ever sent in it (New chat, then away), it goes. Its project's
     * id when it went, null when it stays.
     */
    discardIfEmpty(input: { id: number }): Promise<Result<number | null>>;
    /** A new chat has (or no longer has) something written in its box: it's kept through a restart. */
    setDraft(input: { id: number; draft: boolean }): Promise<Result<null>>;
    /** `tail`: only the newest items; `reach` / `reachTool`: and as far back as this message or tool step. */
    snapshot(input: {
      chatId: number;
      tail?: number;
      reach?: number;
      reachTool?: number;
    }): Promise<Result<ChatSnapshot>>;
    /** One page of messages (newest page first, oldest first within it), for the Desktop link. */
    /** An API chat's project access: whether its model may read the project folder, and which. */
    workspaceAccess(input: { chatId: number }): Promise<Result<WorkspaceAccess>>;
    setWorkspaceAccess(input: { chatId: number; on: boolean }): Promise<Result<WorkspaceAccess>>;
    messagePage(input: {
      chatId: number;
      before: number | null;
      limit: number;
    }): Promise<Result<{ chat: Chat; messages: Extract<HistoryItem, { type: 'message' }>[]; more: boolean }>>;
    /**
     * Sends my message through the router: a command comes back as a card (nothing stored),
     * and a prefix may send it to another chat, whose id comes back.
     */
    send(input: {
      chatId: number;
      text: string;
      attachmentIds?: number[];
    }): Promise<Result<{ chatId: number; projectId: number; card?: OperatorCard; queued?: number }>>;
    /** Stops the turn that's running, then sends this at once, ahead of anything queued. */
    sendNow(input: {
      chatId: number;
      text: string;
      attachmentIds?: number[];
    }): Promise<Result<{ chatId: number; projectId: number; card?: OperatorCard; queued?: number }>>;
    /** Edit and resend: the chat goes back to before that message of mine, which goes again changed. */
    editResend(input: { chatId: number; messageId: number; text: string }): Promise<Result<null>>;
    /** Retry: my last message again, in place of the answer it got. */
    retry(input: { chatId: number }): Promise<Result<null>>;
    /** What is wrong when its last turn ended badly; null when nothing is, or while it works. */
    trouble(input: { chatId: number }): Promise<Result<ChatTrouble | null>>;
    /** Its plan is used up: it goes on by itself once that is back. */
    waitForPlan(input: { chatId: number }): Promise<Result<ChatTrouble | null>>;
    /** Ctrl+F: the chat's messages with these letters in them, oldest first. */
    find(input: { chatId: number; query: string }): Promise<Result<FindHit[]>>;
    queueList(input: { chatId: number }): Promise<Result<QueuedMessage[]>>;
    queueEdit(input: { id: number; chatId?: number; text: string }): Promise<Result<QueuedMessage>>;
    queueRemove(input: { id: number; chatId?: number }): Promise<Result<null>>;
    /** Stops the turn that's running and sends this queued message at once. */
    queueSendNow(input: { id: number; chatId?: number }): Promise<Result<null>>;
    /** Sends the first queued message, when the chat is free (after I stopped a turn). */
    queueSendNext(input: { chatId: number }): Promise<Result<null>>;
    /** Holds a queued message while I edit it (it isn't sent meanwhile), or lets it go again. */
    queueHold(input: { id: number; chatId?: number; held: boolean }): Promise<Result<null>>;
    /** Sends a queued message to another chat instead (queued there if that one is busy too). */
    queueMove(input: { id: number; chatId?: number; toChatId: number }): Promise<Result<{ queued: boolean }>>;
    /** Reorders queued messages in a chat. */
    queueReorder(input: { chatId: number; ids: number[] }): Promise<Result<QueuedMessage[]>>;
    interrupt(input: { chatId: number }): Promise<Result<null>>;
    /** Ends a turn that fell silent; with `again` its message goes once more. */
    silent(input: { chatId: number; again: boolean }): Promise<Result<null>>;
    answerPermission(input: {
      chatId: number;
      requestId: string;
      allow: boolean;
      message?: string;
      remember?: boolean;
      always?: boolean;
      server?: 'once' | 'always';
      browserSite?: boolean;
    }): Promise<Result<null>>;
    setOptions(input: {
      chatId: number;
      model?: string | null;
      effort?: EffortLevel | null;
      ultra?: boolean;
      permissionMode?: ChatPermissionMode;
      allowEdits?: boolean;
    }): Promise<Result<Chat>>;
    rewind(input: { chatId: number; messageId: number; dryRun: boolean }): Promise<Result<RewindPreview>>;
    /** Pauses a chat (stopping a running turn) or resumes it. My messages are kept either way. */
    setPaused(input: { chatId: number; paused: boolean }): Promise<Result<Chat>>;
    /** Sends what I wrote while the chat was paused, as one turn. */
    sendHeld(input: { chatId: number }): Promise<Result<null>>;
    setRole(input: { chatId: number; role: ChatRole | null }): Promise<Result<Chat>>;
    setTeamRole(input: { chatId: number; role: CrewMemberRole | null }): Promise<Result<Chat>>;
    onEvent(listener: (envelope: ChatEventEnvelope) => void): () => void;
  };
  routes: {
    /** "Change" on a route chip: the same text to the tier I pick. */
    change(input: { eventId: number; tier: Tier }): Promise<Result<{ chatId: number; projectId: number }>>;
  };
  /** The review feed: what chats handed in (submit_for_review), and my verdicts. Approve is not Allow. */
  deliverables: {
    list(input: { projectId?: number; status?: DeliverableStatus; chatId?: number }): Promise<Result<Deliverable[]>>;
    get(input: { id: number }): Promise<Result<Deliverable>>;
    /** Marks it approved and tells its chat. Touches no file, no tool card, nothing outside Nightport. */
    approve(input: { id: number; note?: string }): Promise<Result<Deliverable>>;
    /** Marks it changes asked and sends my note to its chat as my own message. */
    requestChanges(input: { id: number; note: string; png?: Uint8Array }): Promise<Result<Deliverable>>;
    /** A playtest's result, onto the build it tested (no new deliverable, verdict unchanged). */
    attachPlaytest(input: {
      id: number;
      checks: { name: string; passed: boolean; detail?: string }[];
      consoleErrors?: number;
      consoleWarnings?: number;
      firstError?: string;
      players?: number;
      screenshot?: string;
      tools?: Record<string, string>;
    }): Promise<Result<Deliverable>>;
    /** Every chat's waiting permission cards (answered with chats.answerPermission, one at a time). */
    pendingCards(): Promise<Result<PendingCards[]>>;
    /** The requests I answered since Nightport started, the newest first (the last 50). */
    answeredCards(): Promise<Result<AnsweredCard[]>>;
  };
  handoffs: {
    list(input: { status?: HandoffStatus; chatId?: number }): Promise<Result<Handoff[]>>;
    /** One handoff, my original question, and the chats it could go to (most recent first). */
    get(input: { id: number }): Promise<Result<{ handoff: Handoff; question: string | null; targets: Chat[] }>>;
    /**
     * Sends my final text to the target chat as my message, and marks the handoff sent, in one
     * transaction. The target is a chat in that tier, or a new chat with a model in that tier.
     */
    send(input: {
      id: number;
      text: string;
      confirmed: boolean;
      targetChatId?: number;
      newChatProvider?: ProviderId;
    }): Promise<Result<{ handoff: Handoff; chatId: number }>>;
    reject(input: { id: number }): Promise<Result<Handoff>>;
  };
  /** Schedules: chats Nightport sends my instructions into on a cadence. */
  schedules: {
    list(): Promise<Result<Schedule[]>>;
    /** Makes the schedule's chat (in the project and folder) and the schedule. */
    create(input: {
      name: string;
      prompt: string;
      provider: 'claude' | 'codex' | 'gemini';
      claudeAccount?: string | null;
      projectId: number;
      folderId: number | null;
      /**
       * What its chat may do by itself, for this schedule only: as new chats start when left out. Plan
       * only is for Claude: no other AI can be held to reading.
       */
      mode?: 'default' | 'auto' | 'plan';
      cadence: ScheduleCadence;
    }): Promise<Result<Schedule>>;
    update(input: {
      id: number;
      name?: string;
      prompt?: string;
      cadence?: ScheduleCadence;
      enabled?: boolean;
    }): Promise<Result<Schedule>>;
    /** Stops the schedule; its chat stays, as an ordinary chat. */
    remove(input: { id: number }): Promise<Result<null>>;
    runNow(input: { id: number }): Promise<Result<Schedule>>;
    /** My yes to a schedule a chat or the assistant asked for: it runs from now on. */
    accept(input: { id: number }): Promise<Result<Schedule>>;
    /** Every reminder waiting to go, soonest first. */
    reminders(): Promise<Result<ReminderInfo[]>>;
    /** Stops a reminder before it goes. Returns the ones left. */
    stopReminder(input: { id: number }): Promise<Result<ReminderInfo[]>>;
    /** A reminder I set myself, at a time: my text goes into that chat when it comes. Returns them all. */
    addReminder(input: { chatId: number; at: number; text: string }): Promise<Result<ReminderInfo[]>>;
  };
  /** Huddles: a folder's chats talking a topic through, for up to 30 minutes. */
  huddle: {
    /** attachments: files I attached, already added to each member chat (chat id to attachment ids). */
    start(input: {
      folderId: number;
      topic: string;
      memberIds: number[];
      attachments?: Record<string, number[]>;
      /** Talk it through (the default), or plan only and then each one works on its part. */
      mode?: HuddleMode;
      /** Ends after this many rounds; absent: when they agree, or after 30 minutes. */
      rounds?: 1 | 3;
      /** The last member disagrees on purpose. */
      critic?: boolean;
      /** When they all agree, one of them writes the answer without waiting for me. Never for a plan: that starts work. */
      answer?: boolean;
    }): Promise<Result<HuddleState>>;
    /**
     * A huddle on one chat (its right-click Huddle): the chat takes part as itself, and a fresh chat
     * joins on each of `extras` (at most one Claude in all). attachments: files already added to
     * that chat, copied to the fresh ones.
     */
    startChat(input: {
      chatId: number;
      topic: string;
      /** Other models, or model profiles (a crew is sent as its profiles, in order). */
      extras: (
        | { provider: 'claude' | 'codex' | 'gemini'; claudeAccount: string | null; teamRole?: CrewMemberRole | null }
        | { provider: 'api'; profileId: string; teamRole?: CrewMemberRole | null }
      )[];
      attachments?: number[];
      mode?: HuddleMode;
      rounds?: 1 | 3;
      /** The first one that joins disagrees on purpose: the chat itself keeps its own view. */
      critic?: boolean;
      /** When they all agree, the chat writes the answer without waiting for me. Never for a plan: that starts work. */
      answer?: boolean;
    }): Promise<Result<HuddleState>>;
    /** One more member, from the next round on: another chat of the folder, or a fresh one on another model. */
    add(input: {
      id: number;
      who:
        | { chatId: number }
        | { provider: 'claude' | 'codex' | 'gemini'; claudeAccount: string | null }
        | { provider: 'api'; profileId: string };
    }): Promise<Result<HuddleState>>;
    /** The model each fresh chat joins with, by guestModelKey; none: its default. */
    guestModels(): Promise<Result<HuddleGuestModels>>;
    /** Picks it, for every huddle from now on (both null: back to the default). */
    setGuestModel(input: {
      provider: 'claude' | 'codex' | 'gemini';
      claudeAccount: string | null;
      model: string | null;
      effort: EffortLevel | null;
    }): Promise<Result<HuddleGuestModels>>;
    /** Something I write while it runs: everyone gets it with the next round. */
    say(input: { id: number; text: string; attachments?: Record<string, number[]> }): Promise<Result<null>>;
    /**
     * Keeps a huddle going after its rounds are over, with my message: the same members in the same chats, so they
     * keep its context; a fresh 30 minutes. attachments as for say.
     */
    continue(input: { id: number; text: string; attachments?: Record<string, number[]> }): Promise<Result<HuddleState>>;
    /**
     * Ends a huddle whose rounds are over (`ready`): one member writes the final handoff, the room and
     * every member's chat get it, and a plan they all agreed on goes out to work.
     */
    finish(input: { id: number }): Promise<Result<HuddleState>>;
    /** Stops the rounds; it then waits for me like any other whose rounds are over, or with sumUp is written up. */
    stop(input: { id: number; sumUp?: boolean }): Promise<Result<null>>;
    /** Removes it from the list for good (a running one is stopped first). */
    delete(input: { id: number }): Promise<Result<null>>;
    /** Holds it before the next round, clock stopped; resume carries on. */
    pause(input: { id: number }): Promise<Result<null>>;
    resume(input: { id: number }): Promise<Result<null>>;
    /** In the last 5 minutes: a fresh 30 minutes and a fresh set of rounds. */
    extend(input: { id: number }): Promise<Result<HuddleState>>;
    /** Stops one member's turn (it's stuck); the huddle goes on. */
    stopMember(input: { id: number; chatId: number }): Promise<Result<null>>;
    /** Leaves one out from now on: no more rounds, no vote. The others go on. */
    leaveOut(input: { id: number; chatId: number }): Promise<Result<HuddleState>>;
    /** A huddle by its id, or the folder's one going now; null when there's none. */
    get(input: { folderId?: number; chatId?: number; id?: number }): Promise<Result<HuddleState | null>>;
    /** Every huddle this session, oldest first (kept until Nightport closes). */
    list(): Promise<Result<HuddleSummary[]>>;
    /** The folder's chats that can take part (Claude, Codex and Gemini, not helpers), or a huddle's members. */
    members(input: { folderId?: number; huddleId?: number }): Promise<Result<Chat[]>>;
    /** What its models made (mockups, documents, images), newest first. */
    files(input: { id: number }): Promise<Result<HuddleFile[]>>;
    /** A preview of one of those files, for the room's viewer. */
    filePreview(input: { id: number; path: string }): Promise<Result<FilePreview>>;
    /** Opens one with its default app (documents and images only). */
    fileOpen(input: { id: number; path: string }): Promise<Result<null>>;
    /** Shows one in Explorer, or with no path the huddle's folder in Downloads. */
    fileReveal(input: { id: number; path?: string }): Promise<Result<null>>;
  };
  tiers: {
    list(): Promise<Result<TierEntry[]>>;
    /** The last 7 days by tier, for Settings (and /status). */
    economics(): Promise<Result<TierWeek[]>>;
    /** Changes one model's row in the tier map. Only Settings calls this; no model can. */
    set(input: TierEntry): Promise<Result<TierEntry[]>>;
  };
  city: {
    approvals(): Promise<Result<CityApprovals>>;
    /** Every chat, its size and its links, for the skyline. */
    work(): Promise<Result<CityWork>>;
  };
  /** The knowledge graph: the City's map, the same graph the models' graph_* tools read. */
  graph: {
    watchActivity(): Promise<Result<import('../graph/watch').WatchEvent[]>>;
    /** Every node and link (no text). */
    snapshot(): Promise<Result<KnowledgeGraph>>;
    /** Messages per project per day, the last 14 days (oldest first), for the Brain's activity lines. */
    activity(): Promise<Result<Record<number, number[]>>>;
    /** The Brain's assistant: whether the Claude API key is set, what it spent this month, the cap. */
    assistantInfo(): Promise<Result<{ hasKey: boolean; spent: number; cap: number | null }>>;
    /** Asks the assistant about what's going on; it answers from a live status snapshot. */
    ask(input: {
      question: string;
      history: { role: 'user' | 'assistant'; text: string }[];
      model: 'haiku' | 'sonnet';
      /** The project (or playbooks) the prompt bar is locked to. */
      scope?: string;
      includePlaybooks?: boolean;
    }): Promise<Result<{ text: string; model: string; costUsd: number; spentThisMonth: number }>>;
    /** One node for the card: its text, outline and links. null when it's gone. */
    node(input: { id: string }): Promise<Result<GraphNodeDetail | null>>;
    /** What a model would get for it: a project's brief, or the node as graph_node gives it. */
    brief(input: { id: string }): Promise<Result<string>>;
    /** Shows a project doc or file in Explorer (never opens it). */
    reveal(input: { id: string }): Promise<Result<null>>;
    /** Opens a changed or saved file in its own app (pictures, models, sounds, docs; never a script). */
    open(input: { id: string }): Promise<Result<null>>;
    /** Puts a changed or saved file in a chat's message box (its last chat unless one is named). */
    attach(input: { id: string; chatId?: number }): Promise<Result<{ chatId: number; attachment: AttachmentInfo }>>;
  };
  /** The assistant at the top of the window: sets things up for me, on the model I pick. */
  assistant: {
    get(): Promise<Result<AssistantState>>;
    /** Asks it something. It works in a hidden scratch chat; its events arrive as that chat's. */
    ask(input: { text: string }): Promise<Result<AssistantState>>;
    setModel(input: {
      provider: ProviderId;
      claudeAccount?: string | null;
      profileId?: string | null;
      /** Which of the provider's models (an Ollama model's name); null: the provider's default. */
      model?: string | null;
    }): Promise<Result<AssistantState>>;
    /** Forgets the conversation: the next question starts clean. */
    reset(): Promise<Result<AssistantState>>;
    stop(): Promise<Result<AssistantState>>;
    /** My answer to a card: accept (all of it, or only some settings) or not now. A command runs before this returns. */
    answer(input: { id: number; accept: boolean; only?: string[] }): Promise<Result<AssistantState>>;
    /** Puts back the settings a change I accepted replaced. */
    undo(input: { id: number }): Promise<Result<AssistantState>>;
    /** Asks a question that ended badly again, as a new attempt that knows what the first one did. */
    retry(input: { turn: number }): Promise<Result<AssistantState>>;
    /** Approves a pending MCP plugin setup proposal staged by the assistant. */
    approveProposal(input: {
      id: string;
      secrets?: { name: string; value: string }[];
      projectIds?: number[] | null;
      replaceExisting?: boolean;
    }): Promise<Result<{ state: AssistantState; mcp: McpState; probe: McpProbeResult }>>;
    /** Dismisses a pending MCP plugin setup proposal without installing anything. */
    dismissProposal(input: { id: string }): Promise<Result<AssistantState>>;
  };
  /** Multi-chat Broadcast Mode: explicit recipients, canonical dir leases, live delivery strip, and Stop All. */
  /** One task for several models side by side, each in its own worktree. */
  compare: {
    start(input: CompareStart): Promise<Result<CompareSummary>>;
    /** One more attempt at the same task; `dispatchId`: a new id for its sending. */
    add(input: { id: string; pick: ComparePick; dispatchId: string }): Promise<Result<CompareSummary>>;
    list(): Promise<Result<CompareSummary[]>>;
    get(input: { id: string }): Promise<Result<CompareRun>>;
    diff(input: { id: string; chatId: number; path: string }): Promise<Result<FileDiff>>;
    /** Merges one attempt into its base; the number of commits. */
    keep(input: { id: string; chatId: number }): Promise<Result<number>>;
    archiveRest(input: { id: string }): Promise<Result<number>>;
    forget(input: { id: string }): Promise<Result<null>>;
  };
  broadcast: {
    start(input: BroadcastStartInput): Promise<Result<BroadcastSnapshot>>;
    get(input: { dispatchId: string }): Promise<Result<BroadcastSnapshot | null>>;
    list(): Promise<Result<BroadcastSnapshot[]>>;
    stop(input: { dispatchId: string }): Promise<Result<BroadcastSnapshot>>;
    retry(input: BroadcastRetryInput): Promise<Result<BroadcastSnapshot>>;
    onChanged(listener: (snapshot: BroadcastSnapshot) => void): () => void;
  };
  /** The Brain's cards: Markdown notes with properties, indexed from the files on disk. */
  cards: {
    list(input?: BrainCardQuery): Promise<Result<BrainCardList>>;
    get(input: { id: string }): Promise<Result<BrainCardDetail>>;
    /** Writes the properties (and the body, when given) to the card's file. */
    save(input: { id: string; props: BrainCardProps; body?: string }): Promise<Result<BrainCard>>;
    /** Makes a new card in a folder of its scope. Never replaces a file. */
    create(input: {
      scope: string;
      folder: string;
      title: string;
      props: BrainCardProps;
      body: string;
    }): Promise<Result<BrainCard>>;
    /** The card's cover as a small image (a data URL), or null. */
    cover(input: { id: string }): Promise<Result<string | null>>;
    /** Opens the card's file in my default editor for Markdown. */
    openExternal(input: { id: string }): Promise<Result<null>>;
    /** The folders of a scope a new card may go in. */
    folders(input: { scope: string }): Promise<Result<string[]>>;
    /** Throws the index away and builds it again from the files. */
    reindex(): Promise<Result<{ added: number; changed: number; removed: number; total: number }>>;
    /** A draft card from a chat or some text, written by the Brain's model. Nothing is saved. */
    distill(
      input: ({ chatId: number } | { text: string }) & { kind: 'rule-card' | 'adr' },
    ): Promise<
      Result<{ title: string; type: 'rule-card' | 'adr'; domain: string; body: string; suggestedFolder: string }>
    >;
  };
  skills: {
    list(): Promise<Result<SkillsReport>>;
    /** Asks Claude Code what it loads now (it may start Claude Code briefly). */
    refreshClaude(): Promise<Result<ClaudeCatalog | null>>;
    /** When a skill is used: always listed, when it fits, or never. New chats follow it. */
    setMode(input: { name: string; mode: SkillMode }): Promise<Result<null>>;
    /** A skill's instructions, to read. */
    read(input: { name: string }): Promise<Result<{ text: string }>>;
    /** Which skill a chat would be pointed to for this request, and the nearest ones when none clearly fits. */
    which(input: { text: string }): Promise<Result<SkillPick>>;
    /** Copies one of Nightport's own into the vault, to change it. Returns its path. */
    makeMine(input: { name: string }): Promise<Result<{ path: string }>>;
    /** Makes skills\<name>\SKILL.md from a short template. Returns its path in the vault. */
    create(input: { name: string; description: string }): Promise<Result<{ path: string }>>;
    /**
     * Has a model draft a skill: a new one, or a change to `current`. It runs in a throwaway chat with
     * the model chosen for Ask Nightport, and only drafts: nothing is saved until I keep it.
     */
    draft(input: {
      name: string | null;
      request: string;
      current: string | null;
    }): Promise<Result<{ chatId: number; modelName: string }>>;
    /** How a draft is going: still writing, or the SKILL.md it wrote (or why there is none). */
    draftStatus(input: { chatId: number }): Promise<Result<SkillDraftStatus>>;
    /** Throws a draft's chat away. */
    draftEnd(input: { chatId: number }): Promise<Result<null>>;
  };
  zestssh: ZestSshApi;
  driveArchive: {
    run(input: import('../ipc/contract').Input<'driveArchive:run'>): Promise<Result<DriveArchiveView>>;
  };
  usage: {
    report(): Promise<Result<UsageReport>>;
    modelPerformance(): Promise<Result<import('./model-performance').ModelPerformanceReport>>;
    /** Claude's plan windows. With refresh, asks Claude Code now (it may start Claude Code briefly). */
    /** A Claude account's plan windows (none or null: the default account). */
    plan(input: { refresh: boolean; accountId?: string | null }): Promise<Result<PlanUsage>>;
    summary(input?: { accountId?: string | null }): Promise<Result<UsageSummary>>;
    /** Account & Usage for a Claude account: who's signed in, its windows, what's using them. */
    account(input: { accountId?: string | null }): Promise<Result<AccountUsage>>;
    /** What's known about an account already, without asking Claude Code (null: nothing yet). */
    accountCached(input: { accountId?: string | null }): Promise<Result<AccountUsage | null>>;
  };
  tasks: {
    list(): Promise<Result<TasksSnapshot>>;
    /** Stops a chat's running turn, or with taskId one of its Claude Code tasks. */
    stop(input: { chatId: number; taskId?: string }): Promise<Result<null>>;
    clearFinished(): Promise<Result<null>>;
    /** One chat's turn and tasks. */
    chat(input: { chatId: number }): Promise<Result<ChatWork>>;
    /** Everything known about one task; null when it is no longer known. */
    detail(input: { chatId: number; taskId: string }): Promise<Result<TaskDetail | null>>;
  };
  git: {
    status(input: { chatId: number }): Promise<Result<GitStatus>>;
    /** Makes the chat's folder a repository with a first commit. Only after a click that said so. */
    startHistory(input: { chatId: number }): Promise<Result<null>>;
    /** The chat's change size: against its base for a worktree chat, otherwise uncommitted. Null outside git. */
    diffStat(input: { chatId: number }): Promise<Result<DiffStat | null>>;
    /** A project folder's uncommitted change size. Null outside git. */
    projectDiffStat(input: { projectId: number }): Promise<Result<DiffStat | null>>;
    diff(input: { chatId: number; path: string }): Promise<Result<FileDiff>>;
    /** What a paired phone gets of a chat's changes: nothing that may hold a key. */
    phoneChanges(input: { chatId: number }): Promise<Result<PhoneChanges>>;
    phoneDiff(input: { chatId: number; path: string }): Promise<Result<FileDiff>>;
    stage(input: { chatId: number; paths: string[]; stage: boolean }): Promise<Result<null>>;
    discard(input: { chatId: number; path: string }): Promise<Result<null>>;
    /** `paths`: only these files, whatever else is staged (that stays staged). */
    commit(input: { chatId: number; message: string; all: boolean; paths?: string[] }): Promise<Result<GitCommit>>;
    draftMessage(input: { chatId: number }): Promise<Result<string>>;
    mergeBack(input: { chatId: number }): Promise<Result<GitCommit[]>>;
    /** Every file a chat's own copy changed since it left its base, committed or not. */
    copyFiles(input: {
      chatId: number;
    }): Promise<Result<{ path: string; added: number | null; removed: number | null }[]>>;
    /** Keeps how the copy is, then makes it what its base is now. */
    discardCopy(input: { chatId: number }): Promise<Result<SavePoint>>;
    /** What discardCopy and restorePoint kept, the newest first. */
    checkpoints(input: { chatId: number }): Promise<Result<SavePoint[]>>;
    /** Puts one back; how the copy is now is kept first. */
    restorePoint(input: { chatId: number; id: number }): Promise<Result<null>>;
    /** How the chat's branch stands on GitHub: its pull request, the checks and the comments. */
    pullRequest(input: { chatId: number }): Promise<Result<PullRequestView>>;
    /** Pushes the branch and opens a pull request in `repo`, the one shown when I said yes. */
    openPullRequest(input: {
      chatId: number;
      repo: string;
      title: string;
      body: string;
      draft: boolean;
    }): Promise<Result<{ url: string; number: number | null }>>;
    pushBranch(input: { chatId: number; repo: string }): Promise<Result<null>>;
    draftPullRequest(input: { chatId: number }): Promise<Result<{ title: string; body: string }>>;
    /** The picked failed checks and comments as a message for the chat. */
    pullRequestFeedback(input: { chatId: number; checks: string[]; comments: string[] }): Promise<Result<string>>;
  };
  files: {
    list(input: { chatId: number }): Promise<Result<string[]>>;
    /** Full path of a file dropped on the window (Electron no longer exposes File.path). */
    pathForFile(file: File): string;
  };
  attachments: {
    /** Copies dropped or picked files (real files only) into the chat folder's files\. */
    addFiles(chatId: number, files: File[]): Promise<Result<AttachmentInfo[]>>;
    /** Saves bytes (a file from the phone, or a pasted screenshot with temp: kept a week) in the chat folder. */
    addData(input: { chatId: number; name: string; data: Uint8Array; temp?: boolean }): Promise<Result<AttachmentInfo>>;
    /** Which of these attachments are still waiting to be sent in this chat (a kept draft). */
    unsent(input: { chatId: number; ids: number[] }): Promise<Result<AttachmentInfo[]>>;
    /** Opens a file dialog and attaches what I pick. */
    pick(input: { chatId: number }): Promise<Result<AttachmentInfo[]>>;
    /** On Windows: opens ms-screenclip: and waits for one new clipboard image, or returns null when cancelled. */
    snipScreen(input: { chatId: number; token: string }): Promise<Result<AttachmentInfo | null>>;
    /** Stops waiting only for the caller's own screen snip token so clipboard polling ends at once. */
    cancelSnip(input: { token: string }): Promise<Result<null>>;
    /** True only where the OS screen-snip flow (Windows ms-screenclip:) is available. */
    canSnipScreen: boolean;
    /** Removes an attachment that hasn't been sent yet. */
    remove(input: { id: number }): Promise<Result<null>>;
  };
  voice: {
    get(): Promise<Result<VoiceSettings>>;
    set(input: {
      connectionId: string | null;
      model: string;
      words: string;
      /** Left out: stays as it is. */
      engine?: VoiceEngine;
    }): Promise<Result<VoiceSettings>>;
    /**
     * What I said, as text: the recording goes to the engine in use and nowhere else. This computer
     * takes only 16 kHz mono WAV (electron/shared/voice.ts encodeWav). `runId`: a new UUID for every
     * try, which stop() ends it by.
     */
    transcribe(input: { engine: VoiceEngine; data: Uint8Array; mime: string; runId: string }): Promise<Result<string>>;
    /** Stops turning that one recording into words on this computer; one that is over is left alone. */
    stop(input: { runId: string }): Promise<Result<null>>;
    /** Picks this computer and starts downloading its voice model. voice.get follows it. */
    download(): Promise<Result<VoiceSettings>>;
    cancelDownload(): Promise<Result<VoiceSettings>>;
    /** Deletes the voice model from this computer. */
    removeModel(): Promise<Result<VoiceSettings>>;
  };
  /** The free AI on this computer (shared/free-ai.ts). Every call answers with how it stands now. */
  freeAi: {
    /** Looks at the computer, its free space and Ollama. Changes nothing. */
    look(): Promise<Result<FreeAiStatus>>;
    /** I pressed this size: starts downloading it, or goes on with it. */
    get(input: { size: FreeAiSize }): Promise<Result<FreeAiStatus>>;
    pause(): Promise<Result<FreeAiStatus>>;
    /** Goes on after a pause or a problem, or tries again now while it waits for the internet. */
    resume(): Promise<Result<FreeAiStatus>>;
    /** Stops, and deletes what was downloaded. */
    cancel(): Promise<Result<FreeAiStatus>>;
    /** Deletes a model that is ready. */
    remove(input: { size: FreeAiSize }): Promise<Result<FreeAiStatus>>;
    /** Asks the maker whether there is a newer version of the copy Nightport got. */
    checkNewer(): Promise<Result<FreeAiStatus>>;
    update(): Promise<Result<FreeAiStatus>>;
    /** The maker's download page, in the browser. */
    openPage(): Promise<Result<null>>;
    onChanged(listener: (status: FreeAiStatus) => void): () => void;
  };
  /** Persistent 2.0 first-start state (closing at any step returns to that step; upgrades skip it). */
  firstStart: {
    get(): Promise<Result<FirstStartState>>;
    save(input: Partial<FirstStartState>): Promise<Result<FirstStartState>>;
  };
  /** Real temporary folder sandbox for the one-minute practice change and undo (d-practice). */
  practice: {
    prepare(): Promise<Result<PracticeState>>;
    apply(): Promise<Result<PracticeState>>;
    undo(): Promise<Result<PracticeState>>;
    cleanup(): Promise<Result<null>>;
  };
  preview: {
    /** A page to show with its own scripts on: its nppreview: URL, for a sandboxed frame (network off). */
    page(input: { html: string }): Promise<Result<string>>;
  };
  links: {
    /**
     * A link to a file or folder anywhere but a chat's own pane (a huddle, Ask Nightport, a note, a
     * skill). `view` gives a file's preview and opens a folder in Explorer; `look` only says what it
     * is; `app` opens a file in its own app; `reveal` shows it in its folder. `from` is the file the
     * link is written in: in the chat's folder, or without a chat in the Nightport folder.
     */
    open(input: {
      target: string;
      chatId: number | null;
      from: string | null;
      how: 'view' | 'look' | 'app' | 'reveal';
    }): Promise<Result<OpenedLink>>;
  };
  chatFiles: {
    list(input: { chatId: number }): Promise<Result<ChatFiles>>;
    preview(input: { chatId: number; path: string }): Promise<Result<FilePreview>>;
    /** A file in the chat's own folder, whole (the phone link's downloads use it). `data` is null when it is over `max` bytes. */
    bytes(input: {
      chatId: number;
      path: string;
      max: number;
    }): Promise<Result<{ name: string; mime: string; size: number; data: Uint8Array | null }>>;
    workspaceList(input: { chatId: number; dir?: string; query?: string }): Promise<
      Result<{
        dir: string;
        entries: { kind: 'dir' | 'file'; name: string; rel: string; size?: number; modifiedAt?: string }[];
        truncated: boolean;
      }>
    >;
    workspacePreview(input: { chatId: number; path: string }): Promise<Result<FilePreview>>;
    workspaceBytes(input: {
      chatId: number;
      path: string;
      max: number;
    }): Promise<Result<{ name: string; mime: string; size: number; data: Uint8Array | null }>>;
    /** Opens a document or image with its default app; never anything runnable. */
    open(input: { chatId: number; path: string; browser?: boolean }): Promise<Result<null>>;
    /** Shows a file (or the chat folder) in Explorer. */
    reveal(input: { chatId: number; path?: string }): Promise<Result<null>>;
    /** Copies a file where I pick (Downloads to start): the saved path, or null if I cancelled. */
    saveAs(input: { chatId: number; path: string }): Promise<Result<string | null>>;
    /** Saves a code block into artifacts\ and returns its path. */
    saveSnippet(input: { chatId: number; lang?: string; text: string }): Promise<Result<string>>;
    /** Copies an artifact into the vault's library, with properties linking back to the chat. */
    moveToLibrary(input: { chatId: number; path: string }): Promise<Result<string>>;
    /** Opens the chat's transcript, its notes.md, or a file in its folder, in Obsidian. */
    openInObsidian(input: { chatId: number; path?: string; note?: 'transcript' | 'notes' }): Promise<Result<null>>;
    /** Research notes and claude.ai conversations that link back to this chat. */
    linked(input: { chatId: number }): Promise<Result<LinkedNote[]>>;
  };
  vault: {
    info(): Promise<Result<VaultInfo>>;
    /** The old working files cleanup: whether it runs, after how many days, and its last batch. */
    cleanupInfo(): Promise<Result<WorkingCleanupInfo>>;
    setCleanup(input: { enabled: boolean }): Promise<Result<WorkingCleanupInfo>>;
    /** Moves old working files to the trash now. */
    cleanupNow(): Promise<Result<{ files: number; chats: number; info: WorkingCleanupInfo }>>;
    /** Puts the last batch back. */
    undoCleanup(): Promise<Result<{ restored: number; kept: number; info: WorkingCleanupInfo }>>;
    search(input: { query: string; projectId?: number }): Promise<Result<VaultHit[]>>;
    read(input: { path: string }): Promise<Result<VaultNote>>;
    /** A note's whole text to edit here, and whether it may be (my memory, skills and library). */
    source(input: { path: string }): Promise<Result<{ text: string; editable: boolean }>>;
    /** Saves a note I edited here; the version before is kept in .history. */
    save(input: { path: string; text: string }): Promise<Result<null>>;
    openInObsidian(input: { path: string }): Promise<Result<null>>;
    reveal(input: { path: string }): Promise<Result<null>>;
    /** Opens a note's claude.ai conversation in the browser. */
    openClaude(input: { path: string }): Promise<Result<null>>;
    /** Opens memory\about-me.md or memory\rules.md for editing (Obsidian, or the default app). */
    editMemory(input: { file: 'about-me' | 'rules' }): Promise<Result<null>>;
    openSkillsFolder(): Promise<Result<null>>;
    /** Imports a claude.ai data export (.zip, or its conversations.json) picked in a dialog. */
    importClaudeExport(): Promise<Result<ImportSummary | null>>;
  };
  research: {
    importGemini(input: { chatId: number; title: string; report: string }): Promise<Result<string>>;
    /** The brief a new Claude chat would get for this question. */
    brief(input: { chatId: number; question: string }): Promise<Result<ResearchBrief>>;
    /** Opens a new Claude chat (desktop app, or claude.ai) with the brief typed in. */
    open(input: { chatId: number; question: string }): Promise<Result<ResearchBrief>>;
  };
  search: {
    query(input: {
      query: string;
      projectId?: number;
      /** Only this chat's messages. */
      chatId?: number;
      provider?: ProviderId;
      author?: Author;
      since?: string;
      /** Only starred chats, or only archived ones. */
      where?: 'starred' | 'archived';
    }): Promise<Result<SearchHit[]>>;
    /** Files chats changed or saved, by name or folder. */
    files(input: { query: string; projectId?: number }): Promise<Result<FileHit[]>>;
  };
  notes: {
    list(input: { status?: 'pending' | 'approved' | 'rejected' }): Promise<Result<NoteItem[]>>;
    /** `everyProject`: kept for all of them, not only the one it was suggested for. */
    decide(input: { id: number; approve: boolean; everyProject?: boolean }): Promise<Result<null>>;
    add(input: { projectId?: number; text: string }): Promise<Result<null>>;
  };
  data: {
    exportChat(input: { chatId: number }): Promise<Result<string | null>>;
    /** What Nightport keeps here and how much room it takes. */
    storage(): Promise<Result<StorageReport>>;
    /** Archives a chat whose own copy is finished, which removes the copy. */
    cleanCopy(input: { chatId: number }): Promise<Result<null>>;
  };
  /** One file with my chats, settings, projects list, notes and what the AIs remember (electron/backup). */
  backup: {
    status(): Promise<Result<BackupStatus>>;
    /** Asks where to, and makes it. Null: I closed the question. */
    make(): Promise<Result<BackupMade | null>>;
    /** Asks for a file, checks it and says what is in it. Null: I closed the question. */
    choose(): Promise<Result<BackupContents | null>>;
    /** Puts the chosen one back and restarts. Refused while something works, unless `stopWork`. */
    putBack(input: { id: string; stopWork?: boolean }): Promise<Result<null>>;
    /** What a restart would stop now, in words; null: nothing. */
    work(): Promise<Result<string | null>>;
    /** I chose not to use it. */
    forget(): Promise<Result<null>>;
    /** I read how it went. */
    seen(): Promise<Result<null>>;
  };
  /** My accounts on every model whose CLI keeps one sign-in per folder (Claude and Codex). */
  accounts: {
    /** Each one, with whether it is signed in when `status` is set (its CLI answers). */
    list(input: { status: boolean }): Promise<Result<ProviderAccountInfo[]>>;
    add(input: { provider: AccountProvider; name: string }): Promise<Result<ProviderAccountInfo>>;
    rename(input: { provider: AccountProvider; id: string; name: string }): Promise<Result<null>>;
    /** Removes it and its sign-in folder here (it signs out of Nightport, not out of the account). */
    remove(input: { provider: AccountProvider; id: string }): Promise<Result<null>>;
    /** New chats on this model start on it. */
    setForNewChats(input: { provider: AccountProvider; id: string }): Promise<Result<null>>;
    /** Shows its sign-in folder in Explorer. */
    openFolder(input: { provider: AccountProvider; id: string }): Promise<Result<null>>;
  };
  claudeAccounts: {
    /** The accounts, with whether each is signed in when `status` is set (it asks Claude Code). */
    list(input: { status: boolean }): Promise<Result<ClaudeAccountStatus[]>>;
    add(input: { name: string }): Promise<Result<ClaudeAccount>>;
    remove(input: { id: string }): Promise<Result<null>>;
    /** The account /helper uses. */
    setHelper(input: { id: string }): Promise<Result<null>>;
  };
  profile: {
    get(): Promise<Result<Profile>>;
    setName(input: { name: string }): Promise<Result<Profile>>;
    /** Opens a file picker; the chosen picture is cropped square and resized to 256 pixels. */
    choosePicture(): Promise<Result<Profile>>;
    removePicture(): Promise<Result<Profile>>;
  };
  /** Settings, Extra tools. The Gemini key goes through settings.setApiKey. */
  images: {
    settings(): Promise<Result<ImageSettings>>;
    /** The image models the saved Gemini key can use. */
    geminiModels(): Promise<Result<string[]>>;
    setGeminiModel(input: { model: string }): Promise<Result<ImageSettings>>;
    setDailyLimit(input: { limit: number }): Promise<Result<ImageSettings>>;
    /** Opens a folder picker for the portable ComfyUI. */
    chooseComfyFolder(): Promise<Result<ImageSettings>>;
    /** Opens a file picker for an API-format workflow. */
    chooseWorkflow(): Promise<Result<ImageSettings>>;
    useBuiltInWorkflow(): Promise<Result<ImageSettings>>;
    /** Stops the ComfyUI Nightport started, to free the graphics card. */
    stopComfy(): Promise<Result<ImageSettings>>;
  };
  /** Recording mode: stand-ins for names and paths in the app's own chrome (shared/recording.ts). */
  recording: {
    get(): Promise<Result<RecordingState>>;
    /** Turns it on or off, or changes how names are disguised. On this computer only. */
    set(input: { on?: boolean; level?: RedactLevel }): Promise<Result<RecordingState>>;
  };
  settings: {
    get(): Promise<Result<AppSettings>>;
    setDenyRules(input: { rules: string[] }): Promise<Result<{ rules: string[]; invalid: string[] }>>;
    /** The always-allowed files, replaced (Settings removes one by saving the rest). */
    setAlwaysAllowedFiles(input: { files: string[] }): Promise<Result<{ files: string[] }>>;
    setDefaults(input: {
      provider: ProviderId;
      model: string | null;
      effort: EffortLevel | null;
    }): Promise<Result<null>>;
    /** What a chat does when its plan is used up. */
    /** For new chats only. */
    setNewChatMode(input: { mode: AppInfo['newChatMode'] }): Promise<Result<null>>;
    setNotices(input: Notices): Promise<Result<Notices>>;
    setWhenPlanEmpty(input: { value: 'ask' | 'wait' }): Promise<Result<null>>;
    setToolEventLog(input: { enabled: boolean }): Promise<Result<null>>;
    /** Saves an API key with Windows safeStorage, or removes it with null. */
    setApiKey(input: { name: 'tier2' | 'router' | 'lab' | 'gemini'; key: string | null }): Promise<Result<null>>;
    setTier2Cap(input: { usd: number | null }): Promise<Result<null>>;
    /** The closed folders, replaced. A new one has to be a folder in the Nightport folder. */
    setVaultExcluded(input: { folders: string[] }): Promise<Result<ClosedFolder[]>>;
    /** Asks for a folder, starting in the Nightport folder, and closes it. null when none was picked. */
    chooseVaultExcluded(): Promise<Result<ClosedFolder[] | null>>;
    setProjectProfile(input: {
      projectId: number;
      profileId: ProjectProfileId | null;
    }): Promise<Result<Record<string, ProjectProfileId>>>;
    setSimpleView(input: { enabled: boolean }): Promise<Result<{ simpleView: boolean }>>;
  };
  /** The MCP servers I added for Claude chats, and the lab's place among them. */
  mcp: {
    list(): Promise<Result<McpState>>;
    /** Adds a server, or changes the one named `replacing`. Values are stored encrypted, never sent back. */
    save(input: { server: McpServerInput; replacing?: string | null }): Promise<Result<McpState>>;
    remove(input: { name: string }): Promise<Result<McpState>>;
    setEnabled(input: { name: string; enabled: boolean }): Promise<Result<McpState>>;
    /** Connects to a saved server and lists its tools. */
    test(input: { name: string }): Promise<Result<McpProbeResult>>;
    /** Connects to a server as the form has it now and lists its tools. Nothing is saved. */
    probe(input: { server: McpServerInput; replacing?: string | null }): Promise<Result<McpProbeResult>>;
    /** Runs interactive browser OAuth 2.1 sign-in for a remote MCP server and probes its tools. */
    oauthSignIn(input: {
      server: McpServerInput;
      replacing?: string | null;
      save?: boolean;
    }): Promise<Result<McpOAuthSignInResult>>;
    /** Removes saved OAuth tokens for a server without deleting the server. */
    oauthSignOut(input: { name: string }): Promise<Result<McpState>>;
    /** Searches the public Official MCP Registry (read-only metadata lookup). */
    registrySearch(input: { query: string }): Promise<Result<McpRegistryEntry[]>>;
    setLabForClaude(input: { enabled: boolean }): Promise<Result<McpState>>;
    /** The lab's read-only tools, asked of the lab now (signs in through the browser with no app key). */
    labTools(): Promise<Result<{ tools: { name: string; description: string }[]; excluded: string[] }>>;
  };
  providers: {
    /** Each AI's own program is asked. The answer counts for some seconds; `again` asks anew ("Check again"). */
    status(input?: { again?: boolean }): Promise<Result<ProviderStatus[]>>;
    models(input: { provider: ProviderId }): Promise<Result<ModelOption[]>>;
    /** That AI's plan limits: Claude's and Codex's per account, Gemini's Google AI plan; null for the rest. */
    limits(input: {
      provider: ProviderId;
      accountId?: string | null;
      refresh?: boolean;
    }): Promise<Result<PlanUsage | null>>;
    ask(input: {
      chatId: number;
      provider: ProviderId;
      mode: 'review' | 'ask';
      question?: string;
    }): Promise<Result<HistoryItem>>;
  };
  claude: {
    models(): Promise<Result<ModelOption[]>>;
    sessions(input: { projectId: number }): Promise<Result<ExternalSession[]>>;
    importSession(input: { projectId: number; sessionId: string }): Promise<Result<Chat>>;
  };
  /** Phone access (electron/remote). The phone itself can't call these. */
  remote: {
    status(): Promise<Result<RemoteStatus>>;
    setEnabled(input: { enabled: boolean }): Promise<Result<RemoteStatus>>;
    /** Where to listen: one of the PC's addresses, or null for its Tailscale one. */
    setListen(input: { listen: string | null }): Promise<Result<RemoteStatus>>;
    /** The https address the phone uses through a reverse proxy; null clears it. */
    setProxy(input: { proxy: string | null }): Promise<Result<RemoteStatus>>;
    pair(input: { name: string }): Promise<Result<RemotePairing>>;
    revoke(input: { id: string }): Promise<Result<RemoteStatus>>;
  };
  /** The phone app's Desktop link (docs/contracts.md, section 3). */
  /** My browser through the Nightport extension; status is null in a build without it. */
  browser: {
    status(): Promise<Result<BrowserStatus | null>>;
    setEnabled(input: { enabled: boolean }): Promise<Result<BrowserStatus>>;
    /** The line to paste into the extension's popup. */
    pairingCode(): Promise<Result<string>>;
    /** A new key: the extension must be paired again. */
    resetPairing(): Promise<Result<BrowserStatus>>;
    setSites(input: { sites: string[] }): Promise<Result<BrowserStatus>>;
    /** Writes the extension's folder and opens it; its path. */
    showExtension(): Promise<Result<string>>;
    /** Writes the extension's folder (brought up to date) and gives its path, without opening it. */
    extensionFolder(): Promise<Result<string>>;
    /** Lets the user click a UI element in the browser extension and returns sanitized HTML/CSS context for a chat. */
    pickElement(): Promise<Result<PickedElement>>;
  };
  link: {
    status(): Promise<Result<LinkStatus>>;
    setEnabled(input: { enabled: boolean }): Promise<Result<LinkStatus>>;
    /** One of the PC's addresses, 'all', or null for its first LAN address. */
    setListen(input: { listen: string | null }): Promise<Result<LinkStatus>>;
    /** Another port when the one of before is taken. Paired phones have to be paired again. */
    usePort(): Promise<Result<LinkStatus>>;
    /** A one-time pairing code, good for 10 minutes. */
    pair(): Promise<Result<LinkPairing>>;
    /** My answer about a phone that typed the code. False when it is no longer asked. */
    answerTyped(input: { id: string; yes: boolean }): Promise<Result<boolean>>;
    /** The short code goes off the screen and stops working. */
    hideTyped(): Promise<Result<null>>;
    onTyped(listener: (view: TypedPairingView) => void): () => void;
    revoke(input: { id: string }): Promise<Result<LinkStatus>>;
    /** Whether one paired phone may approve from outside my network. */
    setApproveRemote(input: { id: string; on: boolean }): Promise<Result<LinkStatus>>;
    relay(): Promise<Result<RelayView>>;
    /** The phone app away from home, through Nightport's relay. Free; needs the account. */
    setRelay(input: { on: boolean }): Promise<Result<RelayView>>;
  };
  /** My other PCs (electron/computers): one may read another's workspace tree, once I say yes there. */
  computers: {
    status(): Promise<Result<ComputersStatus>>;
    /** Whether other PCs may ask and read. Off: nobody gets an answer. */
    setSharing(input: { on: boolean }): Promise<Result<ComputersStatus>>;
    /** A line to paste on one other PC, good for 10 minutes. */
    invite(): Promise<Result<{ link: string; expiresAt: number }>>;
    cancelInvite(): Promise<Result<null>>;
    approve(input: { id: string }): Promise<Result<ComputersStatus>>;
    refuse(input: { id: string }): Promise<Result<ComputersStatus>>;
    /** That PC may no longer read this one. */
    removeReader(input: { id: string }): Promise<Result<ComputersStatus>>;
    /** Asks the PC that made the line to let this one read it. */
    follow(input: { link: string }): Promise<Result<ComputersStatus>>;
    /** Stops reading a PC and forgets what it showed. */
    unfollow(input: { id: string }): Promise<Result<ComputersStatus>>;
    refresh(input: { id: string }): Promise<Result<ComputersStatus>>;
    onChanged(listener: () => void): () => void;
  };
  account: {
    status(): Promise<Result<AccountStatus>>;
    /** Opens the browser to sign in; resolves once signed in, or with why not. */
    signIn(): Promise<Result<AccountStatus>>;
    cancelSignIn(): Promise<Result<AccountStatus>>;
    signOut(): Promise<Result<AccountStatus>>;
  };
  /** Which edition this build is (docs/contracts.md). */
  edition(): Promise<Result<Edition>>;
  /** The public edition's updater (electron/update): a signed manifest, a verified download. */
  update: {
    status(): Promise<Result<UpdateStatus>>;
    /** Checks now and, for a newer release, downloads and verifies its file. */
    check(): Promise<Result<UpdateStatus>>;
    /**
     * Installs the verified file (checked once more first). Refused while chats work, unless I said
     * to stop them.
     */
    install(input: { stopWork?: boolean }): Promise<Result<UpdateStatus>>;
    /** What restarting would stop now, in words; null for nothing. */
    work(): Promise<Result<string | null>>;
    /** Whether a downloaded update goes in when Nightport closes. */
    setAtQuit(input: { on: boolean }): Promise<Result<UpdateStatus>>;
    /** Told whenever the status changes. */
    onChanged(listener: (status: UpdateStatus) => void): () => void;
  };
  /** Ways to reach models: a provider and its key (the key never comes back to the page). */
  /**
   * Signing in to Claude, ChatGPT and Gemini, the hello that proves an AI answers, and adding a key. The same for the
   * first start and for Settings. A sign-in goes on when its page is left: `status` and `onChanged` tell how it stands.
   */
  aiSignIn: {
    ready(input?: { again?: boolean }): Promise<Result<Record<SignInAi, AiReady>>>;
    /** Opens the browser through the AI's own program. `again`: also when somebody is signed in already. */
    start(input: { ai: SignInAi; account?: string | null; again?: boolean }): Promise<Result<SignInStatus>>;
    status(input: { ai: SignInAi }): Promise<Result<SignInStatus>>;
    openAgain(input: { ai: SignInAi }): Promise<Result<SignInStatus>>;
    /** Puts the sign-in link on the clipboard (only while `hasLink`). */
    copyLink(input: { ai: SignInAi }): Promise<Result<SignInStatus>>;
    /** The code the page showed (only while `wantsCode`). */
    giveCode(input: { ai: SignInAi; code: string }): Promise<Result<SignInStatus>>;
    /** "I am signed in": looks now. Still `waiting` when it isn't so. */
    check(input: { ai: SignInAi }): Promise<Result<SignInStatus>>;
    cancel(input: { ai: SignInAi }): Promise<Result<SignInStatus>>;
    /** The maker's page for the AI's program, for `get-program` and `update-program`. */
    openPage(input: { ai: SignInAi }): Promise<Result<null>>;
    hello(input: HelloInput): Promise<Result<HelloResult>>;
    /** Finds out whose key it is, tests it and keeps it encrypted. It never comes back. */
    addKey(input: {
      key: string;
      kind?: 'anthropic' | 'openai' | 'gemini' | 'openai-compatible';
      baseUrl?: string | null;
      label?: string;
      untested?: boolean;
      /** The connection whose key this takes the place of, once it is tested. */
      replaces?: string;
    }): Promise<Result<AddKeyResult>>;
    onChanged(listener: (status: SignInStatus) => void): () => void;
  };
  connections: {
    list(): Promise<Result<Connection[]>>;
    add(input: ConnectionInput): Promise<Result<Connection>>;
    /** key: undefined keeps the stored key, null removes it. */
    update(input: Partial<ConnectionInput> & { id: string }): Promise<Result<Connection>>;
    /** `profiles`: the versions on it that go with it. Refused while another one uses it. */
    remove(input: { id: string; profiles?: string[] }): Promise<Result<null>>;
    /** A tiny real call to the provider; the result is kept on the connection. */
    check(input: { id: string }): Promise<Result<Connection>>;
    models(input: { id: string }): Promise<Result<CatalogModel[]>>;
  };
  profiles: {
    list(): Promise<Result<ModelProfile[]>>;
    /** The version I chose for new chats (null: none), and what a new chat would start on now. */
    forNewChats(): Promise<Result<{ chosen: string | null; ai: NewChatAi }>>;
    /** One of my own versions, on a key or not. null: Nightport picks, and never a key while another AI is ready. */
    setForNewChats(input: { id: string | null }): Promise<Result<null>>;
    add(input: ModelProfileInput): Promise<Result<ModelProfile>>;
    update(input: ModelProfileInput & { id: string }): Promise<Result<ModelProfile>>;
    remove(input: { id: string }): Promise<Result<null>>;
    reorder(input: { ids: string[] }): Promise<Result<ModelProfile[]>>;
  };
  /** My own versions of the AIs I am signed in to. */
  versions: {
    list(): Promise<Result<AiVersion[]>>;
    add(input: AiVersionInput): Promise<Result<AiVersion>>;
    /** On another AI or account, the chats it has stay where they are and leave it. */
    update(input: AiVersionInput & { id: string }): Promise<Result<AiVersion>>;
    remove(input: { id: string }): Promise<Result<null>>;
    reorder(input: { ids: string[] }): Promise<Result<AiVersion[]>>;
  };
  crews: {
    list(): Promise<Result<Crew[]>>;
    /** Without an id, a new crew. */
    save(input: CrewSaveInput): Promise<Result<Crew>>;
    remove(input: { id: string }): Promise<Result<null>>;
  };
  /** The saved copies behind undo: a folder's first copy, and what each message changed (electron/undo). */
  undo: {
    copying(): Promise<Result<FirstCopy[]>>;
    onCopying(listener: (now: FirstCopy[]) => void): () => void;
    /** The messages that wait for this first copy go out now, and can't be undone. It goes on behind them. */
    startWithout(input: { id: number }): Promise<Result<null>>;
    /** A chat's messages that changed files, the newest first. */
    messages(input: { chatId: number }): Promise<Result<MessageChanges[]>>;
    files(input: { chatId: number; turn: number }): Promise<Result<ChangedFile[]>>;
    /** What the answer to a message changed and still stands. */
    answer(input: { chatId: number; messageId: number }): Promise<Result<AnswerChanges>>;
    /** One file of it before and after, as text. */
    lines(input: { chatId: number; messageId: number; file: string }): Promise<Result<Lines>>;
    /** A chat's messages and undos, the newest first. */
    turns(input: { chatId: number; limit?: number }): Promise<Result<UndoPoint[]>>;
    /** What undoing one message would do. Changes nothing. */
    plan(input: { chatId: number; turn: number }): Promise<Result<UndoFile[]>>;
    /** What going back to before a message would do: it and every later one of this chat, a line for each file. */
    planTo(input: { chatId: number; turn: number }): Promise<Result<UndoFile[]>>;
    /** What no undo can take back of what this chat did from a message on, in sentences. */
    beyond(input: { chatId: number; turn: number }): Promise<Result<string[]>>;
    /** Undoes one message. `also`: files that ask and got a yes. `only`: these files and no others. */
    undo(input: { chatId: number; turn: number; also?: string[]; only?: string[] }): Promise<Result<UndoResult>>;
    /** Back to before a message, as one undo. */
    undoTo(input: { chatId: number; turn: number; also?: string[] }): Promise<Result<UndoResult>>;
    bringBack(input: { chatId: number; undo: number; also?: string[] }): Promise<Result<UndoResult>>;
    /** Does the rest of an undo that was cut off. */
    finish(input: { chatId: number; undo: number; also?: string[] }): Promise<Result<UndoResult>>;
    /** The same for a phone: without paths, and with secret files only counted (electron/link/phone-undo.ts). */
    phoneList(input: { chatId: number }): Promise<Result<PhoneUndoList>>;
    phonePlan(input: { chatId: number; turn: number }): Promise<Result<PhoneUndoPlan>>;
    /** Null: the files or the chat changed since, and nothing was done. */
    phoneUndo(input: {
      chatId: number;
      how: PhoneUndoDone['how'];
      turn: number;
      seen: string;
      also: string[];
    }): Promise<Result<PhoneUndoDone | null>>;
    /** What may be said about undo in this chat's folder. */
    promise(input: { chatId: number }): Promise<Result<FolderPromise>>;
    space(): Promise<Result<SavedCopies>>;
    setLimits(input: { days: number; gb: number }): Promise<Result<SavedCopies>>;
    /** Deletes the saved copies of a project, of the folders without one (null), or of everything. */
    forget(input: { projectId: number | null | 'all' }): Promise<Result<SavedCopies>>;
    /** Lets go of the big files that were deleted from their folder since. */
    freeBig(): Promise<Result<SavedCopies>>;
    /** Whether a step that waits for my yes could be taken back with Undo. */
    canUndo(input: { chatId: number; requestId: string }): Promise<Result<UndoVerdict>>;
    /** Files of this chat's folder that have no copy, those that matter most first. */
    notKept(input: { chatId: number }): Promise<Result<{ file: string; name: string; why: NotKept }[]>>;
    /** The list of what a message changed is ready, or an undo moved files. */
    onChanged(listener: (message: { chatId: number; messageId: number }) => void): () => void;
  };
  /** Named singleton resource locks (e.g. "studio"): renderer observes and owner may force-release, never grant. */
  locks: {
    list(): Promise<Result<ResourceLockSnapshot[]>>;
    get(input: { resource: string }): Promise<Result<ResourceLockSnapshot>>;
    forceRelease(input: { resource: string; reason?: string }): Promise<Result<ResourceLockSnapshot>>;
    onChanged(listener: (locks: ResourceLockSnapshot[]) => void): () => void;
  };
  /** Plans and pacing: which tier each provider is on, and each project's share. */
  budgets: {
    tiers(): Promise<Result<ProviderTierView[]>>;
    setTier(input: {
      provider: ProviderId;
      tierId: BudgetTierId;
      monthlyUsdCap?: number | null;
      probeDeltaTokens?: number;
      estimatedWindowTokens?: number;
    }): Promise<Result<ProviderTierView>>;
    /** Asks the providers for their real usage now and re-anchors the projection. */
    recheck(input: { provider?: ProviderId }): Promise<Result<ProviderTierView[]>>;
    /** Live token cost and prompt-cache hit-rate telemetry. */
    telemetry(input?: { gameId?: string; chatId?: number }): Promise<Result<BudgetTelemetry>>;
    game(input: { gameId: string }): Promise<Result<{ budget: GameBudget; usage: GameUsageSummary }>>;
    setGame(input: {
      gameId: string;
      windowKind: BudgetWindow;
      globalMaxPercent: number | null;
      perProvider: Partial<Record<ProviderId, number>>;
      onLimitReached: LimitPolicy;
    }): Promise<Result<GameBudget>>;
  };
  /** The main orchestrator: roles, the capability matrix, and each project's routed team. */
  orchestrator: {
    state(): Promise<Result<OrchestratorState>>;
    saveRole(input: {
      id?: string;
      name: string;
      taskDomain: TaskDomain;
      instruction: string;
      defaultProvider: ProviderId | null;
      defaultModel: string | null;
      effort: EffortLevel | null;
      allowedMcps: string[];
      fallbackChain: ModelRef[];
    }): Promise<Result<OrchestratorRole>>;
    removeRole(input: { id: string }): Promise<Result<null>>;
    setMatrix(input: { taskDomain: TaskDomain; ranking: ModelRef[] }): Promise<Result<CapabilityRow>>;
    setCrossReview(input: { on: boolean }): Promise<Result<boolean>>;
    /** Routes every role for the project without changing anything. */
    preview(input: { gameId: string }): Promise<Result<RoleAssignment[]>>;
    /** Hands the project a goal: routes its roles and sends the goal to the chosen lead chat as my message. */
    delegate(input: { gameId: string; goal: string; chatId?: number }): Promise<Result<SubOrchestrator>>;
    setPaused(input: { gameId: string; paused: boolean }): Promise<Result<SubOrchestrator>>;
  };
  /** Local Asset Vault (asset packs, 3D previews, staging into projects). */
  artworkVault: {
    listPacks(): Promise<Result<ArtworkPackRecord[]>>;
    pickPack(): Promise<Result<string | null>>;
    installPack(input: { zipPath: string }): Promise<Result<ArtworkPackRecord>>;
    removePack(input: { packId: string }): Promise<Result<boolean>>;
    facets(): Promise<Result<VaultFacets>>;
    search(input?: ArtworkSearchFilter): Promise<Result<ArtworkAssetRecord[]>>;
    thumbnail(input: { assetId: string }): Promise<Result<string | null>>;
    modelData(input: {
      assetId: string;
    }): Promise<Result<{ format: AssetFormat; base64: string; byteLength: number } | null>>;
    stageToGame(input: { assetId: string; gameId: string }): Promise<Result<StagedAssetResult>>;
    /** Lists generated & staged assets across all registered Nightport projects (3D, images, audio). */
    openShared(): Promise<Result<null>>;
    listProjectAssets(input?: { projectId?: number }): Promise<Result<ProjectAssetEntry[]>>;
    /** A picture or sound under a project's assets folder, as a data URL for its card (null: none). */
    projectMedia(input: { projectId: number; relPath: string }): Promise<Result<string | null>>;
    /** The project's own files that name an asset. */
    assetUses(input: { projectId: number; relPath: string }): Promise<Result<AssetUses>>;
    /** Copies an asset into another project, with its licence line. Nothing there is written over. */
    copyToProject(input: {
      projectId: number;
      relPath: string;
      toProjectId: number;
    }): Promise<Result<{ relPath: string }>>;
    showInFolder(input: { projectId: number; relPath: string }): Promise<Result<null>>;
  };
  /**
   * Affluent Labs' Official Cloud asset catalog. `live` is false until the service opens; then
   * `pass` says whether this account has a pass for it (null when signed out or unknown).
   */
  catalog: {
    status(): Promise<Result<{ live: boolean; signedIn: boolean; pass: boolean | null }>>;
    search(input?: CatalogSearch): Promise<Result<CatalogItem[]>>;
    /** Downloads one file into the project's assets/catalog folder, checked, with its licence logged. */
    add(input: { itemId: string; format: CatalogFormat; projectId: number }): Promise<Result<CatalogAdded>>;
  };
  /** Making pictures, 3D models and sounds (Gemini, ComfyUI, Meshy, Tripo3D, ElevenLabs) with spend caps & main-process approval confirmation. */
  createStudio: {
    providers(): Promise<Result<CreateProviderStatus[]>>;
    setProviderKey(input: {
      provider: 'meshy' | 'tripo3d' | 'elevenlabs';
      apiKey: string | null;
    }): Promise<Result<null>>;
    getSpendCap(input: { scope: string }): Promise<Result<CreateSpendCap>>;
    setSpendCap(input: { scope: string; maxUsd: number }): Promise<Result<CreateSpendCap>>;
    listJobs(input?: { limit?: number }): Promise<Result<CreateJobRecord[]>>;
    requestJob(input: RequestCreateJobInput): Promise<Result<CreateJobRecord>>;
    approveJob(input: { jobId: string }): Promise<Result<CreateJobRecord>>;
    denyJob(input: { jobId: string }): Promise<Result<CreateJobRecord>>;
    /** Starts one picture for a project. Its job says when it is in the project's assets folder. */
    makePicture(input: { projectId: number; prompt: string; maker: ImageMaker }): Promise<Result<CreateJobRecord>>;
  };
  /** The page or app beside a chat (desktop only). The page is not trusted and can't call any of this. */
  running: {
    /** What could be shown: `said` are addresses the chat's answers named. */
    find(input: { chatId: number; said: string[] }): Promise<Result<PreviewPlace[]>>;
    show(input: {
      chatId: number;
      what: { url: string } | { file: string };
      size: PreviewSize;
    }): Promise<Result<PreviewState>>;
    /** Where it goes; null while there is no room for it. */
    place(input: { chatId: number; size: PreviewSize; bounds: PreviewBounds | null }): Promise<Result<null>>;
    /** Hides the page under a menu or a dialog; the picture of it stands there meanwhile. */
    cover(input: { chatId: number; covered: boolean }): Promise<Result<string | null>>;
    again(input: { chatId: number }): Promise<Result<null>>;
    /** Puts the keyboard into the page; F6 comes back. */
    enter(input: { chatId: number }): Promise<Result<null>>;
    /** I point at a part: what it is and where, or null when I stopped. */
    pick(input: { chatId: number }): Promise<Result<PreviewPick | null>>;
    stopPick(input: { chatId: number }): Promise<Result<null>>;
    /** A picture of the page, saved in the chat's files. */
    picture(input: { chatId: number }): Promise<Result<AttachmentInfo>>;
    openOutside(input: { chatId: number; url: string }): Promise<Result<null>>;
    close(input: { chatId: number }): Promise<Result<null>>;
    onState(listener: (state: PreviewState) => void): () => void;
  };
  /** Embedded Android emulator and USB device bridge (desktop only). */
  android: {
    status(): Promise<Result<AndroidStatus>>;
    refresh(): Promise<Result<AndroidStatus>>;
    startEmulator(input: {
      avd: string;
      visible?: boolean;
      coldBoot?: boolean;
      gpu?: 'host' | 'auto' | 'swiftshader_indirect';
    }): Promise<Result<{ serial: string | null; avd: string; status: AndroidStatus }>>;
    stopEmulator(input: { serial: string }): Promise<Result<AndroidStatus>>;
    startStream(input: { serial?: string }): Promise<Result<AndroidStatus>>;
    stopStream(): Promise<Result<null>>;
    touch(input: { serial?: string; action: 'down' | 'move' | 'up'; x: number; y: number }): Promise<Result<null>>;
    swipe(input: {
      serial?: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      durationMs?: number;
    }): Promise<Result<null>>;
    key(input: { serial?: string; key: string }): Promise<Result<null>>;
    text(input: { serial?: string; text: string }): Promise<Result<null>>;
    rotate(input: { serial?: string }): Promise<Result<null>>;
    screenshot(input: { serial?: string }): Promise<Result<{ dataUrl: string; width: number; height: number }>>;
    attachScreenshot(input: { chatId: number; serial?: string }): Promise<Result<AttachmentInfo>>;
    logcat(input: {
      serial?: string;
      level?: 'V' | 'D' | 'I' | 'W' | 'E';
      filter?: string;
    }): Promise<Result<{ entries: AndroidLogcatEntry[]; errors: number; warnings: number }>>;
    clearLogcat(input: { serial?: string }): Promise<Result<null>>;
    pickApk(): Promise<Result<string | null>>;
    installApk(input: { serial?: string; apkPath: string }): Promise<Result<string>>;
    launchApp(input: { serial?: string; packageName: string; activity?: string }): Promise<Result<string>>;
    stopApp(input: { serial?: string; packageName: string }): Promise<Result<string>>;
    setBridgeEnabled(input: { enabled: boolean }): Promise<Result<AndroidStatus>>;
    onFrame(listener: (frame: AndroidFrameEvent) => void): () => void;
  };
  /** Shells beside a chat, in its working folder. Only from the window on this computer. */
  terminal: {
    shells(): Promise<Result<TerminalShell[]>>;
    list(input: { chatId: number }): Promise<Result<TerminalInfo[]>>;
    open(input: { chatId: number; shell?: string; cols: number; rows: number }): Promise<Result<TerminalInfo>>;
    /** Starts drawing one: what it wrote so far; what comes after arrives with onEvent. */
    attach(input: { id: string }): Promise<Result<{ info: TerminalInfo; output: string }>>;
    write(input: { id: string; data: string }): Promise<Result<null>>;
    resize(input: { id: string; cols: number; rows: number }): Promise<Result<null>>;
    /** That many characters are on the screen, so a program that writes a lot may go on. */
    drawn(input: { id: string; chars: number }): Promise<Result<null>>;
    close(input: { id: string }): Promise<Result<null>>;
    onEvent(listener: (event: TerminalEvent) => void): () => void;
  };
  /** A game project's checks, run with its own engine. Only from the window on this computer. */
  /** Roblox support for one project: only from the window on this computer. */
  roblox: {
    state(input: { projectId: number }): Promise<Result<RobloxState>>;
    /** Reads the game and changes nothing. `useId`: my answer when more than one id is known. */
    look(input: { projectId: number; useId?: string }): Promise<Result<RobloxLook>>;
    /** My yes to that look. Refused when the project changed since. */
    enable(input: {
      projectId: number;
      fingerprint: string;
      useId?: string;
      choices?: { placeId?: number | null; newId?: boolean };
    }): Promise<Result<RobloxState>>;
    disable(input: { projectId: number }): Promise<Result<RobloxState>>;
    /** What the knowledge pack would add. Writes nothing. Only while it is on for this game. */
    knowledge(input: { projectId: number }): Promise<Result<RobloxKnowledge>>;
    /** My yes to that: writes what is missing, never over a note, and brings the notes into the Brain. */
    addKnowledge(input: {
      projectId: number;
      fingerprint: string;
    }): Promise<Result<RobloxKnowledge & { wrote: number }>>;
  };
  /**
   * The built-in development knowledge, as the project may see it (null: no project). It ships with the app: nothing
   * is fetched, and what is searched for is neither kept nor sent. Only from the window on this computer.
   */
  knowledge: {
    map(input: { projectId: number | null }): Promise<Result<KnowledgeMap>>;
    /** A kind of work's topics, or with `topic` its guides, a page at a time. */
    topics(input: {
      projectId: number | null;
      workspace: WorkspaceId;
      topic?: string;
      offset?: number;
    }): Promise<Result<KnowledgeTopics>>;
    search(input: {
      projectId: number | null;
      query: string;
      workspace?: WorkspaceId;
      limit?: number;
    }): Promise<Result<KnowledgeSearch>>;
    /** Up to four guides, by id or by the `next` of an earlier answer. */
    read(input: { projectId: number | null; ids: string[] }): Promise<Result<KnowledgeRead>>;
  };
  games: {
    /** `info` is null when the project isn't a game Nightport knows. */
    status(input: { projectId: number }): Promise<Result<GameStatus>>;
    /** The project whose checks run now, in its folder or in a chat's own copy; null when none do. */
    running(): Promise<Result<number | null>>;
    /** The end of what the engine wrote in one check. */
    log(input: { runId: string; check: GameCheckId }): Promise<Result<string | null>>;
    /** What a run found, in the words a chat gets. */
    words(input: { runId: string }): Promise<Result<string>>;
    run(input: { projectId: number; checks?: GameCheckId[] }): Promise<Result<GameStatus>>;
    stop(input: { runId: string }): Promise<Result<null>>;
    /** What the work on this game has to show, and how far it got: the open ones first. */
    proofs(input: { projectId: number }): Promise<Result<ProofView[]>>;
    /** My yes or no on one point of it; a no says why, and goes back to whoever built it. */
    proofWord(input: { id: number; ask: number; holds: boolean; why: string }): Promise<Result<ProofView[]>>;
    /** One of a chat's own is finished. */
    proofClose(input: { id: number }): Promise<Result<ProofView[]>>;
    /** A picture that was shown for it, as a data URL; null when there is none. */
    proofPicture(input: { id: number; ask: number }): Promise<Result<string | null>>;
    setAuto(input: { projectId: number; on: boolean }): Promise<Result<GameStatus>>;
    setTests(input: { projectId: number; tests: string }): Promise<Result<GameStatus>>;
    /** Asks for the engine's program; null when I closed the question. */
    pickEngine(input: { projectId: number }): Promise<Result<GameStatus | null>>;
    onChanged(listener: (projectId: number) => void): () => void;
  };
  /**
   * A game project's specialists, design notes and knowledge: set up, brought up to date and taken back. Only from
   * the window on this computer.
   */
  verification: {
    onChanged(listener: (projectId: number) => void): () => void;
    preview(input: { projectId: number }): Promise<Result<import('./verification').VerifyPlan>>;
    run(input: { planId: string; ids: string[] }): Promise<Result<import('./verification').VerifyRun>>;
    runs(input: { projectId: number }): Promise<Result<import('./verification').VerifyRun[]>>;
    stop(input: { runId: string }): Promise<Result<void>>;
    dismiss(input: { planId: string }): Promise<Result<void>>;
  };
  gameStudio: {
    /** Every project that is a game, or is set up as one. */
    statuses(): Promise<Result<StudioStatus[]>>;
    status(input: { projectId: number }): Promise<Result<StudioStatus>>;
    /** What a setup or upgrade would do, one change at a time. It changes nothing. */
    preview(input: StudioChoices & { projectId: number }): Promise<Result<StudioPreview>>;
    apply(input: StudioApply): Promise<Result<StudioApplied>>;
    /** Newest first. */
    history(input: { projectId: number }): Promise<Result<StudioRun[]>>;
    /** Puts back what a run changed, but for what changed since. With `dry` it only says what it would do. */
    rollback(input: { projectId: number; runId: string; dry: boolean }): Promise<Result<StudioRollback>>;
    /** Puts "Upgrade available" off until there is something newer still. */
    later(input: { projectId: number }): Promise<Result<StudioStatus>>;
    onChanged(listener: (projectId: number) => void): () => void;
  };
  /** Global Quick-Ask overlay, configurable shortcut, and region screenshot capture (desktop only). */
  quickAsk: {
    getSettings(): Promise<Result<QuickAskStatus>>;
    setSettings(input: { shortcut?: string; defaultMode?: QuickAskMode }): Promise<Result<QuickAskStatus>>;
    open(): Promise<Result<null>>;
    hide(): Promise<Result<null>>;
    targets(): Promise<Result<QuickAskTargets>>;
    startCapture(): Promise<Result<QuickAskScreenshot | null>>;
    /** Pastes into the question: a copied picture comes back to be shown, words go straight in the box (null). */
    paste(): Promise<Result<QuickAskScreenshot | null>>;
    snipData(): Promise<Result<QuickAskSnipData | null>>;
    snipComplete(input: {
      rect: { x: number; y: number; width: number; height: number } | null;
    }): Promise<Result<null>>;
    submit(input: {
      text: string;
      chatId: number | null;
      projectId?: number;
      provider?: ProviderId;
      profileId?: string | null;
      mode: QuickAskMode;
      screenshotId?: string | null;
    }): Promise<Result<QuickAskSubmitResult>>;
    openChat(input: { chatId: number }): Promise<Result<null>>;
    /** The message a question that waited in a queue became; null when it was removed or moved. */
    sentAs(input: { queuedId: number }): Promise<Result<number | null>>;
    onShown(listener: () => void): () => void;
    onFocusChat(listener: (chatId: number) => void): () => void;
  };
  /** First-run and Settings AI detection + copy/paste MCP setup for external AIs. */
  /** Questions from the main process, asked in Nightport's own dialog. */
  asks: {
    onAsk(listener: (ask: AppAsk) => void): () => void;
    seen(input: { id: number }): Promise<Result<void>>;
    answer(input: { id: number; ok: boolean }): Promise<Result<void>>;
  };
  setup: {
    state(): Promise<Result<SetupState>>;
    markDone(input?: { done?: boolean }): Promise<Result<SetupState>>;
    /** What is on this PC. The answer counts for some seconds; `again` looks anew ("Check again"). */
    detectClients(input?: { again?: boolean }): Promise<Result<SetupClientInfo[]>>;
    pasteText(input: { id: SetupPasteClientId }): Promise<Result<SetupPasteText>>;
    connectClient(input: { id: SetupClientId }): Promise<Result<SetupConnectResult>>;
    /** Setup proposals another AI made with propose_setup, waiting for my OK (newest first). */
    proposals(): Promise<Result<SetupProposalCard[]>>;
    /** Approve (makes every change in it) or deny (nothing changes) one proposal. */
    decideProposal(input: { id: number; approve: boolean }): Promise<Result<{ made: string[] }>>;
  };
}

/** The updater as Settings shows it. */
export interface UpdateStatus {
  /** Whether this build checks for updates at all. */
  available: boolean;
  /** Why it does not, when it does not. */
  reason: string | null;
  /** The running version. */
  version: string;
  /** When the last check was made (ms since epoch). */
  lastCheck: number | null;
  state: 'idle' | 'checking' | 'up-to-date' | 'downloading' | 'ready' | 'installing' | 'error';
  /** A newer release, from a manifest whose signature verified. */
  offer: { version: string; notes: string; critical: boolean; size: number; page: string } | null;
  progress: { received: number; total: number } | null;
  error: string | null;
  /** The manifest's name for this computer; null where it does not check. */
  platform: 'windows' | 'macos' | 'linux' | 'linux-deb' | null;
  /**
   * What installing does here: Nightport restarts as the new version, the disk image opens, or the
   * file is shown in its folder for me to use.
   */
  way: 'restart' | 'open' | 'show';
  /** My switch: a downloaded update goes in when Nightport closes. Null where that can't be done. */
  atQuit: boolean | null;
  /** The update that is ready goes in at the next quit: not one that failed at a quit before. */
  installsAtQuit: boolean;
  /** The last install that didn't take: the version, and whether it was tried as Nightport closed. */
  failed: { version: string; atQuit: boolean } | null;
  /** Where the checked file is, where I use it myself (way: show). */
  file: string | null;
}

/** A phone paired with Nightport, as Settings lists it. */
export interface RemoteDevice {
  id: string;
  name: string;
  created: number;
  /** null until the phone first uses its pairing. */
  lastSeen: number | null;
  /** It has Nightport open now. */
  connected: boolean;
}

export interface RemoteStatus {
  enabled: boolean;
  /** Where the phone opens Nightport, when it is listening. */
  address: string | null;
  /** Why it is on but not listening. */
  problem: string | null;
  /** The address I picked to listen on; null: the PC's Tailscale address. */
  listen: string | null;
  /** The https address my reverse proxy serves it under, for the phone; null: none. */
  proxy: string | null;
  /** The PC's addresses to pick from. */
  addresses: { address: string; name: string; tailscale: boolean }[];
  devices: RemoteDevice[];
}

/** A new pairing: the link (with the phone's key after #) and the same link as a QR code (SVG). */
/** The Desktop link as Settings shows it (docs/contracts.md, section 3). */
/** The Nightport account on this PC (electron/account/account.ts). */
export interface AccountStatus {
  /** This build has an account to sign in to. */
  available: boolean;
  signedIn: boolean;
  /** A sign-in is waiting for the browser. */
  signingIn: boolean;
  /** The last thing that went wrong, in words, or null. */
  problem: string | null;
}

/** The relay (the phone app away from home), as Settings shows it. */
export interface RelayView {
  /** This build has a relay to use (an account to sign in to). */
  available: boolean;
  /** I turned it on. */
  on: boolean;
  state: 'off' | 'connecting' | 'online' | 'waiting' | 'stopped';
  phones: number;
  reason: string | null;
}

export interface LinkStatus {
  enabled: boolean;
  listening: boolean;
  host: string | null;
  port: number;
  /** The addresses the phone is told to try. */
  hosts: string[];
  addresses: { address: string; name: string; tailscale: boolean }[];
  listen: string | null;
  /** Null before the phone link was first used: looking makes no key. */
  fingerprint: string | null;
  /** `approveRemote`: whether that phone may approve from outside my network. */
  devices: {
    id: string;
    name: string;
    created: number;
    lastSeen: number | null;
    approveRemote: boolean;
    /** Paired again, in its old place: `approveRemote` went off with that, and I haven't set it since. */
    again?: true;
    /** Older entries of the same name that may be the same phone: I am asked. */
    older?: string[];
  }[];
  problem: string | null;
  /**
   * Another program has the port, so nothing listens: which one, if Windows tells it. `relay`: phones away from home
   * go on, as they don't use the port.
   */
  portTaken?: { port: number; by: string | null; relay: boolean };
}

/** A pairing code for one phone: the QR (a PNG data URL) and the same values as text. */
export interface LinkPairing {
  qr: string;
  url: string;
  hosts: string[];
  port: number;
  fingerprint: string;
  code: string;
  expiresAt: number;
  /** The short code to type, where this build has it (electron/link/typed-pairing.ts). */
  typed?: TypedPairingView;
}

/** Pairing by a typed code, as Settings, Your phone shows it. */
export interface TypedPairingView {
  /** Eight letters in two groups; null when there is none to type. */
  code: string | null;
  /** What the phone asks for when the code alone doesn't find this PC. */
  address: string | null;
  /** False: this PC is on no home network now, so the phone needs the address as well. */
  home: boolean;
  expiresAt: number | null;
  /** Why there is none: its time is up, five tries were used, typing rests a while, or ten phones are paired. */
  over: 'time' | 'tries' | 'paused' | 'full' | 'off' | null;
  /** A phone that typed the right code. Nothing is given to it before a yes here and one there. */
  ask: {
    id: string;
    number: string;
    /** What the phone calls itself. */
    name: string;
    platform: 'android' | 'ios';
    address: string;
    /** I said yes here; the phone hasn't yet. */
    yes: boolean;
  } | null;
  ended: {
    how: 'connected' | 'no' | 'phone-no' | 'no-answer' | 'gone' | 'full';
    name: string;
    /** The phone that was let in. */
    deviceId?: string;
  } | null;
}

export interface RemotePairing {
  link: string;
  qrSvg: string;
  device: { id: string; name: string; created: number; lastSeen: number | null };
}

// ---- The knowledge graph (the City's map, and the graph_* tools every model has) ----

export const GRAPH_NODE_TYPES = ['project', 'chat', 'doc', 'note', 'file', 'memory', 'tag', 'folder'] as const;
export type GraphNodeType = (typeof GRAPH_NODE_TYPES)[number];

/**
 * How two nodes are linked. in: a chat or doc is in a project; filed: a chat in a sidebar folder;
 * of: a note belongs to a chat; links: a note links to another; tagged: a note has a tag; about: a
 * note or memory is about a project; changed: a chat changed a file; handoff, compare, helper: chats
 * that worked together; taught: a chat proposed a memory I approved.
 */
export type GraphEdgeKind =
  | 'in'
  | 'filed'
  | 'of'
  | 'links'
  | 'tagged'
  | 'about'
  | 'changed'
  | 'handoff'
  | 'compare'
  | 'helper'
  | 'taught';

export interface GraphNode {
  /** p:3 project, c:16 chat, d:3:README.md doc, n:<vault path> note, f:3:src/x.ts file, t:tag, m:12 memory, fo:2 folder. */
  id: string;
  type: GraphNodeType;
  label: string;
  /** One line under the label: a path, a model and size, a heading. */
  sub?: string;
  /** The project it belongs to, when it belongs to one. */
  project?: number;
  /** A chat's model family. */
  provider?: string;
  /** The sidebar folder it's filed in (a project: where most of its chats are), and that folder's color. */
  folder?: number;
  color?: string;
  /** A note's kind (library, research, chat-note...). */
  kind?: string;
  /** Last change, in ms. */
  time: number;
  /** Words for chats, notes and docs; edits for files; links for projects and tags. */
  size: number;
  degree?: number;
  /** What it's about in a line: a chat's first ask, a note's or doc's first paragraph. */
  gist?: string;
  /** A vault path (notes) or a path in the project (docs and files). */
  path?: string;
  chatId?: number;
  /** A file's kind, for its dot and its preview: code, a doc, or a saved 3D model, picture or sound. */
  fileKind?: 'code' | 'doc' | 'asset_3d' | 'asset_image' | 'asset_audio' | 'other';
  /** The chat that changed a file last. */
  lastChatId?: number;
  /** A file saved in the project's assets folder (it may also have been changed by a chat). */
  saved?: boolean;
}

export interface GraphEdge {
  from: string;
  to: string;
  kind: GraphEdgeKind;
  weight: number;
}

export interface KnowledgeGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  generatedAt: number;
}

export interface GraphNeighbor {
  node: GraphNode;
  kind: GraphEdgeKind;
  /** out: this node → it; in: it → this node. */
  dir: 'out' | 'in';
}

/** A node for the map's card: the node, the start of its text, its outline and its links. */
export interface GraphNodeDetail {
  node: GraphNode;
  /** Up to a few thousand characters of its text (notes, docs, memory), redacted. */
  excerpt: string | null;
  outline: { depth: number; text: string }[];
  /** Where it is on disk, when it's a file (docs and files). */
  absPath: string | null;
  /** Inline file or image preview when the node resolves to a readable file on disk. */
  preview?: FilePreview | null;
  neighbors: GraphNeighbor[];
  /** For a changed or saved file: its last change. */
  file?: FileChange;
  /** Whether the file is still on disk (null when it isn't looked at, as for the phone). */
  exists?: boolean | null;
}

/** A file's last change, for the Brain's file card. */
/** A skill a model is drafting: still writing, done with the file, or done without one (and why). */
export interface SkillDraftStatus {
  busy: boolean;
  /** The SKILL.md it wrote, once it is done. */
  text: string | null;
  /** Why there is no file: it failed, or its answer held none. */
  failed: string | null;
}

export interface FileChange {
  kind: NonNullable<GraphNode['fileKind']>;
  /** How many times chats changed it. */
  edits: number;
  /** Saved in the project's assets folder. */
  saved: boolean;
  lastChatId: number | null;
  lastChatLabel: string | null;
  /** "Builder · Claude": the chat that changed it last and its model. */
  lastAgent: string | null;
  model: string | null;
  /** That change as a compact diff, at most 4 KB, redacted (desktop only). */
  diff: string | null;
}

// ---- Who may change files (settled per AI) ----

/** The AIs that can act on a project. Ollama and Claude through the API only answer. */
export const EDITOR_PROVIDERS = ['claude', 'gemini', 'codex'] as const;
export type EditorProvider = (typeof EDITOR_PROVIDERS)[number];
export type Editors = Record<EditorProvider, boolean>;
/** Claude and Gemini edit; Codex reviews and suggests. */
export const DEFAULT_EDITORS: Editors = { claude: true, gemini: true, codex: false };

/** A button on a chat's notice line: what was refused, and the switch that allows it. */
export type NoticeAction = { kind: 'allow-editing'; provider: EditorProvider };

// ---- Huddles: a folder's chats talking a topic through, Nightport in the middle ----

export interface HuddleEntry {
  /** A member chat's id, me, or Nightport (what it sent, to whom). */
  from: number | 'affluent' | 'nightport';
  to?: number;
  round: number;
  text: string;
  at: number;
  /**
   * Nightport's wrap-up: `outcome-ask` is the request for the final plan or handoff (to the member
   * writing it), `outcome` that plan or handoff as written (`by` wrote it), shown to everyone.
   */
  kind?: 'outcome-ask' | 'outcome';
  by?: number;
}

/** Talk it through (they may build things as they go), or plan only and then each go and work. */
export type HuddleMode = 'talk' | 'plan';

/** A huddle in the sidebar: under its folder, by its topic, with its state or time. */
/** An API chat's project access (electron/chat/workspace-grant.ts). */
export interface WorkspaceAccess {
  on: boolean;
  /** The folder it would read. */
  root: string;
  /** The connection what's read goes to. */
  provider: string;
}

export interface HuddleSummary {
  id: number;
  /** Its folder; 0 for a huddle on a chat that isn't in one (listed under that chat). */
  folderId: number;
  /** A huddle on one chat (right-click Huddle): that chat. */
  chatId: number | null;
  /** The chats taking part: the ones whose projects it is about. */
  members?: number[];
  topic: string;
  status: HuddleState['status'];
  paused: boolean;
  startedAt: number;
  mode?: HuddleMode;
  round: number;
  /**
   * Its rounds are over and it waits for me: end it for the final handoff, or keep talking. Not one I
   * stopped myself: that one waits for nothing (its room still offers both).
   */
  ready?: boolean;
}

/** The model and effort I picked for each fresh huddle chat, by guestModelKey (chat/huddle.ts). */
export type HuddleGuestModels = Record<string, { model: string | null; effort: EffortLevel | null }>;

export interface HuddleState {
  id: number;
  /** Its folder; 0 for a huddle on a chat that isn't in one. */
  folderId: number;
  /**
   * A huddle on one chat (right-click Huddle): that chat, which takes part as itself with what it
   * knows; the other members are fresh chats on the other models. null for a folder's huddle.
   */
  chatId: number | null;
  topic: string;
  /** The chats taking part. */
  members: number[];
  startedAt: number;
  /** When its rounds began, the last time: the start, or when I kept talking after the end. */
  runAt?: number;
  /** It stops by then (30 minutes, or 30 more if I extend it), whatever happens. */
  endsAt: number;
  round: number;
  status: 'running' | 'agreed' | 'timeout' | 'stopped';
  entries: HuddleEntry[];
  /** Each member's last line: AGREE, DISAGREE, or neither. */
  verdicts: Record<number, 'agree' | 'disagree' | null>;
  /** Members still answering this round. */
  waitingOn: number[];
  /** Members still busy with something else (what I asked them in their own chat): the next round waits for them. */
  holding?: number[];
  /** Where this round's message landed in each member's chat (what came after is its work). */
  sent: Record<number, { id: number; ord: number }>;
  /** Held before the next round, with the clock stopped, until I resume it. */
  paused: boolean;
  /**
   * The huddle's own chat for each member (my chat's id to its stand-in's): the huddle talks in
   * these, fresh and never listed, so my chats are left alone.
   */
  runIn: Record<number, number>;
  /** Members that ran out of usage, with what their tool said: no more rounds, no vote. */
  out?: Record<number, string>;
  /** The ones of those I left out myself: they stay out when I keep talking. */
  left?: number[];
  /** Talk it through, or plan only and then each member works on its part (absent: talk). */
  mode?: HuddleMode;
  /** A team's lead opened it by itself for ideas (teams.ts): short, its guests only read, and it ends by itself. */
  ideas?: boolean;
  /** It ends after this many rounds, agreed or not (absent: when they agree or the time is up). */
  rounds?: 1 | 3;
  /** The member I asked to disagree on purpose. */
  critic?: number;
  /** It ended because its rounds were used up, not its time. */
  outOfRounds?: boolean;
  /**
   * Its rounds are over (all agreed, time's up, stopped) and nothing is written up or sent yet: it waits
   * for me to end it (huddle:finish writes the final handoff) or to keep talking (huddle:continue).
   */
  ready?: boolean;
  /** I stopped it: the room still offers to end it with a handoff, but nothing says it waits for me. */
  stoppedByMe?: boolean;
  /** I ended it: a member is writing the final plan or handoff now. */
  concluding?: boolean;
}

// ---- Schedules: a chat Nightport sends my instructions into on a cadence ----

export interface ScheduleCadence {
  /** workday: Monday to Friday. */
  every: 'day' | 'workday' | 'week' | 'month';
  hour: number;
  minute: number;
  /** Weekly: 0 Sunday to 6 Saturday. */
  weekday?: number;
  /** Monthly: 1 to 28. */
  day?: number;
}

export interface Schedule {
  id: number;
  name: string;
  /** What the chat is asked to do on each run. */
  prompt: string;
  /** The chat the runs go into. */
  chatId: number;
  cadence: ScheduleCadence;
  enabled: boolean;
  lastRunAt: number | null;
  nextRunAt: number;
  /** A chat or the assistant asked for it and it waits for my answer: it never runs until I accept. */
  waiting: boolean;
  /** Who asked, for one I didn't make myself. */
  requestedBy: 'chat' | 'assistant' | null;
}

/** A reminder waiting to go: a chat's own text, sent back into it later. */
export interface ReminderInfo {
  id: number;
  chatId: number;
  chatTitle: string;
  projectId: number;
  text: string;
  dueAt: number;
  createdAt: number;
  /** Set by me on the Schedules page, not by the chat or the assistant. */
  mine: boolean;
}

// ---- Global Quick-Ask overlay and screen-region screenshot capture ----

export type QuickAskMode = 'overlay' | 'chat';

export interface QuickAskStatus {
  shortcut: string;
  defaultMode: QuickAskMode;
  registered: boolean;
  error: string | null;
}

export interface QuickAskScreenshot {
  id: string;
  name: string;
  width: number;
  height: number;
  previewDataUrl: string;
}

export interface QuickAskSnipData {
  dataUrl: string;
  width: number;
  height: number;
}

export interface QuickAskChatTarget {
  id: number;
  title: string;
  projectId: number;
  projectName: string;
  provider: ProviderId;
  profileId: string | null;
  updatedAt: string;
}

export interface QuickAskTargets {
  lastChatId: number | null;
  defaultMode: QuickAskMode;
  shortcut: string;
  chats: QuickAskChatTarget[];
  projects: { id: number; name: string }[];
  defaultProjectId: number | null;
  defaultProvider: ProviderId;
  defaultProfileId: string | null;
}

export interface QuickAskSubmitResult {
  /** Null when a command was typed for a new chat: nothing went into it, so there is none. */
  chatId: number | null;
  title: string;
  mode: QuickAskMode;
  /** My message, when it went at once. */
  messageId: number | null;
  /** Its id in the chat's queue, when the chat was at work. */
  queued: number | null;
  /** The chat was paused: the message waits in it, and goes with whatever else I write there meanwhile. */
  held: boolean;
  /** What a command I typed answered: nothing went to a model. */
  card: OperatorCard | null;
}

// ---- Embedded Android emulator and USB device bridge ----

export interface AndroidDeviceInfo {
  serial: string;
  state: 'device' | 'offline' | 'unauthorized' | 'bootloader' | 'unknown';
  model: string | null;
  product: string | null;
  isEmulator: boolean;
  avdName: string | null;
  managed: boolean;
}

export interface AndroidLogcatEntry {
  level: 'V' | 'D' | 'I' | 'W' | 'E' | 'F' | 'S';
  tag: string;
  message: string;
  raw: string;
}

export interface AndroidStatus {
  sdkFound: boolean;
  adbFound: boolean;
  emulatorFound: boolean;
  scrcpyFound: boolean;
  scrcpyVersion: string | null;
  avds: string[];
  devices: AndroidDeviceInfo[];
  bridgeEnabled: boolean;
  streamingSerial: string | null;
  streamMode: 'scrcpy' | 'screencap' | null;
  lock: ResourceLockSnapshot;
  error: string | null;
}

/** A shell this computer has. */
export interface TerminalShell {
  id: string;
  name: string;
}

export interface TerminalInfo {
  id: string;
  chatId: number;
  shell: string;
  /** The shell's name, as people know it ("PowerShell 7"). */
  name: string;
  /** Its number in this chat, from 1. */
  number: number;
  cwd: string;
  /** Set once its shell ended. */
  exitCode: number | null;
}

export type TerminalEvent =
  | { kind: 'data'; id: string; data: string }
  | { kind: 'exit'; id: string; exitCode: number }
  /** The chat went away and its terminals with it. */
  | { kind: 'gone'; chatId: number };

export type AndroidFrameEvent =
  | {
      serial: string;
      kind: 'meta';
      mode: 'scrcpy' | 'screencap';
      width: number;
      height: number;
      codec?: string;
      deviceName?: string;
    }
  | {
      serial: string;
      kind: 'h264';
      data: Uint8Array;
      isConfig: boolean;
      isKeyframe: boolean;
      ptsUs: number;
      codec?: string;
    }
  | {
      serial: string;
      kind: 'png';
      data: Uint8Array;
      width: number;
      height: number;
    }
  | {
      serial: string;
      kind: 'status';
      state: 'connecting' | 'streaming' | 'stopped' | 'error';
      mode?: 'scrcpy' | 'screencap';
      message?: string;
    };

export interface HivemindMemberSpec {
  provider: ProviderId;
  claudeAccount?: string | null;
  /** A Codex member's account; none: the codex command's own sign-in. */
  codexAccount?: string | null;
  profileId?: string | null;
  title?: string;
}

export interface HivemindCreateInput {
  projectId: number;
  folderId?: number | null;
  folderName?: string;
  members: HivemindMemberSpec[];
}

export interface HivemindCreateResult {
  folder: ProjectFolder;
  chats: Chat[];
}

/**
 * Where a task on a team's work list is: waiting to go out, being built, reported and for the lead to
 * check, stuck (the builder says so, or its turn failed or was stopped), accepted, or dropped.
 */
export type TeamTaskState = 'waiting' | 'doing' | 'check' | 'stuck' | 'done' | 'dropped';

export interface TeamTask {
  /** Its number on the list, counting up from 1. */
  n: number;
  title: string;
  /** What to build and how to tell it works, as the lead wrote it. */
  brief: string;
  /** Files and folders it may change: two tasks that share one never go out at the same time. */
  files: string[];
  /** The tasks that must be accepted before it goes out. */
  after: number[];
  /** Who has it, or who it is meant for (null: whoever is free first). */
  chatId: number | null;
  state: TeamTaskState;
  /** Why it went back to its builder. */
  note: string | null;
  /** What its builder reported last. */
  report: string | null;
  /** Why a waiting task hasn't gone out, in a few words; null when it's next. */
  holds: string | null;
}

/** Why a team hands nothing out: I paused it, Nightport was closed, it went on long without me, or a send failed. */
export type TeamPause = 'plan' | 'me' | 'closed' | 'limit' | 'error';

/** A team on a folder: one chat leads and hands out the work, the others build. */
export interface Team {
  id: number;
  projectId: number;
  /** The sidebar folder it was made in. */
  folderId: number | null;
  /** The chat that leads; null when it was archived or deleted. */
  leadChatId: number | null;
  /** The chats that build, in the order they were added. */
  builders: number[];
  /** The standing job the lead gave a builder, by chat id. */
  jobs: Record<number, { name: string; about: string }>;
  /** The lead may open a short huddle for ideas without asking me each time. */
  ideas: boolean;
  /** 'plan' until I say yes to the plan: the lead writes the list, and nothing goes out. */
  paused: TeamPause | null;
  /** The percentage of a weekly plan at which the team stops once and asks me; null for none. */
  stopAt: number | null;
  tasks: TeamTask[];
}

/** A place on a team: a chat I already have, or a new one on a model. */
export type TeamSeat = { chatId: number } | HivemindMemberSpec;

export interface TeamCreateInput {
  projectId: number;
  folderId?: number | null;
  folderName?: string;
  lead: TeamSeat;
  builders: TeamSeat[];
  /** The standing job of each builder, in the order of `builders`; null for one that just builds. */
  jobs?: ({ name: string; about: string } | null)[];
  ideas: boolean;
  /** Nothing is built until I said yes to the lead's plan. */
  planFirst?: boolean;
  stopAt?: number | null;
  /** What to build: sent to the lead as my first message. */
  goal?: string;
}

export interface TeamCreateResult extends HivemindCreateResult {
  team: Team;
}

export type SetupClientId = 'claude' | 'codex' | 'gemini' | 'ollama';
export type SetupPasteClientId = 'claude' | 'codex' | 'gemini' | 'cursor' | 'other';

export interface SetupState {
  done: boolean;
}

export interface SetupClientInfo {
  id: SetupClientId;
  name: string;
  found: boolean;
  connected: boolean;
  detail: string;
  /** Ollama only: the models on the local server, for Get Started. */
  models?: string[];
}

export interface SetupPasteText {
  command: string;
  prompt: string;
}

export interface SetupConnectResult {
  clientId: SetupClientId;
  connected: boolean;
  message: string;
}

export interface BudgetTelemetry {
  totalCostUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheHitRate: number;
  turns: number;
}

export interface ProjectAssetEntry {
  id: string;
  projectId: number;
  projectName: string;
  name: string;
  relPath: string;
  absPath: string;
  kind: '3d' | 'image' | 'audio' | 'video';
  ext: string;
  bytes: number;
  mtimeMs: number;
  source: 'generated' | 'vault' | 'project';
}

/** Which of a project's files name an asset. `known` is false when git isn't there to ask. */
export interface AssetUses {
  known: boolean;
  files: string[];
  /** How many more there are than `files`. */
  more: number;
}

// ---- The Brain's cards: Markdown notes with properties, indexed from the files on disk ----

export const BRAIN_CARD_TYPES = [
  'rule-card',
  'pattern-card',
  'gotcha-card',
  'blueprint-card',
  'craft-card',
  'moc',
  'manifest',
  'sop',
  'adr',
  'project',
  'asset',
  'source',
  'note',
] as const;
export type BrainCardType = (typeof BRAIN_CARD_TYPES)[number];
/** Structural index kinds seeded by knowledge packs: filterable and savable, not user-creatable. */
export const BRAIN_CARD_SYSTEM_TYPES = ['manifest', 'moc'] as const;
export type BrainCardSystemType = (typeof BRAIN_CARD_SYSTEM_TYPES)[number];
/** Card kinds a user can create directly in the New note / Distill flow. */
export const BRAIN_CARD_CREATABLE_TYPES = [
  'rule-card',
  'pattern-card',
  'gotcha-card',
  'blueprint-card',
  'craft-card',
  'sop',
  'adr',
  'project',
  'asset',
  'source',
  'note',
] as const;
export type BrainCardCreatableType = (typeof BRAIN_CARD_CREATABLE_TYPES)[number];
export const BRAIN_CARD_STATUSES = ['draft', 'active', 'needs-review', 'superseded', 'archived', ''] as const;
export type BrainCardStatus = (typeof BRAIN_CARD_STATUSES)[number];
export const BRAIN_CARD_PRESETS = ['stale', 'adrs', 'assets'] as const;
export const BRAIN_CARD_SORTS = ['title', 'updated', 'verified', 'status'] as const;

export interface BrainCard {
  id: string;
  /** A project's slug, or "playbooks" for the shared notes in the vault. */
  scope: string;
  scopeName: string;
  projectId: number | null;
  /** Relative to its root (the project folder or the vault), forward slashes. */
  path: string;
  title: string;
  type: BrainCardType;
  domain: string;
  status: BrainCardStatus;
  /** YYYY-MM-DD. */
  lastVerified: string | null;
  reviewCycleDays: number | null;
  daysSinceVerified: number | null;
  /** Past its review date (or never checked, with a review cycle set). */
  stale: boolean;
  hasCover: boolean;
  summary: string;
  updatedMs: number;
}

export interface BrainCardQuery {
  scope?: string;
  includePlaybooks?: boolean;
  preset?: (typeof BRAIN_CARD_PRESETS)[number];
  type?: BrainCardType;
  status?: BrainCardStatus;
  domain?: string;
  query?: string;
  sort?: (typeof BRAIN_CARD_SORTS)[number];
  limit?: number;
}

export interface BrainCardList {
  cards: BrainCard[];
  total: number;
  scopes: { scope: string; name: string; count: number }[];
  domains: string[];
}

/** The properties of a card that the drawer edits. */
export interface BrainCardProps {
  type: BrainCardType;
  domain: string;
  status: BrainCardStatus;
  lastVerified: string | null;
  reviewCycleDays: number | null;
}

/** What a link in a message or a note turned out to point at. */
export type OpenedLink = { kind: 'folder'; path: string } | { kind: 'file'; path: string; preview: FilePreview | null };

export interface BrainCardDetail {
  card: BrainCard;
  /** The Markdown body, without the properties block, as it is on disk. */
  body: string;
  absPath: string;
  links: { id: string; title: string }[];
  backlinks: { id: string; title: string }[];
}

// ---- The assistant at the top of the window ----

export interface AssistantPluginProposal {
  id: string;
  name: string;
  title: string;
  maintainer: McpPluginMaintainer | 'custom';
  auth: McpPluginAuth;
  blurb: string;
  canDo: string[];
  cannotDo: string[];
  setupUrl: string | null;
  setupSite: string | null;
  needs: string;
  transport: McpTransport;
  url: string | null;
  command: string | null;
  args: string[];
  secretNames: string[];
  reason: string | null;
  alreadyInstalled: boolean;
  createdAt: number;
  /** Which question of mine it belongs to (1 for the first). */
  turn: number;
}

export interface AssistantState {
  /** Its scratch chat right now (events and the snapshot come from it), or null before a first ask. */
  chatId: number | null;
  model: { provider: ProviderId; claudeAccount: string | null; profileId: string | null; model?: string | null };
  modelName: string;
  busy: boolean;
  /** What it did since it was last reset, oldest first. */
  did: AssistantDid[];
  /** Cards waiting for my Accept. Nothing changes or runs before it. */
  proposals: AssistantProposal[];
  /** How many questions I've asked since Start over. */
  turn: number;
  /** Plugin setup cards the assistant staged, each waiting for my Approve. Nothing is installed before it. */
  plugins: AssistantPluginProposal[];
  /** How each question ended: the latest attempt per turn, oldest first. */
  outcomes: AssistantOutcome[];
}

/** How a question to the assistant ended. Every turn ends in exactly one of these. */
export type AssistantOutcomeStatus = 'succeeded' | 'denied' | 'cancelled' | 'failed' | 'interrupted';

/** The one visible ending of a question to the assistant (electron/chat/assistant-outcome.ts). */
export interface AssistantOutcome {
  /** Stable: the run, the turn and the attempt. */
  id: string;
  /** Which question of mine (as AssistantDid.turn). 0: one the app closed on, before this run. */
  turn: number;
  /** 1, then 2 and up for a retry. */
  attempt: number;
  status: AssistantOutcomeStatus;
  /** One or two plain lines. Always there. */
  summary: string;
  /** The error or output as it came, secrets taken out: for the part that unfolds, and Copy Error. */
  detail?: string;
  /** A short code: usage_limit, not_signed_in, network, timeout, provider_error, step_failed, no_answer, stopped, declined, app_closed. */
  code?: string;
  /** What the button beside it does. */
  next?: { kind: 'retry' } | { kind: 'answer-card' } | NonNullable<AssistantDid['open']>;
  /** What I asked, so it can be shown when the scratch chat is gone. */
  question: string;
  /** The model's own reply is in the thread for this turn. */
  hasReply: boolean;
  at: number;
}

/** One thing the assistant did, shown once as a row under its answer. */
export interface AssistantDid {
  id: number;
  at: number;
  /** Which question of mine it belongs to (1 for the first). */
  turn: number;
  text: string;
  detail?: string;
  /** Looking and reading: not worth a row. */
  quiet?: boolean;
  /** 'no': it failed. 'key': something is left for me to finish. */
  tone?: 'no' | 'key';
  /** What its button opens. */
  open?:
    | { kind: 'chat'; chatId: number; projectId: number }
    | { kind: 'tool-server'; setup: string; projectIds: number[] }
    | { kind: 'output'; output: string }
    | { kind: 'page'; page: string; label: string };
  /** A settings change that "Put back" can undo. */
  undo?: boolean;
}

/** A card the assistant put up for me to accept. */
export type AssistantProposal = { id: number; at: number; turn: number } & (
  | { kind: 'settings'; changes: { setting: string; label: string; where: string; from: string; to: string }[] }
  | { kind: 'command'; command: string; why: string }
);

/** A setup proposal on its card: who asked, why, and every change in plain words with full paths. */
export interface SetupProposalCard {
  id: number;
  source: string;
  createdAt: number;
  reason: string | null;
  lines: string[];
}

/** A question the main process asks (electron/ipc/ask.ts). */
export interface AppAsk {
  id: number;
  title: string;
  body?: string;
  confirm: string;
  cancel?: string;
  danger?: boolean;
}

export interface DriveArchiveView {
  folder: string | null;
  records: { archiveId: string; sourceLabel: string; createdAt: string; fileCount: number; totalBytes: number }[];
  message: string;
}
