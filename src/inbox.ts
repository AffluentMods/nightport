// Sidebar inbox filter and chat snooze helpers: pure functions so sidebar rendering and tests share
// the exact same wake and filter rules.
import type { Chat } from '../electron/shared/types';
import type { ChatActivity } from './components/Sidebar';

export type InboxFilter = 'all' | 'working' | 'needs' | 'snoozed';

/**
 * True while a chat is snoozed and has nothing to ask me. One I snooze while it works stays out of the way with its
 * answer; a turn that starts later wakes it for good (main.ts).
 */
export function isChatSnoozed(
  chat: Pick<Chat, 'snoozedUntil'>,
  activity?: Pick<ChatActivity, 'waiting' | 'quiet'>,
  now = Date.now(),
): boolean {
  if (!chat.snoozedUntil) return false;
  if ((activity?.waiting ?? 0) > 0) return false;
  if (activity?.quiet) return false;
  const until = Date.parse(chat.snoozedUntil);
  return Number.isFinite(until) && until > now;
}

/** ISO UTC timestamp for a snooze preset. */
export function snoozeUntilFor(preset: '1h' | 'tomorrow', now = new Date()): string {
  const d = new Date(now.getTime());
  if (preset === '1h') {
    d.setTime(d.getTime() + 60 * 60_000);
  } else {
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
  }
  return d.toISOString();
}

/** Short human description of when a snoozed chat wakes back up. */
export function formatSnoozeUntil(iso: string, now = new Date()): string {
  const until = new Date(iso);
  if (!Number.isFinite(until.getTime())) return 'Snoozed';
  const sameDay =
    until.getFullYear() === now.getFullYear() &&
    until.getMonth() === now.getMonth() &&
    until.getDate() === now.getDate();
  const time = until.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return `Until ${time}`;
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (
    until.getFullYear() === tomorrow.getFullYear() &&
    until.getMonth() === tomorrow.getMonth() &&
    until.getDate() === tomorrow.getDate()
  ) {
    return `Tomorrow ${time}`;
  }
  const day = until.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `${day} ${time}`;
}

/** Filters chats according to the selected inbox pill. */
export function matchesInboxFilter(
  chat: Chat,
  mode: InboxFilter,
  activity: Record<number, ChatActivity>,
  now = Date.now(),
): boolean {
  const act = activity[chat.id];
  const snoozed = isChatSnoozed(chat, act, now);
  if (mode === 'snoozed') return snoozed;
  // A chat that gives no sign any more isn't working: it waits for a look from me.
  if (mode === 'working') return Boolean((act?.busy && !act.quiet) || (act?.background ?? 0) > 0);
  if (mode === 'needs') return (act?.waiting ?? 0) > 0 || Boolean(act?.quiet);
  return !snoozed;
}
