import { useEffect, useState } from 'react';

/** Narrow windows and phone screens: the sidebar becomes an overlay drawer so main panes stay reachable. */
export const NARROW_QUERY = '(max-width: 860px)';

export const isNarrow = (): boolean => typeof window !== 'undefined' && window.matchMedia(NARROW_QUERY).matches;

/** True while the page is narrow enough for the overlay sidebar drawer; follows rotation and window resizes. */
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(isNarrow);
  useEffect(() => {
    const mq = window.matchMedia(NARROW_QUERY);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}
