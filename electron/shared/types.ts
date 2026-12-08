// Types shared by the main process, the preload script and the renderer.
// Type-only apart from a few constant lists: nothing here may import runtime code, so the renderer
// bundle stays free of Node modules.
import type { McpProbeResult, McpServerInput, McpState } from './mcp';
import type { Connection, ConnectionInput, Crew, Edition, ModelProfile, ModelProfileInput } from './profiles';

/** A model a connection offers (connections.models). */
export interface CatalogModel {
  id: string;
  name: string;
  contextMax?: number;
}

/** claude is Claude through Claude Code (Tier 3); claude-api is Claude through the Anthropic API (off: no key). */
export const PROVIDER_IDS = ['claude', 'codex', 'gemini', 'ollama', 'claude-api', 'api'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

/** How each model is named to affluent. */
export const PROVIDER_NAMES: Record<ProviderId, string> = {
  claude: 'Claude',
  codex: 'Codex',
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
export const PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'auto'] as const;
export type ChatPermissionMode = (typeof PERMISSION_MODES)[number];

export const AUTHORS = ['affluent', 'claude', 'codex', 'gemini', 'ollama', 'app'] as const;
export type Author = (typeof AUTHORS)[number];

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
  createdAt: string;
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

export interface Chat {
  id: number;
  projectId: number;
  title: string;
  provider: ProviderId;
  worktreePath: string | null;
  branch: string | null;
  model: string | null;
  effort: EffortLevel | null;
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
  /** A helper: the chat whose /helper started it. */
  helperOf: number | null;
  /** The folder of mine it's filed in, in the sidebar (null: the list itself). */
  listFolderId: number | null;
  /** Its place in that folder, as I dragged it (null: not placed yet, shows first). */
  listOrd: number | null;
  /** The model profile it runs on (provider 'api'), or null (docs/contracts.md). */
  profileId: string | null;
  /** Its last message, for the sidebar's order (null: none yet). */
  activeAt: string | null;
}

/** One of my Claude sign-ins (Settings, Claude accounts). */
export interface ClaudeAccount {
  id: string;
  name: string;
  /** The `claude` command's own sign-in. */
  isDefault: boolean;
  /** The one /helper uses. */
  isHelper: boolean;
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

/** My browser through the Nightport extension (Settings, Browser; private edition). */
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
}

export type FilePreview =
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

export interface PermissionRequest {
  requestId: string;
  toolUseId: string;
  tool: string;
  input: unknown;
  title?: string;
  description?: string;
  /** Whether "allow for this chat" can be offered (the provider suggested a rule). */
  canRemember: boolean;
  /** The one file it's about, absolute (Nightport fills it in): "Always allow this file" is offered. */
  file?: string;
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
}

/** An archived chat, for the Archived chats page. */
export interface ArchivedChat extends Chat {
  archivedAt: string;
  projectName: string;
}

/** A message waiting for the chat's current turn to end. Editable until it's sent. */
export interface QueuedMessage {
  id: number;
  chatId: number;
  text: string;
  attachmentIds: number[];
  /** The files it takes along, for showing in the queue. */
  attachments?: AttachmentInfo[];
  createdAt: string;
}

/** What the main process pushes to the renderer while a chat runs. */
export type UiEvent =
  | { kind: 'item'; item: HistoryItem }
  | { kind: 'draft'; text: string }
  | { kind: 'draft-clear' }
  | { kind: 'permission'; request: PermissionRequest }
  | { kind: 'permission-resolved'; requestId: string }
  | { kind: 'busy'; busy: boolean }
  | { kind: 'usage'; usage: ChatUsage }
  | { kind: 'session'; session: SessionInfo }
  /** A status line shown outside the transcript and never stored (who answered when Tier 2 fell back). */
  | { kind: 'notice'; text: string; action?: NoticeAction }
  /** A handoff from this chat was proposed, sent, rejected or expired: refresh counts and banners. */
  | { kind: 'handoffs' }
  /** This chat's running turn or tasks changed (11.3): refresh Tasks. */
  | { kind: 'tasks' }
  /** A new reading of Claude's plan windows (11.4): refresh the usage line. */
  | { kind: 'plan' }
  /** The chat itself changed (its title, say): the header and the sidebar follow. */
  | { kind: 'chat'; chat: Chat }
  /** The messages queued in this chat, as they are now. */
  | { kind: 'queue'; queue: QueuedMessage[] }
  /** The chat was cut back to before a message I edited or retried: everything from `ord` on is gone. */
  | { kind: 'cut'; ord: number };

export interface ChatEventEnvelope {
  chatId: number;
  event: UiEvent;
}

export interface ModelOption {
  value: string;
  displayName: string;
  description: string;
  efforts: EffortLevel[];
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
}

/** Lines added and removed, like GitHub's +12 −3 (Phase 11.2). */
/** What a running turn is doing right now (Phase 11.3). */
export type TurnActivity =
  | { kind: 'starting' }
  | { kind: 'thinking' }
  | { kind: 'writing' }
  | { kind: 'tool'; tool: string }
  | { kind: 'waiting'; tool: string };

/** How a turn or a task ended. */
export type TaskOutcome = 'done' | 'stopped' | 'error';

/** A chat whose model is mid-turn. Times are milliseconds since 1970. */
export interface RunningTurn {
  chatId: number;
  provider: ProviderId;
  startedAt: number;
  activity: TurnActivity;
  activitySince: number;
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
  summary: string | null;
  /** A subagent's tokens and tool uses so far, as Claude Code reports its progress. */
  tokens?: number | null;
  toolUses?: number | null;
}

export interface FinishedTask {
  /** Unique in the list (a turn's or a task's). */
  id: string;
  chatId: number;
  provider: ProviderId;
  kind: 'turn' | RunningTask['kind'];
  /** A task's description; null for a turn (its chat's title is shown). */
  description: string | null;
  startedAt: number;
  endedAt: number;
  outcome: TaskOutcome;
}

export interface TasksSnapshot {
  turns: RunningTurn[];
  tasks: RunningTask[];
  /** Today's, newest first. */
  finished: FinishedTask[];
}

/** A command the message box offers when I type /. */
export interface SlashCommandInfo {
  name: string;
  /** "[model]", "<words>", or "". */
  args: string;
  description: string;
  /** nightport: run by Nightport, never sent to a model; claude: Claude Code's own (or a skill). */
  source: 'nightport' | 'claude';
}

/** One chat in the City: numbers and names, never what was said. Times are ms since 1970. */
export interface CityWorkChat {
  id: number;
  projectId: number;
  title: string;
  provider: ProviderId;
  model: string | null;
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
  /** vault: our own skills plugin; plugin: another plugin's; own: affluent's user or project skills. */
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

export interface VaultSkill extends SkillInfo {
  /** When a chat last used it (SQLite UTC), and which chat. */
  lastUsedAt: string | null;
  lastChatId: number | null;
}

export interface SkillsReport {
  vault: VaultSkill[];
  claude: ClaudeCatalog | null;
}

export interface UsageTotals {
  /** Turns answered. */
  messages: number;
  inputTokens: number;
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
  tier2: { spentUsd: number; capUsd: number | null };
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
  unmerged: GitCommit[];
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

export interface NoteItem {
  id: number;
  projectId: number | null;
  projectName: string | null;
  text: string;
  source: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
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
/** Who makes an image: Gemini through its API (paid), or ComfyUI on this PC (free). */
export type ImageMaker = 'gemini' | 'local';

/** Settings, Images and local AI. The Gemini key itself never reaches the page: only whether it's set. */
export interface ImageSettings {
  geminiKey: boolean;
  geminiModel: string;
  /** Gemini images allowed a day, by anyone; and how many were made today. */
  geminiDailyLimit: number;
  geminiToday: number;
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

/** Settings, Voice: speech to text in the message box. */
export interface VoiceSettings {
  /** The connection that transcribes; null: the first OpenAI connection with a key. */
  connectionId: string | null;
  /** The transcription model (gpt-transcribe for OpenAI; a local server takes its own name). */
  model: string;
  /** My own words to listen for, one per line. */
  words: string;
  /** The connections that can transcribe (OpenAI, and servers that speak its API). */
  connections: { id: string; label: string; kind: string; hasKey: boolean }[];
}

export interface AppSettings {
  denyRules: string[];
  defaultDenyRules: string[];
  /** Rules Nightport always adds for Claude (the vault's .obsidian and the notes models must not write). */
  fixedDenyRules: string[];
  /** Vault folders models never search or read (Journal and Private by default). */
  vaultExcluded: string[];
  /** Which API keys are saved. The keys themselves never come back to the page. */
  apiKeys: { tier2: boolean; router: boolean; lab: boolean; gemini: boolean };
  /** The monthly cap on Tier 2 API spend, and this month's spend so far (exact, from the API's usage). */
  tier2CapUsd: number | null;
  tier2SpentUsd: number;
  defaults: Partial<Record<ProviderId, { model: string | null; effort: EffortLevel | null }>>;
  toolEventLog: boolean;
  toolEventLogFile: string;
  /** Files I said "Always allow" for on a card: asked about again, they get yes without one. */
  alwaysAllowedFiles: string[];
}

export interface AppInfo {
  version: string;
  packaged: boolean;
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

export interface NightportApi {
  app: {
    info(): Promise<Result<AppInfo>>;
    openDataFolder(): Promise<Result<null>>;
    /** claude.ai's usage page in the browser. */
    openClaudeUsage(): Promise<Result<null>>;
    /** Undo, cut, copy, paste or select all, on what has focus (a text box's right-click menu). */
    edit(input: { action: 'undo' | 'cut' | 'copy' | 'paste' | 'selectAll' }): Promise<Result<null>>;
    /** Opens the Nightport folder in Explorer. */
    openFolder(): Promise<Result<null>>;
  };
  projects: {
    list(): Promise<Result<Project[]>>;
    /** "Chats", for chats that aren't about a project: made the first time it's asked for. */
    general(): Promise<Result<Project>>;
    pickFolder(): Promise<Result<string | null>>;
    add(input: { path: string }): Promise<Result<Project>>;
    remove(input: { id: number }): Promise<Result<null>>;
    /** Into a folder (or out, with null), just before another project there, or last. */
    move(input: { id: number; folderId: number | null; beforeId: number | null }): Promise<Result<Project>>;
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
    move(input: { id: number; beforeId: number | null }): Promise<Result<null>>;
  };
  chats: {
    list(input: { projectId: number }): Promise<Result<Chat[]>>;
    setStarred(input: { id: number; starred: boolean }): Promise<Result<Chat>>;
    /** Puts a chat in one of my folders (or out, with null), just before another chat there, or last. */
    place(input: { chatId: number; folderId: number | null; beforeId: number | null }): Promise<Result<Chat>>;
    /** Opens the chat's working folder (its repo or worktree) in Explorer or in a terminal. */
    openIn(input: { chatId: number; where: 'terminal' | 'explorer' }): Promise<Result<null>>;
    /** What typing / offers in this chat: Nightport's commands, and Claude Code's in a Claude chat. */
    commands(input: { chatId: number }): Promise<Result<SlashCommandInfo[]>>;
    /** A step's file: in this chat's folder it comes back as `chatFile` (for the Files pane); others open in Windows. */
    /**
     * A link in a message to a file or folder: one in this chat's own folder opens in Files, a
     * document or image in Windows, a folder in Explorer, code and other text in Nightport's viewer.
     */
    openLink(input: {
      chatId: number;
      target: string;
    }): Promise<
      Result<{ kind: 'chatFile'; path: string } | { kind: 'opened' } | { kind: 'text'; path: string; text: string }>
    >;
    openPath(input: { chatId: number; path: string; reveal?: boolean }): Promise<Result<{ chatFile: string | null }>>;
    markOpened(input: { id: number }): Promise<Result<null>>;
    /** Files a chat in one of my sidebar folders, or (null) takes it out. */
    setListFolder(input: { chatId: number; folderId: number | null }): Promise<Result<Chat>>;
    /** Before its first message: where a chat works, and who answers. */
    retarget(input: {
      chatId: number;
      projectId?: number;
      provider?: ProviderId;
      claudeAccount?: string | null;
    }): Promise<Result<Chat>>;
    /** Starred chats, and the ten I opened last. */
    /** The chats working now, and cards waiting for me: the sidebar's dots after a reload. */
    activity(): Promise<Result<{ chatId: number; busy: boolean; waiting: number }[]>>;
    pinned(): Promise<Result<{ starred: Chat[]; recent: Chat[] }>>;
    create(input: {
      projectId: number;
      title?: string;
      provider?: ProviderId;
      worktree?: boolean;
      /** Claude only: which Claude account (default: the default one). */
      claudeAccount?: string;
      /** A model-profile chat (provider 'api'), on this profile. */
      profileId?: string;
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
    /** Brings an archived chat back into its project's list. */
    restore(input: { id: number }): Promise<Result<Chat>>;
    /** Deletes a chat for good (archiving it first if it isn't); its folder goes to the Recycle Bin. */
    deleteForever(input: { id: number }): Promise<Result<null>>;
    /**
     * A chat I've left: if nothing was ever sent in it (New chat, then away), it goes. Its project's
     * id when it went, null when it stays.
     */
    discardIfEmpty(input: { id: number }): Promise<Result<number | null>>;
    snapshot(input: { chatId: number }): Promise<Result<ChatSnapshot>>;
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
    queueEdit(input: { id: number; text: string }): Promise<Result<QueuedMessage>>;
    queueRemove(input: { id: number }): Promise<Result<null>>;
    /** Stops the turn that's running and sends this queued message at once. */
    queueSendNow(input: { id: number }): Promise<Result<null>>;
    /** Sends the first queued message, when the chat is free (after I stopped a turn). */
    queueSendNext(input: { chatId: number }): Promise<Result<null>>;
    interrupt(input: { chatId: number }): Promise<Result<null>>;
    answerPermission(input: {
      chatId: number;
      requestId: string;
      allow: boolean;
      message?: string;
      remember?: boolean;
      always?: boolean;
    }): Promise<Result<null>>;
    setOptions(input: {
      chatId: number;
      model?: string | null;
      effort?: EffortLevel | null;
      permissionMode?: ChatPermissionMode;
      allowEdits?: boolean;
    }): Promise<Result<Chat>>;
    rewind(input: { chatId: number; messageId: number; dryRun: boolean }): Promise<Result<RewindPreview>>;
    /** Pauses a chat (stopping a running turn) or resumes it. My messages are kept either way. */
    setPaused(input: { chatId: number; paused: boolean }): Promise<Result<Chat>>;
    /** Sends what I wrote while the chat was paused, as one turn. */
    sendHeld(input: { chatId: number }): Promise<Result<null>>;
    setRole(input: { chatId: number; role: ChatRole | null }): Promise<Result<Chat>>;
    onEvent(listener: (envelope: ChatEventEnvelope) => void): () => void;
  };
  routes: {
    /** "Change" on a route chip: the same text to the tier I pick. */
    change(input: { eventId: number; tier: Tier }): Promise<Result<{ chatId: number; projectId: number }>>;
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
        | { provider: 'claude' | 'codex' | 'gemini'; claudeAccount: string | null }
        | { provider: 'api'; profileId: string }
      )[];
      attachments?: number[];
      mode?: HuddleMode;
    }): Promise<Result<HuddleState>>;
    /** Something I write while it runs: everyone gets it with the next round. */
    say(input: { id: number; text: string; attachments?: Record<string, number[]> }): Promise<Result<null>>;
    /**
     * Picks an ended huddle back up with my message: the same members in the same chats, so they
     * keep its context; a fresh 30 minutes. attachments as for say.
     */
    continue(input: { id: number; text: string; attachments?: Record<string, number[]> }): Promise<Result<HuddleState>>;
    stop(input: { id: number }): Promise<Result<null>>;
    /** Removes it from the list for good (a running one is stopped first). */
    delete(input: { id: number }): Promise<Result<null>>;
    /** Holds it before the next round, clock stopped; resume carries on. */
    pause(input: { id: number }): Promise<Result<null>>;
    resume(input: { id: number }): Promise<Result<null>>;
    /** In the last 5 minutes: a fresh 30 minutes and a fresh set of rounds. */
    extend(input: { id: number }): Promise<Result<HuddleState>>;
    /** Stops one member's turn (it's stuck); the huddle goes on. */
    stopMember(input: { id: number; chatId: number }): Promise<Result<null>>;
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
    }): Promise<Result<{ text: string; model: string; costUsd: number; spentThisMonth: number }>>;
    /** One node for the card: its text, outline and links. null when it's gone. */
    node(input: { id: string }): Promise<Result<GraphNodeDetail | null>>;
    /** What a model would get for it: a project's brief, or the node as graph_node gives it. */
    brief(input: { id: string }): Promise<Result<string>>;
    /** Shows a project doc or file in Explorer (never opens it). */
    reveal(input: { id: string }): Promise<Result<null>>;
  };
  skills: {
    list(): Promise<Result<SkillsReport>>;
    /** Asks Claude Code what it loads now (it may start Claude Code briefly). */
    refreshClaude(): Promise<Result<ClaudeCatalog | null>>;
    /** Makes skills\<name>\SKILL.md from a short template. Returns its path in the vault. */
    create(input: { name: string; description: string }): Promise<Result<{ path: string }>>;
  };
  usage: {
    report(): Promise<Result<UsageReport>>;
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
  };
  git: {
    status(input: { chatId: number }): Promise<Result<GitStatus>>;
    /** The chat's change size: against its base for a worktree chat, otherwise uncommitted. Null outside git. */
    diffStat(input: { chatId: number }): Promise<Result<DiffStat | null>>;
    /** A project folder's uncommitted change size. Null outside git. */
    projectDiffStat(input: { projectId: number }): Promise<Result<DiffStat | null>>;
    diff(input: { chatId: number; path: string }): Promise<Result<FileDiff>>;
    stage(input: { chatId: number; paths: string[]; stage: boolean }): Promise<Result<null>>;
    discard(input: { chatId: number; path: string }): Promise<Result<null>>;
    commit(input: { chatId: number; message: string; all: boolean }): Promise<Result<GitCommit>>;
    draftMessage(input: { chatId: number }): Promise<Result<string>>;
    mergeBack(input: { chatId: number }): Promise<Result<GitCommit[]>>;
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
    /** Removes an attachment that hasn't been sent yet. */
    remove(input: { id: number }): Promise<Result<null>>;
  };
  voice: {
    get(): Promise<Result<VoiceSettings>>;
    set(input: { connectionId: string | null; model: string; words: string }): Promise<Result<VoiceSettings>>;
    /** What I said, as text: the recording goes to the voice connection and nowhere else. */
    transcribe(input: { data: Uint8Array; mime: string }): Promise<Result<string>>;
  };
  preview: {
    /** A page to show with its own scripts on: its nppreview: URL, for a sandboxed frame (network off). */
    page(input: { html: string }): Promise<Result<string>>;
  };
  chatFiles: {
    list(input: { chatId: number }): Promise<Result<ChatFiles>>;
    preview(input: { chatId: number; path: string }): Promise<Result<FilePreview>>;
    /** Opens a document or image with its default app; never anything runnable. */
    open(input: { chatId: number; path: string }): Promise<Result<null>>;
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
    /** The brief a new Claude chat would get for this question. */
    brief(input: { chatId: number; question: string }): Promise<Result<ResearchBrief>>;
    /** Opens a new Claude chat (desktop app, or claude.ai) with the brief typed in. */
    open(input: { chatId: number; question: string }): Promise<Result<ResearchBrief>>;
  };
  search: {
    query(input: {
      query: string;
      projectId?: number;
      provider?: ProviderId;
      author?: Author;
      since?: string;
    }): Promise<Result<SearchHit[]>>;
  };
  notes: {
    list(input: { status?: 'pending' | 'approved' | 'rejected' }): Promise<Result<NoteItem[]>>;
    decide(input: { id: number; approve: boolean }): Promise<Result<null>>;
    add(input: { projectId?: number; text: string }): Promise<Result<null>>;
  };
  data: {
    exportChat(input: { chatId: number }): Promise<Result<string | null>>;
    backup(): Promise<Result<string | null>>;
  };
  claudeAccounts: {
    /** The accounts, with whether each is signed in when `status` is set (it asks Claude Code). */
    list(input: { status: boolean }): Promise<Result<ClaudeAccountStatus[]>>;
    add(input: { name: string }): Promise<Result<ClaudeAccount>>;
    remove(input: { id: string }): Promise<Result<null>>;
    /** Opens a terminal that signs this account in to Claude (I finish it there). */
    signIn(input: { id: string }): Promise<Result<null>>;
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
  /** Settings, Images and local AI. The Gemini key goes through settings.setApiKey. */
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
    setToolEventLog(input: { enabled: boolean }): Promise<Result<null>>;
    /** Saves an API key with Windows safeStorage, or removes it with null. */
    setApiKey(input: { name: 'tier2' | 'router' | 'lab' | 'gemini'; key: string | null }): Promise<Result<null>>;
    setTier2Cap(input: { usd: number | null }): Promise<Result<null>>;
    setVaultExcluded(input: { folders: string[] }): Promise<Result<string[]>>;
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
    setLabForClaude(input: { enabled: boolean }): Promise<Result<McpState>>;
    /** The lab's read-only tools, asked of the lab now (signs in through the browser with no app key). */
    labTools(): Promise<Result<{ tools: { name: string; description: string }[]; excluded: string[] }>>;
  };
  providers: {
    status(): Promise<Result<ProviderStatus[]>>;
    models(input: { provider: ProviderId }): Promise<Result<ModelOption[]>>;
    /** That AI's plan limits: Claude's per account, Codex's ChatGPT plan, Gemini's Google AI plan; null for the rest. */
    limits(input: { provider: ProviderId; accountId?: string | null }): Promise<Result<PlanUsage | null>>;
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
    /** The https address the phone uses through my reverse proxy (Traefik); null clears it. */
    setProxy(input: { proxy: string | null }): Promise<Result<RemoteStatus>>;
    pair(input: { name: string }): Promise<Result<RemotePairing>>;
    revoke(input: { id: string }): Promise<Result<RemoteStatus>>;
  };
  /** The phone app's Desktop link (docs/contracts.md, section 3). */
  /** My browser through the Nightport extension (private edition: status is null in the public one). */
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
  };
  link: {
    status(): Promise<Result<LinkStatus>>;
    setEnabled(input: { enabled: boolean }): Promise<Result<LinkStatus>>;
    /** One of the PC's addresses, 'all', or null for its first LAN address. */
    setListen(input: { listen: string | null }): Promise<Result<LinkStatus>>;
    /** A one-time pairing code, good for 10 minutes. */
    pair(): Promise<Result<LinkPairing>>;
    revoke(input: { id: string }): Promise<Result<LinkStatus>>;
  };
  /** Which edition this build is (docs/contracts.md). */
  edition(): Promise<Result<Edition>>;
  /** The public edition's updater (electron/update): a signed manifest, a verified download. */
  update: {
    status(): Promise<Result<UpdateStatus>>;
    /** Checks now and, for a newer release, downloads and verifies its file. */
    check(): Promise<Result<UpdateStatus>>;
    /** Runs the verified file (checked once more first). */
    install(): Promise<Result<UpdateStatus>>;
  };
  /** Ways to reach models: a provider and its key (the key never comes back to the page). */
  connections: {
    list(): Promise<Result<Connection[]>>;
    add(input: ConnectionInput): Promise<Result<Connection>>;
    /** key: undefined keeps the stored key, null removes it. */
    update(input: Partial<ConnectionInput> & { id: string }): Promise<Result<Connection>>;
    /** Refused while a profile uses it. */
    remove(input: { id: string }): Promise<Result<null>>;
    /** A tiny real call to the provider; the result is kept on the connection. */
    check(input: { id: string }): Promise<Result<Connection>>;
    models(input: { id: string }): Promise<Result<CatalogModel[]>>;
  };
  profiles: {
    list(): Promise<Result<ModelProfile[]>>;
    add(input: ModelProfileInput): Promise<Result<ModelProfile>>;
    update(input: ModelProfileInput & { id: string }): Promise<Result<ModelProfile>>;
    remove(input: { id: string }): Promise<Result<null>>;
    reorder(input: { ids: string[] }): Promise<Result<ModelProfile[]>>;
  };
  crews: {
    list(): Promise<Result<Crew[]>>;
    /** Without an id, a new crew. */
    save(input: { id?: string; name: string; profileIds: string[] }): Promise<Result<Crew>>;
    remove(input: { id: string }): Promise<Result<null>>;
  };
  /** Global Quick-Ask overlay, configurable shortcut, and region screenshot capture (desktop only). */
  quickAsk: {
    getSettings(): Promise<Result<QuickAskStatus>>;
    setSettings(input: { shortcut?: string; defaultMode?: QuickAskMode }): Promise<Result<QuickAskStatus>>;
    open(): Promise<Result<null>>;
    hide(): Promise<Result<null>>;
    targets(): Promise<Result<QuickAskTargets>>;
    startCapture(): Promise<Result<QuickAskScreenshot | null>>;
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
    onShown(listener: () => void): () => void;
    onFocusChat(listener: (chatId: number) => void): () => void;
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
  state: 'idle' | 'checking' | 'up-to-date' | 'downloading' | 'ready' | 'error';
  /** A newer release, from a manifest whose signature verified. */
  offer: { version: string; notes: string; critical: boolean; size: number; page: string } | null;
  progress: { received: number; total: number } | null;
  error: string | null;
  /** The manifest's name for this computer; null where it does not check. */
  platform: 'windows' | 'macos' | 'linux' | null;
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
export interface LinkStatus {
  enabled: boolean;
  listening: boolean;
  host: string | null;
  port: number;
  /** The addresses the phone is told to try. */
  hosts: string[];
  addresses: { address: string; name: string; tailscale: boolean }[];
  listen: string | null;
  fingerprint: string;
  devices: { id: string; name: string; created: number; lastSeen: number | null }[];
  problem: string | null;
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
  neighbors: GraphNeighbor[];
}

// ---- Who may change files (my choice per AI, Settings > Who can edit) ----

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
   * Nightport's wrap-up: `outcome-ask` is the request for the final plan or outcome (to the member
   * writing it), `outcome` that plan or outcome as written (`by` wrote it), shown to everyone.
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
  topic: string;
  status: HuddleState['status'];
  paused: boolean;
  startedAt: number;
}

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
  /** It stops by then (30 minutes, or 30 more if I extend it), whatever happens. */
  endsAt: number;
  round: number;
  status: 'running' | 'agreed' | 'timeout' | 'stopped';
  entries: HuddleEntry[];
  /** Each member's last line: AGREE, DISAGREE, or neither. */
  verdicts: Record<number, 'agree' | 'disagree' | null>;
  /** Members still answering this round. */
  waitingOn: number[];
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
  /** Talk it through, or plan only and then each member works on its part (absent: talk). */
  mode?: HuddleMode;
  /** A member is writing the final plan or outcome now. */
  concluding?: boolean;
}

// ---- Schedules: a chat Nightport sends my instructions into on a cadence ----

export interface ScheduleCadence {
  every: 'day' | 'week' | 'month';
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
  chatId: number;
  title: string;
  mode: QuickAskMode;
}
