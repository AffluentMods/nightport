import { useEffect, useState } from 'react';

/** Phone-width screens: the sidebar becomes a drawer over the page (see .app.narrow in styles.css). */
export const NARROW_QUERY = '(max-width: 760px)';

export const isNarrow = (): boolean => typeof window !== 'undefined' && window.matchMedia(NARROW_QUERY).matches;

/** True while the page is phone-width; follows rotation and window resizes. */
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
