// What I've typed and not sent, kept per box (a chat's, a huddle room's) through leaving it and
// closing the app, in this PC's app storage (never sent anywhere until I send it). A draft with
// something that looks like a secret in it is kept in memory only, so it's never written to disk
// unredacted.
import { useEffect, useState } from 'react';
import { redactText } from '../../electron/store/redact';

/** Live in-memory draft per key so switching boxes or typing never waits on disk or regexes. */
const liveDrafts = new Map<string, string>();
/** Drafts that look like they hold a secret: kept for this run only, never on disk. */
const memoryDrafts = new Map<string, string>();
/** Pending debounced persistence timers so fast typing doesn't run 8 regexes + localStorage per key. */
const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();

const PERSIST_DELAY_MS = 350;

function read(key: string): string {
  const live = liveDrafts.get(key);
  if (live !== undefined) return live;
  const mem = memoryDrafts.get(key);
  if (mem !== undefined) return mem;
  try {
    const stored = localStorage.getItem(key) ?? '';
    if (stored) liveDrafts.set(key, stored);
    return stored;
  } catch {
    return '';
  }
}

function persistNow(key: string, text: string): void {
  const t = pendingTimers.get(key);
  if (t !== undefined) {
    clearTimeout(t);
    pendingTimers.delete(key);
  }
  const secret = Boolean(text) && redactText(text).redacted;
  if (secret) memoryDrafts.set(key, text);
  else memoryDrafts.delete(key);
  try {
    if (text && !secret) localStorage.setItem(key, text);
    else localStorage.removeItem(key);
  } catch {
    // Storage unavailable: the draft is kept in memory only.
    if (text) memoryDrafts.set(key, text);
  }
}

/** Flushes one or all debounced drafts to storage immediately (used on unload and unmount). */
export function flushDraft(key?: string): void {
  if (key !== undefined) {
    if (!pendingTimers.has(key)) return;
    persistNow(key, liveDrafts.get(key) ?? '');
    return;
  }
  for (const k of Array.from(pendingTimers.keys())) {
    persistNow(k, liveDrafts.get(k) ?? '');
  }
}

function schedulePersist(key: string, text: string): void {
  liveDrafts.set(key, text);
  // Clearing a draft (after sending) writes immediately so a reload never brings a sent message back.
  if (!text) {
    persistNow(key, '');
    return;
  }
  const prev = pendingTimers.get(key);
  if (prev !== undefined) clearTimeout(prev);
  pendingTimers.set(
    key,
    setTimeout(() => {
      pendingTimers.delete(key);
      persistNow(key, liveDrafts.get(key) ?? '');
    }, PERSIST_DELAY_MS),
  );
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => flushDraft());
  window.addEventListener('pagehide', () => flushDraft());
}

/** A chat's message box draft, under this key. */
export const chatDraftKey = (chatId: number) => `nightport:draft:${chatId}`;

/** Whether something is written and not sent under this key. */
export const hasStoredDraft = (key: string): boolean => Boolean(read(key).trim());

const listeners = new Set<(key: string) => void>();

/** Adds text to a box's draft from elsewhere (a log line from the Device panel), on its own paragraph. */
export function appendToDraft(key: string, text: string): void {
  changeDraft(key, (was) => {
    const cur = was.replace(/\s+$/, '');
    return cur ? `${cur}\n\n${text}` : text;
  });
}

/** Changes a box's draft from elsewhere; the box shows it at once. */
export function changeDraft(key: string, change: (text: string) => string): void {
  const next = change(read(key));
  liveDrafts.set(key, next);
  persistNow(key, next);
  for (const l of listeners) l(key);
}

/** The draft under `key`, and a setter that keeps it. A new key shows that key's own draft. */
export function useDraft(key: string): [string, (text: string) => void] {
  const [entry, setEntry] = useState(() => ({ key, text: read(key) }));
  // The same box showing another chat or room: its own draft, not the last one's.
  const current = entry.key === key ? entry : { key, text: read(key) };
  if (current !== entry) setEntry(current);
  // Text added from elsewhere shows at once; flush pending debounce when leaving this box.
  useEffect(() => {
    const l = (k: string) => {
      if (k === key) setEntry({ key, text: read(key) });
    };
    listeners.add(l);
    return () => {
      listeners.delete(l);
      flushDraft(key);
    };
  }, [key]);
  // Kept in memory immediately (so a quick chat/huddle swap sees it at once) and persisted on a
  // short debounce so typing never blocks on regex redaction or synchronous localStorage I/O.
  return [
    current.text,
    (text: string) => {
      schedulePersist(key, text);
      setEntry({ key, text });
    },
  ];
}
