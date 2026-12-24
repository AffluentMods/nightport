import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatSnapshot, HistoryItem, UiEvent } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { watchDrafts } from './draftWatch';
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
  const buffer = useRef<UiEvent[] | null>([]);
  const loadingMore = useRef(false);
  const itemCountRef = useRef(0);
  itemCountRef.current = snap?.items.length ?? 0;

  const resync = useResync();
  const shown = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadingMore.current = false;
    buffer.current = [];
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
    const off = api.chats.onEvent(({ chatId: id, event }) => {
      if (id !== chatId) return;
      if (buffer.current) {
        buffer.current.push(event);
        return;
      }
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
    });
    // Its live text, from before the snapshot is asked for (draftWatch.ts).
    const unwatch = watchDrafts([chatId]);
    setFailed(false);
    unwrap(api.chats.snapshot({ chatId, tail: INITIAL_SNAPSHOT_TAIL, ...(reach ? { reach } : {}) }))
      .then((s) => {
        if (cancelled) return;
        const pending = buffer.current ?? [];
        buffer.current = null;
        setSnap(pending.reduce(applyEvent, s));
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setFailed(true);
        onError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
      if (draftTimer !== null) clearTimeout(draftTimer);
      off();
      unwatch();
    };
  }, [chatId, onError, resync, reach, tries]);

  /** Loads the next page of older history when the user scrolls past what is currently loaded. */
  const loadMore = useCallback(
    (step = EARLIER_PAGE_STEP) => {
      if (loadingMore.current) return;
      loadingMore.current = true;
      const nextTail = Math.max(INITIAL_SNAPSHOT_TAIL, itemCountRef.current) + step;
      void unwrap(api.chats.snapshot({ chatId, tail: nextTail }))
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
        .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)))
        .finally(() => {
          loadingMore.current = false;
        });
    },
    [chatId, onError],
  );

  const replaceChat = useCallback((chat: ChatSnapshot['chat']) => setSnap((s) => (s ? { ...s, chat } : s)), []);

  const retry = useCallback(() => setTries((n) => n + 1), []);

  return { snap, replaceChat, loadMore, failed, retry };
}
