// Runs chats: starts and resumes provider sessions, stores everything they report, and pushes UI
// events to the renderer. One live provider session per open chat.
import { askedFor } from './ask-words';
import { assistantMayUse } from './assistant';
import type { OwnedTurnHandle, OwnedTurnOutcome } from './broadcast';
import { canEdit } from '../editors';
import type { SessionHas } from '../projects-note';
import { alwaysNote, formatTeamRole, NO_CHATS } from './roles';
import type { SessionStart } from './project-lead';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ApiTarget } from '../providers/api-chat';
import type { Logger } from '../log';
import { chatFamily, endChatFamily, listPrograms, type Row } from '../process-tree';
import type {
  ChatEvent,
  PermissionAnswer,
  Provider,
  ProviderSession,
  SendAttachment,
  SessionSkills,
} from '../providers/types';
import type { SessionKnowledge } from '../knowledge/chat';
import type { Tier2ToolDeps } from '../providers/tier2';
import { fullAutoAsks, isDangerous, riskOf } from '../shared/risk';
import { PROVIDER_NAMES, authorOf, isAutoMode, isReplyAuthor } from '../shared/types';
import type {
  Chat,
  HistoryItem,
  ChatPermissionMode,
  ChatSnapshot,
  ChatWork,
  EffortLevel,
  MustAsk,
  PermissionRequest,
  ProviderId,
  QueuedMessage,
  RewindPreview,
  SessionInfo,
  TaskDetail,
  TasksSnapshot,
  UiEvent,
} from '../shared/types';
import type { MessageQueue, QueueFrom } from '../store/queue';
import { History } from '../store/history';
import { REVIEW_REQUEST, askRequest, packContext } from '../providers/context';
import { Store, UserError } from '../store/repo';
import type { ChatFolders } from './folders';
import { parseProposal, type Proposal } from './proposal';
import { SILENCE_EVERY_MS, SilenceWatch } from './silence';
import { TaskBoard } from './tasks';
import { quietWords } from '../shared/activity-words';
import { addAlwaysAllowed, isAlwaysAllowed, requestFile } from './always-allow';
import { stepFiles } from './made-files';
import { SameFiles } from './same-files';
import { touchesMemory } from './memory-guard';
import { changesHumanRules, HUMAN_RULES_DIR, HUMAN_RULES_REFUSAL, inHumanRules } from './human-rules-guard';
import { CREW_TOOLS } from './crew';
import { aboutLine, type Asker, type TurnEnd } from './answers';
import { oneRead, waitingRelay, type Waiting } from './crew-queue';
import {
  MCP_ONCE_IDLE_MS,
  addAlwaysAllowedServer,
  forgetChatServers,
  isServerAlwaysAllowed,
  isUntrustedMcp,
  mcpAskText,
  mcpServerOf,
  serverKey,
} from './mcp-grants';

interface Live {
  chatId: number;
  provider: ProviderId;
  session: ProviderSession;
  busy: boolean;
  /** Settings changed during this turn, or while background tasks run; restart the session when all are done. */
  restartAfterTurn?: boolean;
  /** Waiting a moment after the last background task, for Claude's wake-up turn (afterTasks). */
  freeTimer?: ReturnType<typeof setTimeout>;
  draft: string;
  pending: Map<string, PermissionRequest>;
  /** The routine ones among them (request id to tool): no gate holds these, only the mode the chat was in. */
  routine: Map<string, string>;
  /** When its last turn began or ended. */
  usedAt: number;
  /** The same for what I allowed once, kept over a new session of the chat: a restart is no use of it. */
  idleSince: number;
  /** It set a timer of its own inside its program (a wake-up, a cron): closing that would drop it. */
  hasTimer?: boolean;
  /** Pending Studio gate callbacks: arm on Allow, disarm and release lock on Deny or close. */
  studioDecide: Map<string, (allow: boolean) => void>;
  /**
   * Auto only: I said yes to this chat's first step in my browser, so its later ones go without a
   * card, on any page, until the chat closes or leaves Auto (closing Nightport's tab group stops it).
   */
  browserOpen?: boolean;
  /** The cards that ask that first time: a yes to one opens the browser for the chat. */
  browserAsks: Set<string>;
  /** Auto: tool servers (serverKey) I said yes to in this chat; they run without a card until the job is done. */
  mcpOnce: Set<string>;
  /** The cards asking about a tool server on Auto (request id to serverKey): a yes opens that server. */
  mcpAsks: Map<string, string>;
  /** Clears mcpOnce once the chat has sat idle after its turn (MCP_ONCE_IDLE_MS). */
  mcpOnceTimer?: ReturnType<typeof setTimeout>;
  /** Owned turn tracking for callers (such as Broadcast) that bind completion/cancel to one turn identity. */
  activeTurnId?: string;
  activeTurnError?: string;
  turnWaiters: Map<string, (outcome: OwnedTurnOutcome) => void>;
  /** The same for a phone on USB, by its serial: on Auto, one yes covers the chat's later steps on that phone. */
  androidPhones: Set<string>;
  /** The phone cards waiting, each with the phone it is about. */
  androidAsks: Map<string, string>;
  /** The model's last reply in this turn, for a Tier 2 PROPOSE_HANDOFF line. */
  lastReply?: { id: number; text: string };
  /** Its turn waits for onTurnStarting: the model hasn't had the message yet. */
  starting?: object;
  /** I pressed Stop during this turn, so it ended "stopped" however the provider reports it. */
  stopRequested?: boolean;
  /** This Stop's own deadline (a later Stop, in a later turn, has its own). */
  stopToken?: object;
  /** What its turn was given, to give it once more. Nothing for a turn the model began by itself. */
  given?: { itemId: number; text: string; files: SendAttachment[] };
  /** Stop was forced on a session that never said it stopped: whatever it sends later is dropped. */
  forcedStop?: boolean;
}

/** What Claude's hook says of every such step (claude.ts); the card says more exactly what it is about. */
const HOOK_REASON = /^(?:Full auto still asks before |Nightport asks before each )/;

/** The provider's own word that a person has to answer. */
const personSays = (provider: ProviderId, own?: string): string =>
  `${PROVIDER_NAMES[provider]} says a person has to answer this one, so it asks in every mode and your yes covers this one step.${own ? ` ${own}` : ''}`;

/** Why a card is up although the chat goes on by itself with routine steps; null when there is nothing to add. */
function whyAsks(a: {
  request: PermissionRequest;
  provider: ProviderId;
  must: MustAsk | null;
  /** Full auto, or its team lead's Full auto, stops at this step. */
  stops: boolean;
  once: boolean;
  published: boolean;
  viaLead: boolean;
}): string | null {
  const { tool, description } = a.request;
  const own = description && !HOOK_REASON.test(description) ? description : undefined;
  if (a.must) return personSays(a.provider, own);
  const and = (why: string) => (own ? `${why} ${own}` : why);
  if (tool === CREW_TOOLS.huddle) return and('Opening a huddle asks every time, in every mode: it starts other chats.');
  if (tool === CREW_TOOLS.askAssistant)
    return and('Handing setup to Ask Nightport asks every time, in every mode: it can change your tools.');
  // What can't be taken back has its label and its line on the card already (PermissionCard, the phone's page).
  if (!a.stops || a.once) return null;
  const mode = a.viaLead ? "This task goes by its team lead's Full auto, which" : 'Full auto';
  const what = a.published
    ? 'this publishes or sends something out of this computer'
    : "this tool's name or what it was given says it deletes, sends, publishes or pays";
  return and(`${mode} runs routine steps by itself, but ${what}, so your yes covers this one step.`);
}

/** Asks Claude for Ultracode in one message, as in Claude Code. */
const ULTRA_WORD = /\bultracode\b/i;

export interface ManagerDeps {
  store: Store;
  history: History;
  /** Messages queued while a turn runs (absent in tests that don't need them). */
  queue?: MessageQueue;
  /** A turn has started on message `itemId` with what these chats left here: each is owed its answer. */
  onChatsAsked?(chatId: number, itemId: number, askers: Asker[]): void;
  providers: Partial<Record<ProviderId, Provider>>;
  log: Logger;
  denyRules(): string[];
  emit(chatId: number, event: UiEvent): void;
  /** In a huddle now: its turns there end without a notification each (the huddle says when it's over). */
  inHuddle?(chatId: number): boolean;
  /** Where a chat sits when it's outside another's folder (crew-reach.ts); null when they're together. */
  outside?(fromChatId: number, toChatId: number): string | null;
  /** A Windows notification, when Nightport isn't in front; a click on it opens the chat it is about. */
  /** `about`: whether it waits for me, or only tells me that it is done. */
  notify(title: string, body: string, chatId?: number, about?: 'needsMe' | 'finished'): void;
  /** A message ([itemId]) as the model gets it: a go-ahead's ticket swapped for this chat's code (go-ahead.ts). */
  forModel?(chatId: number, text: string, itemId: number): string;
  /** A chat was cut back to before this message of it: what forModel put in front of what's gone is unsaid. */
  onCut?(chatId: number, messageId: number): void;
  /** A chat is about to go to another model. */
  onModelChanges?(chatId: number): void;
  /** I typed this text into the chat myself (go-ahead.ts), so words in it may count as asked by me. */
  typedByMe?(chatId: number, text: string): boolean;
  /** The assistant's scratch chat: it may use Nightport's own tools and nothing else. */
  isAssistant?(chatId: number): boolean;
  /** What a chat on a team is told when its session starts (teams.ts); '' for the rest. */
  teamNote?(chatId: number, chats: boolean): string;
  /** Lead of this precise assigned turn, never an ordinary builder conversation. */
  taskLead?(chatId: number, item: number): number | null;
  /** Its job in its project's game studio, if any. */
  studioNote?(chatId: number, chats: boolean): string;
  /** Whether it leads its project, or which chat does (project-lead.ts). */
  leadNote?(chatId: number, start: SessionStart): (chats: boolean) => string;
  /** A team's lead I allowed to open huddles for ideas on its own: that one tool needs no card there. */
  mayHuddle?(chatId: number): boolean;
  /** A guest of such a huddle: nobody said yes to it on a card, so it only reads (teams.ts). */
  onlyReads?(chatId: number): boolean;
  /** A turn's tokens as the provider reported them, for the budget ledger (electron/budgets). */
  turnUsage?(
    chatId: number,
    usage: {
      provider: ProviderId;
      model?: string;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens?: number;
      cacheWriteTokens?: number;
      costUsd: number;
    },
  ): void;
  /** Why this chat may not start a turn now (its project is paused or over its budget), or null. */
  budgetGuard?(chatId: number): string | null;
  /** Called when a chat's turn ends or is stopped (releases per-turn resource locks). */
  onTurnEnded?(chatId: number, stopped: boolean): void;
  /**
   * A turn is about to start, for the stored message `itemId`. The model gets the message once the promise is
   * over, however it ends; with none it gets it at once.
   */
  onTurnStarting?(chatId: number, itemId: number): Promise<void> | undefined;
  /** The model began a turn by itself (its background job ended), after the stored message `itemId`. */
  onOwnTurn?(chatId: number, itemId: number): void;
  /** A tool server from Settings by name, for what a yes to it covers (mcp-grants.ts). */
  toolServer?(
    name: string,
  ): { transport: string; url: string | null; command: string | null; args: readonly string[] } | null;
  /** Tests only: how long a chat sits idle before an Allow once on a tool server runs out. */
  mcpOnceIdleMs?: number;
  /** How long an idle chat keeps its program running (tests shorten it). */
  restAfterMs?: number;
  /** This chat's go-ahead code, for its instructions. */
  goAheadCode?(chatId: number): string;
  /** Tests only: how long an idle chat waits for Claude to wake after its last background task. */
  wakeGraceMs?: number;
  /** My about-me and rules, absolute: a change to one always asks (memory-guard.ts). */
  memoryFiles?(): string[];
  /** The vault's chats folder: a step touching a chat folder's records asks (chat-folder-guard.ts). */
  chatsDir?(): string;
  /**
   * MCP servers Auto may answer for: Nightport's own and the Settings servers I've trusted. Any
   * other server's tool (mcp__<server>__<tool>, from the app's Settings, from Claude's own config or a project's
   * .mcp.json) waits for me, Auto included. Left out (tests): no MCP rule.
   */
  trustedMcpServers?(): string[];
  /**
   * A step that acts on a page in my browser (mcp__browser__click and the like): whether its site
   * lets it go without a card, and what the card says. Null for every other tool.
   */
  browserAct?(
    tool: string,
    input: unknown,
  ): {
    allowed: boolean;
    description: string;
    site?: string;
    guarded?: boolean;
    upload?: boolean;
    risky?: boolean;
    discard?: () => void;
  } | null;
  /** Adds a non-guarded browser host to browserAllowedSites when the user clicks "Always allow <site>". */
  allowBrowserSite?(site: string): void;
  /**
   * An Android emulator or USB device step (mcp__android_device__*): null for every other tool;
   * else read (no card), a card (never remembered; on Auto only a phone on USB asks, once each) or a refusal.
   */
  androidAct?(
    chatId: number,
    tool: string,
    input: unknown,
  ): Promise<
    | { kind: 'read' }
    | { kind: 'card'; description: string; decide?(allow: boolean): void; phone?: string }
    | { kind: 'refuse'; reason: string }
  > | null;
  /** A chat's step wrote these files: the memory files among them that changed (vault paths). */
  memoryWritten?(files: string[]): string[];
  /** I stopped the chat, or it goes away: what Nightport itself makes for it (a picture) stops too. */
  stopped?(chatId: number): void;
  /** How long Stop waits before the chat counts as stopped anyway (tests shorten it). */
  stopGraceMs?: number;
  /** For turns that give no sign of life any more (silence.ts). Tests move the clock. */
  silence?: {
    online?(): boolean;
    programs?(): Promise<Row[] | null>;
    now?(): number;
    afterMs?: number;
    everyMs?: number;
  };
  /** Optional: a tool call worth recording outside the database (the tool log). */
  toolEvent?(entry: Record<string, unknown>): void;
  /** What every model is told at a chat's start: about me, my rules, approved notes, its tier's job. */
  preamble(projectId: number, provider: ProviderId): string;
  /** What a model is told of the tools its session got ('' when it has none). Optional in tests. */
  toolNote?(provider: ProviderId, has: SessionHas): string;
  /**
   * The built-in development knowledge for a chat (memory/service.ts). `unheard`: its conversation goes
   * on from before the hint existed. Optional in tests.
   */
  knowledge?(scope: { projectId: number; chatId: number }, unheard: boolean): SessionKnowledge;
  /** My other projects' folders, which this chat's model may read. */
  projectFolders?(chat: Chat): string[];
  /** Shared inside Assets (shared-media.ts). */
  sharedMedia?(): string;
  /** The answer tier's tools for a chat whose model is in Tier 1 (Ollama; Claude through the API). */
  tier2Tools?(chat: Chat): Tier2ToolDeps | undefined;
  /** The sign-in folder of a Claude chat's account, or null for the default sign-in. */
  /** The folder of a chat's account: Claude's CLAUDE_CONFIG_DIR or Codex's CODEX_HOME. */
  claudeConfigDir?(chat: Chat): string | null;
  /** An API chat's model, connection and key, from its profile. Throws a UserError when it has none. */
  apiTarget?(chat: Chat): ApiTarget;
  /** What my own version of its AI should always do, for a chat on one (not an API chat: its target has that). */
  versionWords?(chat: Chat): string | null;
  /** The folder an API chat may read now (its project access), or null. */
  workspaceRoot?(chat: Chat, cwd: string): string | null;
  /** Whether a chat's working folder is there (existsSync in the app; left out in tests). */
  folderExists?(dir: string): boolean;
  /** The vault's skills, for a new session. Optional in tests. */
  skills?(provider: ProviderId): SessionSkills | undefined;
  /** The changes a reviewer should see for this chat's folder. */
  reviewDiff(cwd: string, base: string | null): Promise<string>;
  /** Chat folders on disk (transcripts, attachments, artifacts). Optional in tests. */
  folders?: ChatFolders;
  /** The tier a model is in now, from the tier map. Optional in tests. */
  tierOf?(provider: ProviderId): number | undefined;
  /**
   * A Tier 2 reply ended in a PROPOSE_HANDOFF line: store it as a draft for me to review (10.4).
   * The proposer is the chat's own model. Throws a UserError when a guard refuses it.
   */
  proposeHandoff?(p: Proposal & { chat: Chat; sourceMessageId: number }): void;
}

/** How long the system has to say what runs, for a step that may hang: a PC where many chats build is slow to answer. */
const PROGRAMS_MS = 90_000;

/** What an AI says or does, as against news of its session: a turn with any of it did something. */
const WORKED: ReadonlySet<ChatEvent['kind']> = new Set([
  'text-delta',
  'message',
  'tool-start',
  'tool-end',
  'permission',
  'task',
  'plan',
]);

/** Before a message that goes to an AI again, which had begun on it. */
const SENT_AGAIN =
  '[From Nightport: you had begun on the message below and then gave no answer any more, so it is sent to you once more. ' +
  'Look first at what you did already, and do nothing twice.]';

/** How much context each provider gets for a second opinion, in characters (about 4 per token). */
/** At most this much of the chat goes into a recap: its end, when it's longer. */
export const RECAP_MAX = 60_000;

/** The chat so far as text, for a new session after I edited or retried a message. */
export function recapOf(
  history: { role: 'user' | 'assistant'; content: string }[],
  transcript?: string | null,
): string | undefined {
  if (!history.length) return undefined;
  const me = 'the user'; // shown: who said it, in the recap a model reads
  const line = (h: { role: 'user' | 'assistant'; content: string }) => {
    if (h.role === 'assistant') return `You: ${h.content}`;
    // Another model's words (historyFor), under its own name rather than mine.
    const other = /^\[([a-z-]+) said\]: /.exec(h.content);
    return other
      ? `${PROVIDER_NAMES[other[1] as ProviderId] ?? other[1]} (another model): ${h.content.slice(other[0].length)}`
      : `${me}: ${h.content}`;
  };
  let text = history.map(line).join('\n\n');
  if (text.length > RECAP_MAX)
    text = `[earlier messages left out${transcript ? `; the whole chat is in ${transcript} if you need them` : ''}]\n\n${text.slice(-RECAP_MAX)}`;
  return (
    'This chat so far. You are picking it up in a new session, because the user edited a message, asked for a new ' +
    `answer, or moved the chat to you from another model; carry on from here:\n\n${text}`
  );
}

/** The Codex and Gemini chats that were told of the built-in knowledge ("12:codex"), the newest kept. */
const KNOWLEDGE_TOLD = 'knowledgeTold';
const KNOWLEDGE_TOLD_KEPT = 5000;
/** How long an idle chat waits after its last background task for Claude to wake and read it. */
const WAKE_GRACE_MS = 15_000;
/** When a folder Windows wouldn't rename (something in it was open) is tried again, one after another. */
const RENAME_AGAIN_MS = [300, 1_000, 4_000, 15_000];
/** How long Stop waits for a session to say it stopped before the chat is freed anyway. */
const STOP_GRACE_MS = 10_000;
/** How long a phone's hold on a queued message lasts without it letting go. */
export const PHONE_HOLD_MS = 10 * 60_000;
/** How long an idle chat keeps its program running. */
const REST_AFTER_MS = 60 * 60_000;
/** How many turns' endings are remembered, for the chats and huddles that asked. */
const TURN_ENDS_KEPT = 500;
/** How many messages read early with a go-ahead are kept to be asked for again, oldest dropped first. */
const READ_KEPT = 100;

const ASK_BUDGET: Record<ProviderId, number> = {
  claude: 400_000,
  codex: 300_000,
  gemini: 600_000,
  ollama: 40_000,
  'claude-api': 400_000,
  api: 200_000,
};

export class ChatManager {
  // Keep callbacks out of the card sent to the window and phone.
  private readonly discardTarget = new WeakMap<PermissionRequest, () => void>();
  private readonly live = new Map<number, Live>();
  private readonly sessions = new Map<number, SessionInfo>();
  private readonly board: TaskBoard;
  private readonly idleListeners = new Set<(chatId: number) => void>();
  /** closeAll ran: Nightport is quitting. */
  private closed = false;
  /** Chats whose folder still waits for its new name, and when that is tried again. */
  private readonly renameTimers = new Map<number, ReturnType<typeof setTimeout>>();

  onChatIdle(fn: (chatId: number) => void): () => void {
    this.idleListeners.add(fn);
    return () => this.idleListeners.delete(fn);
  }

  /** Actual working directory for a chat (worktree if set, otherwise project path). */
  cwdFor(chatId: number): string {
    return this.cwd(this.deps.store.getChat(chatId));
  }

  /**
   * Starts a turn bound to a fresh turn identity using existing send policy.
   * Registers the completion waiter BEFORE invoking the provider so synchronous failures
   * or immediate exits resolve cleanly and never fall back to 'done'.
   * Refuses paused or busy chats (never interrupts an ordinary chat's active turn).
   */
  async startOwnedTurn(chatId: number, text: string, opts?: { onAccepted?: () => void }): Promise<OwnedTurnHandle> {
    const chat = this.deps.store.getChat(chatId);
    this.guardTurn(chat);
    if (this.isBusy(chatId)) {
      throw new UserError('That chat is still working. Wait for it to finish first.');
    }
    const overBudget = this.deps.budgetGuard?.(chatId) ?? null;
    if (overBudget) throw new UserError(overBudget, 'sb_budget');

    const live = this.ensure(chatId);
    const turnId = randomUUID();
    let resolveTurn!: (outcome: OwnedTurnOutcome) => void;
    const done = new Promise<OwnedTurnOutcome>((resolve) => {
      resolveTurn = resolve;
    });
    live.turnWaiters.set(turnId, resolveTurn);

    // Record user-typed attribution only after all eligibility checks pass and immediately before send.
    opts?.onAccepted?.();

    const messageId = randomUUID();
    const item = this.deps.history.addMessage({
      chatId,
      author: 'affluent',
      kind: 'text',
      text,
      providerMessageId: messageId,
    });
    this.deps.emit(chatId, { kind: 'item', item });
    try {
      this.startTurn(live, item.id, text, messageId, [], turnId);
    } catch (e) {
      if (live.turnWaiters.delete(turnId)) {
        resolveTurn({ kind: 'error', reason: e instanceof Error ? e.message : String(e) });
      }
      throw e;
    }
    return { turnId, done };
  }

  /** Interrupts ONLY if the chat's active turn still matches turnId; never interrupts another owner's turn. */
  async interruptOwnedTurn(chatId: number, turnId: string): Promise<void> {
    const live = this.live.get(chatId);
    if (!live?.busy || live.activeTurnId !== turnId) return;
    await this.interrupt(chatId);
  }

  constructor(private readonly deps: ManagerDeps) {
    this.board = new TaskBoard((chatId) => this.deps.emit(chatId, { kind: 'tasks' }), this.now);
    this.silence = new SilenceWatch(
      {
        beats: () => this.board.beats(),
        cards: (id) => Boolean(this.live.get(id)?.pending.size),
        online: () => this.deps.silence?.online?.() ?? true,
        programs: () => this.deps.silence?.programs?.() ?? listPrograms(PROGRAMS_MS),
        members: (id, rows) => chatFamily(id).members(rows),
        itself: (id) =>
          chatFamily(id)
            .alive()
            .flatMap((p) => (p.pid ? [p.pid] : [])),
        rest: (id) => this.board.restPulse(id),
        quiet: (id) => this.fellSilent(id),
        tell: (id) => this.deps.emit(id, { kind: 'tasks' }),
        neverBegan: (id) => {
          const live = this.live.get(id);
          if (!live?.given || live.starting || !live.busy || this.deps.store.getChat(id).pausedAt) return false;
          this.giveAgain(live, true);
          return true;
        },
      },
      this.now,
      this.deps.silence?.afterMs,
    );
  }

  private readonly now = (): number => this.deps.silence?.now?.() ?? Date.now();

  // ---------- A turn that gives no sign any more (silence.ts) ----------

  private readonly silence: SilenceWatch;
  private silenceTimer: ReturnType<typeof setInterval> | null = null;

  private watchSilence(): void {
    if (this.silenceTimer) return;
    this.silence.look();
    this.silenceTimer = setInterval(() => this.lookForSilence(), this.deps.silence?.everyMs ?? SILENCE_EVERY_MS);
    this.silenceTimer.unref?.();
  }

  /** Looks at every running turn once; stops looking when none runs. */
  lookForSilence(): void {
    if ([...this.live.values()].some((l) => l.busy)) {
      try {
        this.silence.look();
      } catch (e) {
        this.deps.log.warn('silence_look_failed', { error: e instanceof Error ? e.message : String(e) });
      }
      return;
    }
    if (this.silenceTimer) clearInterval(this.silenceTimer);
    this.silenceTimer = null;
    this.silence.pause();
  }

  private fellSilent(chatId: number): void {
    const live = this.live.get(chatId);
    if (!live) return;
    this.board.setQuiet(chatId);
    const quiet = this.board.quietOf(chatId);
    this.deps.log.warn('turn_silent', { chatId, provider: live.provider, worked: quiet?.worked });
    this.deps.notify(
      'Nightport',
      `${this.deps.store.getChat(chatId).title}: ${quietWords(quiet!.since, this.now())} from ${PROVIDER_NAMES[live.provider]}. Look at it, or stop it there.`,
      chatId,
      'needsMe',
    );
  }

  /** Since when a chat's turn gives no sign of life; null while it works, or when none runs. */
  silentSince(chatId: number): number | null {
    return this.board.quietOf(chatId)?.since ?? null;
  }

  /** "Nothing new for 25 min", for what other chats are told of one; '' while it works. */
  silentWords(chatId: number): string {
    const since = this.silentSince(chatId);
    return since === null ? '' : quietWords(since, this.now());
  }

  /**
   * Ends a turn that fell silent, without asking its AI, which doesn't answer: its program is ended and the chat is
   * free. What waited there goes out. False when it gives signs again, or when nothing runs: then nothing is done.
   */
  endSilent(chatId: number): boolean {
    const live = this.live.get(chatId);
    const since = this.silentSince(chatId);
    if (!live?.busy || since === null) return false;
    const why = `${quietWords(since, this.now())}, so it was stopped.`;
    this.deps.log.info('turn_silent_ended', { chatId, provider: live.provider });
    this.deps.stopped?.(chatId);
    this.keepDraft(live);
    this.note(chatId, why);
    live.activeTurnError = why;
    this.letGoOf(live);
    this.onEvent(live, { kind: 'done', reason: 'silent', isError: true });
    this.goOn(chatId);
    return true;
  }

  /** The same message once more for a turn that fell silent, in place of the one that hangs. */
  sendSilentAgain(chatId: number): boolean {
    const live = this.live.get(chatId);
    if (!live?.busy || !live.given || this.silentSince(chatId) === null) return false;
    this.giveAgain(live, false);
    return true;
  }

  /** It hangs: nothing it still says counts, and its session ends with the turn, whatever it has running. */
  private letGoOf(live: Live): void {
    live.starting = undefined;
    live.restartAfterTurn = true;
    live.forcedStop = true;
    this.board.sessionClosed(live.chatId);
  }

  /**
   * A new session of the same conversation gets the same message. For everybody else the turn goes on: its task stays
   * with the chat, and who waits for the answer still gets it. One that did something is told so, or it did it twice.
   */
  private giveAgain(live: Live, byItself: boolean): void {
    const { chatId, provider } = live;
    const { itemId, text, files } = live.given!;
    const since = this.board.heardAt(chatId) ?? this.now();
    const worked = this.board.quietOf(chatId)?.worked ?? false;
    const waiters = live.turnWaiters;
    const owned = live.activeTurnId;
    this.deps.log.info('turn_silent_again', { chatId, provider, byItself, worked });
    this.keepDraft(live);
    live.turnWaiters = new Map();
    live.starting = undefined;
    live.forcedStop = true;
    this.drop(live, true);
    this.board.sessionClosed(chatId);
    this.note(
      chatId,
      `${quietWords(since, this.now())} from ${PROVIDER_NAMES[provider]}${byItself ? ', and it had not begun' : ''}. It was stopped, and the message was sent again.`,
    );
    try {
      const next = this.ensure(chatId, itemId);
      next.turnWaiters = waiters;
      this.startTurn(next, itemId, text, randomUUID(), files, owned, { worked });
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      const item = this.deps.history.addMessage({ chatId, author: 'app', kind: 'error', text: why });
      this.deps.emit(chatId, { kind: 'item', item });
      for (const resolve of waiters.values()) resolve({ kind: 'error', reason: why });
      waiters.clear();
      this.turnOver(chatId, 'error', why);
      this.board.turnEnded(chatId, 'error', why);
      this.deps.store.setRunning(chatId, false);
      this.deps.emit(chatId, { kind: 'busy', busy: false });
      this.deps.onTurnEnded?.(chatId, false);
      for (const fn of this.idleListeners) fn(chatId);
    }
  }

  /** What had come of a reply that was cut off stays in the chat. */
  private keepDraft(live: Live): void {
    if (!live.draft) return;
    const item = this.deps.history.addMessage({
      chatId: live.chatId,
      author: authorOf(live.provider),
      kind: 'text',
      text: `${live.draft}\n\n*(stopped)*`,
    });
    this.flushDraft(live);
    this.deps.emit(live.chatId, { kind: 'item', item });
  }

  /** The next message that waits, once what just happened has fully wound down. */
  private goOn(chatId: number): void {
    clearTimeout(this.goingOn.get(chatId));
    this.goingOn.set(
      chatId,
      setTimeout(() => {
        this.goingOn.delete(chatId);
        if (!this.closed) this.sendNext(chatId);
      }, 0),
    );
  }

  /** Every running turn and Claude Code task, what finished today (11.3), and the messages that wait. */
  tasks(): TasksSnapshot {
    const waiting = (this.deps.queue?.all() ?? []).map((q) => ({
      ...q,
      // A line of each is shown: the whole of a long one stays with its chat.
      text: q.text.slice(0, 300),
      ...this.shownSender(q),
      ...(this.heldQueue.has(q.id) ? { held: true } : {}),
    }));
    return { ...this.board.snapshot(), waiting };
  }

  clearFinished(): void {
    this.board.clearFinished();
  }

  /** One chat's turn and tasks, and everything known about one of them. */
  work(chatId: number): ChatWork {
    return this.board.chat(chatId);
  }

  taskDetail(chatId: number, taskId: string): TaskDetail | null {
    return this.board.detail(chatId, taskId);
  }

  /** Stops one of a chat's Claude Code tasks (a shell command or a subagent). */
  async stopTask(chatId: number, taskId: string): Promise<void> {
    const live = this.live.get(chatId);
    if (!live?.session.alive || !this.board.hasTask(chatId, taskId))
      throw new UserError('That task has already finished.');
    if (!live.session.stopTask)
      throw new UserError(`${PROVIDER_NAMES[live.provider]} tasks can't be stopped from here.`);
    await live.session.stopTask(taskId);
  }

  provider(id: ProviderId): Provider {
    const p = this.deps.providers[id];
    if (!p) throw new UserError(`${PROVIDER_NAMES[id]} chats aren't available yet.`);
    return p;
  }

  private cwd(chat: Chat): string {
    return chat.worktreePath ?? this.deps.store.getProject(chat.projectId).path;
  }

  /** `reach` / `reachTool`: a message or tool step the page must hold, however far back it is (Search / Ctrl+F). */
  snapshot(chatId: number, tail?: number, reach?: number, reachTool?: number): ChatSnapshot {
    if (tail !== undefined && reach !== undefined) tail = Math.max(tail, this.deps.history.reachOf(chatId, reach) ?? 0);
    if (tail !== undefined && reachTool !== undefined)
      tail = Math.max(tail, this.deps.history.reachOfTool(chatId, reachTool) ?? 0);
    const chat = this.deps.store.getChat(chatId);
    const live = this.live.get(chatId);
    const hist =
      tail !== undefined
        ? this.deps.history.listTail(chatId, tail)
        : { items: this.deps.history.list(chatId), hasEarlier: false };
    return {
      chat,
      items: hist.items,
      ...(hist.hasEarlier ? { hasEarlier: true } : {}),
      interrupted: this.deps.store.isInterrupted(chatId),
      busy: live?.busy ?? false,
      draft: live?.draft ?? '',
      pending: live ? [...live.pending.values()] : [],
      session: this.sessions.get(chatId) ?? { credential: null, model: null, version: null },
      usage: this.deps.history.usage(chatId),
      queue: this.queued(chatId),
    };
  }

  // Editing and retrying. The chat is cut back to before my message; the model's memory goes back to
  // the same point when its next session starts (see ensure); then the message goes again.

  /** How a chat's next session starts after a cut: Claude's reply to resume at, if it can. */
  private readonly branches = new Map<number, { resumeAt: string | null }>();

  /**
   * Cuts the chat back to just before my message `messageId`: it and everything after it go. Returns
   * what that message said and the files it carried, for sending again.
   */
  cutBack(chatId: number, messageId: number): { text: string; attachmentIds: number[] } {
    if (this.isBusy(chatId)) throw new UserError('Stop the model first, then edit or retry.');
    const chat = this.deps.store.getChat(chatId);
    if (chat.pausedAt) throw new UserError('Resume the chat first.', 'sb_paused');
    const overBudget = this.deps.budgetGuard?.(chatId) ?? null;
    if (overBudget) throw new UserError(overBudget, 'sb_budget');
    // The messages only: a long chat's steps, with all they printed, are most of its history.
    const items = this.deps.history.messages(chatId);
    const at = items.findIndex((i) => i.id === messageId);
    const target = items[at];
    if (!target || target.author !== 'affluent' || target.held)
      throw new UserError('Only a message you sent can be edited or retried.');
    // Claude's last reply before it, if it came from Claude's current session.
    let resumeAt: string | null = null;
    if (chat.provider === 'claude') {
      const from = this.deps.store.sessionFromOrd(chatId) ?? Number.NEGATIVE_INFINITY;
      for (let k = at - 1; k >= 0; k--) {
        const i = items[k]!;
        if (i.author === 'claude' && i.kind === 'text' && i.providerMessageId) {
          if (i.ord >= from) resumeAt = i.providerMessageId;
          break;
        }
      }
    }
    const attachmentIds = (target.attachments ?? []).map((a) => a.id);
    // Everything that would refuse the message going again, before anything is taken out.
    this.checkReachable(chat);
    for (const a of target.attachments ?? []) {
      const file = this.deps.folders?.resolve(chatId, a.path);
      if (file && !existsSync(file))
        throw new UserError(
          `${a.name} isn't there anymore, so this message can't be sent again. Write a new one instead.`,
        );
    }
    const removed = this.deps.history.cutFrom(chatId, target.ord);
    this.deps.onCut?.(chatId, messageId);
    this.closeChat(chatId);
    this.branches.set(chatId, { resumeAt });
    // The message sent next starts the model's new session.
    this.deps.store.setSessionFromOrd(chatId, target.ord);
    this.deps.store.clearInterrupted(chatId);
    this.deps.emit(chatId, { kind: 'cut', ord: target.ord });
    if (this.deps.folders?.writeTranscriptAsync) void this.deps.folders.writeTranscriptAsync(chatId);
    else this.deps.folders?.writeTranscript(chatId);
    this.deps.log.info('chat_cut_back', { chatId, removed, fork: Boolean(resumeAt) });
    return { text: target.text, attachmentIds };
  }

  /** Edit and resend: my message, changed, in place of the original and everything after it. */
  editAndResend(chatId: number, messageId: number, text: string): HistoryItem {
    const t = text.trim();
    if (!t) throw new UserError('Write something to send.');
    const cut = this.cutBack(chatId, messageId);
    return this.send(chatId, t, cut.attachmentIds);
  }

  /** Retry: my last message again, in place of the answer it got. */
  retry(chatId: number): HistoryItem {
    const mine = this.deps.history
      .messages(chatId)
      .filter((i) => i.author === 'affluent' && !i.held)
      .at(-1);
    if (!mine) throw new UserError('There is nothing to retry yet.');
    const cut = this.cutBack(chatId, mine.id);
    return this.send(chatId, cut.text, cut.attachmentIds);
  }

  // The queue: what I send while a turn runs waits here, then goes as its own turn when the turn
  // ends normally. A turn I stopped, or one that failed, leaves the queue waiting for me.

  /** Queued messages open for editing: the queue doesn't send one until I'm done with it. */
  private heldQueue = new Set<number>();
  private readonly heldTimers = new Map<number, ReturnType<typeof setTimeout>>();
  /** Chats whose turn ended while the next message was held: it goes once I let go of it. */
  private sendWhenReleased = new Set<number>();
  /** Chats whose turn just ended, with the timer that sends what goes next. */
  private readonly goingOn = new Map<number, NodeJS.Timeout>();

  private queueChanged(chatId: number): void {
    this.deps.emit(chatId, { kind: 'queue', queue: this.queued(chatId) });
  }

  private get queue(): MessageQueue {
    if (!this.deps.queue) throw new UserError("Messages can't be queued here.");
    return this.deps.queue;
  }

  /** The queue as shown: each message with the files it will take along. */
  queued(chatId: number): QueuedMessage[] {
    const folders = this.deps.folders;
    return (this.deps.queue?.list(chatId) ?? []).map((q) => ({
      ...q,
      ...this.shownSender(q),
      ...(q.attachmentIds.length && folders
        ? { attachments: folders.attachments.unsentOf(chatId, q.attachmentIds) }
        : {}),
      ...(this.heldQueue.has(q.id) ? { held: true } : {}),
    }));
  }

  /** The chat a waiting message came from; null for mine, and for one that's gone. */
  private senderOf(q: QueuedMessage): Chat | null {
    if (q.fromChat === null) return null;
    try {
      return this.deps.store.getChat(q.fromChat);
    } catch {
      return null;
    }
  }

  private shownSender(q: QueuedMessage): Pick<QueuedMessage, 'from'> {
    const c = this.senderOf(q);
    return c ? { from: { title: c.title, provider: c.provider, claudeAccount: c.claudeAccount } } : {};
  }

  /** Waiting messages from other chats, with what's needed to say who sent each. */
  private asWaiting(items: QueuedMessage[]): Waiting[] {
    return items.map((item) => {
      const from = this.senderOf(item);
      return {
        item,
        from,
        goAhead: this.queue.goAhead(item.id),
        outside: from ? (this.deps.outside?.(from.id, item.chatId) ?? null) : null,
      };
    });
  }

  /** What the model gets for these: mine as I wrote it, other chats' with who sent each and when. */
  private queuedText(items: QueuedMessage[]): string {
    return items[0]!.fromChat === null ? items[0]!.text : waitingRelay(this.asWaiting(items));
  }

  /** Verifies a queued item exists and, when `expectedChatId` is given, belongs to that chat. */
  private getOwnedQueued(id: number, expectedChatId?: number): QueuedMessage {
    const item = this.queue.get(id);
    if (expectedChatId !== undefined && item.chatId !== expectedChatId)
      throw new UserError('That queued message was not found.');
    return item;
  }

  /** The chat a queued message waits in. */
  chatOfQueued(id: number): number {
    return this.getOwnedQueued(id).chatId;
  }

  /**
   * I opened a queued message to edit it (held), or closed it again: while it's held the queue waits
   * at it, and when I let go it goes on, if the turn before it ended meanwhile.
   */
  holdQueued(id: number, held: boolean, expectedChatId?: number): void {
    const item = this.getOwnedQueued(id, expectedChatId);
    clearTimeout(this.heldTimers.get(id));
    this.heldTimers.delete(id);
    if (held) this.heldQueue.add(id);
    else this.heldQueue.delete(id);
    // A phone (it names the chat) can drop off mid-edit: its hold ends by itself, so the queue moves on.
    if (held && expectedChatId !== undefined) {
      const t = setTimeout(() => {
        this.heldTimers.delete(id);
        if (this.closed || !this.heldQueue.has(id)) return;
        try {
          this.holdQueued(id, false);
        } catch {
          this.heldQueue.delete(id);
        }
      }, PHONE_HOLD_MS);
      t.unref?.();
      this.heldTimers.set(id, t);
    }
    this.queueChanged(item.chatId);
    if (!held) this.releaseQueue(item.chatId);
  }

  /**
   * The window's page is gone (it crashed), and with it the edit or the choice that held a message. The message
   * is free again, but nothing goes out by itself: I may not have wanted it sent as it was. A phone's hold ends
   * on its own.
   */
  dropHolds(): void {
    for (const id of [...this.heldQueue]) {
      if (this.heldTimers.has(id)) continue;
      this.heldQueue.delete(id);
      try {
        const chatId = this.chatOfQueued(id);
        // Its turn ended this very moment: what goes next was to skip this one, so it waits now too.
        if (this.goingOn.has(chatId)) {
          clearTimeout(this.goingOn.get(chatId));
          this.goingOn.delete(chatId);
          this.sendWhenReleased.add(chatId);
        }
        this.queueChanged(chatId);
      } catch {
        // Gone from the queue already.
      }
    }
  }

  private releaseQueue(chatId: number): void {
    // Another one still open for editing puts the chat back on the list (sendNext).
    if (this.sendWhenReleased.delete(chatId) && !this.isBusy(chatId)) this.sendNext(chatId);
  }

  /**
   * A queued message goes to another chat instead (this one is busy, say): its files are copied
   * over, and it's sent there, or queued there if that chat is busy too. Nothing is lost on a
   * failure: it stays in this queue.
   */
  moveQueued(id: number, toChatId: number, expectedChatId?: number): { queued: boolean } {
    const item = this.getOwnedQueued(id, expectedChatId);
    if (item.chatId === toChatId) throw new UserError('That message is already waiting in this chat.');
    this.deps.store.getChat(toChatId);
    const folders = this.deps.folders;
    const ids =
      item.attachmentIds.length && folders
        ? folders.forSending(item.chatId, item.attachmentIds).map((f) => folders.importFile(toChatId, f.absPath).id)
        : [];
    // Out of this queue only once the other chat has it: a failure leaves it here, in its place.
    const queued = this.isBusy(toChatId);
    if (queued)
      this.enqueue(
        toChatId,
        item.text,
        ids,
        item.fromChat === null
          ? undefined
          : {
              chatId: item.fromChat,
              priority: item.priority,
              topic: item.topic,
              goAhead: this.queue.goAhead(id),
              sentAt: item.createdAt,
              ...(item.answer ? { answer: true } : {}),
            },
      );
    else this.asked(this.send(toChatId, this.queuedText([item]), ids), toChatId, [item]);
    this.queue.take(id);
    this.heldQueue.delete(id);
    // The other chat has its own copy: a pasted original here belongs to no message, so nothing would ever sweep it.
    for (const a of folders?.attachments.unsentOf(item.chatId, item.attachmentIds) ?? [])
      if (a.path.startsWith('temp/')) folders!.removeAttachment(a.id);
    this.queueChanged(item.chatId);
    this.releaseQueue(item.chatId);
    return { queued };
  }

  enqueue(chatId: number, text: string, attachmentIds: number[] = [], from?: QueueFrom): QueuedMessage {
    const item = this.queue.add(chatId, text, attachmentIds, from);
    this.deps.log.info('message_queued', { chatId, id: item.id, ...(from ? { from: from.chatId } : {}) });
    this.queueChanged(chatId);
    // The turn may have ended while this was on its way.
    if (!this.isBusy(chatId)) this.sendNext(chatId);
    return item;
  }

  /**
   * A message another chat leaves here. One it already has waiting on the same topic is replaced,
   * keeping its place (not while I have that one open for editing). Says whether it replaced one, and
   * whether it still waits: in an idle chat it goes at once, unless it's only marked read later.
   */
  enqueueFrom(chatId: number, text: string, from: QueueFrom): { id: number; replaced: boolean; waiting: boolean } {
    if (from.topic) this.forgetRead(chatId, from.chatId, from.topic);
    const old = from.topic ? this.queue.onTopic(chatId, from.chatId, from.topic) : null;
    if (!old || this.heldQueue.has(old.id)) {
      const { id } = this.enqueue(chatId, text, [], from);
      return { id, replaced: false, waiting: this.stillQueued(chatId, id) };
    }
    this.rewriteQueued(old.id, text, from);
    if (!this.isBusy(chatId)) this.sendNext(chatId);
    return { id: old.id, replaced: true, waiting: this.stillQueued(chatId, old.id) };
  }

  private stillQueued = (chatId: number, id: number) => this.queue.list(chatId).some((q) => q.id === id);

  /** Drops what a chat has waiting here on a topic: a newer word on it is going straight to the model. */
  dropTopic(chatId: number, fromChat: number, topic: string): void {
    this.forgetRead(chatId, fromChat, topic);
    const old = this.deps.queue?.onTopic(chatId, fromChat, topic);
    if (old && !this.heldQueue.has(old.id)) this.removeQueued(old.id);
  }

  /** The sending chat's newer version of a message still waiting. */
  rewriteQueued(id: number, text: string, from: QueueFrom): QueuedMessage {
    const item = this.getOwnedQueued(id);
    if (item.fromChat !== from.chatId) throw new UserError("That message isn't one this chat sent.");
    if (this.heldQueue.has(id)) throw new UserError('That message is open for editing in Nightport right now.');
    const next = this.queue.rewrite(id, text, from);
    this.nudged.delete(id);
    this.queueChanged(item.chatId);
    return next;
  }

  /** What a chat sent that still waits, and its number in that chat's queue. */
  sentWaiting(fromChat: number): { item: QueuedMessage; place: number }[] {
    return (this.deps.queue?.sentBy(fromChat) ?? []).map((item) => ({
      item,
      place: this.queue.list(item.chatId).findIndex((q) => q.id === item.id) + 1,
    }));
  }

  /** What other chats left here, not counting one I have open for editing. */
  waitingHere(chatId: number): Waiting[] {
    const items = this.deps.queue?.list(chatId) ?? [];
    return this.asWaiting(items.filter((q) => q.fromChat !== null && !this.heldQueue.has(q.id)));
  }

  /** Messages with my go-ahead that a chat read early, kept in case it needs that go-ahead (bringBack). */
  private readonly readOnes = new Map<number, Waiting>();

  /**
   * The chat reads what waits for it before its turn ends (all that's unread, or one). They leave the
   * queue: read is read. A go-ahead only counts in a message, so one that brought it can be asked for again.
   */
  readWaiting(chatId: number, id?: number): { read: Waiting[]; left: number } {
    const here = this.waitingHere(chatId).filter((w) => (id === undefined ? !w.item.readAt : w.item.id === id));
    if (id !== undefined && !here.length) throw new UserError('No message with that id waits here from another chat.');
    const read = oneRead(here);
    for (const w of read) {
      this.queue.take(w.item.id);
      this.nudged.delete(w.item.id);
      if (!w.goAhead) continue;
      this.readOnes.set(w.item.id, { ...w, item: { ...w.item, readAt: new Date().toISOString() } });
      if (this.readOnes.size > READ_KEPT) this.readOnes.delete(this.readOnes.keys().next().value!);
    }
    if (read.length) {
      this.deps.log.info('queue_read_early', { chatId, count: read.length });
      this.queueChanged(chatId);
    }
    return { read, left: here.length - read.length };
  }

  /** The chat needs the go-ahead that came with one it read: it comes once more, as a message, with it. */
  bringBack(chatId: number, id: number): void {
    const w = this.readOnes.get(id);
    if (!w || w.item.chatId !== chatId || !w.goAhead)
      throw new UserError(
        `Message ${id} can't come again: it brought no go-ahead, came again already, or a newer one took its place.`,
      );
    this.queue.putBack(w.item, w.goAhead);
    this.readOnes.delete(id);
    this.queueChanged(chatId);
    if (!this.isBusy(chatId)) this.sendNext(chatId);
  }

  /** A newer word on a topic: an older one already read can't come again after it. */
  private forgetRead(chatId: number, fromChat: number, topic: string): void {
    for (const [id, { item }] of this.readOnes)
      if (item.chatId === chatId && item.fromChat === fromChat && item.topic?.toLowerCase() === topic.toLowerCase())
        this.readOnes.delete(id);
  }

  /** Which chat changed which file lately, so two don't undo each other's work (same-files.ts). */
  private readonly sameFiles = new SameFiles();
  /** Said once to a chat that changed a file another one is at. */
  sameFileNote(chatId: number): string | null {
    return this.sameFiles.note(chatId, this.cwd(this.deps.store.getChat(chatId)));
  }
  /** The files a chat changed in the last half hour, newest first. */
  changingNow(chatId: number): string[] {
    return this.sameFiles.recent(chatId, this.cwd(this.deps.store.getChat(chatId)));
  }

  /** Messages a working chat has been told about already (nudge says each once). */
  private readonly nudged = new Set<number>();

  /** Waiting messages marked read now or later that this chat hasn't been told about yet. */
  newlyMarked(chatId: number): QueuedMessage[] {
    const items = (this.deps.queue?.list(chatId) ?? []).filter(
      (q) =>
        q.fromChat !== null &&
        q.priority !== 'normal' &&
        !q.readAt &&
        !this.nudged.has(q.id) &&
        !this.heldQueue.has(q.id),
    );
    for (const q of items) this.nudged.add(q.id);
    return items;
  }

  editQueued(id: number, text: string, expectedChatId?: number): QueuedMessage {
    this.getOwnedQueued(id, expectedChatId);
    const item = this.queue.edit(id, text);
    this.queueChanged(item.chatId);
    return item;
  }

  removeQueued(id: number, expectedChatId?: number): void {
    this.getOwnedQueued(id, expectedChatId);
    const item = this.queue.take(id);
    this.heldQueue.delete(id);
    this.nudged.delete(id);
    this.queueChanged(item.chatId);
    this.releaseQueue(item.chatId);
  }

  reorderQueued(chatId: number, ids: readonly number[]): QueuedMessage[] {
    this.deps.store.getChat(chatId);
    this.queue.reorder(chatId, ids);
    const updated = this.queued(chatId);
    this.deps.emit(chatId, { kind: 'queue', queue: updated });
    return updated;
  }

  /**
   * What goes next: one of mine, or everything other chats left, read together. Ones I have open for
   * editing stay behind. Messages marked read later never start a turn by themselves, unless I asked.
   */
  private nextUp(chatId: number, asked: boolean): QueuedMessage[] {
    const items = this.queue.list(chatId);
    if (items[0] && items[0].fromChat === null) return this.heldQueue.has(items[0].id) ? [] : [items[0]];
    const ready = items.filter((q) => !this.heldQueue.has(q.id));
    if (!asked && ready.every((q) => q.priority === 'later')) return [];
    return oneRead(this.asWaiting(ready)).map((w) => w.item);
  }

  /**
   * Sends what goes next, if the chat is free (after I stopped a turn, say). A message that can't go
   * keeps its place, and the chat says why: `asked` (I pressed Send next) throws it instead.
   */
  sendNext(chatId: number, asked = false): void {
    if (!this.deps.queue || this.isBusy(chatId) || this.deps.store.getChat(chatId).pausedAt) return;
    const next = this.nextUp(chatId, asked);
    if (!next.length) {
      // One is open for editing: it waits, and goes when I save or close it.
      if (this.deps.queue.list(chatId).some((q) => this.heldQueue.has(q.id))) this.sendWhenReleased.add(chatId);
      return;
    }
    try {
      const sent = this.send(
        chatId,
        this.queuedText(next),
        next.flatMap((q) => q.attachmentIds),
      );
      this.asked(sent, chatId, next);
      for (const q of next) {
        this.deps.queue.take(q.id);
        this.nudged.delete(q.id);
        this.noteSent(q.id, sent.id);
      }
      this.queueChanged(chatId);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      this.deps.log.warn('queued_send_failed', { chatId, error: why });
      if (asked) throw e;
      this.deps.emit(chatId, { kind: 'notice', text: `Your queued message is still waiting: ${why}` });
    }
  }

  /** The chats whose messages just went to the model hear what it answers: not for news, nor for an answer. */
  private asked(sent: HistoryItem, chatId: number, items: readonly QueuedMessage[]): void {
    const askers = new Map<number, string>();
    for (const q of items)
      if (q.fromChat !== null && q.priority !== 'later' && !q.answer && !askers.has(q.fromChat))
        askers.set(q.fromChat, aboutLine(q.text));
    if (askers.size)
      this.deps.onChatsAsked?.(
        chatId,
        sent.id,
        [...askers].map(([chat, about]) => ({ chat, about })),
      );
  }

  /**
   * Send now: stops the turn that's running and sends this text at once, ahead of anything queued.
   * Returns once it's sent.
   */
  async sendNow(chatId: number, text: string, attachmentIds: number[] = []): Promise<HistoryItem> {
    await this.stopAndWait(chatId);
    return this.send(chatId, text, attachmentIds);
  }

  /** Stops the running turn, if there is one, and waits until the chat is free (15 seconds at most). */
  async stopAndWait(chatId: number): Promise<void> {
    if (!this.isBusy(chatId)) return;
    await this.interrupt(chatId);
    const until = Date.now() + 15_000;
    while (this.isBusy(chatId) && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    if (this.isBusy(chatId)) throw new UserError("The model didn't stop in time, so nothing was sent.");
  }

  /** Send now, for a message already in the queue. */
  async sendQueuedNow(id: number, expectedChatId?: number): Promise<HistoryItem> {
    const { chatId } = this.getOwnedQueued(id, expectedChatId);
    await this.stopAndWait(chatId);
    // Read again: it may have been edited, or gone, while the turn stopped. It leaves the queue only
    // once it's sent, so a failure keeps it in its place.
    const item = this.getOwnedQueued(id, expectedChatId);
    const sent = this.send(chatId, this.queuedText([item]), item.attachmentIds);
    this.asked(sent, chatId, [item]);
    this.queue.take(id);
    this.nudged.delete(id);
    this.heldQueue.delete(id);
    this.noteSent(id, sent.id);
    this.queueChanged(chatId);
    return sent;
  }

  /** What the last waiting messages became when they were sent: queue id to message id. */
  private readonly sentAs = new Map<number, number>();
  private noteSent(queuedId: number, messageId: number): void {
    this.sentAs.set(queuedId, messageId);
    if (this.sentAs.size > 500) this.sentAs.delete(this.sentAs.keys().next().value!);
  }

  /** The message a queued one became, or null: it still waits, or it was removed or moved. */
  sentFromQueue(queuedId: number): number | null {
    return this.sentAs.get(queuedId) ?? null;
  }

  /** Every chat working right now, with how many of its cards wait for me: the sidebar's dots. */
  activity(): { chatId: number; busy: boolean; waiting: number }[] {
    return [...this.live.values()]
      .filter((l) => l.busy || l.pending.size > 0)
      .map((l) => ({ chatId: l.chatId, busy: l.busy, waiting: l.pending.size }));
  }

  isBusy(chatId: number): boolean {
    return this.live.get(chatId)?.busy ?? false;
  }

  /** A turn, or background work (subagents, commands) that can wake the chat again when it ends. */
  isWorking(chatId: number): boolean {
    return this.isBusy(chatId) || this.board.hasRunning(chatId);
  }

  /** Still working on its answer: a turn, or subagents that wake it. A dev server left running isn't. */
  isAnswering(chatId: number): boolean {
    return this.isBusy(chatId) || this.board.hasRunning(chatId, false);
  }

  /** Subagents of its own still work for it: they wake it when they are done. */
  hasHelpers(chatId: number): boolean {
    return this.board.hasRunning(chatId, false);
  }

  /** My last message in a chat as it was sent, for what it is working on. */
  lastSent(chatId: number): HistoryItem[] {
    return this.deps.history.latest(chatId, 1, true);
  }

  /** My newest messages in a chat, oldest first, and its newest messages of any author. */
  recentSent = (chatId: number, limit: number): HistoryItem[] => this.deps.history.latest(chatId, limit, true);
  recent = (chatId: number, limit: number) => this.deps.history.latest(chatId, limit);

  /** What the chat said to message `itemId`: everything up to my next message there. */
  answersTo = (chatId: number, itemId: number) => this.deps.history.answersTo(chatId, itemId);

  /** A background command this chat started since then that still runs. */
  commandSince(chatId: number, since: number): boolean {
    return this.board.commandSince(chatId, since);
  }

  /** The message each chat's latest turn is for, and how the turn for each of those ended. */
  private readonly turnItems = new Map<number, number>();
  private readonly turnEnds = new Map<number, { end: TurnEnd; error: string | null }>();

  turnItem(chatId: number): number | null {
    return this.turnItems.get(chatId) ?? null;
  }

  /** How the turn on this message ended; null while it runs, and for one from before Nightport started. */
  turnEnd(itemId: number): { end: TurnEnd; error: string | null } | null {
    return this.turnEnds.get(itemId) ?? null;
  }

  private turnOver(chatId: number, end: TurnEnd, error: string | null): void {
    const item = this.turnItems.get(chatId);
    if (item === undefined) return;
    this.turnEnds.delete(item);
    this.turnEnds.set(item, { end, error });
    if (this.turnEnds.size > TURN_ENDS_KEPT) this.turnEnds.delete(this.turnEnds.keys().next().value!);
  }

  /** Every chat with a turn or background work going: closing or updating now would cut them off. */
  workingChats(): number[] {
    return [...this.live.keys()].filter((id) => this.isWorking(id));
  }

  private checkFolder(chat: Chat): void {
    const where = this.cwd(chat);
    if (this.deps.folderExists?.(where) === false)
      throw new UserError(
        `This chat works in ${where}, which isn't there anymore. Put the folder back, or start a new chat in a folder that exists.`,
      );
  }

  /** Throws what starting its session would: its folder is gone, or its profile or key is. */
  private checkReachable(chat: Chat): void {
    this.checkFolder(chat);
    if (chat.provider === 'api') this.deps.apiTarget?.(chat);
  }

  /**
   * The chat's live session, started if needed. `sending` is a stored message of mine that this
   * turn sends: it stays out of the history a stateless provider is started with, or it would get
   * it twice.
   */
  private ensure(chatId: number, sending?: number): Live {
    const existing = this.live.get(chatId);
    if (existing?.session.alive) return existing;
    if (existing) {
      this.live.delete(chatId);
      this.board.sessionClosed(chatId);
    }

    const chat = this.deps.store.getChat(chatId);
    // A folder deleted since (an uninstall and a clean-up, a moved project): Windows says the model's
    // own program wasn't found (spawn claude.exe ENOENT), which sends people looking in the wrong place.
    this.checkFolder(chat);
    const provider = this.provider(chat.provider);
    let resume = this.deps.history.getProviderSession(chatId, chat.provider);
    const history = provider.statelessHistory ? this.historyFor(chatId, chat.provider, sending) : undefined;
    // After I edited or retried a message: Claude resumes at its last reply before it (a fork) when
    // that reply came from its current session; otherwise a new session gets the chat so far as a
    // recap. Models with no history of their own (Ollama) read the chat as it now is anyway.
    const branch = this.branches.get(chatId);
    this.branches.delete(chatId);
    let resumeAt: string | null = null;
    let recap: string | undefined;
    if (branch && !provider.statelessHistory) {
      if (chat.provider === 'claude' && branch.resumeAt && resume) resumeAt = branch.resumeAt;
      else resume = null;
    }
    // A new session in a chat with messages already (moved from another model, cut back, or its old
    // session is gone): it gets the chat so far, also when Nightport was closed in between.
    if (!resume && !provider.statelessHistory)
      recap = recapOf(this.historyFor(chatId, chat.provider, sending), this.transcriptOf(chatId));
    // An API chat's profile, connection and key, resolved before anything is set up: a chat with
    // no profile or no key stops here with a plain error, and nothing half-made is left behind.
    const api = chat.provider === 'api' ? this.deps.apiTarget?.(chat) : undefined;
    const chatFolder = this.deps.folders?.ensure(chatId);
    const preamble = this.deps.preamble(chat.projectId, chat.provider);
    const live: Live = {
      chatId,
      provider: chat.provider,
      busy: false,
      draft: '',
      usedAt: Date.now(),
      idleSince: Date.now(),
      pending: new Map(),
      routine: new Map(),
      studioDecide: new Map(),
      browserAsks: new Set(),
      mcpOnce: new Set(),
      mcpAsks: new Map(),
      androidPhones: new Set(),
      androidAsks: new Map(),
      turnWaiters: new Map(),
      session: undefined as unknown as ProviderSession,
    };
    const had = this.grants.get(chatId);
    this.grants.delete(chatId);
    if (had) {
      live.browserOpen = had.browserOpen;
      live.androidPhones = had.androidPhones;
      live.idleSince = had.at;
      // An Allow once still runs out when the chat sat idle meanwhile.
      if (Date.now() - had.at < (this.deps.mcpOnceIdleMs ?? MCP_ONCE_IDLE_MS)) live.mcpOnce = had.mcpOnce;
      if (live.mcpOnce.size) this.expireMcpOnce(live);
    }
    const tier2 = this.deps.tier2Tools?.(chat);
    const knowledge = this.knowledgeFor(chat, Boolean(resume));
    // Codex and Gemini get these only when a conversation begins.
    const leads = this.deps.leadNote?.(
      chatId,
      !resume ? 'new' : chat.provider === 'codex' || chat.provider === 'gemini' ? 'unheard' : 'on',
    );
    const roleNote = { reaching: this.roleNote(chat, true, leads), alone: this.roleNote(chat, false, leads) };
    this.live.set(chatId, live);
    if (!this.restTimer) {
      this.restTimer = setInterval(() => this.restIdle(), Math.min(5 * 60_000, this.deps.restAfterMs ?? REST_AFTER_MS));
      this.restTimer.unref?.();
    }
    try {
      live.session = provider.start({
        cwd: this.cwd(chat),
        model: chat.model,
        effort: chat.effort,
        ultra: chat.ultra,
        permissionMode: chat.permissionMode,
        resume,
        newSessionId: resume ? undefined : randomUUID(),
        resumeAt,
        recap,
        api,
        workspace:
          chat.provider === 'api'
            ? () => {
                try {
                  const now = this.deps.store.getChat(chatId);
                  return this.deps.workspaceRoot?.(now, this.cwd(now)) ?? null;
                } catch {
                  return null;
                }
              }
            : undefined,
        // The chat's account: Claude's CLAUDE_CONFIG_DIR, or Codex's CODEX_HOME (null: the CLI's own sign-in).
        configDir:
          chat.provider === 'claude' || chat.provider === 'codex' ? (this.deps.claudeConfigDir?.(chat) ?? null) : null,
        denyRules: this.deps.denyRules(),
        // Who may change files is settled per AI (`editors` in the settings).
        readOnly: !canEdit(this.deps.store, chat.provider) || (this.deps.onlyReads?.(chatId) ?? false),
        lookOnly: this.deps.onlyReads?.(chatId) ?? false,
        tier2: tier2 && knowledge ? { ...tier2, knowledge: (args) => knowledge.call(args) } : tier2,
        knowledge,
        history,
        chatFolder,
        // Read after ensure(): a new chat's folder is made inside its sidebar folder's directory.
        listFolder: this.deps.folders?.listFolderOf(this.deps.store.getChat(chatId)) ?? undefined,
        goAheadCode: this.deps.goAheadCode?.(chatId),
        teamRoleNote: (has) => (has.tools && has.chats ? roleNote.reaching : roleNote.alone),
        sharedMedia: this.deps.sharedMedia?.(),
        projectFolders: this.deps.projectFolders?.(chat),
        scope: { projectId: chat.projectId, chatId },
        preamble,
        toolNote: (has) => this.deps.toolNote?.(chat.provider, has) ?? '',
        skills: this.deps.skills?.(chat.provider),
        memoryFiles: this.deps.memoryFiles?.() ?? [],
        trustedServers: this.deps.trustedMcpServers,
        chatsDir: this.deps.chatsDir?.(),
        onSign: () => {
          if (this.live.get(chatId) === live) this.board.sign(chatId);
        },
        onEvent: (e) => {
          // A session whose Stop was forced or whose chat was switched or ended, and that has since been replaced, is no longer heard.
          if (live.forcedStop && this.live.get(chatId) !== live) return;
          try {
            this.onEvent(live, e);
          } catch (err) {
            this.deps.log.error('chat_event_failed', { chatId, kind: e.kind, error: String(err) });
          }
        },
      });
    } catch (e) {
      // A provider that can't start leaves nothing behind: the next send tries again from scratch.
      this.live.delete(chatId);
      throw e;
    }
    this.deps.log.info('chat_session_started', {
      chatId,
      provider: chat.provider,
      resumed: Boolean(resume),
      preambleChars: preamble.length,
    });
    return live;
  }

  /**
   * Its role, its team, its job in the studio and who leads. [chats]: whether its session can reach the other chats;
   * an assignment outlives them (no Node, no pipe, another model), and is then told without their tools.
   */
  private roleNote(chat: Chat, chats: boolean, leads?: (chats: boolean) => string): string {
    const team = this.deps.teamNote?.(chat.id, chats) ?? '';
    const always = chat.provider === 'api' ? null : (this.deps.versionWords?.(chat) ?? null);
    const said = [
      // On a team a role of its own counts; a bare name ("Builder 2", or the job its lead gave it) is in the team's note.
      !team || chat.teamRolePrompt?.trim() ? formatTeamRole(chat.teamRoleName, chat.teamRolePrompt) : '',
      team,
      this.deps.studioNote?.(chat.id, chats) ?? '',
      leads?.(chats) ?? '',
    ].filter(Boolean);
    return [...(always ? [alwaysNote(always)] : []), ...said, ...(said.length && !chats ? [NO_CHATS] : [])].join(
      '\n\n',
    );
  }

  /**
   * The knowledge for a session. Codex and Gemini hear the hint only as a conversation begins, so one
   * from before it is told once, with my next message; which ones were told is kept.
   */
  private knowledgeFor(chat: Chat, resumed: boolean): SessionKnowledge | undefined {
    if (!this.deps.knowledge) return undefined;
    try {
      const told = this.deps.store.getSetting<string[]>(KNOWLEDGE_TOLD, []);
      const key = `${chat.id}:${chat.provider}`;
      const once = chat.provider === 'codex' || chat.provider === 'gemini';
      const knowledge = this.deps.knowledge(
        { projectId: chat.projectId, chatId: chat.id },
        once && resumed && !told.includes(key),
      );
      if (once && knowledge.hint && !told.includes(key))
        this.deps.store.setSetting(KNOWLEDGE_TOLD, [...told, key].slice(-KNOWLEDGE_TOLD_KEPT));
      return knowledge;
    } catch (e) {
      // A chat never fails to start over this.
      this.deps.log.warn('knowledge_failed', { chatId: chat.id, error: String(e) });
      return undefined;
    }
  }

  /**
   * The turn guard (Phase 10.1): no model turn starts in a paused chat. Every path that would start
   * one (send, a second opinion, sending held messages, a handoff) goes through here.
   */
  private guardTurn(chat: Chat): void {
    if (chat.pausedAt)
      throw new UserError(
        `This chat is paused, so ${PROVIDER_NAMES[chat.provider]} won't answer. Resume it first.`,
        'sb_paused',
      );
  }

  /** Stores my message and starts the model's turn (or holds it in a paused chat). Returns the message. */
  send(chatId: number, text: string, attachmentIds: number[] = []): HistoryItem {
    if (this.isBusy(chatId))
      throw new UserError('Claude is still working on the last message. Wait, or press Esc to stop it.');
    // A project that is paused, or over a budget whose rule is to pause, starts no turn: nothing is stored.
    const overBudget = this.deps.budgetGuard?.(chatId) ?? null;
    if (overBudget) throw new UserError(overBudget, 'sb_budget');
    const folders = this.deps.folders;
    if (attachmentIds.length && !folders) throw new UserError("Files can't be attached here.");
    const files = attachmentIds.length && folders ? folders.forSending(chatId, attachmentIds) : [];
    if (this.deps.store.getChat(chatId).pausedAt) {
      // Paused: my message is kept, and waits for me to resume and send it. The model gets nothing.
      let held = this.deps.history.addMessage({
        chatId,
        author: 'affluent',
        kind: 'text',
        text,
        providerMessageId: randomUUID(),
        held: true,
      });
      if (files.length && folders) {
        folders.attachments.link(
          files.map((f) => f.id),
          held.id,
        );
        held = this.deps.history.getMessage(chatId, held.id) ?? held;
      }
      this.deps.emit(chatId, { kind: 'item', item: held });
      this.deps.log.info('message_held', { chatId });
      return held;
    }
    const live = this.ensure(chatId);
    const messageId = randomUUID();
    let item = this.deps.history.addMessage({
      chatId,
      author: 'affluent',
      kind: 'text',
      text,
      providerMessageId: messageId,
    });
    if (files.length && folders) {
      folders.attachments.link(
        files.map((f) => f.id),
        item.id,
      );
      item = this.deps.history.getMessage(chatId, item.id) ?? item;
    }
    this.deps.emit(chatId, { kind: 'item', item });
    this.startTurn(
      live,
      item.id,
      text,
      messageId,
      files.map((f) => ({ name: f.name, path: f.absPath, mime: f.mime, size: f.size })),
    );
    return item;
  }

  /** The turn for a stored message: busy until it's done, and free again if the session refuses it. */
  private startTurn(
    live: Live,
    itemId: number,
    text: string,
    messageId: string,
    files: SendAttachment[],
    ownedTurnId?: string,
    /** The same message once more, after a turn on it that hung. Never by itself a second time. */
    again?: { worked: boolean },
  ): void {
    live.lastReply = undefined;
    live.given = { itemId, text, files };
    this.turnItems.set(live.chatId, itemId);
    if (live.mcpOnceTimer) clearTimeout(live.mcpOnceTimer);
    this.setBusy(live, true, ownedTurnId, Boolean(again));
    this.deps.store.setRunning(live.chatId, true);
    const words = () => this.deps.forModel?.(live.chatId, text, itemId) ?? text;
    const give = () =>
      live.session.send(
        // A command of the AI's own (/compact) works only as the first thing in a message.
        again?.worked && !text.startsWith('/') ? `${SENT_AGAIN}\n\n${words()}` : words(),
        messageId,
        files,
        // Only in my own words, before anything is added to them: never another chat's, a reminder's or a huddle's.
        ULTRA_WORD.test(text) && (this.deps.typedByMe?.(live.chatId, text) ?? false),
      );
    let first: Promise<void> | undefined;
    try {
      // Sent again, the turn goes on for everybody else: what comes before it was done the first time.
      first = again ? undefined : this.deps.onTurnStarting?.(live.chatId, itemId);
      if (!first) give();
    } catch (e) {
      live.activeTurnError = e instanceof Error ? e.message : String(e);
      this.setBusy(live, false);
      this.deps.store.setRunning(live.chatId, false);
      throw e;
    }
    if (first) {
      const token = {};
      live.starting = token;
      const go = () => {
        // Stopped or closed meanwhile: the model never gets it.
        if (live.starting !== token) return;
        live.starting = undefined;
        if (this.closed || this.live.get(live.chatId) !== live) return;
        try {
          give();
        } catch (e) {
          this.onEvent(live, { kind: 'error', message: e instanceof Error ? e.message : String(e) });
          this.onEvent(live, { kind: 'done', reason: 'error', isError: true });
        }
      };
      void first.then(go, go);
    }
  }

  /**
   * A message of mine stored without a turn yet (Nightport's own, such as a huddle's review request):
   * sendStored gives it its turn, as often as it takes, without storing it again.
   */
  record(chatId: number, text: string): HistoryItem {
    const item = this.deps.history.addMessage({
      chatId,
      author: 'affluent',
      kind: 'text',
      text,
      providerMessageId: randomUUID(),
    });
    this.deps.emit(chatId, { kind: 'item', item });
    return item;
  }

  /** The turn for a message recorded earlier (record), when the chat is free and not paused. */
  sendStored(chatId: number, itemId: number): void {
    if (this.isBusy(chatId)) throw new UserError('Wait for the current turn to finish.');
    if (this.deps.store.getChat(chatId).pausedAt) throw new UserError('This chat is paused.');
    const item = this.deps.history.getMessage(chatId, itemId);
    if (!item || item.type !== 'message' || item.author !== 'affluent') throw new UserError('That message is gone.');
    this.startTurn(this.ensure(chatId, itemId), itemId, item.text, item.providerMessageId ?? randomUUID(), []);
  }

  /** Models with a turn running in some chat. */
  busyProviders(): Set<ProviderId> {
    return new Set([...this.live.values()].filter((l) => l.busy).map((l) => l.provider));
  }

  /** Permission requests waiting for me, per chat. */
  waitingPermissions(): { chatId: number; count: number }[] {
    return [...this.live.values()]
      .filter((l) => l.pending.size > 0)
      .map((l) => ({ chatId: l.chatId, count: l.pending.size }));
  }

  /** Every chat's waiting permission cards themselves, for Needs you (read only: answering stays per card). */
  pendingCards(): { chatId: number; pending: PermissionRequest[]; askedAt: Record<string, number> }[] {
    return [...this.live.values()]
      .filter((l) => l.pending.size > 0)
      .map((l) => {
        const pending = [...l.pending.values()];
        const askedAt = Object.fromEntries(pending.map((p) => [p.requestId, this.askedAt.get(p) ?? Date.now()]));
        return { chatId: l.chatId, pending, askedAt };
      });
  }

  /** One request that still waits, or null once it was answered or its session ended. */
  pendingCard(chatId: number, requestId: string): PermissionRequest | null {
    return this.live.get(chatId)?.pending.get(requestId) ?? null;
  }

  /** When each waiting card was asked. */
  private readonly askedAt = new WeakMap<PermissionRequest, number>();

  /** From here on this request waits for me. */
  private hold(live: Live, request: PermissionRequest): void {
    this.askedAt.set(request, Date.now());
    live.pending.set(request.requestId, request);
  }

  /** Re-sends a message's current state to the page (after the router adds its chip). */
  refreshItem(chatId: number, messageId: number): void {
    const item = this.deps.history.getMessage(chatId, messageId);
    if (item) this.deps.emit(chatId, { kind: 'item', item });
  }

  /**
   * Pauses a chat, stopping a turn that is running so replies stop within one turn, or resumes it.
   * Resuming doesn't send what was held; sendHeld does, when I say so.
   */
  async setPaused(chatId: number, paused: boolean): Promise<Chat> {
    const chat = this.deps.store.setPaused(chatId, paused);
    if (paused && this.isBusy(chatId)) await this.interrupt(chatId);
    this.deps.log.info(paused ? 'chat_paused' : 'chat_resumed', { chatId });
    // The open chat shows it at once, whether it was /pause, /resume or the banner.
    this.deps.emit(chatId, { kind: 'chat', chat });
    return chat;
  }

  /** Sends what I wrote while the chat was paused, as one turn, in the order I wrote it. */
  sendHeld(chatId: number): void {
    const chat = this.deps.store.getChat(chatId);
    this.guardTurn(chat);
    if (this.isBusy(chatId)) throw new UserError('Wait for the current turn to finish.');
    const held = this.deps.history.held(chatId);
    if (!held.length) throw new UserError('Nothing is waiting to be sent.');
    const folders = this.deps.folders;
    const files = held.flatMap((m) =>
      (m.attachments ?? []).map((a) => ({
        name: a.name,
        path: folders ? folders.resolve(chatId, a.path) : a.path,
        mime: a.mime,
        size: a.size,
      })),
    );
    folders?.sentNow(
      chatId,
      held.flatMap((m) => m.attachments ?? []),
    );
    const live = this.ensure(chatId);
    const text = held.map((m) => m.text).join('\n\n');
    // Still held if the session refuses it (a pasted picture since swept away, say).
    this.startTurn(live, held.at(-1)!.id, text, held.at(-1)!.providerMessageId ?? randomUUID(), files);
    this.deps.history.release(
      chatId,
      held.map((m) => m.id),
    );
    for (const m of held) {
      const item = this.deps.history.getMessage(chatId, m.id);
      if (item) this.deps.emit(chatId, { kind: 'item', item });
    }
  }

  /** Refuses now, before anything is stored, if a model turn can't start in this chat. */
  checkCanStart(chatId: number): void {
    this.guardTurn(this.deps.store.getChat(chatId));
    if (this.isBusy(chatId)) throw new UserError('That chat is still working. Wait for it to finish first.');
  }

  /**
   * Starts the model's turn on a message of mine that is already stored (a handoff I sent, stored
   * together with the handoff in one transaction).
   */
  deliverStored(chatId: number, messageId: number): void {
    this.checkCanStart(chatId);
    const item = this.deps.history.getMessage(chatId, messageId);
    if (!item || item.type !== 'message' || item.author !== 'affluent')
      throw new UserError('That message is not one of yours.');
    const live = this.ensure(chatId, messageId);
    this.deps.emit(chatId, { kind: 'item', item });
    this.startTurn(live, messageId, item.text, item.providerMessageId ?? randomUUID(), []);
  }

  /**
   * After a rename: the folder follows the title once no turn is running. The session is closed
   * first, because it was started with the old path; the next message resumes it.
   */
  renamed(chatId: number): void {
    this.syncFolder(chatId);
    // In the background: a long chat's transcript would hold up the window.
    if (this.deps.folders?.writeTranscriptAsync) void this.deps.folders.writeTranscriptAsync(chatId);
    else this.deps.folders?.writeTranscript(chatId);
  }

  private syncFolder(chatId: number, tries = 0): void {
    const folders = this.deps.folders;
    clearTimeout(this.renameTimers.get(chatId));
    this.renameTimers.delete(chatId);
    if (!folders || this.isBusy(chatId) || this.board.hasRunning(chatId) || !folders.needsRename(chatId)) return;
    this.closeChat(chatId, true);
    if (folders.rename(chatId)) {
      // The transcript written meanwhile links to its folder by the old name.
      if (tries > 0) void folders.writeTranscriptAsync?.(chatId);
      return;
    }
    // Its transcript was being written, or the closed session is still on its way out.
    const wait = RENAME_AGAIN_MS[tries];
    if (wait === undefined) return;
    const timer = setTimeout(() => {
      if (this.closed) return;
      try {
        this.syncFolder(chatId, tries + 1);
      } catch {
        // Archived or deleted meanwhile.
      }
    }, wait);
    timer.unref?.();
    this.renameTimers.set(chatId, timer);
  }

  async interrupt(chatId: number): Promise<void> {
    this.deps.stopped?.(chatId);
    const live = this.live.get(chatId);
    if (!live?.busy) return;
    live.stopRequested = true;
    if (live.starting) {
      // The model hasn't had the message yet, so there is nothing to stop there.
      live.starting = undefined;
      this.onEvent(live, { kind: 'done', reason: 'interrupted', isError: false });
      return;
    }
    // Stop always frees the chat: a session that never says it stopped (a stuck process, a turn the
    // model started itself and never ended) counts as stopped after STOP_GRACE_MS. The deadline starts
    // before the interrupt, which may itself never return.
    if (this.silentSince(chatId) !== null) {
      // It gives no sign any more, so it isn't asked first.
      this.letGoOf(live);
      this.onEvent(live, { kind: 'done', reason: 'interrupted', isError: false });
      return;
    }
    const token = {};
    live.stopToken = token;
    setTimeout(() => {
      if (this.closed || this.live.get(chatId) !== live || !live.busy || live.stopToken !== token) return;
      this.deps.log.info('chat_stop_forced', { chatId });
      // That session starts again once the chat is free (background tasks keep it until they end),
      // and nothing it sends from now on counts, so a late "done" can't end my next turn.
      live.restartAfterTurn = true;
      live.forcedStop = true;
      this.onEvent(live, { kind: 'done', reason: 'interrupted', isError: false });
    }, this.deps.stopGraceMs ?? STOP_GRACE_MS).unref();
    await live.session.interrupt();
  }

  /** An Allow once on a tool server runs out when the chat has sat idle for a while after its turn. */
  private expireMcpOnce(live: Live): void {
    if (live.mcpOnceTimer) clearTimeout(live.mcpOnceTimer);
    const idle = this.deps.mcpOnceIdleMs ?? MCP_ONCE_IDLE_MS;
    const left = live.busy ? idle : live.idleSince + idle - Date.now();
    live.mcpOnceTimer = setTimeout(
      () => {
        if (live.busy) return this.expireMcpOnce(live);
        live.mcpOnce.clear();
        this.deps.log.info('mcp_once_ended', { chatId: live.chatId });
      },
      Math.max(0, left),
    );
    live.mcpOnceTimer.unref?.();
  }

  /** What I answered lately, the newest first: Needs you lists it. In memory only. */
  private answered: { chatId: number; request: PermissionRequest; answer: PermissionAnswer; at: number }[] = [];

  answeredCards(): readonly { chatId: number; request: PermissionRequest; answer: PermissionAnswer; at: number }[] {
    return this.answered;
  }

  answerPermission(chatId: number, requestId: string, given: PermissionAnswer): void {
    const live = this.live.get(chatId);
    const asked = live?.pending.get(requestId);
    // A yes covers only what the card offered, whatever sent it: no "for this chat" where it wasn't on it.
    const answer: PermissionAnswer = {
      ...given,
      remember: asked?.canRemember ? given.remember : undefined,
      always: asked?.file ? given.always : undefined,
      server: asked?.mcpServer ? given.server : undefined,
      browserSite: asked?.browserSite ? given.browserSite : undefined,
    };
    const studioDecide = live?.studioDecide.get(requestId);
    live?.studioDecide.delete(requestId);
    if (studioDecide) studioDecide(Boolean(answer.allow));
    // Read before answering: Claude's session says "resolved" while it answers, and that event takes
    // the card out of these sets, so a yes to the first browser or phone card opened nothing.
    const browserAsk = live?.browserAsks.has(requestId) ?? false;
    const phone = live?.androidAsks.get(requestId);
    const mcpServer = live?.mcpAsks.get(requestId);
    live?.routine.delete(requestId);
    if (!live || !live.session.answerPermission(requestId, answer)) {
      if (asked) this.discardTarget.get(asked)?.();
      if (studioDecide && answer.allow) studioDecide(false);
      // Its session ended or started again (a stop, new settings): the card goes, whatever happens.
      if (live) live.pending.delete(requestId);
      this.deps.emit(chatId, { kind: 'permission-resolved', requestId, toolUseId: asked?.toolUseId, allowed: false });
      throw new UserError(
        "That request had already ended (its session stopped or restarted), so it's gone. Ask again if it still needs doing.",
      );
    }
    // A provider that never says it was answered still loses its card.
    if (asked && !answer.allow) this.discardTarget.get(asked)?.();
    if (live.pending.delete(requestId))
      this.deps.emit(chatId, {
        kind: 'permission-resolved',
        requestId,
        toolUseId: asked?.toolUseId,
        allowed: Boolean(answer.allow),
      });
    if (asked) this.answered = [{ chatId, request: asked, answer, at: Date.now() }, ...this.answered].slice(0, 50);
    live.androidAsks.delete(requestId);
    if (phone && answer.allow) {
      // Auto: that yes opened this phone for this chat. Its other cards waiting for the same phone go too.
      live.androidPhones.add(phone);
      this.deps.log.info('android_opened_for_chat', { chatId });
      for (const [id, about] of [...live.androidAsks]) {
        if (about !== phone) continue;
        live.androidAsks.delete(id);
        if (!live.pending.has(id)) continue;
        const decide = live.studioDecide.get(id);
        live.studioDecide.delete(id);
        decide?.(true);
        if (live.session.answerPermission(id, { allow: true })) {
          const toolUseId = live.pending.get(id)?.toolUseId;
          live.pending.delete(id);
          this.deps.emit(chatId, { kind: 'permission-resolved', requestId: id, toolUseId, allowed: true });
        } else decide?.(false);
      }
    }
    live.browserAsks.delete(requestId);
    if (browserAsk && answer.allow) {
      // Auto: that yes opened my browser for this chat. Its other browser cards waiting are a yes too.
      live.browserOpen = true;
      this.deps.log.info('browser_opened_for_chat', { chatId });
      for (const id of [...live.browserAsks]) {
        live.browserAsks.delete(id);
        if (live.pending.has(id) && live.session.answerPermission(id, { allow: true })) {
          const toolUseId = live.pending.get(id)?.toolUseId;
          live.pending.delete(id);
          this.deps.emit(chatId, { kind: 'permission-resolved', requestId: id, toolUseId, allowed: true });
        }
      }
    }
    live.mcpAsks.delete(requestId);
    if (mcpServer && answer.allow) {
      // That yes opens the server for this chat: until the job is done, or for good. Its other
      // cards waiting in this chat are a yes too.
      if (answer.server === 'always') addAlwaysAllowedServer(this.deps.store, chatId, mcpServer);
      live.mcpOnce.add(mcpServer);
      this.deps.log.info('mcp_server_opened_for_chat', {
        chatId,
        server: mcpServer.split('#')[0],
        scope: answer.server ?? 'once',
      });
      for (const [id, s] of [...live.mcpAsks]) {
        if (s !== mcpServer) continue;
        live.mcpAsks.delete(id);
        if (live.pending.has(id) && live.session.answerPermission(id, { allow: true })) {
          const toolUseId = live.pending.get(id)?.toolUseId;
          live.pending.delete(id);
          this.deps.emit(chatId, { kind: 'permission-resolved', requestId: id, toolUseId, allowed: true });
        }
      }
    }
    if (answer.allow && answer.browserSite && asked?.browserSite) {
      const site = asked.browserSite;
      this.deps.allowBrowserSite?.(site);
      this.deps.log.info('browser_site_always_allowed', { chatId });
      // Other browser cards waiting on that exact same non-guarded site, in any chat, are a yes too.
      for (const other of this.live.values())
        for (const p of [...other.pending.values()])
          if (p.browserSite === site)
            try {
              this.answerPermission(other.chatId, p.requestId, { allow: true });
            } catch {
              // That one had already ended; its card is gone.
            }
    }
    if (answer.allow && answer.always && asked?.file) {
      addAlwaysAllowed(this.deps.store, asked.file);
      this.deps.log.info('permission_always_allowed', { chatId, tool: asked.tool });
      // Other cards waiting on that same file, in any chat, are a yes too.
      for (const other of this.live.values())
        for (const p of [...other.pending.values()])
          if (p.file && isAlwaysAllowed(this.deps.store, p.file))
            try {
              this.answerPermission(other.chatId, p.requestId, { allow: true });
            } catch {
              // That one had already ended; its card is gone.
            }
    }
  }

  /** The mode this chat's steps go by now, for the card that says why it asks. */
  permissionModeOf(chat: Chat): ChatPermissionMode {
    return this.modeOf(chat).mode;
  }

  /**
   * The mode a chat's steps go by: its own, or on a task of a team its lead's as that is now. Only on that
   * task's own turn, and never over a builder in Plan or Accept edits.
   */
  private modeOf(chat: Chat): { mode: ChatPermissionMode; leadId: number | null } {
    const own = { mode: chat.permissionMode, leadId: null };
    const item = this.turnItems.get(chat.id);
    if (item === undefined || chat.permissionMode === 'plan' || chat.permissionMode === 'acceptEdits') return own;
    const leadId = this.deps.taskLead?.(chat.id, item) ?? null;
    if (leadId === null) return own;
    const lead = this.deps.store.getChat(leadId);
    return lead.projectId === chat.projectId ? { mode: lead.permissionMode, leadId } : own;
  }

  /**
   * I put a chat on Auto or Full auto: the routine cards already up in it, and in builders on a task of
   * its, are answered as the same step would be from now on. Whatever has a gate of its own stays up.
   */
  private answerRoutine(changed: number): void {
    for (const live of [...this.live.values()]) {
      if (!live.routine.size || !live.session.alive) continue;
      const { mode, leadId } = this.modeOf(this.deps.store.getChat(live.chatId));
      if (!isAutoMode(mode) || (leadId ?? live.chatId) !== changed) continue;
      const trusted = this.deps.trustedMcpServers?.();
      for (const [id, tool] of [...live.routine]) {
        // On Auto a tool server I added has its own first question.
        if (mode !== 'fullAuto' && trusted && isUntrustedMcp(tool, trusted)) continue;
        live.routine.delete(id);
        const asked = live.pending.get(id);
        if (!asked || !live.session.answerPermission(id, { allow: true })) continue;
        live.mcpAsks.delete(id);
        this.deps.log.info('permission_auto_allowed', { chatId: live.chatId, tool, why: 'mode-changed', leadId });
        if (live.pending.delete(id))
          this.deps.emit(live.chatId, {
            kind: 'permission-resolved',
            requestId: id,
            toolUseId: asked.toolUseId,
            allowed: true,
          });
      }
    }
  }

  async setOptions(
    chatId: number,
    opts: {
      model?: string | null;
      effort?: EffortLevel | null;
      ultra?: boolean;
      permissionMode?: ChatPermissionMode;
      allowEdits?: boolean;
    },
  ): Promise<Chat> {
    const { allowEdits, ...rest } = opts;
    // Codex's Ultra is its highest effort: picking another, or another model (not all have it), leaves it.
    if (rest.ultra === undefined && (rest.effort !== undefined || rest.model !== undefined)) {
      const now = this.deps.store.getChat(chatId);
      if (now.provider === 'codex' && now.ultra) rest.ultra = false;
    }
    if (allowEdits !== undefined) {
      const before = this.deps.store.getChat(chatId);
      if (before.provider !== 'gemini') {
        throw new UserError(
          'Only Gemini chats have an editing switch. Claude and ChatGPT go by the mode in the message box; Tier 1 never acts.',
          'sb_never_edits',
        );
      }
      if (before.allowEdits !== allowEdits) {
        this.deps.store.setAllowEdits(chatId, allowEdits);
        // The sandbox is fixed when a session starts: restart it, now or once the chat is free.
        this.restartWhenFree(chatId);
        this.deps.log.info('allow_edits_changed', { chatId, allowEdits });
      }
    }
    const was = this.deps.store.getChat(chatId).model;
    const chat = this.deps.store.setChatOptions(chatId, rest);
    this.deps.emit(chatId, { kind: 'chat', chat });
    // What the session said of its model was the last one's: nothing is known until it answers on this one.
    const session = this.sessions.get(chatId);
    if (chat.model !== was && session?.model) {
      const next = { ...session, model: null };
      this.sessions.set(chatId, next);
      this.deps.emit(chatId, { kind: 'session', session: next });
    }
    const live = this.live.get(chatId);
    // Off Auto/Full auto: what I had opened for this chat is closed again: tool servers (mcp-grants.ts), my browser,
    // my phones. A card still waiting then answers for its own step only.
    if (opts.permissionMode !== undefined && !isAutoMode(opts.permissionMode)) {
      forgetChatServers(this.deps.store, chatId);
      this.grants.delete(chatId);
      if (live) {
        live.mcpOnce.clear();
        live.mcpAsks.clear();
        live.browserOpen = false;
        live.browserAsks.clear();
        live.androidPhones.clear();
        live.androidAsks.clear();
      }
    }
    if (live?.session.alive) {
      if (opts.model !== undefined) await live.session.setModel(opts.model);
      if (rest.effort !== undefined || rest.ultra !== undefined) await live.session.setEffort(chat.effort, chat.ultra);
      if (opts.permissionMode !== undefined) await live.session.setPermissionMode(opts.permissionMode);
    }
    if (opts.permissionMode !== undefined) this.answerRoutine(chatId);
    return chat;
  }

  /** What the chat's model is offered changed (it joined or left a team): its session starts again with it. */
  renew(chatId: number): void {
    this.restartWhenFree(chatId);
  }

  /**
   * Puts an API chat on another model profile. Its model is the profile's from then on; the
   * session restarts now, or after the current turn, so the next reply uses the new connection.
   */
  setProfile(chatId: number, profileId: string): Chat {
    const before = this.deps.store.getChat(chatId);
    if (before.provider !== 'api') throw new UserError('Only model-profile chats have a profile.');
    this.deps.onModelChanges?.(chatId);
    this.deps.store.setChatProfile(chatId, profileId);
    const chat = this.deps.store.setChatOptions(chatId, { model: null });
    this.restartWhenFree(chatId);
    this.deps.emit(chatId, { kind: 'chat', chat });
    return chat;
  }

  /**
   * Puts a chat on my own version of the AI that answers it already, or takes it off one (null). The conversation
   * goes on: its session starts again with the version's words, now or after the current turn.
   */
  async setVersion(
    chatId: number,
    to: { id: string; model: string | null; effort: EffortLevel | null } | null,
  ): Promise<Chat> {
    if (this.deps.store.getChat(chatId).provider === 'api') throw new UserError('This chat runs on a key.');
    this.deps.onModelChanges?.(chatId);
    this.deps.store.setChatProfile(chatId, to?.id ?? null);
    const chat = await this.setOptions(chatId, { model: to?.model ?? null, effort: to?.effort ?? null });
    this.restartWhenFree(chatId);
    return chat;
  }

  async rewind(chatId: number, messageId: number, dryRun: boolean): Promise<RewindPreview> {
    if (this.isBusy(chatId)) throw new UserError('Wait for the current turn to finish before rewinding.');
    const item = this.deps.history.getMessage(chatId, messageId);
    if (!item || item.type !== 'message' || item.author !== 'affluent' || !item.providerMessageId) {
      throw new UserError('Only your own messages can be rewound to.');
    }
    const live = this.ensure(chatId);
    const result = await live.session.rewind(item.providerMessageId, dryRun);
    if (!dryRun && result.canRewind) {
      const note = this.deps.history.addMessage({
        chatId,
        author: 'app',
        kind: 'note',
        text: `Files rewound to before "${item.text.slice(0, 80)}": ${result.filesChanged.join(', ') || 'no files changed'}.`,
      });
      this.deps.emit(chatId, { kind: 'item', item: note });
    }
    return result;
  }

  /** Creates a chat from a session the provider's own tools started, with its history. */
  async importSession(projectId: number, provider: ProviderId, sessionId: string, title: string): Promise<Chat> {
    const p = this.provider(provider);
    if (!p.readSession) throw new UserError(`${PROVIDER_NAMES[provider]} sessions can't be imported.`);
    if (this.deps.history.linkedSessionIds(provider).has(sessionId)) {
      throw new UserError('That session is already a chat here.');
    }
    const project = this.deps.store.getProject(projectId);
    const turns = await p.readSession(sessionId, project.path);
    const chat = this.deps.store.createChat(projectId, title.trim().slice(0, 200) || 'Imported session', provider);
    const h = this.deps.history;
    for (const t of turns) {
      if (t.toolUse) h.addToolEvent({ chatId: chat.id, provider, ...t.toolUse });
      else if (t.toolResult)
        h.updateToolEvent(chat.id, t.toolResult.toolUseId, { result: t.toolResult.output, ok: t.toolResult.ok });
      else if (t.text) {
        h.addMessage({
          chatId: chat.id,
          author: t.author === 'affluent' ? 'affluent' : authorOf(provider),
          kind: 'text',
          text: t.text,
          model: t.model,
          providerMessageId: t.providerMessageId,
        });
      }
    }
    h.setProviderSession(chat.id, provider, sessionId);
    this.deps.log.info('session_imported', { chatId: chat.id, provider, turns: turns.length });
    return chat;
  }

  /**
   * New deny rules or defaults take effect on the next message: idle sessions are closed now (they
   * resume with the new settings), and busy ones restart when their turn ends. `which`: only for these chats.
   */
  applySettings(which?: (chat: Chat) => boolean): void {
    for (const { chatId } of [...this.live.values()])
      if (!which || which(this.deps.store.getChat(chatId))) this.restartWhenFree(chatId);
  }

  /** Where a chat's transcript is, when it can be told. */
  private transcriptOf(chatId: number): string | null {
    try {
      return this.deps.folders?.transcriptPath(chatId) ?? null;
    } catch {
      return null;
    }
  }

  /** What a model new to this chat would read with my next message: about how many tokens, and whether all of it. */
  switchCost(chatId: number, to: ProviderId): { tokens: number; whole: boolean; everyMessage: boolean } {
    const history = this.historyFor(chatId, to);
    const every = this.provider(to).statelessHistory === true;
    const all = history.reduce((n, h) => n + h.content.length, 0);
    const chars = every ? all : (recapOf(history)?.length ?? 0);
    return { tokens: Math.ceil(chars / 4), whole: every || all <= RECAP_MAX, everyMessage: every };
  }

  /**
   * Moves a chat to another AI (or another account of the same one). The chat and its folder stay; the
   * new one gets a recap with my next message, and nothing is sent until then. Refused before anything
   * changes if the new one can't be reached.
   */
  switchTo(
    chatId: number,
    to: {
      provider: ProviderId;
      claudeAccount: string | null;
      codexAccount: string | null;
      profileId: string | null;
      /** The model and effort of my own version, when that is what `profileId` is. */
      version?: { model: string | null; effort: EffortLevel | null };
      /** The loosest mode it may have with the next one. */
      atMost?: ChatPermissionMode;
    },
  ): Chat {
    if (this.isBusy(chatId)) throw new UserError('Wait for the answer, or stop it, before switching.');
    if (this.board.hasRunning(chatId))
      throw new UserError('It still has work running in the background. Stop it in Tasks, then switch.');
    const chat = this.deps.store.getChat(chatId);
    this.provider(to.provider);
    this.checkReachable({ ...chat, provider: to.provider, profileId: to.profileId });
    const was = chat.provider;
    // Nothing the old session still sends counts for the new one: not its session, and not its limit.
    const old = this.live.get(chatId);
    if (old) old.forcedStop = true;
    this.closeChat(chatId);
    this.sessions.delete(chatId);
    this.deps.history.clearProviderSessions(chatId);
    this.deps.history.forgetContext(chatId);
    const last = this.deps.history.listTail(chatId, 1).items.at(-1);
    if (last) this.deps.store.setSessionFromOrd(chatId, last.ord + 1);
    this.deps.onModelChanges?.(chatId);
    const next = this.deps.store.retargetChat(chatId, { projectId: chat.projectId, ...to });
    // Kept in the chat, so an error of the old one's (a plan used up) isn't taken for the new one's, also after
    // a restart. No account name: what is stored here isn't masked while recording.
    const moved =
      was !== next.provider
        ? `Switched from ${PROVIDER_NAMES[was]} to ${PROVIDER_NAMES[next.provider]}`
        : next.claudeAccount !== chat.claudeAccount || next.codexAccount !== chat.codexAccount
          ? `Switched to another ${PROVIDER_NAMES[was]} account`
          : next.profileId !== chat.profileId
            ? 'Switched to another model profile'
            : null;
    if (last && moved) this.note(chatId, `${moved}, which reads this chat with your next message.`);
    this.deps.emit(chatId, { kind: 'chat', chat: next });
    this.deps.emit(chatId, { kind: 'usage', usage: this.deps.history.usage(chatId) });
    this.deps.log.info('chat_switched', { chatId, from: was, to: next.provider });
    return next;
  }

  moveProject(chatId: number, projectId: number, clearLead: () => void): Chat {
    if (this.isBusy(chatId) || this.board.hasRunning(chatId) || this.queued(chatId).length)
      throw new UserError('Finish or stop work and clear queued messages before moving this chat.');
    this.closeChat(chatId);
    this.sessions.delete(chatId);
    this.branches.delete(chatId);
    const last = this.deps.history.listTail(chatId, 1).items.at(-1);
    const next = this.deps.store.moveChatProject(chatId, projectId, () => {
      this.deps.history.clearProviderSessions(chatId);
      this.deps.history.forgetContext(chatId);
      if (last) this.deps.store.setSessionFromOrd(chatId, last.ord + 1);
      clearLead();
    });
    this.deps.emit(chatId, { kind: 'chat', chat: next });
    return next;
  }

  /** Earlier turns as plain role/content pairs, for providers without their own history. */
  private historyFor(
    chatId: number,
    provider: ProviderId,
    sending?: number,
  ): { role: 'user' | 'assistant'; content: string }[] {
    const out: { role: 'user' | 'assistant'; content: string }[] = [];
    for (const i of this.deps.history.messages(chatId)) {
      if (i.kind === 'error' || i.kind === 'note') continue;
      // Held messages haven't been sent; the one being sent now goes in this turn, not before it.
      if (i.held || i.id === sending) continue;
      if (i.author === 'affluent') out.push({ role: 'user', content: i.text });
      else if (isReplyAuthor(provider, i.author) && i.kind === 'text') out.push({ role: 'assistant', content: i.text });
      else out.push({ role: 'user', content: `[${i.author} said]: ${i.text}` });
    }
    return out;
  }

  /**
   * A second opinion: another model reads this chat's recent history and diff and answers once. The
   * answer is stored as a review. It never reaches the chat's own model unless I send it on.
   */
  async ask(chatId: number, providerId: ProviderId, mode: 'review' | 'ask', question?: string): Promise<HistoryItem> {
    const chat = this.deps.store.getChat(chatId);
    // A second opinion posts a model's answer into this chat, so a paused chat refuses it too.
    this.guardTurn(chat);
    const provider = this.provider(providerId);
    if (!provider.oneShot) throw new UserError(`${PROVIDER_NAMES[providerId]} can't give one-off answers.`);
    if (mode === 'ask' && !question?.trim()) throw new UserError('Type a question first.');
    const cwd = this.cwd(chat);
    const diff = await this.deps.reviewDiff(cwd, chat.worktreePath ? chat.baseBranch : null);
    if (mode === 'review' && !diff.trim()) throw new UserError('There are no changes to review yet.');
    const packed = packContext({
      request: mode === 'review' ? REVIEW_REQUEST : askRequest(question ?? ''),
      items: this.deps.history.list(chatId),
      diff,
      budget: ASK_BUDGET[providerId],
    });
    this.deps.log.info('ask_started', {
      chatId,
      provider: providerId,
      mode,
      chars: packed.text.length,
      dropped: packed.droppedMessages,
    });
    let answer: string;
    try {
      answer = await provider.oneShot(packed.text, {
        cwd,
        model: null,
        denyRules: this.deps.denyRules(),
        // What a paid second opinion cost goes on this chat, so it counts toward the provider's cap.
        onUsage: (u) => {
          this.deps.history.addUsage({ chatId, provider: providerId, ...u });
          this.deps.emit(chatId, { kind: 'usage', usage: this.deps.history.usage(chatId) });
        },
      });
    } catch (e) {
      throw new UserError(
        `${PROVIDER_NAMES[providerId]} couldn't answer: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const name = PROVIDER_NAMES[providerId];
    const title = mode === 'review' ? `Review by ${name}` : `${name}, asked: ${question!.trim()}`;
    const fit =
      packed.droppedMessages || packed.diffCut
        ? ` *(${[packed.droppedMessages ? `${packed.droppedMessages} older messages` : '', packed.diffCut ? 'part of the diff' : ''].filter(Boolean).join(' and ')} left out to fit)*`
        : '';
    const item = this.deps.history.addMessage({
      chatId,
      author: authorOf(providerId),
      kind: 'review',
      text: `**${title}**${fit}\n\n${answer || '(no answer)'}`,
    });
    this.deps.emit(chatId, { kind: 'item', item });
    return item;
  }

  /** Adds an app note to a chat's transcript (merges, rewinds). */
  note(chatId: number, text: string): void {
    const item = this.deps.history.addMessage({ chatId, author: 'app', kind: 'note', text });
    this.deps.emit(chatId, { kind: 'item', item });
  }

  /** A Windows notification, when the window isn't in front (a huddle waiting for me). */
  alert(text: string): void {
    this.deps.notify('Nightport', text);
  }

  /** Something of mine that couldn't run (a schedule, a reminder): a line in the chat, and Windows says so. */
  tell(chatId: number, text: string): void {
    this.note(chatId, text);
    this.deps.notify('Nightport', `${this.deps.store.getChat(chatId).title}: ${text}`, chatId);
  }

  /** Editing turned on or off for an AI: its live chats start again with the new rule (after a turn). */
  editorsChanged(provider: ProviderId): void {
    for (const chatId of this.live.keys()) {
      if (this.deps.store.getChat(chatId).provider !== provider) continue;
      this.restartWhenFree(chatId);
    }
  }

  /**
   * A chat's session must start again (new settings, a new folder name). Now if it's free; if a turn
   * runs, or subagents or commands it started still run in the background, once they're done:
   * closing the session would kill them, and Claude would never hear that they finished.
   */
  private restartWhenFree(chatId: number): void {
    const live = this.live.get(chatId);
    if (!live) return;
    if (live.busy || this.board.hasRunning(chatId)) live.restartAfterTurn = true;
    else this.closeChat(chatId, true);
  }

  /** Free again: no turn and no background task. What waited for that (a restart, a rename) happens. */
  private whenFree(live: Live): void {
    if (live.busy || this.board.hasRunning(live.chatId) || this.live.get(live.chatId) !== live) return;
    if (live.restartAfterTurn) this.closeChat(live.chatId, true);
    this.syncFolder(live.chatId);
  }

  /**
   * A background task just ended in an idle chat. Claude Code wakes the chat to read the result, so
   * this waits a little before doing what waited: the wake-up turn, once it starts, keeps it busy
   * and its end does the rest.
   */
  private afterTasks(live: Live): void {
    if (live.busy || this.board.hasRunning(live.chatId)) return;
    if (!live.restartAfterTurn && !this.deps.folders?.needsRename(live.chatId)) return;
    clearTimeout(live.freeTimer);
    live.freeTimer = setTimeout(() => {
      if (!this.closed) this.whenFree(live);
    }, this.deps.wakeGraceMs ?? WAKE_GRACE_MS);
  }

  /**
   * What I allowed in a session that only starts again (a new folder name, new settings, a long rest):
   * the chat is the same, so its yes still counts in the next one. Leaving Auto or closing the chat
   * for good ends it as always.
   */
  private readonly grants = new Map<
    number,
    { at: number; mcpOnce: Set<string>; browserOpen?: boolean; androidPhones: Set<string> }
  >();

  private restTimer: ReturnType<typeof setInterval> | null = null;

  /**
   * Each chat I wrote to keeps its model's program running, a few hundred MB apiece, for a fast next
   * turn. One that has sat idle for an hour gives that back; my next message starts it again where it
   * was. An hour, as the model's own cache of the conversation lasts that long: sooner would cost usage.
   */
  private restIdle(): void {
    const after = this.deps.restAfterMs ?? REST_AFTER_MS;
    for (const live of [...this.live.values()]) {
      const { chatId } = live;
      if (live.busy || live.hasTimer || live.pending.size || Date.now() - live.usedAt < after) continue;
      if (this.board.hasRunning(chatId) || this.deps.inHuddle?.(chatId)) continue;
      this.closeChat(chatId, true);
      this.deps.log.info('chat_rested', { chatId });
    }
    if (!this.live.size && this.restTimer) {
      clearInterval(this.restTimer);
      this.restTimer = null;
    }
  }

  /** Closes a chat's session; `again` when the same chat goes on in a new one. */
  closeChat(chatId: number, again = false): void {
    const live = this.live.get(chatId);
    if (!again) this.grants.delete(chatId);
    if (!live) return;
    this.drop(live, again);
    if (live.busy) this.turnOver(chatId, 'stopped', null);
    for (const resolve of live.turnWaiters.values()) {
      resolve({ kind: 'error', reason: 'Chat closed before the turn finished.' });
    }
    live.turnWaiters.clear();
    live.activeTurnId = undefined;
    this.board.turnEnded(chatId, 'stopped');
    this.board.sessionClosed(chatId);
    this.deps.onTurnEnded?.(chatId, true);
    for (const fn of this.idleListeners) fn(chatId);
  }

  /** Ends a chat's session, with its cards. What becomes of its turn is for whoever calls this. */
  private drop(live: Live, again: boolean): void {
    const { chatId } = live;
    if (again)
      this.grants.set(chatId, {
        at: live.idleSince,
        mcpOnce: live.mcpOnce,
        browserOpen: live.browserOpen,
        androidPhones: live.androidPhones,
      });
    clearTimeout(live.freeTimer);
    // The next session has its yes by now, and runs it out itself.
    clearTimeout(live.mcpOnceTimer);
    // Any Studio card still open is cancelled and its lock released before closing.
    for (const decide of live.studioDecide.values()) decide(false);
    live.studioDecide.clear();
    // Its cards go with it: nothing can answer them now.
    for (const [requestId, asked] of live.pending)
      this.deps.emit(chatId, { kind: 'permission-resolved', requestId, toolUseId: asked.toolUseId, allowed: false });
    for (const card of live.pending.values()) this.discardTarget.get(card)?.();
    live.pending.clear();
    live.session.close();
    this.live.delete(chatId);
  }

  /** The chat goes away: its session ends, and with it all its AI started and left running (a dev server). */
  endChat(chatId: number): Promise<void> {
    this.deps.stopped?.(chatId);
    const ended = endChatFamily(chatId);
    this.hush(chatId);
    this.closeChat(chatId);
    return ended;
  }

  /** What its session still says while it ends (that its step was stopped) isn't for the chat any more. */
  private hush(chatId: number): void {
    const live = this.live.get(chatId);
    if (live) live.forcedStop = true;
  }

  closeAll(): void {
    // Quitting: a queued message mustn't start after this, with the database about to close.
    this.closed = true;
    for (const timer of this.renameTimers.values()) clearTimeout(timer);
    this.renameTimers.clear();
    if (this.restTimer) clearInterval(this.restTimer);
    this.restTimer = null;
    if (this.silenceTimer) clearInterval(this.silenceTimer);
    this.silenceTimer = null;
    for (const id of [...this.live.keys()]) {
      this.hush(id);
      this.closeChat(id);
    }
  }

  /** A Tier 2 turn that ended in PROPOSE_HANDOFF becomes a draft handoff; anything else is just a reply. */
  private checkProposal(live: Live): void {
    const reply = live.lastReply;
    if (!reply || this.deps.tierOf?.(live.provider) !== 2) return;
    const proposal = parseProposal(reply.text);
    if (!proposal) return;
    const { chatId } = live;
    if (!this.deps.proposeHandoff) {
      this.deps.log.info('handoff_not_wired', { chatId });
      return;
    }
    try {
      this.deps.proposeHandoff({ ...proposal, chat: this.deps.store.getChat(chatId), sourceMessageId: reply.id });
    } catch (err) {
      const code = err instanceof UserError ? err.code : undefined;
      this.deps.log.warn('handoff_refused', { chatId, provider: live.provider, code });
      if (!(err instanceof UserError)) throw err;
      this.deps.emit(chatId, { kind: 'notice', text: `No handoff draft was made: ${err.message}` });
    }
  }

  private setBusy(live: Live, busy: boolean, ownedTurnId?: string, resent = false): void {
    const wasBusy = live.busy;
    live.busy = busy;
    live.usedAt = live.idleSince = Date.now();
    if (busy) {
      if (!wasBusy) {
        live.stopRequested = false;
        live.stopToken = undefined;
        live.activeTurnError = undefined;
        live.activeTurnId = ownedTurnId ?? randomUUID();
        this.board.turnStarted(live.chatId, live.provider, Boolean(live.given), resent);
        this.watchSilence();
      }
    } else {
      const finishedId = live.activeTurnId;
      live.activeTurnId = undefined;
      live.given = undefined;
      const errReason = live.activeTurnError;
      live.activeTurnError = undefined;
      const outcome = live.stopRequested ? 'stopped' : errReason ? 'error' : 'done';
      this.board.turnEnded(live.chatId, outcome, errReason);
      if (wasBusy) this.turnOver(live.chatId, outcome, errReason ?? null);
      if (finishedId) {
        const waiter = live.turnWaiters.get(finishedId);
        if (waiter) {
          live.turnWaiters.delete(finishedId);
          waiter(live.stopRequested ? 'stopped' : errReason ? { kind: 'error', reason: errReason } : 'done');
        }
      }
    }
    this.deps.emit(live.chatId, { kind: 'busy', busy });
    if (!busy) {
      for (const fn of this.idleListeners) fn(live.chatId);
    }
  }

  private flushDraft(live: Live): void {
    if (!live.draft) return;
    live.draft = '';
    this.deps.emit(live.chatId, { kind: 'draft-clear' });
  }

  private onEvent(live: Live, e: ChatEvent): void {
    const { chatId, provider } = live;
    const h = this.deps.history;
    const emit = (event: UiEvent) => this.deps.emit(chatId, event);
    // A turn I didn't send: Claude waking up when a background task finishes, a message from another
    // chat. It's working all the same, so it shows as working until its turn is done.
    if (!live.busy && (e.kind === 'text-delta' || e.kind === 'tool-start' || e.kind === 'permission')) {
      this.setBusy(live, true);
      this.deps.store.setRunning(chatId, true);
      const last = this.turnItems.get(chatId);
      if (last !== undefined) this.deps.onOwnTurn?.(chatId, last);
    }
    this.board.sign(chatId, WORKED.has(e.kind));
    switch (e.kind) {
      case 'session': {
        if (e.providerSessionId) h.setProviderSession(chatId, provider, e.providerSessionId);
        const session: SessionInfo = {
          credential: e.credential ?? null,
          model: e.model ?? null,
          version: e.version ?? null,
        };
        this.sessions.set(chatId, session);
        emit({ kind: 'session', session });
        return;
      }
      case 'busy':
        this.setBusy(live, e.busy);
        return;
      case 'text-delta':
        this.board.activity(chatId, { kind: 'writing' });
        live.draft += e.text;
        emit({ kind: 'draft', text: e.text });
        return;
      case 'message': {
        this.flushDraft(live);
        const author = e.author ?? authorOf(provider);
        const item = h.addMessage({
          chatId,
          author,
          kind: 'text',
          text: e.text,
          model: e.model,
          raw: e.raw,
          providerMessageId: e.providerMessageId,
        });
        // Only the chat's own model can propose, never a model answering in its place.
        live.lastReply = isReplyAuthor(provider, author) ? { id: item.id, text: e.text } : undefined;
        emit({ kind: 'item', item });
        return;
      }
      case 'tool-start': {
        this.deps.toolEvent?.({
          chatId,
          provider,
          event: 'tool_start',
          tool: e.tool,
          toolUseId: e.toolUseId,
          input: e.input,
        });
        this.flushDraft(live);
        this.board.toolUsed(chatId);
        this.board.planToolStart(chatId, e.tool, e.input, e.toolUseId);
        this.board.recordToolStep(chatId, e.toolUseId, e.tool);
        this.board.stepBegan(chatId, e.toolUseId, e.tool);
        this.board.activity(chatId, { kind: 'tool', tool: e.tool });
        if (e.tool === 'CronCreate' || e.tool === 'ScheduleWakeup') live.hasTimer = true;
        const item = h.addToolEvent({ chatId, provider, toolUseId: e.toolUseId, tool: e.tool, input: e.input });
        emit({ kind: 'item', item });
        return;
      }
      case 'tool-end': {
        this.deps.toolEvent?.({ chatId, provider, event: 'tool_end', toolUseId: e.toolUseId, ok: e.ok });
        this.board.planToolEnd(chatId, e.toolUseId, e.ok, e.output);
        this.board.stepEnded(chatId, e.toolUseId);
        this.board.activity(chatId, { kind: 'thinking' });
        const item = h.updateToolEvent(chatId, e.toolUseId, { result: e.output, ok: e.ok });
        if (item) emit({ kind: 'item', item });
        const cwd = item?.type === 'tool' && e.ok ? this.cwd(this.deps.store.getChat(chatId)) : null;
        const files =
          item?.type === 'tool' && cwd ? stepFiles(item.tool, item.input).map((f) => path.resolve(cwd, f)) : [];
        if (files.length) this.sameFiles.changed(chatId, files);
        // It changed my about-me or rules: the version before is kept, and the chat says so.
        if (files.length && this.deps.memoryWritten) {
          const changed = this.deps.memoryWritten(files);
          if (changed.length)
            emit({
              kind: 'notice',
              text: `${PROVIDER_NAMES[provider]} changed ${changed.join(' and ')}. The version before is kept in .history, in case you want it back.`,
            });
        }
        // Codex can't be asked before it writes, so a change it made in 00_Human_Rules is said
        // plainly after: I look at it and put it back if it's wrong.
        if (files.length) {
          const hit = files.filter(inHumanRules);
          if (hit.length)
            emit({
              kind: 'notice',
              text: `${PROVIDER_NAMES[provider]} changed ${hit.map((f) => path.basename(f)).join(' and ')} in ${HUMAN_RULES_DIR}, which only you should change. Nightport couldn't stop it beforehand: check the file, and undo the change if it's wrong.`,
            });
        }
        return;
      }
      case 'permission': {
        const chat = this.deps.store.getChat(chatId);
        const cwd = this.cwd(chat);
        // The assistant sets things up through Nightport's tools: a command, an edit or another
        // server's tool is refused outright, with no card to say yes on.
        if (this.deps.isAssistant?.(chatId) && !assistantMayUse(e.request.tool)) {
          this.deps.log.info('assistant_tool_refused', { chatId, tool: e.request.tool });
          live.session.answerPermission(e.request.requestId, {
            allow: false,
            message:
              "Nightport's assistant only uses nightport_do. It can't run commands, edit files or use other tools.",
          });
          return;
        }
        // A project's 00_Human_Rules is mine alone to change: refused in every mode, with no card
        // (human-rules-guard.ts).
        if (changesHumanRules(e.request.tool, e.request.input, cwd)) {
          this.deps.log.info('human_rules_refused', { chatId, tool: e.request.tool });
          live.session.answerPermission(e.request.requestId, { allow: false, message: HUMAN_RULES_REFUSAL });
          return;
        }
        // A guest of a huddle I never saw a card for reads and answers. What it would need my OK for it
        // doesn't get, and I'm not asked about a chat I didn't start.
        if (this.deps.onlyReads?.(chatId)) {
          this.deps.log.info('permission_refused', { chatId, tool: e.request.tool, why: 'ideas' });
          queueMicrotask(() =>
            live.session.answerPermission(e.request.requestId, {
              allow: false,
              message:
                'This huddle is for ideas: you can read here, and nothing else. Put what you would do in your answer.',
            }),
          );
          return;
        }
        // A change to my about-me or rules always waits for me: in every mode, with no "Always
        // allow" and no "Allow for this chat" (memory-guard.ts).
        const memory = touchesMemory(e.request.tool, e.request.input, this.deps.memoryFiles?.() ?? [], cwd);
        // What waits for me in every mode, Auto and Full auto included: memory, which is read here from the
        // step itself as well, and what the provider says a person has to answer.
        const must: MustAsk | null = memory ? 'memory' : (e.request.mustAsk ?? null);
        // A team's lead asks other models for ideas: I allowed that for the team when I set it up, up
        // to a few a day (teams.ts). Nothing else is let through by it.
        if (!must && e.request.tool === CREW_TOOLS.huddle && this.deps.mayHuddle?.(chatId)) {
          this.deps.log.info('permission_auto_allowed', { chatId, tool: e.request.tool, why: 'team' });
          queueMicrotask(() => live.session.answerPermission(e.request.requestId, { allow: true }));
          return;
        }
        // Otherwise a huddle or an ask_assistant MCP handoff always waits for the user on a card,
        // in every mode (including Auto), never remembered.
        const huddle = e.request.tool === CREW_TOOLS.huddle || e.request.tool === CREW_TOOLS.askAssistant;
        // Android device: its own gate decides, after checking the lock. A card for
        // an acting step is never remembered; what Auto does with it is decided below.
        const gated =
          memory || huddle ? null : (this.deps.androidAct?.(chatId, e.request.tool, e.request.input) ?? null);
        if (gated) {
          void gated
            .catch((err: unknown) => ({
              kind: 'refuse' as const,
              reason: `Nightport couldn't check the Android device: ${err instanceof Error ? err.message : String(err)}`,
            }))
            .then((g) => {
              if (this.live.get(chatId) !== live) {
                if (g.kind === 'card') g.decide?.(false);
                return;
              }
              if (g.kind === 'card') {
                // A phone on USB asks once per chat, on Full auto too: unlike a page in my browser,
                // nothing says whether its screen shows my bank. An emulator goes without a card.
                const by = this.modeOf(this.deps.store.getChat(chatId));
                const onAuto = isAutoMode(by.mode);
                const { phone } = g;
                if (!onAuto) live.androidPhones.clear();
                if (!must && onAuto && (!phone || live.androidPhones.has(phone))) {
                  g.decide?.(true);
                  this.deps.log.info('permission_auto_allowed', {
                    chatId,
                    tool: e.request.tool,
                    why: phone ? 'phone' : 'android',
                  });
                  if (!live.session.answerPermission(e.request.requestId, { allow: true })) g.decide?.(false);
                  return;
                }
                const description =
                  onAuto && phone && !must
                    ? g.description.replace(
                        'A phone on USB asks at every step, looking included, unless the chat is on Auto.',
                        `${by.leadId === null ? 'This chat is on Auto' : "This task goes by its team lead's Auto"}: say yes and it won't ask again for this phone until the chat closes.`,
                      )
                    : must
                      ? `${g.description} ${personSays(provider, e.request.description)}`
                      : g.description;
                const request = {
                  ...e.request,
                  canRemember: false,
                  description,
                  descriptionSource: 'app' as const,
                };
                this.hold(live, request);
                if (g.decide) live.studioDecide.set(request.requestId, g.decide);
                if (onAuto && phone && !must) live.androidAsks.set(request.requestId, phone);
                this.board.activity(chatId, { kind: 'waiting', tool: request.tool });
                emit({ kind: 'permission', request });
                this.deps.notify(
                  'Nightport needs your OK',
                  `${chat.title}: ${PROVIDER_NAMES[provider]} wants to act on your Android device.`,
                  chatId,
                );
                return;
              }
              // It only looks, which goes without a card, but the provider wants a person's answer.
              if (must && g.kind === 'read') {
                const request = {
                  ...e.request,
                  canRemember: false,
                  description: personSays(provider, e.request.description),
                  descriptionSource: 'app' as const,
                };
                this.hold(live, request);
                this.deps.log.info('permission_asked', { chatId, tool: request.tool });
                this.board.activity(chatId, { kind: 'waiting', tool: request.tool });
                emit({ kind: 'permission', request });
                this.deps.notify(
                  'Nightport needs your OK',
                  `${chat.title}: ${PROVIDER_NAMES[provider]} wants to look at your Android device.`,
                  chatId,
                );
                return;
              }
              this.deps.log.info(g.kind === 'read' ? 'permission_auto_allowed' : 'android_refused', {
                chatId,
                tool: e.request.tool,
                ...(g.kind === 'read' ? { why: 'android-read' } : {}),
              });
              live.session.answerPermission(
                e.request.requestId,
                g.kind === 'read' ? { allow: true } : { allow: false, message: g.reason },
              );
            });
          return;
        }
        // Acting on a page in my browser, as me: never "Always allow this file". It goes without a
        // card on a site I allowed (never on mail, money or sign-in pages). Auto asks once at its
        // first browser step; Full auto skips the card on non-guarded pages (still asks on guarded
        // pages and file uploads). Closing its tab group ends browser access.
        const browser = memory || huddle ? null : (this.deps.browserAct?.(e.request.tool, e.request.input) ?? null);
        // Follow the live lead policy only on a tracked task. Provider restrictions and
        // owner-only gates remain in force. Never transfer file, browser or server grants.
        const { mode, leadId } = this.modeOf(chat);
        const fullAuto = mode === 'fullAuto';
        const auto = isAutoMode(mode);
        // What Full auto stops at holds for a chat I put on it myself, also on a task of a lead on Auto.
        const stops = fullAuto || (auto && chat.permissionMode === 'fullAuto');
        // A page, a file or a click that Full auto asks about each time.
        const sensitive = Boolean(browser && (browser.guarded || browser.upload || browser.risky));
        if (!auto) live.browserOpen = false;
        // Asked only for a server's tool: most steps are the model's own Bash, Edit or Write.
        const trusted = e.request.tool.startsWith('mcp__') ? this.deps.trustedMcpServers?.() : undefined;
        const untrusted = !memory && trusted !== undefined && isUntrustedMcp(e.request.tool, trusted);
        // Auto and a tool server I added: it asks once per chat (mcp-grants.ts). Allow once opens it
        // until the job is done, Always allow for good; leaving Auto closes an Allow once.
        if (!auto) live.mcpOnce.clear();
        const server =
          !must && !huddle && !browser && untrusted && auto && !fullAuto ? mcpServerOf(e.request.tool) : null;
        const key = server ? serverKey(server, this.deps.toolServer?.(server)) : null;
        // What may be impossible to take back is asked each time: no "for this chat", and no yes I gave a
        // whole tool server or a file covers it. Full auto also asks on destructive or publishing commands.
        const risk = riskOf(e.request.input);
        const once = risk?.once === true;
        const dangerous = fullAutoAsks(e.request.tool, e.request.input);
        const serverOpen = Boolean(
          key && (live.mcpOnce.has(key) || isServerAlwaysAllowed(this.deps.store, chatId, key)),
        );
        // An untrusted server's tool never rides on a file I said "Always allow" for.
        const file =
          must || huddle || untrusted || browser ? undefined : (requestFile(e.request.input, cwd) ?? undefined);
        // Full auto skips browser (non-guarded, non-upload), MCP and normal tool cards, while still
        // stopping on destructive/publishing commands, memory changes, huddles, guarded pages and uploads.
        const why =
          must || huddle
            ? null
            : browser
              ? browser.allowed && !browser.risky
                ? 'site'
                : fullAuto && !sensitive
                  ? 'full-auto-browser'
                  : !fullAuto && auto && live.browserOpen && !(stops && sensitive)
                    ? 'browser'
                    : null
              : stops && dangerous
                ? null
                : fullAuto
                  ? untrusted
                    ? 'full-auto-mcp'
                    : 'full-auto'
                  : // Auto answers what it asks, but not a step that can't be taken back: that yes is mine, each time.
                    mode === 'auto' && !untrusted && !once
                    ? 'auto'
                    : serverOpen && !once
                      ? 'server'
                      : file && !once && isAlwaysAllowed(this.deps.store, file)
                        ? 'file'
                        : null;
        if (why) {
          this.deps.log.info('permission_auto_allowed', { chatId, tool: e.request.tool, why, leadId });
          queueMicrotask(() => live.session.answerPermission(e.request.requestId, { allow: true }));
          return;
        }
        const browserSite = browser && !must && !sensitive && !once ? browser.site : undefined;
        // Said of the mode it goes by: a builder on Ask first is not on Auto itself.
        const onAuto = leadId === null ? 'This chat is on Auto' : "This task goes by its team lead's Auto";
        const explains = whyAsks({
          request: e.request,
          provider,
          must,
          stops: stops && dangerous,
          once,
          published: isDangerous(risk),
          viaLead: leadId !== null && chat.permissionMode !== 'fullAuto',
        });
        const asks = memory
          ? {
              ...e.request,
              canRemember: false,
              description: `This changes your memory (about-me or rules), which every chat reads. It always asks.${e.request.description ? ` ${e.request.description}` : ''}`,
              descriptionSource: 'app' as const,
            }
          : huddle
            ? {
                ...e.request,
                canRemember: false,
                description: explains ?? e.request.description,
                ...(explains ? { descriptionSource: 'app' as const } : {}),
              }
            : browser
              ? // Never "Allow for this chat" on browser steps; non-guarded sites offer "Always allow <site>".
                {
                  ...e.request,
                  canRemember: false,
                  ...(browserSite ? { browserSite } : {}),
                  descriptionSource: 'app' as const,
                  description: must
                    ? `${browser.description} ${personSays(provider, e.request.description)}`
                    : stops && sensitive
                      ? `${browser.description} Full auto asks each time ${
                          browser.upload
                            ? 'before it sends a file'
                            : browser.risky
                              ? 'before a click that buys, pays, deletes or publishes, or that answers Yes for you'
                              : "on mail, money, sign-in and settings pages, and on one it hasn't seen"
                        }, so your yes covers this one step.`
                      : auto && !fullAuto
                        ? `${browser.description} ${onAuto}: say yes and it won't ask again for your browser, on ${stops ? 'ordinary pages' : 'any page, files it sends there included'}, until the chat closes. Close Nightport's tab group to stop it.`
                        : browser.description,
                }
              : server && !once && !(stops && dangerous)
                ? {
                    ...e.request,
                    canRemember: false,
                    mcpServer: server,
                    description: mcpAskText(server).replace('This chat is on Auto', onAuto),
                    descriptionSource: 'app' as const,
                  }
                : must || (stops && dangerous)
                  ? {
                      ...e.request,
                      canRemember: false,
                      description: explains ?? e.request.description,
                      ...(explains ? { descriptionSource: 'app' as const } : {}),
                    }
                  : // A step that may only be allowed once carries no file: a yes to that file would answer it too.
                    file && !once
                    ? { ...e.request, file }
                    : e.request;
        const request: PermissionRequest = risk ? { ...asks, risk, canRemember: asks.canRemember && !once } : asks;
        this.hold(live, request);
        const discard = browser?.discard;
        if (discard)
          this.discardTarget.set(request, () => {
            if (this.discardTarget.delete(request)) discard();
          });
        if (browser && auto && !fullAuto && !must && !(stops && sensitive)) live.browserAsks.add(request.requestId);
        if (key && !once && !(stops && dangerous)) live.mcpAsks.set(request.requestId, key);
        // No gate of its own holds it: it goes by itself once I put the chat on Auto (answerRoutine).
        if (!must && !huddle && !browser && !dangerous) live.routine.set(request.requestId, request.tool);
        this.deps.log.info('permission_asked', { chatId, tool: request.tool });
        this.board.activity(chatId, { kind: 'waiting', tool: request.tool });
        emit({ kind: 'permission', request });
        const title = chat.title;
        this.deps.notify(
          'Nightport needs your OK',
          `${title}: ${PROVIDER_NAMES[provider]} ${askedFor(e.request.tool)}.${risk ? ` ${risk.label}.` : ''}`,
          chatId,
        );
        return;
      }
      case 'permission-resolved': {
        this.deps.toolEvent?.({
          chatId,
          provider,
          event: e.allowed ? 'tool_allowed' : 'tool_denied',
          toolUseId: e.toolUseId,
        });
        const asked = live.pending.get(e.requestId);
        if (asked && !e.allowed) this.discardTarget.get(asked)?.();
        live.pending.delete(e.requestId);
        live.routine.delete(e.requestId);
        live.browserAsks.delete(e.requestId);
        live.androidAsks.delete(e.requestId);
        live.mcpAsks.delete(e.requestId);
        const studioDecide = live.studioDecide.get(e.requestId);
        if (studioDecide) {
          live.studioDecide.delete(e.requestId);
          if (!e.allowed) studioDecide(false);
        }
        if (asked && live.pending.size === 0) this.board.activity(chatId, { kind: 'tool', tool: asked.tool });
        emit({ kind: 'permission-resolved', requestId: e.requestId, toolUseId: e.toolUseId, allowed: e.allowed });
        const item = h.updateToolEvent(chatId, e.toolUseId, { decision: e.allowed ? 'allowed' : 'denied' });
        if (item) emit({ kind: 'item', item });
        return;
      }
      case 'denied': {
        const decision = e.byRule ? 'rule_denied' : 'denied';
        // From the turn's result: only a call still undecided (my own "deny" in a prompt stays mine).
        const found = e.onlyIfUndecided
          ? h.updateToolEvent(chatId, e.toolUseId, { decision, onlyFrom: 'auto' })
          : h.updateToolEvent(chatId, e.toolUseId, { decision });
        if (!found && e.onlyIfUndecided) return;
        const item =
          found ?? h.addToolEvent({ chatId, provider, toolUseId: e.toolUseId, tool: e.tool, input: {}, decision });
        this.deps.log.warn('tool_denied', { chatId, tool: e.tool, byRule: e.byRule, reason: e.reason });
        this.deps.toolEvent?.({
          chatId,
          provider,
          event: e.byRule ? 'tool_rule_denied' : 'tool_denied',
          tool: e.tool,
          toolUseId: e.toolUseId,
          reason: e.reason,
        });
        emit({ kind: 'item', item });
        return;
      }
      case 'usage': {
        h.addUsage({ chatId, ...e, provider: e.provider ?? provider });
        try {
          this.deps.turnUsage?.(chatId, { ...e, provider: e.provider ?? provider });
        } catch (err) {
          this.deps.log.warn('budget_ledger_failed', {
            chatId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        emit({ kind: 'usage', usage: h.usage(chatId) });
        return;
      }
      case 'task':
        this.board.task(chatId, provider, e);
        this.afterTasks(live);
        return;
      case 'tasks-live':
        this.board.live(chatId, provider, e);
        this.afterTasks(live);
        return;
      case 'plan':
        this.board.setPlan(chatId, e.steps, e.left);
        return;
      case 'notice':
        this.deps.log.info('chat_notice', { chatId, text: e.text });
        emit({ kind: 'notice', text: e.text, ...(e.action ? { action: e.action } : {}) });
        return;
      case 'error': {
        this.flushDraft(live);
        live.activeTurnError = e.message;
        if (/no conversation found/i.test(e.message)) h.clearProviderSession(chatId, provider);
        const item = h.addMessage({ chatId, author: 'app', kind: 'error', text: e.message });
        emit({ kind: 'item', item });
        return;
      }
      case 'session-ended': {
        // The model's program is gone by itself: whatever it had running went with it, and a turn it
        // had started on its own (no message of mine to fail) must not spin for ever.
        if (this.live.get(chatId) !== live) return;
        this.board.sessionClosed(chatId);
        if (live.busy) {
          this.onEvent(live, {
            kind: 'error',
            message: `${PROVIDER_NAMES[provider]} closed before it finished. Send your message again.`,
          });
          this.onEvent(live, { kind: 'done', reason: 'error', isError: true });
        } else this.afterTasks(live);
        return;
      }
      case 'done': {
        // Stop counts even when the turn ended on its own a moment before: the queue waits for me.
        const stopped = e.reason === 'interrupted' || live.stopRequested === true;
        // Interrupted mid-reply: keep what arrived.
        this.keepDraft(live);
        if (!e.isError && !stopped) this.checkProposal(live);
        live.lastReply = undefined;
        if (stopped) live.stopRequested = true;
        else if (e.isError) {
          if (!live.activeTurnError) live.activeTurnError = e.reason ?? 'The model stopped with an error.';
          this.board.turnEnded(chatId, 'error', live.activeTurnError);
        }
        this.setBusy(live, false);
        this.deps.store.setRunning(chatId, false);
        if (live.mcpOnce.size) this.expireMcpOnce(live);
        this.deps.onTurnEnded?.(chatId, stopped);
        if (this.deps.folders?.writeTranscriptAsync) void this.deps.folders.writeTranscriptAsync(chatId);
        else this.deps.folders?.writeTranscript(chatId);
        // A restart or a rename waits for background tasks too (whenFree, afterTasks).
        this.whenFree(live);
        // Not while a queued message goes next: the chat isn't done then.
        const goesOn = !e.isError && this.deps.queue && this.nextUp(chatId, false).length > 0;
        if (!stopped && !goesOn && e.reason !== 'silent' && !this.deps.inHuddle?.(chatId)) {
          const title = this.deps.store.getChat(chatId).title;
          this.deps.notify(
            'Nightport',
            `${title}: ${PROVIDER_NAMES[provider]} ${e.isError ? 'stopped on an error.' : 'finished.'}`,
            chatId,
            'finished',
          );
        }
        // The next queued message, once this turn has fully wound down. Not after a stop or an error:
        // then the queue waits for me.
        if (!e.isError && !stopped) this.goOn(chatId);
        return;
      }
    }
  }
}
