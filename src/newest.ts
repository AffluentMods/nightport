import { useCallback, useRef } from 'react';

/**
 * Numbers what is asked for. The function each ask gets back says whether it's still the last one: a big file
 * asked for first can arrive after the small one clicked next, or when I have closed the viewer again.
 */
export function useNewest(): () => () => boolean {
  const asked = useRef(0);
  return useCallback(() => {
    const mine = ++asked.current;
    return () => mine === asked.current;
  }, []);
}
