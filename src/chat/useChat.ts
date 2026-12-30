import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatSnapshot, HistoryItem, UiEvent } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { watchDrafts } from './draftWatch';
import { followChat } from './follow';
import { useResync } from '../remote/useResync';

const sameItem = (a: HistoryItem, b: HistoryItem) => a.type === b.type && a.id === b.id;

/** Initial snapshot tail when opening a chat directly (older items load on demand when scrolling up). */
export const INITIAL_SNAPSHOT_TAIL = 180;
/** How many additional older items each scroll-up page loads from SQLite (avoids loading 5,000+ at once). */
export const EARLIER_PAGE_STEP = 200;
/** Batch streaming draft tokens (~20 fps) so rapid token bursts don't re-parse Markdown 100x/sec. */
const DRAFT_BATCH_MS = 48;

export function applyEvent(s: ChatSnapshot, e: UiEvent): ChatSnapshot {
  switch (e.kind) {
    case 'item': {
      const i = s.items.findIndex((x) => sameItem(x, e.item));
      const items = i >= 0 ? s.items.map((x, j) => (j === i ? e.item : x)) : [...s.items, e.item];
      return { ...s, items: items.sort((a, b) => a.ord - b.ord || a.id - b.id) };
    }
    case 'draft':
      return { ...s, draft: s.draft + e.text };
    case 'draft-clear':
      return { ...s, draft: '' };
    case 'permission':
      return s.pending.some((p) => p.requestId === e.request.requestId)
        ? s
        : { ...s, pending: [...s.pending, e.request] };
    case 'permission-resolved':
      return { ...s, pending: s.pending.filter((p) => p.requestId !== e.requestId) };
    case 'busy':
      return {
        ...s,
        busy: e.busy,
        draft: e.busy ? s.draft : '',
        interrupted: e.busy ? false : s.interrupted,
        notice: e.busy ? null : s.notice,
        noticeAction: e.busy ? null : s.noticeAction,
      };
    case 'usage':
      return { ...s, usage: e.usage };
    case 'session':
      return { ...s, session: e.session };
    case 'notice':
      return { ...s, notice: e.text, noticeAction: e.action ?? null };
    case 'chat':
      return { ...s, chat: e.chat };
    case 'queue':
      return { ...s, queue: e.queue };
    case 'cut':
      return { ...s, items: s.items.filter((i) => i.ord < e.ord), draft: '', interrupted: false };
    case 'handoffs':
    case 'schedules':
    case 'deliverables':
    case 'team':
    case 'assistant-did':
    case 'assistant-changed':
    case 'assistant-open':
    case 'chats-changed':
    case 'tasks':
    case 'plan':
      // Handled by the handoff banner, Needs you, the sidebar counts and Tasks, which load their own state.
      return s;
  }
}

/**
 * Loads a chat and keeps it current from the main process's events. `reach` is a message that must be on
 * the page, however far back (a search result I opened).
 */
export function useChat(chatId: number, onError: (message: string) => void, reach: number | null = null) {
  const [snap, setSnap] = useState<ChatSnapshot | null>(null);
  /** It couldn't be read: said in place, with Try again. */
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  /** Increments after every older-page snapshot completes (whether it added items, matched nothing, or failed). */
  const [loadEpoch, setLoadEpoch] = useState(0);
  const loadingMore = useRef(false);
  const lastLoadFailed = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /** An item asked for while older ones were on their way (loadTo). */
  const nextTo = useRef<{ kind: 'message' | 'tool'; id: number } | null>(null);
  const itemsRef = useRef<HistoryItem[]>([]);
  itemsRef.current = snap?.items ?? [];

  const resync = useResync();
  const shown = useRef<number | null>(null);

  useEffect(() => {
    loadingMore.current = false;
    lastLoadFailed.current = false;
    nextTo.current = null;
    let pendingDraft = '';
    let draftTimer: ReturnType<typeof setTimeout> | null = null;

    const flushDraftChunk = () => {
      if (draftTimer !== null) {
        clearTimeout(draftTimer);
        draftTimer = null;
      }
      if (!pendingDraft) return;
      const chunk = pendingDraft;
      pendingDraft = '';
      setSnap((s) => (s ? applyEvent(s, { kind: 'draft', text: chunk }) : s));
    };

    // A resync (the phone was away) keeps what is on screen until the fresh copy arrives.
    if (shown.current !== chatId) setSnap(null);
    shown.current = chatId;
    const onEvent = (event: UiEvent) => {
      if (event.kind === 'draft') {
        pendingDraft += event.text;
        draftTimer ??= setTimeout(flushDraftChunk, DRAFT_BATCH_MS);
        return;
      }
      // Flush any buffered streaming text before applying a structural event so ordering stays exact.
      if (pendingDraft) {
        const chunk = pendingDraft;
        pendingDraft = '';
        if (draftTimer !== null) {
          clearTimeout(draftTimer);
          draftTimer = null;
        }
        setSnap((s) => (s ? applyEvent(applyEvent(s, { kind: 'draft', text: chunk }), event) : s));
        return;
      }
      setSnap((s) => (s ? applyEvent(s, event) : s));
    };
    // Its live text, from before the snapshot is asked for (draftWatch.ts).
    const unwatch = watchDrafts([chatId]);
    setFailed(false);
    const off = followChat(
      { chatId, tail: INITIAL_SNAPSHOT_TAIL, ...(reach ? { reach } : {}) },
      {
        state: setSnap,
        event: onEvent,
        failed: (e) => {
          setFailed(true);
          onError(e instanceof Error ? e.message : String(e));
        },
      },
    );
    return () => {
      if (draftTimer !== null) clearTimeout(draftTimer);
      off();
      unwatch();
    };
  }, [chatId, onError, resync, reach, tries]);

  /** Reads older history: `step` more of it, or all of it back to one message or tool step. */
  const loadOlder = useCallback(
    (step: number, to?: { kind: 'message' | 'tool'; id: number }) => {
      loadingMore.current = true;
      lastLoadFailed.current = false;
      const tail = Math.max(INITIAL_SNAPSHOT_TAIL, itemsRef.current.length) + step;
      const reachArgs = to ? (to.kind === 'tool' ? { reachTool: to.id } : { reach: to.id }) : {};
      void unwrap(api.chats.snapshot({ chatId, tail, ...reachArgs }))
        .then((pageSnap) => {
          setSnap((cur) => {
            if (!cur || cur.chat.id !== pageSnap.chat.id) return cur;
            // What is already on screen is newer than the fetched copy (a tool's result or a decision may
            // have arrived while it was fetched): keep it, and take only the older items from the copy.
            const key = (i: HistoryItem) => `${i.type}:${i.id}`;
            const onScreen = new Set(cur.items.map(key));
            const older = pageSnap.items.filter((i) => !onScreen.has(key(i)));
            const items = older.length
              ? [...older, ...cur.items].sort((a, b) => a.ord - b.ord || a.id - b.id)
              : cur.items;
            return { ...cur, items, hasEarlier: Boolean(pageSnap.hasEarlier) };
          });
        })
        .catch((e: unknown) => {
          lastLoadFailed.current = true;
          onError(e instanceof Error ? e.message : String(e));
        })
        .finally(() => {
          loadingMore.current = false;
          const next = nextTo.current;
          nextTo.current = null;
          if (next !== null) loadTo.current(next);
          if (mounted.current) setLoadEpoch((n) => n + 1);
        });
    },
    [chatId, onError],
  );
  /** Loads the next page of older history when the user scrolls past what is currently loaded. */
  const loadMore = useCallback(
    (step = EARLIER_PAGE_STEP) => {
      if (!loadingMore.current) loadOlder(step);
    },
    [loadOlder],
  );
  /** Loads as far back as one message or tool step, when it isn't here yet (Ctrl+F found it). */
  const loadTo = useRef((_target: { kind: 'message' | 'tool'; id: number }): void => undefined);
  loadTo.current = (target) => {
    if (itemsRef.current.some((i) => i.type === target.kind && i.id === target.id)) return;
    if (loadingMore.current) nextTo.current = target;
    else loadOlder(0, target);
  };

  const replaceChat = useCallback((chat: ChatSnapshot['chat']) => setSnap((s) => (s ? { ...s, chat } : s)), []);

  const retry = useCallback(() => setTries((n) => n + 1), []);

  return { snap, replaceChat, loadMore, loadTo, loadingMore, loadEpoch, lastLoadFailed, failed, retry };
}
