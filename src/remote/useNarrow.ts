import { useEffect, useState } from 'react';

/** Narrow windows and phone screens: the sidebar becomes an overlay drawer so main panes stay reachable. */
export const NARROW_QUERY = '(max-width: 860px)';

export const isNarrow = (): boolean => typeof window !== 'undefined' && window.matchMedia(NARROW_QUERY).matches;

/** True while the page fits a media query; follows rotation and window resizes. */
export function useMedia(query: string): boolean {
  const [fits, setFits] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setFits(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return fits;
}

/** True while the page is narrow enough for the overlay sidebar drawer. */
export const useNarrow = (): boolean => useMedia(NARROW_QUERY);
