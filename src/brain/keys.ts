// The Brain's keys: what counts as typing, and the arrows in a row of choices.
import type { KeyboardEvent } from 'react';

/** Inputs that take no letters: a tick or a slider leaves the page its shortcuts. */
const NO_TEXT = new Set(['checkbox', 'radio', 'range', 'button']);

/** Whether a letter pressed here is a letter written, and no shortcut. */
export function isTyping(target: unknown): boolean {
  const el = target as { tagName?: string; type?: string; isContentEditable?: boolean } | null;
  if (!el?.tagName) return false;
  const tag = el.tagName.toUpperCase();
  if (tag === 'INPUT') return !NO_TEXT.has(el.type ?? 'text');
  return tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

/** Where a key takes me in a row of `count` choices, round at the ends; null for any other key. */
export function arrowTo(key: string, at: number, count: number): number | null {
  if (key === 'ArrowRight' || key === 'ArrowDown') return (at + 1) % count;
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (at + count - 1) % count;
  if (key === 'Home') return 0;
  return key === 'End' ? count - 1 : null;
}

/** On one of a row of buttons where one is picked: the arrows pick the next, and take the focus there. */
export function arrowPick<T>(
  e: KeyboardEvent<HTMLElement>,
  at: number,
  all: readonly T[],
  pick: (choice: T) => void,
): void {
  const to = arrowTo(e.key, at, all.length);
  if (to === null) return;
  e.preventDefault();
  pick(all[to]!);
  (e.currentTarget.parentElement?.children[to] as HTMLElement | undefined)?.focus();
}
