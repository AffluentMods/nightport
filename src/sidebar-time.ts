import { useCallback, useState } from 'react';
import type { Chat } from '../electron/shared/types';

export const SIDEBAR_DEFAULT_PX = 272;
export const SIDEBAR_MIN_PX = 220;
export const SIDEBAR_MAX_PX = 440;
const SIDEBAR_WIDTH_KEY = 'nightport:sidebar-width';

export function clampSidebarWidth(px: number): number {
  return Math.round(Math.min(SIDEBAR_MAX_PX, Math.max(SIDEBAR_MIN_PX, px)));
}

/** Persistent resizable sidebar width (default 272px, clamped to 220..440px). */
export function useSidebarWidth(): [number, (px: number) => void, () => void] {
  const [width, setWidthState] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
      return Number.isFinite(saved) && saved > 0 ? clampSidebarWidth(saved) : SIDEBAR_DEFAULT_PX;
    } catch {
      return SIDEBAR_DEFAULT_PX;
    }
  });

  const setWidth = useCallback((px: number) => {
    const next = clampSidebarWidth(px);
    setWidthState(next);
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(next));
    } catch {
      // Non-fatal if storage is unavailable.
    }
  }, []);

  const resetWidth = useCallback(() => {
    setWidthState(SIDEBAR_DEFAULT_PX);
    try {
      localStorage.removeItem(SIDEBAR_WIDTH_KEY);
    } catch {
      // Non-fatal if storage is unavailable.
    }
  }, []);

  return [width, setWidth, resetWidth];
}

function parseTimestamp(raw: string | null | undefined): number {
  if (!raw) return 0;
  const iso = /[TZ]/.test(raw) ? raw : `${raw.replace(' ', 'T')}Z`;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

/** When something last happened in a chat: its last message, or when it was made. Opening it does not count. */
export function chatRecentTime(chat: Pick<Chat, 'activeAt' | 'createdAt'>): number {
  return Math.max(parseTimestamp(chat.activeAt), parseTimestamp(chat.createdAt));
}

export function isSameLocalDay(ms: number, now: Date): boolean {
  if (!ms) return false;
  const d = new Date(ms);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

/** Splits chats into Today and Earlier buckets, each sorted newest first. */
export function groupChatsByDay<T extends Pick<Chat, 'activeAt' | 'createdAt'>>(
  chats: readonly T[],
  now: Date = new Date(),
): { today: T[]; earlier: T[] } {
  const sorted = [...chats].sort((a, b) => chatRecentTime(b) - chatRecentTime(a));
  const today: T[] = [];
  const earlier: T[] = [];
  for (const chat of sorted) {
    if (isSameLocalDay(chatRecentTime(chat), now)) today.push(chat);
    else earlier.push(chat);
  }
  return { today, earlier };
}
