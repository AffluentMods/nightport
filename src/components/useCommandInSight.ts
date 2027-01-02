// A yes may only be given to what is on screen: a permission card's command box and its Allow buttons are kept close
// enough to be seen together, and when they still aren't (scrolled away, a tiny window), Allow opens it in a window.
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/** Two lines of the box with its padding: less than that says nothing about a command. */
const LEAST = 62;
/** Taller than this, the box scrolls inside itself, however large the window is. */
const MOST = 340;
/** Room over the box, and under the buttons: a chat rests at its end, a little below its last card. */
const ROOM = 70;

/** Whether this point of the element is on screen: not scrolled out of any box around it, and with nothing over it. */
const seenAt = (el: HTMLElement, x: number, y: number): boolean => {
  const at = document.elementFromPoint(x, y);
  return at !== null && el.contains(at);
};

/** The top of the box, where the command begins: its first two lines, from end to end. A pane can lie over half of it. */
export function startInSight(box: HTMLElement): boolean {
  const r = box.getBoundingClientRect();
  const edge = Math.min(24, r.width / 2);
  return [8, Math.min(LEAST, r.height) - 8].every((dy) =>
    [r.left + edge, r.left + r.width / 2, r.right - edge].every((x) => seenAt(box, x, r.top + dy)),
  );
}

/** Nothing of the text is left below. Half a line may be, as what it is laid out in rounds. */
export const atItsEnd = (box: HTMLElement): boolean => box.scrollTop + box.clientHeight >= box.scrollHeight - 4;

/**
 * Whether a yes may be given to what the box holds: it is on screen from its beginning, and all of it, or it was
 * read to its end. A long command can do its harm in the last line.
 */
export const mayAnswer = (box: HTMLElement, readToEnd: boolean): boolean =>
  startInSight(box) && (readToEnd || atItsEnd(box));

function buttonInSight(button: HTMLElement): boolean {
  const r = button.getBoundingClientRect();
  return seenAt(button, r.left + r.width / 2, r.top + r.height / 2);
}

/** What the card scrolls in, if anything does. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement)
    if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  return null;
}

export function useCommandInSight() {
  const boxRef = useRef<HTMLDivElement>(null);
  /** The buttons, the yes marked with data-yes. */
  const actionsRef = useRef<HTMLDivElement>(null);
  /** A yes is on screen and what it is for isn't. */
  const [hidden, setHidden] = useState(false);
  /** The box holds more than it shows. */
  const [cut, setCut] = useState(false);
  /** I scrolled through it to its end. It stays so: the text of a card never changes. */
  const [read, setRead] = useState(false);
  const wasRead = useRef(false);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const actions = actionsRef.current;
    const yes = actions?.querySelector<HTMLElement>('[data-yes]');
    const card = actions?.parentElement;
    if (!box || !actions || !yes || !card) return;
    const scroller = scrollerOf(box);
    const measure = () => {
      const room = Math.min(window.innerHeight, scroller?.clientHeight ?? Infinity);
      // The line that says it is out of sight comes and goes: counted, the box would jump with it.
      const line = actions.querySelector<HTMLElement>('.permission-unseen');
      const extra = line ? line.offsetHeight + (parseFloat(getComputedStyle(actions).rowGap) || 0) : 0;
      const under = card.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom - extra;
      box.style.maxHeight = `${Math.max(LEAST, Math.min(MOST, Math.floor(room - under - ROOM)))}px`;
      setCut(box.scrollHeight > box.clientHeight + 1);
      // Only what was scrolled: folded away, a box has no height and is always at its end.
      if (box.scrollTop > 0 && atItsEnd(box)) {
        wasRead.current = true;
        setRead(true);
      }
      setHidden(buttonInSight(yes) && !startInSight(box));
    };
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    const sizes = new ResizeObserver(later);
    for (const el of [box, actions, scroller]) if (el) sizes.observe(el);
    // Whatever scrolls around it, and a card above that goes.
    document.addEventListener('scroll', later, true);
    window.addEventListener('resize', later);
    const sight = new IntersectionObserver(later, { threshold: [0, 0.5, 1] });
    sight.observe(box);
    sight.observe(yes);
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      sight.disconnect();
      document.removeEventListener('scroll', later, true);
      window.removeEventListener('resize', later);
    };
  }, []);

  /** Asked at the moment of the yes itself, not from what was measured before. */
  const inSight = useCallback(() => Boolean(boxRef.current && mayAnswer(boxRef.current, wasRead.current)), []);

  return { boxRef, actionsRef, hidden, cut, read, inSight };
}

/** After an answer: the next card that waits, else the message box, else the nearest thing that can be used. */
export function focusAfterAnswer(around: readonly Element[]): void {
  const near = around.filter((el) => el.isConnected);
  // Two chats can be side by side: the other one's cards aren't next.
  const page = near.findIndex((el) => el.matches('[data-chat-page]'));
  const reach = page < 0 ? near : near.slice(0, page + 1);
  for (const what of [
    '.permission-card',
    'textarea:not(:disabled)',
    // Nothing is left to answer on this page: its title, so the next Tab goes on from there.
    '.ui-page-title',
    'button:not(:disabled), a[href], input:not(:disabled)',
  ])
    for (const el of reach) {
      // What is not drawn can't have the focus.
      const next = [...el.querySelectorAll<HTMLElement>(what)].find((e) => e.checkVisibility());
      if (next) return next.focus();
    }
}
