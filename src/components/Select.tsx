import { useLayoutEffect, useRef, type ChangeEvent, type ComponentProps } from 'react';

// Escape closes an open list, and only that. The list is part of the page, so the key would go on to
// whoever listens for it on the window and close the dialog, Settings or Quick Ask around the list.
// Set once, before any of those: they stand on the window as well.
if (typeof window !== 'undefined' && CSS.supports('selector(:open)'))
  window.addEventListener(
    'keydown',
    (e) => {
      // Wherever the focus is: a page may have moved it since the list opened.
      if (e.key === 'Escape' && document.querySelector('select:open')) e.stopImmediatePropagation();
    },
    true,
  );

/**
 * A dropdown list. Used in place of <select>: the browser's own label can't be cut, so a long name (a
 * model, a project, an account) ran out of the box and over whatever stood beside it. This one shows
 * the chosen option's words in a label of its own, cut with "..." short of the arrow (styles.css).
 */
export function Select({ children, onChange, ...rest }: Omit<ComponentProps<'select'>, 'ref'>) {
  const list = useRef<HTMLSelectElement>(null);
  const shown = useRef<HTMLSpanElement>(null);

  const show = () => {
    if (!list.current || !shown.current) return;
    const words = list.current.selectedOptions[0]?.label ?? '';
    if (shown.current.textContent !== words) shown.current.textContent = words;
  };

  // After every draw: the choice, or the words of the chosen option (a rename, recording mode), changed.
  useLayoutEffect(show);

  const change = (e: ChangeEvent<HTMLSelectElement>) => {
    onChange?.(e);
    // A choice that isn't taken is put back once this event is over, with no new draw.
    queueMicrotask(show);
  };

  return (
    <select {...rest} ref={list} onChange={change}>
      <button type="button" className="select-shown">
        <span ref={shown} />
      </button>
      {children}
    </select>
  );
}
