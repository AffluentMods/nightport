import { useEffect, useState } from 'react';
import { RESYNC_EVENT } from './bridge';

/**
 * A number that goes up each time the phone reconnects after missing the PC's events. A view that
 * loads state once and then follows events puts it in its effect's dependencies to load again.
 * In Nightport's window it never changes.
 */
export function useResync(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const bump = () => setN((x) => x + 1);
    window.addEventListener(RESYNC_EVENT, bump);
    return () => window.removeEventListener(RESYNC_EVENT, bump);
  }, []);
  return n;
}
