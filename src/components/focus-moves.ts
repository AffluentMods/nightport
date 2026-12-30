// Where the keyboard goes next: the arrow keys in a list or a row of tabs, and Tab at the edge of a
// dialog drawn as part of the page (a <dialog> keeps it in by itself).

/** The row an arrow key, Home or End goes to from this one; null for any other key. */
export function rowAfterKey(key: string, at: number, count: number): number | null {
  if (count === 0) return null;
  if (key === 'ArrowDown') return Math.min(at + 1, count - 1);
  if (key === 'ArrowUp') return Math.max(at - 1, 0);
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/** The same for tabs in a row, which go round at the ends. */
export function tabAfterKey(key: string, at: number, count: number): number | null {
  if (count === 0) return null;
  if (key === 'ArrowRight') return (at + 1) % count;
  if (key === 'ArrowLeft') return (at - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

const STOPS =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]';

/** Puts the focus on the first (or last) thing in a box that takes it with Tab. */
export function focusEdge(box: HTMLElement | null, edge: 'first' | 'last'): void {
  if (!box) return;
  const stops = [...box.querySelectorAll<HTMLElement>(STOPS)].filter((el) => el.tabIndex >= 0 && el.checkVisibility());
  if (edge === 'last') stops.reverse();
  // Some refuse it (inside a disabled group): the next one takes it.
  for (const el of stops) {
    el.focus();
    if (document.activeElement === el) return;
  }
  box.focus();
}
