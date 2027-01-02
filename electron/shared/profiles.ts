// Connections, model profiles and crews: the shapes every part of Nightport shares (the desktop's
// main process and page, and the Flutter apps, which mirror these in Dart). docs/contracts.md is
// the readable version; change both together. Type-only apart from
// constant lists: nothing here may import runtime code.

/** Contract version of these shapes. Bump on any change a reader must know about. */
export const PROFILES_CONTRACT = 1;

/**
 * Where a model runs. The public edition has the API kinds; the private edition adds the
 * subscription kinds (the user's own sign-ins), which the public build never contains.
 */
export const PUBLIC_CONNECTION_KINDS = ['anthropic', 'openai', 'gemini', 'openai-compatible', 'ollama'] as const;
export const PRIVATE_CONNECTION_KINDS = ['claude-subscription', 'codex-subscription', 'gemini-subscription'] as const;
export type PublicConnectionKind = (typeof PUBLIC_CONNECTION_KINDS)[number];
export type PrivateConnectionKind = (typeof PRIVATE_CONNECTION_KINDS)[number];
export type ConnectionKind = PublicConnectionKind | PrivateConnectionKind;

/** How a connection kind is named in the interface. */
export const CONNECTION_KIND_NAMES: Record<ConnectionKind, string> = {
  anthropic: 'Anthropic API',
  openai: 'OpenAI API',
  gemini: 'Gemini API',
  'openai-compatible': 'OpenAI-compatible (OpenRouter, LM Studio, ...)',
  ollama: 'Ollama',
  'claude-subscription': 'Claude subscription',
  'codex-subscription': 'ChatGPT subscription',
  'gemini-subscription': 'Gemini subscription',
};

/**
 * A way to reach models: a provider plus its credential. The key itself never leaves the main
 * process (the OS's encrypted storage, under `connection:<id>`); the page only learns `hasKey`.
 */
export interface Connection {
  /** A random id (uuid v4). */
  id: string;
  kind: ConnectionKind;
  /** The name I gave it: "Work Anthropic key", "OpenRouter". */
  label: string;
  /** openai-compatible and ollama: the server's base URL (https://openrouter.ai/api/v1, http://127.0.0.1:11434). */
  baseUrl: string | null;
  /** Whether a key is stored (API kinds; ollama and subscriptions usually have none). */
  hasKey: boolean;
  /** The last check: ok, or what was wrong ("401: invalid key"), and when. null: never checked. */
  check: { ok: boolean; detail: string; at: number } | null;
  createdAt: number;
}

/** What I type to add or change a connection. key: undefined leaves the stored key as it is. */
export interface ConnectionInput {
  kind: ConnectionKind;
  label: string;
  baseUrl?: string | null;
  key?: string | null;
}

/**
 * The marks a profile can wear: plain geometric shapes drawn by Nightport, never vendor logos (the
 * public edition can't use trademarks). The default for each kind is in DEFAULT_ICON.
 */
export const PROFILE_ICONS = [
  'spark',
  'asterisk',
  'hexagon',
  'circle',
  'ring',
  'diamond',
  'square',
  'triangle',
  'bolt',
  'leaf',
  'star',
  'wave',
] as const;
export type ProfileIcon = (typeof PROFILE_ICONS)[number];

export const DEFAULT_ICON: Record<ConnectionKind, ProfileIcon> = {
  anthropic: 'asterisk',
  openai: 'hexagon',
  gemini: 'spark',
  'openai-compatible': 'ring',
  ollama: 'leaf',
  'claude-subscription': 'asterisk',
  'codex-subscription': 'hexagon',
  'gemini-subscription': 'spark',
};

/**
 * The colors a profile can take, as CSS colors that read on both themes. A profile may also hold any
 * `#rrggbb`; these are the offered ones, chosen to stay tellable apart.
 */
export const PROFILE_COLORS = [
  '#d97757', // clay (Claude's)
  '#10a37f', // green
  '#4f8ff7', // blue
  '#a78bfa', // violet
  '#f472b6', // pink
  '#f59e0b', // amber
  '#22d3ee', // cyan
  '#ef4444', // red
  '#84cc16', // lime
  '#94a3b8', // slate
] as const;

/**
 * A model as I use it: a connection, a model on it, and how it looks. Five Gemini profiles can all
 * wear the spark in five colors with five names, so every chat shows whose it is.
 */
export interface ModelProfile {
  id: string;
  /** Shown everywhere the model speaks: "Gemini (work)", "Claude Opus". */
  name: string;
  connectionId: string;
  /** The model id on that connection ("claude-opus-4-5", "gpt-5", "gemini-2.5-pro", "llama3.3"). */
  model: string;
  icon: ProfileIcon;
  /** A color from PROFILE_COLORS or any #rrggbb. */
  color: string;
  /** Reasoning effort where the model takes one; null: the model's default. */
  effort: 'low' | 'medium' | 'high' | null;
  /** What it should always do, in my words (up to PROFILE_ALWAYS_MAX). It describes the job and allows nothing. */
  always?: string;
  /** Its place in lists (lower first). */
  order: number;
  createdAt: number;
  /**
   * Set when it is based on an AI I am signed in to, or the free one on this computer, instead of a connection:
   * then `connectionId` is '' and `model` is '' for the one that AI picks itself. Its chats keep that AI's provider.
   */
  on?: VersionBase;
}

/** The AIs a version can be based on without a key. */
export const VERSION_PROVIDERS = ['claude', 'codex', 'gemini', 'ollama'] as const;
export type VersionProvider = (typeof VERSION_PROVIDERS)[number];
export interface VersionBase {
  provider: VersionProvider;
  /** Which of my accounts on it; null is the AI's own first one. */
  account: string | null;
}

/** My own version of an AI I am signed in to. */
export type AiVersion = ModelProfile & { on: VersionBase };
export interface AiVersionInput {
  name: string;
  on: VersionBase;
  /** '' for the one the AI picks itself. */
  model: string;
  icon: ProfileIcon;
  color: string;
  effort: ModelProfile['effort'];
  always?: string;
}

export type ModelProfileInput = Omit<ModelProfile, 'id' | 'createdAt' | 'order' | 'on'> & { order?: number };

/** The longest "What should it always do?". */
export const PROFILE_ALWAYS_MAX = 600;

/** Limits for optional per-member roles on a crew. */
export const CREW_ROLE_NAME_MAX = 40;
export const CREW_ROLE_INSTRUCTION_MAX = 600;

/** Optional role assigned to one member of a crew. Describes the job only; never grants permissions. */
export interface CrewMemberRole {
  name: string;
  instruction: string;
}

/** A named set of profiles that work together (it replaces Add Trio): who joins a huddle, who a folder starts with. */
export interface Crew {
  id: string;
  name: string;
  /** In order; each at most once. */
  profileIds: string[];
  /** Optional role per profile id (name and instruction, up to 600 chars). */
  roles?: Record<string, CrewMemberRole>;
  /** Optional lead member profile id (must be in profileIds). */
  leadProfileId?: string | null;
  createdAt: number;
}

export interface CrewSaveInput {
  id?: string;
  name: string;
  profileIds: string[];
  roles?: Record<string, CrewMemberRole>;
  leadProfileId?: string | null;
}

/** Which edition this build is. The page and the phone read it; the public build has no private code at all. */
export type Edition = 'public' | 'private';

/**
 * Checks a #rrggbb color (what a profile stores besides the offered ones). Shared so the page, the
 * main process and the phone all accept exactly the same strings.
 */
export const isProfileColor = (c: string) => /^#[0-9a-f]{6}$/i.test(c);
