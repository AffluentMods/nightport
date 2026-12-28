import { useEffect, useState } from 'react';

/** A card that took an answered one's place can't be pressed for this long: a double click answers one. */
const SETTLE_MS = 450;

/** True when cards moved up: one that was there is gone. More at the end move nothing. */
export const cardsMoved = (before: readonly string[], after: readonly string[]) =>
  before.some((key, i) => after[i] !== key) && after.length > 0;

/**
 * For a list of permission cards: true from the first drawing in which one stands where another stood,
 * until a moment later. Put it on a fieldset around them.
 */
export function useCardGuard(keys: readonly string[]): boolean {
  const [settled, setSettled] = useState(keys);
  const now = keys.join('\n');
  const moved = cardsMoved(settled, keys);
  useEffect(() => {
    if (settled.join('\n') === now) return;
    const next = now ? now.split('\n') : [];
    if (!moved) {
      setSettled(next);
      return;
    }
    const t = setTimeout(() => setSettled(next), SETTLE_MS);
    return () => clearTimeout(t);
  }, [settled, now, moved]);
  return moved;
}
