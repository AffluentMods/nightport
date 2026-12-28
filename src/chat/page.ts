// The chat pages on screen. Two can be side by side (split view), and a key pressed in the window is
// for one of them: the one I clicked or typed in last, else the first. No React.

const PAGE = '[data-chat-page]';

/** The chat page an element is in, or null. */
export const chatPageOf = (el: Element | null | undefined): Element | null => el?.closest(PAGE) ?? null;

let last: Element | null = null;
if (typeof window !== 'undefined') {
  const note = (e: Event) => {
    const page = e.target instanceof Element ? chatPageOf(e.target) : null;
    if (page) last = page;
  };
  window.addEventListener('pointerdown', note, true);
  window.addEventListener('focusin', note, true);
}

function activePage(): Element | null {
  if (last && !last.isConnected) last = null;
  return last ?? document.querySelector(PAGE);
}

/** Whether a key pressed in the window is for the page `el` is in. A page that is alone gets them all. */
export function hasKeys(el: Element | null | undefined): boolean {
  if (document.querySelectorAll(PAGE).length < 2) return true;
  return chatPageOf(el) === activePage();
}

/** The chat of the page that has the keys, when a chat is open. */
export function activeChatId(): number | null {
  const id = Number(activePage()?.getAttribute('data-chat-page'));
  return id > 0 ? id : null;
}
