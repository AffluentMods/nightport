import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatSnapshot, HistoryItem, UiEvent } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useResync } from '../remote/useResync';

const sameItem = (a: HistoryItem, b: HistoryItem) => a.type === b.type && a.id === b.id;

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
    case 'assistant-did':
    case 'assistant-changed':
    case 'assistant-open':
    case 'tasks':
    case 'plan':
      // Handled by the handoff banner, Needs you, the sidebar counts and Tasks, which load their own state.
      return s;
  }
}

/** Loads a chat and keeps it current from the main process's events. */
export function useChat(chatId: number, onError: (message: string) => void) {
  const [snap, setSnap] = useState<ChatSnapshot | null>(null);
  const buffer = useRef<UiEvent[] | null>([]);

  const resync = useResync();
  const shown = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    buffer.current = [];
    // A resync (the phone was away) keeps what is on screen until the fresh copy arrives.
    if (shown.current !== chatId) setSnap(null);
    shown.current = chatId;
    const off = api.chats.onEvent(({ chatId: id, event }) => {
      if (id !== chatId) return;
      if (buffer.current) buffer.current.push(event);
      else setSnap((s) => (s ? applyEvent(s, event) : s));
    });
    unwrap(api.chats.snapshot({ chatId }))
      .then((s) => {
        if (cancelled) return;
        const pending = buffer.current ?? [];
        buffer.current = null;
        setSnap(pending.reduce(applyEvent, s));
      })
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
      off();
    };
  }, [chatId, onError, resync]);

  const replaceChat = useCallback((chat: ChatSnapshot['chat']) => setSnap((s) => (s ? { ...s, chat } : s)), []);

  return { snap, replaceChat };
}
