// Per-chat in-memory reading position for the current desktop session only.
// Stores numeric message/tool IDs and pixel offsets in memory (never message text, DB, disk or Web Storage),
// so every saved position resets cleanly on app close or reload.
import type { HistoryItem } from '../../electron/shared/types';
import { relayedMessages } from '../relayed';
import { huddlePromptOf } from './HuddleFold';

export type AnchorKind = 'message' | 'tool';

export interface ScrollAnchor {
  kind: AnchorKind;
  id: number;
  /** Element top relative to the transcript viewport top (`anchorRect.top - containerRect.top`). */
  offsetPx: number;
  /** Transcript ordering number at capture time, used only as a fallback if the anchor is later removed. */
  ord: number | null;
}

/** Lightweight in-memory identity of the newest transcript state last seen (never stores text). */
export interface LatestSeen {
  /** Identity of the newest transcript item last seen, or null when the chat was empty. */
  last: { kind: AnchorKind; id: number; ord: number } | null;
  /** Number of pending approval/permission cards last seen. */
  pendingCount: number;
  /** Numeric character count of any streaming draft last seen (never stores draft text). */
  draftLength: number;
}

export type ChatReadingPosition =
  | {
      mode: 'spot';
      anchor: ScrollAnchor;
      fallbackScrollTop: number;
      /** Newest transcript identity when the user left this chat, used to detect genuine new arrivals. */
      seen: LatestSeen | null;
      /** Whether the chat already showed unread arrivals ("New messages") when the user left. */
      hadUnread: boolean;
    }
  | {
      mode: 'own-send';
      /** Resolved message ID once seen in transcript items, or null if switched away before IPC round-trip. */
      messageId: number | null;
      /** Highest own-user message ID present before this send began (resolves quick-switch sends). */
      afterMessageId: number | null;
      /** Breathing room (px) from the top of the viewport when returning to the sent message. */
      topInsetPx: number;
      /** Unique token per send attempt so failed/routed sends only cancel their own pending record. */
      token: number;
      /** Newest transcript identity when the send began (fallback baseline if the sent message is later deleted). */
      seen: LatestSeen | null;
    };

/** Default inset from the top of the transcript when returning to the user's own last sent message. */
export const OWN_SEND_TOP_INSET = 16;
/** Maximum number of chats kept in memory during one session (LRU eviction). */
const MAX_TRACKED_CHATS = 500;

const positions = new Map<number, ChatReadingPosition>();
let nextSendToken = 1;

function putPosition(chatId: number, pos: ChatReadingPosition): void {
  // Refresh insertion order for LRU bounding.
  positions.delete(chatId);
  positions.set(chatId, pos);
  if (positions.size > MAX_TRACKED_CHATS) {
    const oldest = positions.keys().next().value;
    if (oldest !== undefined) positions.delete(oldest);
  }
}

export function getReadingPosition(chatId: number): ChatReadingPosition | null {
  return positions.get(chatId) ?? null;
}

export function captureLatestSeen(items: readonly HistoryItem[], pendingCount = 0, draftLength = 0): LatestSeen {
  const newest = items.at(-1);
  return {
    last: newest ? { kind: newest.type, id: newest.id, ord: newest.ord } : null,
    pendingCount: Number.isFinite(pendingCount) ? Math.max(0, pendingCount) : 0,
    draftLength: Number.isFinite(draftLength) ? Math.max(0, draftLength) : 0,
  };
}

function normalizeLatestSeen(seen: LatestSeen | null | undefined): LatestSeen | null {
  if (!seen) return null;
  return {
    last: seen.last ? { kind: seen.last.kind, id: seen.last.id, ord: seen.last.ord } : null,
    pendingCount: Number.isFinite(seen.pendingCount) ? Math.max(0, seen.pendingCount) : 0,
    draftLength: Number.isFinite(seen.draftLength) ? Math.max(0, seen.draftLength) : 0,
  };
}

/**
 * True only when `current` strictly advances past `prev` in transcript order.
 * Returns false for identical items, prepended older pages (tail unchanged), and rewinds/deletions.
 */
export function isNewerTranscriptItem(prev: LatestSeen['last'], current: LatestSeen['last']): boolean {
  if (!current) return false;
  if (!prev) return true;
  if (current.ord !== prev.ord) return current.ord > prev.ord;
  if (current.kind !== prev.kind) return current.id > prev.id || (current.id === prev.id && current.kind === 'tool');
  return current.id > prev.id;
}

/**
 * True when genuine new transcript activity arrived after `prev`: a newer tail item, a growing/new
 * streaming draft, or more pending approval cards. Never triggers on pagination, rewind, or layout shifts.
 */
export function hasNewActivitySince(
  prev: LatestSeen,
  current: {
    items: readonly HistoryItem[];
    draft: string;
    pendingCount: number;
    prevDraft?: string;
  },
): boolean {
  const now = captureLatestSeen(current.items, current.pendingCount, current.draft.length);
  if (isNewerTranscriptItem(prev.last, now.last)) return true;
  if (now.pendingCount > prev.pendingCount) return true;
  if (current.prevDraft !== undefined) return Boolean(current.draft) && current.draft !== current.prevDraft;
  return now.draftLength > prev.draftLength;
}

/**
 * Decides whether restoring `saved` should show the "New messages" pill (`markNew`) instead of the
 * ordinary down-arrow jump button. Preserves existing unread state, flags genuine new arrivals
 * (including replies/spam after a saved own-send), and avoids false positives on unchanged returns,
 * pagination, rewinds, and layout changes.
 */
export function shouldMarkNewOnRestore(
  saved: ChatReadingPosition,
  current: {
    items: readonly HistoryItem[];
    draft: string;
    pendingCount: number;
    target?: { kind: AnchorKind; id: number; exact: boolean } | null;
    gapAfter: number;
    reattachGap: number;
  },
): boolean {
  if (current.gapAfter <= current.reattachGap) return false;
  if (saved.mode === 'spot') {
    if (saved.hadUnread) return true;
    if (!saved.seen) return false;
    return hasNewActivitySince(saved.seen, current);
  }
  let baseline = saved.seen;
  if (current.target?.exact) {
    const ownItem = current.items.find((i) => i.type === current.target!.kind && i.id === current.target!.id);
    if (ownItem) {
      baseline = {
        last: { kind: ownItem.type, id: ownItem.id, ord: ownItem.ord },
        pendingCount: saved.seen?.pendingCount ?? 0,
        draftLength: 0,
      };
    }
  }
  if (!baseline) return false;
  return hasNewActivitySince(baseline, current);
}

export function saveReadingSpot(
  chatId: number,
  anchor: ScrollAnchor,
  fallbackScrollTop: number,
  meta?: { seen?: LatestSeen | null; hadUnread?: boolean },
): void {
  putPosition(chatId, {
    mode: 'spot',
    anchor: {
      kind: anchor.kind,
      id: anchor.id,
      offsetPx: Number.isFinite(anchor.offsetPx) ? anchor.offsetPx : 0,
      ord: anchor.ord,
    },
    fallbackScrollTop: Number.isFinite(fallbackScrollTop) ? Math.max(0, fallbackScrollTop) : 0,
    seen: normalizeLatestSeen(meta?.seen),
    hadUnread: Boolean(meta?.hadUnread),
  });
}

/**
 * Records that the user just submitted their own message at the bottom of `chatId`.
 * Stored immediately before the IPC round-trip so switching chats mid-send still anchors accurately.
 */
export function armOwnSendPosition(
  chatId: number,
  afterMessageId: number | null,
  topInsetPx = OWN_SEND_TOP_INSET,
  seen: LatestSeen | null = null,
): number {
  const token = nextSendToken++;
  putPosition(chatId, {
    mode: 'own-send',
    messageId: null,
    afterMessageId,
    topInsetPx,
    token,
    seen: normalizeLatestSeen(seen),
  });
  return token;
}

/** Attaches the resolved own-sent message ID to an armed send record if still active. */
export function resolveOwnSendPosition(chatId: number, token: number, messageId: number): void {
  const cur = positions.get(chatId);
  if (!cur || cur.mode !== 'own-send' || cur.token !== token) return;
  if (cur.messageId === messageId) return;
  putPosition(chatId, { ...cur, messageId });
}

/** Cancels a pending own-send record if the send failed, produced an operator card, or routed elsewhere. */
export function cancelOwnSendPosition(chatId: number, token: number): void {
  const cur = positions.get(chatId);
  if (cur && cur.mode === 'own-send' && cur.token === token) positions.delete(chatId);
}

export function clearReadingPosition(chatId: number): void {
  positions.delete(chatId);
}

/** Clears every saved position (tests or explicit session reset). */
export function resetChatReadingPositions(): void {
  positions.clear();
  nextSendToken = 1;
}

/**
 * True only for messages the user actually sent themselves, excluding relayed messages from other
 * chats, huddle prompts, automated Nightport messages and system handoff notes.
 */
export function isOwnUserMessage(item: HistoryItem): item is Extract<HistoryItem, { type: 'message' }> {
  if (item.type !== 'message' || item.author !== 'affluent' || item.kind !== 'text') return false;
  if (huddlePromptOf(item) !== null) return false;
  if (relayedMessages(item.text) !== null) return false;
  if (item.text.startsWith('From Nightport:') || item.text.startsWith('[From Nightport:')) return false;
  return true;
}

/** Highest message ID of an actual user-sent message in `items`, or null if none exist. */
export function lastOwnUserMessageId(items: readonly HistoryItem[]): number | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (isOwnUserMessage(item)) return item.id;
  }
  return null;
}

/** Message ID to pass to `useChat(..., reach)` so initial snapshot loads back to a saved anchor. */
export function initialReachForSavedPosition(
  pos: ChatReadingPosition | null,
  focusMessageId?: number | null,
): number | null {
  if (focusMessageId) return focusMessageId;
  if (!pos) return null;
  if (pos.mode === 'spot') return pos.anchor.kind === 'message' ? pos.anchor.id : null;
  return pos.messageId;
}

export type ResolvedTarget =
  | { status: 'found'; kind: AnchorKind; id: number; offsetPx: number; exact: boolean }
  | { status: 'load-to'; kind: AnchorKind; id: number }
  | { status: 'load-more' }
  | { status: 'wait' }
  | { status: 'fallback-scroll'; scrollTop: number }
  | { status: 'none' };

/**
 * Resolves a saved reading position against the currently loaded `items`.
 * - Exact match returns the target item and desired viewport offset.
 * - While an older-page fetch is already in flight (`isLoading: true`), returns `'wait'` so intermediate
 *   rerenders never fall back prematurely or issue duplicate fetches.
 * - Missing older item requests paging when `hasEarlier` and `canLoadMore` allow it.
 * - Exhausted/failed paging or deleted/rewound anchor falls back to the nearest surviving neighbor by `ord`,
 *   or to fallback scrollTop / none.
 */
export function resolveReadingTarget(
  pos: ChatReadingPosition,
  items: readonly HistoryItem[],
  opts: { hasEarlier: boolean; isLoading?: boolean; canLoadMore: boolean },
): ResolvedTarget {
  if (pos.mode === 'own-send') {
    if (pos.messageId !== null) {
      const exact = items.find((i) => i.type === 'message' && i.id === pos.messageId);
      if (exact) return { status: 'found', kind: 'message', id: exact.id, offsetPx: pos.topInsetPx, exact: true };
      if (opts.hasEarlier) {
        if (opts.isLoading) return { status: 'wait' };
        if (opts.canLoadMore) return { status: 'load-to', kind: 'message', id: pos.messageId };
      }
      // Message was deleted or rewound: fall back to the latest surviving own user message if one exists.
      const fallbackId = lastOwnUserMessageId(items);
      if (fallbackId !== null)
        return { status: 'found', kind: 'message', id: fallbackId, offsetPx: pos.topInsetPx, exact: false };
      return { status: 'none' };
    }
    // Quick switch before send round-tripped: find the newest own-user message created after `afterMessageId`.
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]!;
      if (!isOwnUserMessage(item)) continue;
      if (pos.afterMessageId === null || item.id > pos.afterMessageId) {
        return { status: 'found', kind: 'message', id: item.id, offsetPx: pos.topInsetPx, exact: true };
      }
      break;
    }
    if (opts.hasEarlier) {
      if (opts.isLoading) return { status: 'wait' };
      if (opts.canLoadMore) return { status: 'load-more' };
    }
    return { status: 'none' };
  }

  const { anchor } = pos;
  const exact = items.find((i) => i.type === anchor.kind && i.id === anchor.id);
  if (exact) return { status: 'found', kind: anchor.kind, id: anchor.id, offsetPx: anchor.offsetPx, exact: true };

  if (opts.hasEarlier) {
    const oldestOrd = items[0]?.ord ?? null;
    if (anchor.ord === null || oldestOrd === null || oldestOrd > anchor.ord) {
      if (opts.isLoading) return { status: 'wait' };
      if (opts.canLoadMore) return { status: 'load-to', kind: anchor.kind, id: anchor.id };
    }
  }

  // Anchor is unavailable (deleted/cut): fall back to nearest surviving item by ord (preferring at-or-before).
  if (anchor.ord !== null && items.length > 0) {
    let bestBefore: HistoryItem | null = null;
    let bestAfter: HistoryItem | null = null;
    for (const item of items) {
      if (item.ord <= anchor.ord) bestBefore = item;
      else if (bestAfter === null) bestAfter = item;
    }
    const neighbor = bestBefore ?? bestAfter;
    if (neighbor) {
      return {
        status: 'found',
        kind: neighbor.type,
        id: neighbor.id,
        offsetPx: Math.max(0, Math.min(OWN_SEND_TOP_INSET, anchor.offsetPx)),
        exact: false,
      };
    }
  }

  if (pos.fallbackScrollTop > 0 && items.length > 0) {
    return { status: 'fallback-scroll', scrollTop: pos.fallbackScrollTop };
  }
  return { status: 'none' };
}

export interface RestoreAttemptState {
  pending: ChatReadingPosition | null;
  loadsIssued: number;
}

/**
 * Pure paging-aware step used by `ChatPane` (and directly unit-testable): decides whether to wait
 * for an in-flight older snapshot, issue at most one bounded page fetch, or return the final target.
 */
export function stepReadingRestore(
  state: RestoreAttemptState,
  items: readonly HistoryItem[],
  opts: {
    hasEarlier: boolean;
    isLoading: boolean;
    loadFailed: boolean;
    loadTo(target: { kind: AnchorKind; id: number }): void;
    loadMore(): void;
  },
): ResolvedTarget | null {
  const saved = state.pending;
  if (!saved) return null;
  const maxLoads = saved.mode === 'own-send' && saved.messageId === null ? 4 : 1;
  const target = resolveReadingTarget(saved, items, {
    hasEarlier: opts.hasEarlier,
    isLoading: opts.isLoading,
    canLoadMore: !opts.loadFailed && state.loadsIssued < maxLoads,
  });
  if (target.status === 'wait') return target;
  if (target.status === 'load-to') {
    state.loadsIssued += 1;
    opts.loadTo({ kind: target.kind, id: target.id });
    return target;
  }
  if (target.status === 'load-more') {
    state.loadsIssued += 1;
    opts.loadMore();
    return target;
  }
  return target;
}

export interface AnchorElementLike {
  dataset: { mid?: string; tid?: string; tids?: string };
  getBoundingClientRect(): { top: number; bottom: number; height: number };
}

export interface ScrollContainerLike {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  children: ArrayLike<unknown>;
  getBoundingClientRect(): { top: number; bottom: number; height: number };
  querySelector<T = AnchorElementLike>(selector: string): T | null;
}

function isAnchorElementLike(node: unknown): node is AnchorElementLike {
  return (
    typeof node === 'object' &&
    node !== null &&
    'dataset' in node &&
    typeof (node as AnchorElementLike).dataset === 'object' &&
    (node as AnchorElementLike).dataset !== null &&
    'getBoundingClientRect' in node &&
    typeof (node as AnchorElementLike).getBoundingClientRect === 'function'
  );
}

/** Extracts the anchor kind and ID from a top-level transcript DOM element. */
export function parseAnchorElement(el: unknown): { kind: AnchorKind; id: number } | null {
  if (!isAnchorElementLike(el)) return null;
  const mid = el.dataset.mid;
  if (mid) {
    const id = Number(mid);
    return Number.isInteger(id) && id > 0 ? { kind: 'message', id } : null;
  }
  const tids = el.dataset.tids;
  if (tids) {
    const first = Number(tids.trim().split(/\s+/)[0]);
    return Number.isInteger(first) && first > 0 ? { kind: 'tool', id: first } : null;
  }
  return null;
}

/** Finds the rendered DOM element for a resolved anchor inside a transcript scroll container. */
export function findAnchorElement<T = HTMLElement>(
  container: Pick<ScrollContainerLike, 'querySelector'>,
  kind: AnchorKind,
  id: number,
): T | null {
  if (kind === 'message') return container.querySelector<T>(`[data-mid="${id}"]`);
  return container.querySelector<T>(`[data-tids~="${id}"], [data-tid="${id}"]`);
}

/**
 * Captures the topmost visible message or tool-group anchor in `container` using binary search
 * over rendered anchor elements (O(log N) layout reads so scroll handling stays light).
 */
export function captureViewportAnchor(
  container: Pick<ScrollContainerLike, 'children' | 'getBoundingClientRect'>,
  ords?: ReadonlyMap<string, number>,
): ScrollAnchor | null {
  const viewRect = container.getBoundingClientRect();
  if (viewRect.height <= 0) return null;

  const candidates: AnchorElementLike[] = [];
  for (let i = 0; i < container.children.length; i++) {
    const child = container.children[i];
    if (isAnchorElementLike(child) && (child.dataset.mid || child.dataset.tids)) {
      candidates.push(child);
    }
  }
  if (!candidates.length) return null;

  // Binary search for the first element whose bottom extends below the viewport top.
  let lo = 0;
  let hi = candidates.length - 1;
  let pick = candidates.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const rect = candidates[mid]!.getBoundingClientRect();
    if (rect.bottom > viewRect.top + 1) {
      pick = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }

  const el = candidates[pick]!;
  const parsed = parseAnchorElement(el);
  if (!parsed) return null;
  const rect = el.getBoundingClientRect();
  const key = `${parsed.kind === 'tool' ? 't' : 'm'}:${parsed.id}`;
  return {
    kind: parsed.kind,
    id: parsed.id,
    offsetPx: Math.round((rect.top - viewRect.top) * 100) / 100,
    ord: ords?.get(key) ?? null,
  };
}

/** Computes the exact clamped scrollTop placing `anchorEl` at `offsetPx` from `container`'s top. */
export function computeRestoredScrollTop(
  container: Pick<ScrollContainerLike, 'scrollTop' | 'scrollHeight' | 'clientHeight' | 'getBoundingClientRect'>,
  anchorEl: Pick<AnchorElementLike, 'getBoundingClientRect'>,
  offsetPx: number,
): number {
  const cRect = container.getBoundingClientRect();
  const aRect = anchorEl.getBoundingClientRect();
  const raw = container.scrollTop + (aRect.top - cRect.top) - offsetPx;
  const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
  return Math.max(0, Math.min(maxScroll, raw));
}
