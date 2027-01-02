// Puts the demo in place of the app's own bridge, before anything of the page reads it (src/api.ts). Loaded
// first by demo/main.tsx. Nothing here reaches a network, and nothing outlives the tab.
import { NEEDS_APP, NeedsApp, answers, isInApp } from './answers';
import { GONE, open } from './state';
import { toolTrouble } from '../../src/settings/tool-trouble';

// ---- What the page keeps goes to memory, never to the browser's storage ----

function memory(start: Record<string, string> = {}): Storage {
  const kept = new Map(Object.entries(start));
  return {
    get length() {
      return kept.size;
    },
    clear: () => kept.clear(),
    getItem: (k: string) => kept.get(String(k)) ?? null,
    key: (i: number) => [...kept.keys()][i] ?? null,
    removeItem: (k: string) => void kept.delete(String(k)),
    setItem: (k: string, v: string) => void kept.set(String(k), String(v)),
  };
}
// The tour and its question are for someone who just installed the app.
for (const [name, start] of [
  ['localStorage', { 'nightport.tour.seen': '1' }],
  ['sessionStorage', {}],
] as const)
  Object.defineProperty(window, name, { value: memory(start), configurable: true });

// The bar takes the bottom of the window (bar.css); menus that stay inside the window stop above it.
Object.defineProperty(window, 'innerHeight', { get: () => document.body.clientHeight, configurable: true });

// ---- What leaves the page, or asks the browser for something, doesn't ----

/** Tells the bar that something needs the app (bar.ts). */
export const said = new EventTarget();
const needs = (text: string) => said.dispatchEvent(new CustomEvent('needs-app', { detail: text }));

const OUT = 'That link leaves the demo, so it is off here.';
window.open = () => {
  needs(OUT);
  return null;
};
document.addEventListener(
  'click',
  (e) => {
    const a = (e.target as Element | null)?.closest?.('a[href]');
    if (!a || a.closest('#demo-bar')) return;
    const href = a.getAttribute('href') ?? '';
    if (href.startsWith('#')) return;
    e.preventDefault();
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) needs(OUT);
  },
  true,
);
if (navigator.mediaDevices)
  navigator.mediaDevices.getUserMedia = () =>
    Promise.reject(new DOMException('The demo does not use your microphone.', 'NotAllowedError'));

/** What the page makes of it when a tool server was to be tested (src/settings/tool-trouble.ts). */
const NO_TOOL = toolTrouble(null);
/** What was said to need the app: the page would show it as an error, and here it isn't one. */
const calm = new Set<string>([NEEDS_APP, NO_TOOL, GONE]);
/** What the app says when the microphone is refused, as it is above. */
const NO_MIC = "Couldn't use the microphone.";
new MutationObserver(() => {
  const banner = document.querySelector('[data-testid="error-banner"]');
  const text = banner?.querySelector('.spacer')?.textContent ?? '';
  const mic = text.startsWith(NO_MIC);
  if (!banner || !(mic || calm.has(text))) return;
  banner.querySelector('button')?.click();
  needs(mic ? 'The demo leaves your microphone alone. Dictation works in the app.' : text);
}).observe(document.documentElement, {
  childList: true,
  subtree: true,
  characterData: true,
});

// The same said in red inside a page: the bar has said it already, so the line goes. The element is the page's own and
// may get other words later, so it is looked at again after every change.
const RED = '[role="alert"], .ui-notice.tone-danger, .error, .error-text';
new MutationObserver(() => {
  for (const line of document.querySelectorAll<HTMLElement>(RED)) {
    const words = (line.querySelector('.ui-notice-text') ?? line).textContent?.trim() ?? '';
    line.classList.toggle('demo-calm', calm.has(words));
  }
}).observe(document.documentElement, {
  childList: true,
  subtree: true,
  characterData: true,
});

// A key has no place in a demo: fields for one are off, whatever page they are on.
new MutationObserver(() => {
  for (const field of document.querySelectorAll<HTMLInputElement>('input[type="password"]:not([disabled])')) {
    field.disabled = true;
    field.placeholder = 'Off in the demo';
  }
}).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['type'] });

// ---- The bridge ----

/** Calls without an answer of their own, for the automatic run to read (demo/tests/run.mjs). */
const unanswered = new Set<string>();
/** A name that only looks at something: the page shows the answer itself, and nobody pressed for it. */
const LOOKS =
  /^(get|look|list|status|state|info|search|read|preview|find|check|detail|work|facets|providers|map|topics)/;

type Call = (...args: unknown[]) => unknown;
const space = (name: string) => {
  const own = (answers as Record<string, Record<string, Call> | undefined>)[name] ?? {};
  return new Proxy(
    {},
    {
      get: (_t, fn) => {
        if (typeof fn !== 'string') return undefined;
        const call = own[fn];
        // Listeners and a file's path answer at once, as in the app.
        if (/^on[A-Z]/.test(fn)) return call ?? (() => () => undefined);
        if (fn === 'pathForFile') return call;
        return async (...args: unknown[]) => {
          try {
            if (!call) {
              unanswered.add(`${name}.${fn}`);
              throw new NeedsApp();
            }
            const data = await call(...args);
            if (!isInApp(data)) return { ok: true, data };
            needs(data.text);
            return { ok: true, data: data.value };
          } catch (e) {
            const error = e instanceof Error ? e.message : NEEDS_APP;
            if (e instanceof NeedsApp) calm.add(error);
            if (e instanceof NeedsApp && !LOOKS.test(fn) && navigator.userActivation?.isActive !== false) needs(error);
            return { ok: false, error };
          }
        };
      },
    },
  );
};
const spaces = new Map<string, unknown>();
const bridge = new Proxy(
  {},
  {
    get: (_t, name) => {
      if (typeof name !== 'string') return undefined;
      if (name === 'edition') return async () => ({ ok: true, data: 'public' });
      if (!spaces.has(name)) spaces.set(name, space(name));
      return spaces.get(name);
    },
  },
);
Object.defineProperty(window, 'switchboard', { value: bridge });
Object.defineProperty(window, '__demo', { value: { unanswered, open: (page: string) => open({ page }) } });
