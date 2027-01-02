// What stands under the last answer in a folder without Git: what the saved copies know of it, and whether I looked
// at it already ("Keep changes"). Keeping only puts the line away: the files and the copies stay as they are.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AnswerChanges, AnswerFile } from '../../../electron/shared/types';
import { undoCalls, whyNotKept } from './undoCalls';

/** What was kept last in a chat: the message and its turn. An answer that goes on by itself is new again. */
const keptKey = (chatId: number) => `nightport:kept:${chatId}`;
const markOf = (messageId: number, turn: number | null) => `${messageId}:${turn ?? ''}`;
const readKept = (chatId: number): string => {
  try {
    return localStorage.getItem(keptKey(chatId)) ?? '';
  } catch {
    return '';
  }
};

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** How many names one sentence holds. */
const NAMES = 3;
const listed = (names: readonly string[]) =>
  names.length > NAMES ? `${names.slice(0, NAMES).join(', ')} and ${names.length - NAMES} more` : names.join(', ');

/** What a person should know of these files before Undo, in sentences. */
export function answerNotes(files: readonly AnswerFile[], name: (n: string) => string, chat: (n: string) => string) {
  const out: string[] = [];
  const stays = files.filter((f) => f.stays !== null);
  if (stays.length === 1)
    out.push(`Undo can't take back ${name(stays[0]!.name)}, because ${whyNotKept(stays[0]!.stays!)}.`);
  else if (stays.length) out.push(`Undo can't take back ${listed(stays.map((f) => name(f.name)))}: no saved copy.`);
  const maybe = files.filter((f) => f.chats.length > 0);
  if (maybe.length) {
    const who = [...new Set(maybe.flatMap((f) => f.chats))].map((c) => `"${chat(c)}"`);
    out.push(`${listed(who)} worked here too: ${listed(maybe.map((f) => name(f.name)))} may be from there.`);
  }
  return out;
}

export const changedWords = (n: number) => `See what changed in ${count(n, 'file')}`;
/** A page that can be shown beside the chat. */
export const isPage = (f: AnswerFile) => f.kind !== 'deleted' && /\.html?$/i.test(f.name);

export interface AnswerCopies {
  messageId: number;
  files: AnswerFile[];
  /** Nothing was saved before this answer. */
  none: boolean;
  keep(): void;
  /** "Keep changes" was pressed just now. */
  justKept: boolean;
  /** At least one of its files has a copy to go back to. */
  canUndo: boolean;
}

/**
 * The last answer's changes from the saved copies. Null where Git knows better, while an AI is at work, when there is
 * nothing left to say, and after Keep. `again` changes when files may have moved.
 */
export function useAnswerCopies(chatId: number, messageId: number | null, on: boolean, again: string) {
  const [found, setFound] = useState<{ chatId: number; messageId: number; changes: AnswerChanges } | null>(null);
  const [kept, setKept] = useState(() => ({ chatId, mark: readKept(chatId), now: false }));
  if (kept.chatId !== chatId) setKept({ chatId, mark: readKept(chatId), now: false });
  const wanted = useRef('');
  const asked = on && messageId !== null ? `${chatId}:${messageId}` : '';
  wanted.current = asked;
  const load = useCallback(async () => {
    const calls = undoCalls();
    if (!asked || !calls || messageId === null) return;
    const r = await calls.answer({ chatId, messageId });
    if (wanted.current === asked) setFound(r.ok ? { chatId, messageId, changes: r.data } : null);
  }, [asked, chatId, messageId]);
  useEffect(() => void load(), [load, again]);
  useEffect(() => {
    if (!asked) return;
    const off = undoCalls()?.onChanged((m) => m.chatId === chatId && void load());
    // Files change outside of a chat too.
    const back = () => void load();
    window.addEventListener('focus', back);
    return () => {
      off?.();
      window.removeEventListener('focus', back);
    };
  }, [asked, chatId, load]);

  return useMemo((): AnswerCopies | null => {
    if (!asked || !found || found.chatId !== chatId || found.messageId !== messageId) return null;
    const { state, turn, files } = found.changes;
    if (state === 'running') return null;
    const mark = markOf(found.messageId, turn);
    const isKept = kept.chatId === chatId && kept.mark === mark;
    if (state === 'ready' && !files.length) return null;
    if (isKept && !kept.now) return null;
    return {
      messageId: found.messageId,
      files: isKept ? [] : files,
      none: state === 'no copies',
      justKept: isKept,
      canUndo: files.some((f) => f.stays === null),
      keep: () => {
        try {
          localStorage.setItem(keptKey(chatId), mark);
        } catch {
          // It comes back with the next start.
        }
        setKept({ chatId, mark, now: true });
      },
    };
  }, [asked, chatId, found, kept, messageId]);
}
