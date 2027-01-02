// What the demo knows right now, in this tab's memory only, and the events the page listens to.
import type {
  Chat,
  ChatEventEnvelope,
  ChatSnapshot,
  HistoryItem,
  PermissionRequest,
  ProviderId,
  QueuedMessage,
  RunningTurn,
  Team,
  TurnActivity,
  UiEvent,
} from '../../electron/shared/types';
import type { CompareRun } from '../../electron/shared/compare';
import { riskOf } from '../../electron/shared/risk';
import type { Change } from './diffs';
import type { Run } from './player';
import { chatOf, finishedChats, stamp } from './world';

interface Live {
  chat: Chat;
  items: HistoryItem[];
  busy: boolean;
  draft: string;
  pending: PermissionRequest[];
  turn: RunningTurn | null;
  /** What it changed in the project's files, for the Changes panel. */
  changes: Change[];
}

export const live = new Map<number, Live>();
export const teams: Team[] = [];
export const compares: (CompareRun & { changes: Record<number, Change[]> })[] = [];
export const answered: {
  chatId: number;
  request: PermissionRequest;
  allowed: boolean;
  at: number;
}[] = [];
export const commits: { sha: string; subject: string }[] = [];

let nextId = 5000;
let seq = 0;
const listeners = new Set<(e: ChatEventEnvelope) => void>();

export const fresh = (): number => ++nextId;
export const onEvent = (listener: (e: ChatEventEnvelope) => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export function emit(chatId: number, event: UiEvent): void {
  const envelope = { chatId, event, seq: ++seq };
  for (const l of [...listeners]) l(envelope);
}

const put = (chat: Chat, items: HistoryItem[] = []): Live => {
  const l: Live = { chat, items, busy: false, draft: '', pending: [], turn: null, changes: [] };
  live.set(chat.id, l);
  return l;
};
for (const { chat, items } of finishedChats()) put(chat, items);

export const chats = (): Chat[] => [...live.values()].map((l) => l.chat);
/** A new chat that was left empty goes by itself, and its row may still be there for a moment. */
export const GONE = 'That chat is not part of the demo any more.';
export const mustChat = (id: number): Live => {
  const l = live.get(id);
  if (!l) throw new Error(GONE);
  return l;
};
export const changed = (): void => emit(0, { kind: 'chats-changed', projectIds: [1] });

/** A new chat in the list, or the one that is there already, emptied. */
export function makeChat(c: Pick<Chat, 'id' | 'title' | 'provider'> & Partial<Chat>): Live {
  const had = live.get(c.id);
  const l = put(chatOf(c));
  if (had) emit(c.id, { kind: 'cut', ord: 0 });
  changed();
  return l;
}

export function setChat(id: number, to: Partial<Chat>): Chat {
  const l = mustChat(id);
  l.chat = { ...l.chat, ...to };
  emit(id, { kind: 'chat', chat: l.chat });
  return l.chat;
}

const ordAfter = (l: Live): number => (l.items.at(-1)?.ord ?? 0) + 1;

export function addItem(chatId: number, item: HistoryItem): void {
  const l = mustChat(chatId);
  const at = l.items.findIndex((i) => i.type === item.type && i.id === item.id);
  if (at >= 0) l.items[at] = item;
  else l.items.push(item);
  l.chat = { ...l.chat, activeAt: stamp() };
  emit(chatId, { kind: 'item', item });
}

export function addMessage(chatId: number, by: 'me' | 'ai' | 'demo', text: string): number {
  const l = mustChat(chatId);
  const id = fresh();
  addItem(chatId, {
    type: 'message',
    id,
    ord: ordAfter(l),
    author: by === 'me' ? 'affluent' : by === 'demo' ? 'app' : (l.chat.provider as 'claude' | 'codex' | 'gemini'),
    model: null,
    kind: by === 'demo' ? 'note' : 'text',
    text,
    // What the Undo button under a message of yours looks for.
    providerMessageId: by === 'me' ? `m${id}` : null,
    createdAt: stamp(),
  });
  return id;
}

export function setBusy(chatId: number, busy: boolean): void {
  const l = mustChat(chatId);
  l.busy = busy;
  const now = Date.now();
  l.turn = busy
    ? {
        chatId,
        provider: l.chat.provider,
        startedAt: now,
        activity: { kind: 'thinking' },
        activitySince: now,
        toolUses: 0,
      }
    : null;
  emit(chatId, { kind: 'busy', busy });
  emit(chatId, { kind: 'tasks' });
}

function doing(l: Live, activity: TurnActivity): void {
  if (!l.turn) return;
  l.turn = {
    ...l.turn,
    activity,
    activitySince: Date.now(),
    toolUses: l.turn.toolUses + (activity.kind === 'tool' ? 1 : 0),
  };
  emit(l.chat.id, { kind: 'tasks' });
}

/** The AI writes: the words come in as a draft, and then stand in the chat. */
export async function say(run: Run, chatId: number, text: string): Promise<void> {
  const l = mustChat(chatId);
  doing(l, { kind: 'writing' });
  await run.type(text, (part) => {
    l.draft += part;
    emit(chatId, { kind: 'draft', text: part });
  });
  l.draft = '';
  emit(chatId, { kind: 'draft-clear' });
  addMessage(chatId, 'ai', text);
}

interface Step {
  tool: string;
  input: Record<string, unknown>;
  result: string;
  ms?: number;
  /** It asks first; what is said there in plain words. */
  ask?: string;
  /** Told of the yes, before it runs. */
  allowed?(): void;
}

const decisions = new Map<string, (allow: boolean) => void>();

/** One step of the AI's work. It waits for a yes where the app would. False: the visitor said no. */
export async function step(run: Run, chatId: number, s: Step): Promise<boolean> {
  const l = mustChat(chatId);
  const id = fresh();
  const toolUseId = `t${id}`;
  const item = {
    type: 'tool' as const,
    id,
    ord: ordAfter(l),
    provider: l.chat.provider as ProviderId,
    toolUseId,
    tool: s.tool,
    input: s.input,
    decision: 'auto' as 'auto' | 'allowed' | 'denied',
    result: null as string | null,
    ok: null as boolean | null,
    createdAt: stamp(),
  };
  if (s.ask) {
    const risk = riskOf(s.input);
    const request: PermissionRequest = {
      requestId: `r${id}`,
      toolUseId,
      tool: s.tool,
      input: s.input,
      description: s.ask,
      canRemember: true,
      ...(risk ? { risk } : {}),
    };
    run.mine();
    l.pending.push(request);
    doing(l, { kind: 'waiting', tool: s.tool });
    emit(chatId, { kind: 'permission', request });
    const allow = await new Promise<boolean>((done) => decisions.set(request.requestId, done));
    if (run.over) return false;
    item.decision = allow ? 'allowed' : 'denied';
    if (!allow) {
      addItem(chatId, { ...item, ok: false, result: 'You said no, so this did not run.' });
      return false;
    }
    s.allowed?.();
  }
  doing(l, { kind: 'tool', tool: s.tool });
  addItem(chatId, item);
  await run.wait(s.ms ?? 900);
  addItem(chatId, { ...item, ok: true, result: s.result });
  doing(l, { kind: 'thinking' });
  return true;
}

export function answer(chatId: number, requestId: string, allow: boolean): void {
  const l = mustChat(chatId);
  const request = l.pending.find((p) => p.requestId === requestId);
  if (!request) return;
  l.pending = l.pending.filter((p) => p !== request);
  answered.unshift({ chatId, request, allowed: allow, at: Date.now() });
  emit(chatId, { kind: 'permission-resolved', requestId, toolUseId: request.toolUseId, allowed: allow });
  decisions.get(requestId)?.(allow);
  decisions.delete(requestId);
}

/** A script was left: what it had going on stops, as if it was stopped by hand. */
export function quiet(): void {
  for (const l of live.values()) {
    for (const p of [...l.pending]) answer(l.chat.id, p.requestId, false);
    if (l.draft) {
      l.draft = '';
      emit(l.chat.id, { kind: 'draft-clear' });
    }
    if (l.busy) setBusy(l.chat.id, false);
  }
}

export function snapshot(chatId: number, tail?: number): ChatSnapshot {
  // Ask Nightport keeps a chat of its own, which has nothing in it here.
  const l = live.get(chatId) ?? (chatId === ASSISTANT ? blank : mustChat(chatId));
  const items = tail && l.items.length > tail ? l.items.slice(-tail) : l.items;
  const words = l.items.reduce((n, i) => n + (i.type === 'message' ? i.text.length : 400), 0);
  return {
    chat: l.chat,
    items: [...items],
    hasEarlier: items.length < l.items.length,
    interrupted: false,
    busy: l.busy,
    draft: l.draft,
    pending: [...l.pending],
    session: { credential: null, model: null, version: null },
    usage: {
      inputTokens: 1200 + words,
      outputTokens: Math.round(words / 4),
      costUsd: 0,
      contextUsed: 9000 + words,
      contextMax: 200_000,
    },
    notice: null,
    queue: [] as QueuedMessage[],
    seq,
  };
}

/** Ask Nightport's own chat: events that open a page come from it. */
export const ASSISTANT = 900;
const blank: Live = {
  chat: chatOf({ id: ASSISTANT, title: 'Ask Nightport', provider: 'claude' }),
  items: [],
  busy: false,
  draft: '',
  pending: [],
  turn: null,
  changes: [],
};

/** Shows a chat, or one of the app's pages, the way Ask Nightport does. */
export const open = (to: { chatId: number } | { page: string }): void =>
  emit(ASSISTANT, {
    kind: 'assistant-open',
    chatId: 'chatId' in to ? to.chatId : null,
    projectId: 'chatId' in to ? 1 : null,
    page: 'page' in to ? to.page : null,
  });

/** Everything uncommitted in the project itself: what its chats changed there. */
export const uncommitted = (): Change[] => [
  ...new Map(
    [...live.values()].filter((l) => !l.chat.worktreePath).flatMap((l) => l.changes.map((c) => [c.path, c] as const)),
  ).values(),
];
