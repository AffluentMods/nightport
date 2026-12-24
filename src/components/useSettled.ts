import { useEffect, useRef, useState } from 'react';

/**
 * A value that changes with every step, passed on at most every `ms` while `moving`, and at once when
 * it stops: a panel beside a working chat reads the disk now and then, not at each step.
 */
export function useSettled<T>(value: T, moving: boolean, ms = 2500): T {
  const [passed, setPassed] = useState(value);
  const at = useRef(0);
  useEffect(() => {
    const wait = moving ? Math.max(0, at.current + ms - Date.now()) : 0;
    const t = setTimeout(() => {
      at.current = Date.now();
      setPassed(value);
    }, wait);
    return () => clearTimeout(t);
  }, [value, moving, ms]);
  return passed;
}
