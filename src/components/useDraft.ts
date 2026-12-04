// What I've typed and not sent, kept per box (a chat's, a huddle room's) through leaving it and
// closing the app, in this PC's app storage (never sent anywhere until I send it). A draft with
// something that looks like a secret in it is kept in memory only, so it's never written to disk
// unredacted.
import { useEffect, useState } from 'react';
import { redactText } from '../../electron/store/redact';

/** Drafts that look like they hold a secret: kept for this run only, never on disk. */
const memoryDrafts = new Map<string, string>();

function read(key: string): string {
  try {
    return memoryDrafts.get(key) ?? localStorage.getItem(key) ?? '';
  } catch {
    return memoryDrafts.get(key) ?? '';
  }
}

function write(key: string, text: string): void {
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

/** The draft under `key`, and a setter that keeps it. A new key shows that key's own draft. */
export function useDraft(key: string): [string, (text: string) => void] {
  const [entry, setEntry] = useState(() => ({ key, text: read(key) }));
  // The same box showing another chat or room: its own draft, not the last one's.
  const current = entry.key === key ? entry : { key, text: read(key) };
  if (current !== entry) setEntry(current);
  useEffect(() => write(current.key, current.text), [current.key, current.text]);
  // Kept at once too, not only after the next render: sending can swap this box for a new one (a
  // huddle that starts becomes its own room) before that render, and the new box reads the store.
  return [
    current.text,
    (text: string) => {
      write(key, text);
      setEntry({ key, text });
    },
  ];
}
