import { useRef, type KeyboardEvent, type MouseEvent, type RefObject, type SyntheticEvent } from 'react';
import { confirmDiscard } from './ConfirmDialog';

/**
 * Closing a dialog without losing what I wrote in it: Escape, the X and a click on the shade ask first
 * while there is something to lose. A drag that starts inside and ends on the shade isn't a click on it.
 */
export function useSafeClose(
  dialog: RefObject<HTMLDialogElement | null>,
  o: {
    /** What would be lost, as "this draft"; null when there is nothing to lose. */
    losing: string | null;
    /** Something is being saved or written: it stays open until that ends. */
    busy: boolean;
    close(): void;
  },
) {
  const asking = useRef(false);
  const pressedShade = useRef(false);
  const tryClose = async () => {
    if (o.busy || asking.current) return;
    if (o.losing) {
      asking.current = true;
      const ok = await confirmDiscard(o.losing);
      asking.current = false;
      if (!ok) return;
    }
    o.close();
  };
  return {
    tryClose: () => void tryClose(),
    dialogProps: {
      onCancel: (e: SyntheticEvent<HTMLDialogElement>) => {
        if (e.target !== dialog.current) return;
        e.preventDefault();
        void tryClose();
      },
      // Escape is taken here: the browser closes a dialog by itself on the second Escape in a row.
      onKeyDown: (e: KeyboardEvent<HTMLDialogElement>) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        void tryClose();
      },
      onMouseDown: (e: MouseEvent<HTMLDialogElement>) => {
        pressedShade.current = e.target === dialog.current;
      },
      onClick: (e: MouseEvent<HTMLDialogElement>) => {
        if (e.target === dialog.current && pressedShade.current) void tryClose();
        pressedShade.current = false;
      },
    },
  };
}
