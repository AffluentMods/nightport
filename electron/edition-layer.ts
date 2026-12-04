// The edition layer (docs/PUBLIC-PLAN.md): what the core asks of the private edition's parts,
// so the core never imports them. The private edition's implementation is electron/private/layer.ts
// (affluent's subscription sign-ins: two Claude accounts, Codex and Gemini, and his homelab's lab);
// the public one is electron/public-layer.ts. The build picks one through the '#edition-layer'
// alias (vite.main.config.mts), and the public repo has no electron/private at all.
// No Electron imports.
import type { CrewLink } from './chat/crew';
import type { PipeAccess } from './chat/seat';
import type { LocalAiTools } from './local-ai/ask';
import type { Logger } from './log';
import type { ClaudeMcpConfig } from './mcp/connect';
import type { MemoryService } from './memory/service';
import type { LabToolInfo } from './providers/tier2';
import type { Provider } from './providers/types';
import type { Edition } from './shared/profiles';
import type { ClaudeAccount, ProviderId, ProviderStatus } from './shared/types';
import type { Store } from './store/repo';

// ---- The lab: a homelab's read-only tools, over MCP ----

export interface LabTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface LabResult {
  ok: boolean;
  text: string;
  /** The lab refused the app key. */
  refused?: boolean;
}

export interface LabStatus {
  /** An app key is saved, so no sign-in is needed. */
  appKey: boolean;
  signedIn: boolean;
  /** When the token runs out (ms since 1970), while signed in. */
  expiresAt: number | null;
  signingIn: boolean;
}

/** An app key for the lab: 64 hex characters. */
export const LAB_APP_KEY = /^[0-9a-fA-F]{64}$/;

/** A lab failure with a sentence to show. */
export class LabError extends Error {}

export interface LabApi {
  status(): LabStatus;
  keyChanged(): Promise<void>;
  signOut(): Promise<void>;
  dispose(): Promise<void>;
  listTools(): Promise<{ tools: LabTool[]; excluded: string[] }>;
  /** The tools from the last listing, or null before one. */
  known(): LabTool[] | null;
  call(name: string, args: Record<string, unknown>): Promise<LabResult>;
}

export interface LabLayerDeps {
  log: Logger;
  version: string;
  /** The app key saved in Settings, read when a request needs it. */
  appKey(): string | null;
  /** Opens a sign-in page in the default browser (or records it, in tests). */
  open(url: string): Promise<void>;
  /** Tests only: a stand-in lab instead of the real one. */
  override?: { url: string; caFile?: string; authServer?: string };
}

/** What a Claude chat gets: my MCP servers, and the lab once I've let Claude chats use it. */
export interface McpLink {
  servers(): Record<string, ClaudeMcpConfig>;
  lab(): {
    listTools(): Promise<{ tools: LabToolInfo[] }>;
    call(name: string, args: Record<string, unknown>): Promise<{ ok: boolean; text: string; refused?: boolean }>;
  } | null;
}

// ---- Claude accounts: one Claude Code sign-in per folder ----

export interface AccountsApi {
  /** The folder each account's sign-in lives under (no model may read it). */
  readonly root: string;
  list(): ClaudeAccount[];
  get(id: string | null): ClaudeAccount;
  configDir(id: string | null): string | null;
  add(name: string): ClaudeAccount;
  remove(id: string, chatsUsing: number): void;
  helper(): string | null;
  setHelper(id: string | null): void;
}

// ---- The layer ----

export interface SubscriptionDeps {
  log: Logger;
  appVersion: string;
  memory: MemoryService;
  localAi: LocalAiTools;
  crew: CrewLink;
  mcp: McpLink;
  pipe: PipeAccess;
  /** Antigravity's own home folder, for Gemini. */
  agyHome: string;
}

export interface EditionLayer {
  readonly edition: Edition;
  /** Claude accounts (none in the public edition). */
  accounts(store: Store, root: string): AccountsApi;
  /** The models signed in with a subscription: Claude, Codex and Gemini (none in the public edition). */
  providers(d: SubscriptionDeps): Partial<Record<ProviderId, Provider>>;
  /** Whether each of those is installed and signed in. */
  statuses(): Promise<ProviderStatus[]>;
  /** Whether a Claude account's folder is signed in. */
  accountStatus(folder: string | null): Promise<{ signedIn: boolean; detail: string }>;
  /** Opens Claude Code's own sign-in for an account's folder (null: the default one). */
  claudeSignIn(folder: string | null): Promise<void>;
  /** The homelab's lab (null in the public edition). */
  lab(d: LabLayerDeps): LabApi | null;
  /** Told to Claude chats when the lab exists. */
  readonly labPreamble: string;
}
