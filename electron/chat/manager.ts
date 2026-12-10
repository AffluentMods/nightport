// Runs chats: starts and resumes provider sessions, stores everything they report, and pushes UI
// events to the renderer. One live provider session per open chat.
import { assistantMayUse } from './assistant';
import { canEdit } from '../editors';
import { formatTeamRole } from './roles';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { ApiTarget } from '../providers/api-chat';
import type { Logger } from '../log';
import type {
  ChatEvent,
  PermissionAnswer,
  Provider,
  ProviderSession,
  SendAttachment,
  SessionSkills,
} from '../providers/types';
import type { Tier2ToolDeps } from '../providers/tier2';
import { PROVIDER_NAMES, authorOf, isReplyAuthor } from '../shared/types';
import type {
  Chat,
  HistoryItem,
  ChatPermissionMode,
  ChatSnapshot,
  EffortLevel,
  PermissionRequest,
  ProviderId,
  QueuedMessage,
  RewindPreview,
  SessionInfo,
  TasksSnapshot,
  UiEvent,
} from '../shared/types';
import type { MessageQueue } from '../store/queue';
import { History } from '../store/history';
import { REVIEW_REQUEST, askRequest, packContext } from '../providers/context';
import { Store, UserError } from '../store/repo';
import type { ChatFolders } from './folders';
import { parseProposal, type Proposal } from './proposal';
import { TaskBoard } from './tasks';
import { addAlwaysAllowed, isAlwaysAllowed, requestFile } from './always-allow';
import { stepFiles } from './made-files';
import { touchesMemory } from './memory-guard';
import { CREW_TOOLS } from './crew';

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
  /** Pending Studio gate callbacks: arm on Allow, disarm and release lock on Deny or close. */
  studioDecide: Map<string, (allow: boolean) => void>;
  /**
   * Auto only: I said yes to this chat's first step in my browser, so its later ones go without a
   * card, on any page, until the chat closes or leaves Auto (closing Nightport's tab group stops it).
   */
  browserOpen?: boolean;
  /** The cards that ask that first time: a yes to one opens the browser for the chat. */
  browserAsks: Set<string>;
  /** The same for a phone on USB: on Auto, one yes covers the chat's later steps on it. */
  androidOpen?: boolean;
  androidAsks: Set<string>;
  /** The model's last reply in this turn, for a Tier 2 PROPOSE_HANDOFF line. */
  lastReply?: { id: number; text: string };
  /** I pressed Stop during this turn, so it ended "stopped" however the provider reports it. */
  stopRequested?: boolean;
  /** This Stop's own deadline (a later Stop, in a later turn, has its own). */
  stopToken?: object;
  /** Stop was forced on a session that never said it stopped: whatever it sends later is dropped. */
  forcedStop?: boolean;
}

/** An MCP tool (mcp__<server>__<tool>) of a server not in `trusted`. */
export function isUntrustedMcp(tool: string, trusted: readonly string[]): boolean {
  const m = /^mcp__(.+?)__/.exec(tool);
  return Boolean(m && !trusted.includes(m[1]!));
}

export interface ManagerDeps {
  store: Store;
  history: History;
  /** Messages queued while a turn runs (absent in tests that don't need them). */
  queue?: MessageQueue;
  providers: Partial<Record<ProviderId, Provider>>;
  log: Logger;
  denyRules(): string[];
  emit(chatId: number, event: UiEvent): void;
  /** Shown only when the app window isn't focused. */
  notify(title: string, body: string): void;
  /** A message as the model gets it: a go-ahead's ticket swapped for this chat's code (go-ahead.ts). */
  forModel?(chatId: number, text: string): string;
  /** The assistant's scratch chat: it may use Nightport's own tools and nothing else. */
  isAssistant?(chatId: number): boolean;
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
  /** This chat's go-ahead code, for its instructions. */
  goAheadCode?(chatId: number): string;
  /** Tests only: how long an idle chat waits for Claude to wake after its last background task. */
  wakeGraceMs?: number;
  /** My about-me and rules, absolute: a change to one always asks (memory-guard.ts). */
  memoryFiles?(): string[];
  /**
   * MCP servers Auto may answer for: Nightport's own and the Settings servers I've trusted. Any
   * other server's tool (mcp__<server>__<tool>, from Settings, Claude's own config or a project's
   * .mcp.json) waits for me, Auto included. Left out (tests): no MCP rule.
   */
  trustedMcpServers?(): string[];
  /**
   * A step that acts on a page in my browser (mcp__browser__click and the like): whether its site
   * lets it go without a card, and what the card says. Null for every other tool.
   */
  browserAct?(tool: string, input: unknown): { allowed: boolean; description: string } | null;
  /**
   * An Android emulator or USB device step (mcp__android_device__*): null for every other tool;
   * else read (no card), a card (never remembered; on Auto only a phone on USB asks, once) or a refusal.
   */
  androidAct?(
    chatId: number,
    tool: string,
    input: unknown,
  ): Promise<
    | { kind: 'read' }
    | { kind: 'card'; description: string; decide?(allow: boolean): void; everyTime?: boolean }
    | { kind: 'refuse'; reason: string }
  > | null;
  /** A chat's step wrote these files: the memory files among them that changed (vault paths). */
  memoryWritten?(files: string[]): string[];
  /** How long Stop waits before the chat counts as stopped anyway (tests shorten it). */
  stopGraceMs?: number;
  /** Optional: a tool call worth recording outside the database (the Wazuh JSONL log). */
  toolEvent?(entry: Record<string, unknown>): void;
  /** What every model is told at a chat's start: about me, my rules, approved notes, its tier's job. */
  preamble(projectId: number, provider: ProviderId): string;
  /** My other projects' folders, which this chat's model may read. */
  projectFolders?(chat: Chat): string[];
  /** The answer tier's tools for a chat whose model is in Tier 1 (Ollama; Claude through the API). */
  tier2Tools?(chat: Chat): Tier2ToolDeps | undefined;
  /** The sign-in folder of a Claude chat's account, or null for the default sign-in. */
  claudeConfigDir?(chat: Chat): string | null;
  /** An API chat's model, connection and key, from its profile. Throws a UserError when it has none. */
  apiTarget?(chat: Chat): ApiTarget;
  /** The folder an API chat may read now (its project access), or null. */
  workspaceRoot?(chat: Chat, cwd: string): string | null;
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

/** How much context each provider gets for a second opinion, in characters (about 4 per token). */
/** At most this much of the chat goes into a recap: its end, when it's longer. */
export const RECAP_MAX = 60_000;

/** The chat so far as text, for a new session after I edited or retried a message. */
export function recapOf(history: { role: 'user' | 'assistant'; content: string }[]): string | undefined {
  if (!history.length) return undefined;
  const me = 'the user'; // shown: who said it, in the recap a model reads
  let text = history.map((h) => `${h.role === 'user' ? me : 'You'}: ${h.content}`).join('\n\n');
  if (text.length > RECAP_MAX) text = `[earlier messages left out]\n\n${text.slice(-RECAP_MAX)}`;
  return (
    'This chat so far. You are picking it up in a new session, because the user edited a message or asked for ' +
    `a new answer; carry on from here:\n\n${text}`
  );
}

/** How long an idle chat waits after its last background task for Claude to wake and read it. */
const WAKE_GRACE_MS = 15_000;
/** How long Stop waits for a session to say it stopped before the chat is freed anyway. */
const STOP_GRACE_MS = 10_000;

const ASK_BUDGET: Record<ProviderId, number> = {
  claude: 400_000,
  codex: 300_000,
  gemini: 600_000,
  ollama: 40_000,
  'claude-api': 400_000,
  api: 200_000,
};

export class ChatManager {
  private readonly live = new Map<number, Live>();
  private readonly sessions = new Map<number, SessionInfo>();
  private readonly board: TaskBoard;
  /** closeAll ran: Nightport is quitting. */
  private closed = false;

  constructor(private readonly deps: ManagerDeps) {
    this.board = new TaskBoard((chatId) => this.deps.emit(chatId, { kind: 'tasks' }));
  }

  /** Every running turn and Claude Code task, and what finished today (11.3). */
  tasks(): TasksSnapshot {
    return this.board.snapshot();
  }

  clearFinished(): void {
    this.board.clearFinished();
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

  snapshot(chatId: number): ChatSnapshot {
    const chat = this.deps.store.getChat(chatId);
    const live = this.live.get(chatId);
    return {
      chat,
      items: this.deps.history.list(chatId),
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
    const items = this.deps.history.list(chatId);
    const at = items.findIndex((i) => i.type === 'message' && i.id === messageId);
    const target = items[at];
    if (!target || target.type !== 'message' || target.author !== 'affluent' || target.held)
      throw new UserError('Only a message you sent can be edited or retried.');
    // Claude's last reply before it, if it came from Claude's current session.
    let resumeAt: string | null = null;
    if (chat.provider === 'claude') {
      const from = this.deps.store.sessionFromOrd(chatId) ?? Number.NEGATIVE_INFINITY;
      for (let k = at - 1; k >= 0; k--) {
        const i = items[k]!;
        if (i.type === 'message' && i.author === 'claude' && i.kind === 'text' && i.providerMessageId) {
          if (i.ord >= from) resumeAt = i.providerMessageId;
          break;
        }
      }
    }
    const attachmentIds = (target.attachments ?? []).map((a) => a.id);
    const removed = this.deps.history.cutFrom(chatId, target.ord);
    this.closeChat(chatId);
    this.branches.set(chatId, { resumeAt });
    // The message sent next starts the model's new session.
    this.deps.store.setSessionFromOrd(chatId, target.ord);
    this.deps.store.clearInterrupted(chatId);
    this.deps.emit(chatId, { kind: 'cut', ord: target.ord });
    this.deps.folders?.writeTranscript(chatId);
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
      .list(chatId)
      .filter((i) => i.type === 'message' && i.author === 'affluent' && !i.held)
      .at(-1);
    if (!mine) throw new UserError('There is nothing to retry yet.');
    const cut = this.cutBack(chatId, mine.id);
    return this.send(chatId, cut.text, cut.attachmentIds);
  }

  // The queue: what I send while a turn runs waits here, then goes as its own turn when the turn
  // ends normally. A turn I stopped, or one that failed, leaves the queue waiting for me.

  private queueChanged(chatId: number): void {
    this.deps.emit(chatId, { kind: 'queue', queue: this.queued(chatId) });
  }

  private get queue(): MessageQueue {
    if (!this.deps.queue) throw new UserError("Messages can't be queued here.");
    return this.deps.queue;
  }

  /** The queue as shown: each message with the files it will take along. */
  private queued(chatId: number): QueuedMessage[] {
    const folders = this.deps.folders;
    return (this.deps.queue?.list(chatId) ?? []).map((q) =>
      q.attachmentIds.length && folders
        ? { ...q, attachments: folders.attachments.unsentOf(chatId, q.attachmentIds) }
        : q,
    );
  }

  enqueue(chatId: number, text: string, attachmentIds: number[] = []): QueuedMessage {
    const item = this.queue.add(chatId, text, attachmentIds);
    this.deps.log.info('message_queued', { chatId, id: item.id });
    this.queueChanged(chatId);
    // The turn may have ended while this was on its way.
    if (!this.isBusy(chatId)) this.sendNext(chatId);
    return item;
  }

  editQueued(id: number, text: string): QueuedMessage {
    const item = this.queue.edit(id, text);
    this.queueChanged(item.chatId);
    return item;
  }

  removeQueued(id: number): void {
    const item = this.queue.take(id);
    this.queueChanged(item.chatId);
  }

  /** Sends the next queued message now, if the chat is free (after I stopped a turn, say). */
  sendNext(chatId: number): void {
    if (!this.deps.queue || this.isBusy(chatId) || this.deps.store.getChat(chatId).pausedAt) return;
    if (this.deps.budgetGuard?.(chatId)) return;
    const item = this.deps.queue.next(chatId);
    if (!item) return;
    this.queueChanged(chatId);
    try {
      this.send(chatId, item.text, item.attachmentIds);
    } catch (e) {
      this.deps.queue.add(chatId, item.text, item.attachmentIds);
      this.queueChanged(chatId);
      this.deps.log.warn('queued_send_failed', { chatId, error: e instanceof Error ? e.message : String(e) });
    }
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
  async sendQueuedNow(id: number): Promise<HistoryItem> {
    const item = this.queue.take(id);
    this.queueChanged(item.chatId);
    try {
      return await this.sendNow(item.chatId, item.text, item.attachmentIds);
    } catch (e) {
      // Back in the queue, at the end, rather than lost.
      this.queue.add(item.chatId, item.text, item.attachmentIds);
      this.queueChanged(item.chatId);
      throw e;
    }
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

  /** Every chat with a turn or background work going: closing or updating now would cut them off. */
  workingChats(): number[] {
    return [...this.live.keys()].filter((id) => this.isWorking(id));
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
      else {
        resume = null;
        recap = recapOf(this.historyFor(chatId, chat.provider, sending));
      }
    }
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
      pending: new Map(),
      studioDecide: new Map(),
      browserAsks: new Set(),
      androidAsks: new Set(),
      session: undefined as unknown as ProviderSession,
    };
    this.live.set(chatId, live);
    try {
      live.session = provider.start({
        cwd: this.cwd(chat),
        model: chat.model,
        effort: chat.effort,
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
        configDir: chat.provider === 'claude' ? (this.deps.claudeConfigDir?.(chat) ?? null) : null,
        denyRules: this.deps.denyRules(),
        // Who may change files is my choice per AI (Settings > Who can edit).
        readOnly: !canEdit(this.deps.store, chat.provider),
        tier2: this.deps.tier2Tools?.(chat),
        history,
        chatFolder,
        // Read after ensure(): a new chat's folder is made inside its sidebar folder's directory.
        listFolder: this.deps.folders?.listFolderOf(this.deps.store.getChat(chatId)) ?? undefined,
        goAheadCode: this.deps.goAheadCode?.(chatId),
        teamRoleNote: formatTeamRole(chat.teamRoleName, chat.teamRolePrompt) || undefined,
        projectFolders: this.deps.projectFolders?.(chat),
        scope: { projectId: chat.projectId, chatId },
        preamble,
        skills: this.deps.skills?.(chat.provider),
        memoryFiles: this.deps.memoryFiles?.() ?? [],
        onEvent: (e) => {
          // A session whose Stop was forced, and that has since been replaced, is no longer heard.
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
      text,
      messageId,
      files.map((f) => ({ name: f.name, path: f.absPath, mime: f.mime, size: f.size })),
    );
    return item;
  }

  /** The turn for a stored message: busy until it's done, and free again if the session refuses it. */
  private startTurn(live: Live, text: string, messageId: string, files: SendAttachment[]): void {
    live.lastReply = undefined;
    this.setBusy(live, true);
    this.deps.store.setRunning(live.chatId, true);
    try {
      live.session.send(this.deps.forModel?.(live.chatId, text) ?? text, messageId, files);
    } catch (e) {
      this.setBusy(live, false);
      this.deps.store.setRunning(live.chatId, false);
      throw e;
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
    this.startTurn(this.ensure(chatId), item.text, item.providerMessageId ?? randomUUID(), []);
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
  pendingCards(): { chatId: number; pending: PermissionRequest[] }[] {
    return [...this.live.values()]
      .filter((l) => l.pending.size > 0)
      .map((l) => ({ chatId: l.chatId, pending: [...l.pending.values()] }));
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
    const live = this.ensure(chatId);
    this.deps.history.release(
      chatId,
      held.map((m) => m.id),
    );
    for (const m of held) {
      const item = this.deps.history.getMessage(chatId, m.id);
      if (item) this.deps.emit(chatId, { kind: 'item', item });
    }
    live.lastReply = undefined;
    this.setBusy(live, true);
    this.deps.store.setRunning(chatId, true);
    const text = held.map((m) => m.text).join('\n\n');
    live.session.send(text, held.at(-1)!.providerMessageId ?? randomUUID(), files);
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
    live.lastReply = undefined;
    this.setBusy(live, true);
    this.deps.store.setRunning(chatId, true);
    live.session.send(item.text, item.providerMessageId ?? randomUUID(), []);
  }

  /**
   * After a rename: the folder follows the title once no turn is running. The session is closed
   * first, because it was started with the old path; the next message resumes it.
   */
  renamed(chatId: number): void {
    this.syncFolder(chatId);
    this.deps.folders?.writeTranscript(chatId);
  }

  private syncFolder(chatId: number): void {
    const folders = this.deps.folders;
    if (!folders || this.isBusy(chatId) || this.board.hasRunning(chatId) || !folders.needsRename(chatId)) return;
    this.closeChat(chatId);
    folders.rename(chatId);
  }

  async interrupt(chatId: number): Promise<void> {
    const live = this.live.get(chatId);
    if (!live?.busy) return;
    live.stopRequested = true;
    // Stop always frees the chat: a session that never says it stopped (a stuck process, a turn the
    // model started itself and never ended) counts as stopped after STOP_GRACE_MS. The deadline starts
    // before the interrupt, which may itself never return.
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

  answerPermission(chatId: number, requestId: string, answer: PermissionAnswer): void {
    const live = this.live.get(chatId);
    const asked = live?.pending.get(requestId);
    const studioDecide = live?.studioDecide.get(requestId);
    live?.studioDecide.delete(requestId);
    if (studioDecide) studioDecide(Boolean(answer.allow));
    if (!live || !live.session.answerPermission(requestId, answer)) {
      if (studioDecide && answer.allow) studioDecide(false);
      // Its session ended or started again (a stop, new settings): the card goes, whatever happens.
      if (live) live.pending.delete(requestId);
      this.deps.emit(chatId, { kind: 'permission-resolved', requestId });
      throw new UserError(
        "That request had already ended (its session stopped or restarted), so it's gone. Ask again if it still needs doing.",
      );
    }
    // A provider that never says it was answered still loses its card.
    if (live.pending.delete(requestId)) this.deps.emit(chatId, { kind: 'permission-resolved', requestId });
    if (live.androidAsks.delete(requestId) && answer.allow) {
      // Auto: that yes opened my phone for this chat. Its other phone cards waiting go too.
      live.androidOpen = true;
      this.deps.log.info('android_opened_for_chat', { chatId });
      for (const id of [...live.androidAsks]) {
        live.androidAsks.delete(id);
        if (!live.pending.has(id)) continue;
        const decide = live.studioDecide.get(id);
        live.studioDecide.delete(id);
        decide?.(true);
        if (live.session.answerPermission(id, { allow: true })) {
          live.pending.delete(id);
          this.deps.emit(chatId, { kind: 'permission-resolved', requestId: id });
        } else decide?.(false);
      }
    }
    if (live.browserAsks.delete(requestId) && answer.allow) {
      // Auto: that yes opened my browser for this chat. Its other browser cards waiting are a yes too.
      live.browserOpen = true;
      this.deps.log.info('browser_opened_for_chat', { chatId });
      for (const id of [...live.browserAsks]) {
        live.browserAsks.delete(id);
        if (live.pending.has(id) && live.session.answerPermission(id, { allow: true })) {
          live.pending.delete(id);
          this.deps.emit(chatId, { kind: 'permission-resolved', requestId: id });
        }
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

  async setOptions(
    chatId: number,
    opts: {
      model?: string | null;
      effort?: EffortLevel | null;
      permissionMode?: ChatPermissionMode;
      allowEdits?: boolean;
    },
  ): Promise<Chat> {
    const { allowEdits, ...rest } = opts;
    if (allowEdits !== undefined) {
      const before = this.deps.store.getChat(chatId);
      if (before.provider !== 'gemini') {
        throw new UserError(
          'Only Gemini chats have an editing switch. Claude asks per change; Codex plans and reviews but never edits; Tier 1 never acts.',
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
    const chat = this.deps.store.setChatOptions(chatId, rest);
    const live = this.live.get(chatId);
    if (live?.session.alive) {
      if (opts.model !== undefined) await live.session.setModel(opts.model);
      if (opts.effort !== undefined) await live.session.setEffort(opts.effort);
      if (opts.permissionMode !== undefined) await live.session.setPermissionMode(opts.permissionMode);
    }
    return chat;
  }

  /**
   * Puts an API chat on another model profile. Its model is the profile's from then on; the
   * session restarts now, or after the current turn, so the next reply uses the new connection.
   */
  setProfile(chatId: number, profileId: string): Chat {
    const before = this.deps.store.getChat(chatId);
    if (before.provider !== 'api') throw new UserError('Only model-profile chats have a profile.');
    const chat = this.deps.store.setChatProfile(chatId, profileId);
    this.deps.store.setChatOptions(chatId, { model: null });
    this.restartWhenFree(chatId);
    return { ...chat, model: null };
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
   * resume with the new settings), and busy ones restart when their turn ends.
   */
  applySettings(): void {
    for (const live of [...this.live.values()]) this.restartWhenFree(live.chatId);
  }

  /** Earlier turns as plain role/content pairs, for providers without their own history. */
  private historyFor(
    chatId: number,
    provider: ProviderId,
    sending?: number,
  ): { role: 'user' | 'assistant'; content: string }[] {
    const out: { role: 'user' | 'assistant'; content: string }[] = [];
    for (const i of this.deps.history.list(chatId)) {
      if (i.type !== 'message' || i.kind === 'error' || i.kind === 'note') continue;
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

  /** Editing turned on or off for an AI: its live chats start again with the new rule (after a turn). */
  editorsChanged(provider: ProviderId): void {
    for (const [chatId, live] of this.live) {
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
    else this.closeChat(chatId);
  }

  /** Free again: no turn and no background task. What waited for that (a restart, a rename) happens. */
  private whenFree(live: Live): void {
    if (live.busy || this.board.hasRunning(live.chatId) || this.live.get(live.chatId) !== live) return;
    if (live.restartAfterTurn) this.closeChat(live.chatId);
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

  closeChat(chatId: number): void {
    const live = this.live.get(chatId);
    if (!live) return;
    clearTimeout(live.freeTimer);
    // Any Studio card still open is cancelled and its lock released before closing.
    for (const decide of live.studioDecide.values()) decide(false);
    live.studioDecide.clear();
    // Its cards go with it: nothing can answer them now.
    for (const requestId of live.pending.keys()) this.deps.emit(chatId, { kind: 'permission-resolved', requestId });
    live.pending.clear();
    live.session.close();
    this.live.delete(chatId);
    this.board.turnEnded(chatId, 'stopped');
    this.board.sessionClosed(chatId);
    this.deps.onTurnEnded?.(chatId, true);
  }

  closeAll(): void {
    // Quitting: a queued message mustn't start after this, with the database about to close.
    this.closed = true;
    for (const id of [...this.live.keys()]) this.closeChat(id);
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

  private setBusy(live: Live, busy: boolean): void {
    live.busy = busy;
    if (busy) {
      live.stopRequested = false;
      live.stopToken = undefined;
      this.board.turnStarted(live.chatId, live.provider);
    } else this.board.turnEnded(live.chatId, live.stopRequested ? 'stopped' : 'done');
    this.deps.emit(live.chatId, { kind: 'busy', busy });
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
    }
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
        this.board.activity(chatId, { kind: 'tool', tool: e.tool });
        const item = h.addToolEvent({ chatId, provider, toolUseId: e.toolUseId, tool: e.tool, input: e.input });
        emit({ kind: 'item', item });
        return;
      }
      case 'tool-end': {
        this.deps.toolEvent?.({ chatId, provider, event: 'tool_end', toolUseId: e.toolUseId, ok: e.ok });
        this.board.activity(chatId, { kind: 'thinking' });
        const item = h.updateToolEvent(chatId, e.toolUseId, { result: e.output, ok: e.ok });
        if (item) emit({ kind: 'item', item });
        // It changed my about-me or rules: the version before is kept, and the chat says so.
        if (item?.type === 'tool' && e.ok && this.deps.memoryWritten) {
          const cwd = this.cwd(this.deps.store.getChat(chatId));
          const files = stepFiles(item.tool, item.input).map((f) => path.resolve(cwd, f));
          const changed = files.length ? this.deps.memoryWritten(files) : [];
          if (changed.length)
            emit({
              kind: 'notice',
              text: `${PROVIDER_NAMES[provider]} changed ${changed.join(' and ')}. The version before is kept in .history, in case you want it back.`,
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
        // A change to my about-me or rules always waits for me: in every mode, with no "Always
        // allow" and no "Allow for this chat" (memory-guard.ts).
        const memory = touchesMemory(e.request.tool, e.request.input, this.deps.memoryFiles?.() ?? [], cwd);
        // A huddle a chat asks for spends the other models' time and my plans: it waits for me too,
        // in every mode, never remembered (chat-huddle.ts).
        const huddle = e.request.tool === CREW_TOOLS.huddle;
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
                // Auto means Auto (the user, 9 Dec: "auto mode is just that ... only ask on start for
                // certain things i.e using plugged in phone, or browser extension"): Android emulator
                // steps go without a card. A phone on USB asks once per chat, at its
                // first step; my yes covers the chat's later phone steps until it closes or leaves
                // Auto (the same rule as my browser). Off Auto, every one of these cards asks.
                const onAuto = this.deps.store.getChat(chatId).permissionMode === 'auto';
                const phone = 'everyTime' in g && g.everyTime === true;
                if (!onAuto) live.androidOpen = false;
                if (onAuto && (!phone || live.androidOpen)) {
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
                  onAuto && phone
                    ? g.description.replace(
                        'A phone on USB asks at every step, looking included, unless the chat is on Auto.',
                        "This chat is on Auto: say yes and it won't ask again for this phone until the chat closes.",
                      )
                    : g.description;
                const request = { ...e.request, canRemember: false, description };
                live.pending.set(request.requestId, request);
                if (g.decide) live.studioDecide.set(request.requestId, g.decide);
                if (onAuto && phone) live.androidAsks.add(request.requestId);
                this.board.activity(chatId, { kind: 'waiting', tool: request.tool });
                emit({ kind: 'permission', request });
                this.deps.notify(
                  'Nightport needs your OK',
                  `${chat.title}: ${PROVIDER_NAMES[provider]} wants to act on your Android device.`,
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
        // card on a site I allowed (never on mail, money or sign-in pages). A chat on Auto asks once,
        // at its first browser step; after my yes its browser steps go, on any page (the user, 9 Dec:
        // "it should only ask the FIRST time ... worse case I can just close the MCP/chrome group").
        const browser = memory || huddle ? null : (this.deps.browserAct?.(e.request.tool, e.request.input) ?? null);
        const auto = chat.permissionMode === 'auto';
        if (!auto) live.browserOpen = false;
        const trusted = this.deps.trustedMcpServers?.();
        const untrusted = !memory && trusted !== undefined && isUntrustedMcp(e.request.tool, trusted);
        // An untrusted server's tool never rides on a file I said "Always allow" for.
        const file =
          memory || huddle || untrusted || browser ? undefined : (requestFile(e.request.input, cwd) ?? undefined);
        // Auto: every other card is a yes (the deny rules still refuse before any card). A file I
        // said "Always allow" for: a yes in any mode. Answered just after, once the session waits.
        const why =
          memory || huddle
            ? null
            : browser
              ? browser.allowed
                ? 'site'
                : auto && live.browserOpen
                  ? 'browser'
                  : null
              : chat.permissionMode === 'auto' && !untrusted
                ? 'auto'
                : file && isAlwaysAllowed(this.deps.store, file)
                  ? 'file'
                  : null;
        if (why) {
          this.deps.log.info('permission_auto_allowed', { chatId, tool: e.request.tool, why });
          queueMicrotask(() => live.session.answerPermission(e.request.requestId, { allow: true }));
          return;
        }
        const request = memory
          ? {
              ...e.request,
              canRemember: false,
              description: `This changes your memory (about-me or rules), which every chat reads. It always asks.${e.request.description ? ` ${e.request.description}` : ''}`,
            }
          : huddle
            ? { ...e.request, canRemember: false }
            : browser
              ? // Never "Allow for this chat" outside Auto: it would let every later click through.
                {
                  ...e.request,
                  canRemember: false,
                  description: auto
                    ? `${browser.description} This chat is on Auto: say yes and it won't ask again for your browser, on any page, until the chat closes. Close Nightport's tab group to stop it.`
                    : browser.description,
                }
              : file
                ? { ...e.request, file }
                : e.request;
        live.pending.set(request.requestId, request);
        if (browser && auto) live.browserAsks.add(request.requestId);
        this.board.activity(chatId, { kind: 'waiting', tool: request.tool });
        emit({ kind: 'permission', request });
        const title = chat.title;
        this.deps.notify(
          'Nightport needs your OK',
          `${title}: ${PROVIDER_NAMES[provider]} wants to use ${e.request.tool}.`,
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
        live.pending.delete(e.requestId);
        live.browserAsks.delete(e.requestId);
        live.androidAsks.delete(e.requestId);
        const studioDecide = live.studioDecide.get(e.requestId);
        if (studioDecide) {
          live.studioDecide.delete(e.requestId);
          if (!e.allowed) studioDecide(false);
        }
        if (asked && live.pending.size === 0) this.board.activity(chatId, { kind: 'tool', tool: asked.tool });
        emit({ kind: 'permission-resolved', requestId: e.requestId });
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
      case 'notice':
        this.deps.log.info('chat_notice', { chatId, text: e.text });
        emit({ kind: 'notice', text: e.text, ...(e.action ? { action: e.action } : {}) });
        return;
      case 'error': {
        this.flushDraft(live);
        if (/no conversation found/i.test(e.message)) h.clearProviderSession(chatId, provider);
        const item = h.addMessage({ chatId, author: 'app', kind: 'error', text: e.message });
        emit({ kind: 'item', item });
        return;
      }
      case 'done': {
        if (live.draft) {
          // Interrupted mid-reply: keep what arrived.
          const item = h.addMessage({
            chatId,
            author: authorOf(provider),
            kind: 'text',
            text: `${live.draft}\n\n*(stopped)*`,
          });
          this.flushDraft(live);
          emit({ kind: 'item', item });
        }
        if (!e.isError && e.reason !== 'interrupted') this.checkProposal(live);
        live.lastReply = undefined;
        if (e.reason === 'interrupted') live.stopRequested = true;
        else if (e.isError && !live.stopRequested) this.board.turnEnded(chatId, 'error');
        this.setBusy(live, false);
        this.deps.store.setRunning(chatId, false);
        this.deps.onTurnEnded?.(chatId, e.reason === 'interrupted' || Boolean(live.stopRequested));
        this.deps.folders?.writeTranscript(chatId);
        // A restart or a rename waits for background tasks too (whenFree, afterTasks).
        this.whenFree(live);
        if (e.reason !== 'interrupted') {
          const title = this.deps.store.getChat(chatId).title;
          this.deps.notify('Nightport', `${title}: ${PROVIDER_NAMES[provider]} finished.`);
        }
        // The next queued message, once this turn has fully wound down. Not after a stop or an error:
        // then the queue waits for me.
        if (!e.isError && e.reason !== 'interrupted')
          setTimeout(() => {
            if (!this.closed) this.sendNext(chatId);
          }, 0);
        return;
      }
    }
  }
}
