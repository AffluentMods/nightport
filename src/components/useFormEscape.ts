import { useEffect, useRef } from 'react';
import { confirmDiscard } from './ConfirmDialog';

/**
 * Escape closes an open form and not the page under it (Settings respects preventDefault), and asks
 * first when something in it was changed. `open` is which form is open, null for none.
 */
export function useFormEscape(open: string | null, fields: unknown, what: string, close: () => void): void {
  const now = JSON.stringify(fields);
  const latest = useRef({ now, what, close });
  latest.current = { now, what, close };
  useEffect(() => {
    if (!open) return;
    const opened = latest.current.now;
    let asking = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || asking || document.querySelector('[data-testid="confirm-dialog"]')) return;
      e.preventDefault();
      if (latest.current.now === opened) return latest.current.close();
      asking = true;
      void confirmDiscard(latest.current.what).then((ok) => {
        asking = false;
        if (ok) latest.current.close();
      });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);
}
