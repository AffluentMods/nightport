// The edition layer: what the core asks of the private edition's parts,
// so the core never imports them. The private edition's implementation is electron/private/layer.ts
// (the subscription models with the programs it ships, the homelab's lab); the public one is
// electron/public-layer.ts (the same subscription models, run through the person's own installed
// CLIs). Both have the browser extension. The build picks one through the '#edition-layer'
// alias (vite.main.config.mts), and the public repo has no electron/private at all.
// No Electron imports.
import type { CrewLink } from './chat/crew';
import type { PipeAccess } from './chat/seat';
import type { LocalAiTools } from './local-ai/ask';
import type { Logger } from './log';
import type { ClaudeMcpConfig } from './mcp/connect';
import type { ResolvedMcpServer } from './mcp/servers';
import type { BrowserStatus } from './shared/types';
import type { MemoryService } from './memory/service';
import type { LabToolInfo } from './providers/tier2';
import type { Provider } from './providers/types';
import type { Edition } from './shared/profiles';
import type { Program } from './providers/find';
import type { SignInAi } from './shared/sign-in';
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
  /** For a chat in this project: the servers for every chat and the ones for this project. */
  servers(projectId?: number): Record<string, ClaudeMcpConfig>;
  /** Called when a Claude session reports an MCP server connection error (triggers OAuth refresh check). */
  onServerError?(name: string): void;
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
  rename(id: string, name: string): ClaudeAccount;
  /** Added while Nightport runs, and not signed in to yet: `takeBack` undoes that, `settled` keeps it. */
  isNew(id: string): boolean;
  settled(id: string): void;
  takeBack(id: string): boolean;
}

// ---- My browser, for my chats: the Nightport extension (both editions) ----

export interface BrowserLayerDeps {
  log: Logger;
  version: string;
  /** Where the extension's folder is written for loading unpacked (in Nightport's data folder). */
  dataDir: string;
  /** Settings, read and written (whether it's on, the sites it may act on). */
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
  /** The pairing key, kept encrypted. */
  getSecret(): string | null;
  setSecret(value: string | null): void;
  /** Why a file may never be sent to a page (a key, a sign-in, .env), or null. */
  refusedFile?(file: string): string | null;
  /** Tests only: told the models' MCP server each time the link starts, to call its tools directly. */
  announce?(server: ResolvedMcpServer): void;
}

/** What the extension's popup needs from my chats, when I press something in it. */
export interface BrowserPopupHooks {
  /** The chats I used last, newest first. */
  chats(): { id: number; title: string; project: string }[];
  /** Sends my question with these files, to a chat or (null) a new one that asks before it acts. */
  ask(q: { chatId: number | null; question: string; files: { name: string; data: Uint8Array }[] }): Promise<{
    chatId: number;
    title: string;
    /** The message it became, or the one waiting in the chat's queue. */
    messageId?: number;
    queuedId?: number;
  }>;
  answer(asked: { chatId: number; messageId?: number; queuedId?: number }): BrowserPopupAnswer;
  open(chatId: number): void;
  /** Asks me in Nightport's own window. */
  confirmSite(site: string): Promise<boolean>;
}
export interface BrowserPopupAnswer {
  state: 'queued' | 'paused' | 'working' | 'needs-you' | 'done' | 'failed';
  text: string;
}

export interface BrowserActDecision {
  discard?: () => void;
  allowed: boolean;
  description: string;
  /** Non-guarded site host when "Always allow <site>" may be offered on the card. */
  site?: string;
  /** True on mail, money, sign-in, account or settings pages (Full auto still asks). */
  guarded?: boolean;
  /** True for file uploads from this PC to a page (Full auto and site allowlist still ask). */
  upload?: boolean;
  /** True when what it clicks says it buys, pays, deletes or publishes, or it would answer Yes for me (Full auto still asks). */
  risky?: boolean;
}

export interface BrowserApi {
  /** Connects the extension's popup to my chats, once they are there. */
  setPopup(hooks: BrowserPopupHooks): void;
  /** Opens the link when it's on (at launch). */
  start(): Promise<void>;
  status(): BrowserStatus;
  /** Turns the link on or off (off: no tools for any chat, the port closed). */
  setEnabled(on: boolean): Promise<BrowserStatus>;
  /** The line to paste into the extension: the port and the key. */
  pairingCode(): string;
  /** A new key: the extension has to be paired again. */
  resetPairing(): Promise<BrowserStatus>;
  setAllowedSites(sites: string[]): BrowserStatus;
  /** Adds one cleaned host to the allowed-sites list (from "Always allow <site>" on a card). */
  allowSite(site: string): BrowserStatus;
  /** Writes the extension's files into Nightport's data folder; the folder to load in the browser. */
  extensionFolder(): string;
  /** The built-in MCP server "browser", while it's on. */
  server(): ResolvedMcpServer | null;
  /**
   * For a card: null when the step isn't one that acts on a page; else whether the site lets it go
   * without one, and what to say on the card.
   */
  act(tool: string, input: unknown): BrowserActDecision | null;
  /** Activates interactive element picking in the connected browser extension (desktop only). */
  pickElement?(): Promise<{ url: string; title: string; text: string }>;
  dispose(): Promise<void>;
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
  /** A copy before each step, for undo. */
  steps?: StepCopies;
  /** The program Codex runs before a step (undo/step-hook.ts), outside the archive. */
  stepHook?: string;
}

/** What an AI's steps tell the saved copies behind undo (undo/messages.ts). */
export interface StepCopies {
  /** The step waits for this. It never fails: a step without a copy goes on. */
  beforeStep(chatId: number, tool: string, input: unknown, cwd: string): Promise<void>;
  afterStep(chatId: number, tool: string, input: unknown, cwd: string): void;
  /** A step was done and nobody asked before it: only the copy from before the message counts. `who`: the AI's name. */
  missed(chatId: number, who: string): void;
}

export interface EditionLayer {
  readonly edition: Edition;
  /** Claude accounts: one Claude Code sign-in per folder. */
  accounts(store: Store, root: string): AccountsApi;
  /** The models signed in with a subscription: Claude, Codex and Gemini, through their own CLIs. */
  providers(d: SubscriptionDeps): Partial<Record<ProviderId, Provider>>;
  /** Whether each of those is installed and signed in. */
  statuses(): Promise<ProviderStatus[]>;
  /** Where the programs are that people sign in with (electron/sign-in). */
  readonly signInPrograms: Record<SignInAi, Program>;
  /** Whether a Claude account's folder is signed in. */
  accountStatus(folder: string | null): Promise<{ signedIn: boolean; detail: string }>;
  /** Whether a Codex account's CODEX_HOME is signed in (null: the codex command's own). */
  codexAccountStatus(folder: string | null): Promise<{ signedIn: boolean; detail: string }>;
  /** What these three said is kept for some seconds: not any more, a sign-in may have changed. */
  forgetStatuses(): void;
  /** The homelab's lab (null in the public edition). */
  lab(d: LabLayerDeps): LabApi | null;
  /** Told to Claude chats when the lab exists. */
  readonly labPreamble: string;
  /** My browser through the Nightport extension (null when a layer has none). */
  browser(d: BrowserLayerDeps): BrowserApi | null;
}
