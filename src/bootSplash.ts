// The splash over the first paint (#boot in index.html). It follows the usual rule for a wait of
// unknown length: nothing for the first moments, so a fast start shows no splash at all; once it
// has appeared it stays long enough to be read as one thing and not a flicker; and it always goes,
// whatever happens to the app under it. The fade-in and its delay are CSS in index.html; this file
// only takes it away.

/** When the splash's own fade-in starts, in ms after the page began. Keep in step with index.html. */
export const SPLASH_DELAY_MS = 220;
/** Once it has shown, how long it stays at least. */
export const SPLASH_MIN_HOLD_MS = 400;
/** It is taken away by now even if the app never said it was ready. */
export const SPLASH_GIVE_UP_MS = 8000;
const FADE_MS = 140;

/**
 * How long to wait before taking the splash away, given how long the page has been up when the
 * app became ready: nothing if the splash has not shown yet, else the rest of its minimum hold.
 */
export function splashWait(elapsedMs: number, delay = SPLASH_DELAY_MS, minHold = SPLASH_MIN_HOLD_MS): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs < delay) return 0;
  return Math.max(0, Math.round(delay + minHold - elapsedMs));
}

/**
 * Takes the splash away once `root` has drawn something, or at once for a window that has no use
 * for one (an overlay). Safe to call when there is no splash.
 */
export function runBootSplash(root: HTMLElement, opts: { skip?: boolean } = {}): void {
  const splash = document.getElementById('boot');
  if (!splash) return;
  let gone = false;
  const remove = () => {
    if (gone) return;
    gone = true;
    observer.disconnect();
    clearTimeout(giveUp);
    splash.classList.add('boot-out');
    setTimeout(() => splash.remove(), FADE_MS);
  };
  const ready = () => {
    if (gone || root.childElementCount === 0) return;
    // Two frames: the app's first paint is on screen before the splash leaves it.
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(remove, splashWait(performance.now()))));
  };
  const observer = new MutationObserver(ready);
  const giveUp = setTimeout(remove, SPLASH_GIVE_UP_MS);
  if (opts.skip) {
    gone = true;
    clearTimeout(giveUp);
    splash.remove();
    return;
  }
  observer.observe(root, { childList: true });
  ready();
}
