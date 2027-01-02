import type { ReactNode } from 'react';
import { useCardGuard } from './useCardGuard';

/**
 * Around permission cards that stand above each other, by their keys in that order: when one goes and the next takes
 * its place, none can be pressed for a moment.
 */
export function CardGuard({ keys, label, children }: { keys: readonly string[]; label: string; children: ReactNode }) {
  const settling = useCardGuard(keys);
  // It stays while there is no card: it has to know what stood here before.
  if (!keys.length) return null;
  return (
    <fieldset className="card-guard" disabled={settling} aria-label={label}>
      {children}
    </fieldset>
  );
}
