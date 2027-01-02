import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { FindHit } from '../../electron/shared/types';
import { hasKeys } from './page';
import { REATTACH_GAP } from '../components/useSmartScroll';
import { BLOCK, foldQuery, foldText, placesOf, type Place } from '../../electron/shared/find-text';

// Ctrl+F in a chat or a huddle: every place with these letters is marked on the page (the CSS Highlight API, so
// React's own nodes stay as they are), and one of them is where I am. What isn't on the page (older items, a
// folded message, or a closed tool step) counts too, and is brought into view and opened when I get to it.

/** The words of one message or tool step on the page, in one piece, and the text nodes they are in. */
interface Words {
  folded: string;
  nodes: Text[];
  /** Where each node begins in `folded`. */
  starts: number[];
  /** Where the last words looked for stand in it. */
  q: string;
  places: Place[];
}

const ALL = 'chat-find';
const CURRENT = 'chat-find-current';
/** The part of an item that is its searchable words; without one, the item itself. */
const BODY = '.user-text-body, .markdown, .room-plain, .tool-body';
/** In that part but not its words: a code block's buttons, step actions, labels, a diagram, who sent it. */
const NOT_WORDS =
  '.code-head, .queue-from, .relayed-count, .step-actions, .small-label, svg, textarea, button:not(.chat-hotlink)';
const BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote, dt, dd, div';
/** Marks drawn at once, at most: one letter in a long text is no use to see and slow to draw. */
const MARKS = 3000;
/** From the edges of the box a place must be at least so far to count as in view (the bar covers the top). */
const TOP_ROOM = 64;
const BOTTOM_ROOM = 32;
/** So near the end of the chat I'm at its end (useSmartScroll follows from there too). */
const AT_END = REATTACH_GAP;
/** After typing stops this long, the chat is asked for. */
const TYPING_MS = 120;
/** And after this much more, an older item or closed step is fetched/opened: not at every letter. */
const FAR_MS = 350;
/** An item that was asked for and doesn't come is passed over after this long. */
const GIVE_UP_MS = 6000;
/** Items far off screen have no real height yet: a jump is put right for this many frames. */
const STEADY_FRAMES = 12;
/** The last place in an item that isn't open on the page yet, so how many it has isn't known. */
const LAST = Number.MAX_SAFE_INTEGER;

export const findHitKey = (hit: FindHit): string => `${hit.kind === 'tool' ? 't' : 'm'}:${hit.messageId}`;

const isPartial = (el: HTMLElement | undefined): boolean => Boolean(el?.hasAttribute('data-find-partial'));
const isReady = (el: HTMLElement | undefined): el is HTMLElement =>
  Boolean(el && !el.hasAttribute('data-find-partial') && !el.querySelector('.is-folded'));

/** The item key a find is on its way to, and the folds/steps that listen for it (no React state: each is asked once). */
let wantedKey: string | null = null;
const folds = new Set<(key: string) => void>();
function reveal(key: string): void {
  wantedKey = key;
  for (const f of folds) f(key);
}

/** For something folded or closed: runs `open` when a find gets to an item in it. */
export function useRevealed(has: (key: string) => boolean, open: () => void): void {
  const now = useRef({ has, open });
  now.current = { has, open };
  useEffect(() => {
    const asked = (key: string) => {
      if (now.current.has(key)) now.current.open();
    };
    // It came onto the page because the find asked for it.
    if (wantedKey !== null) asked(wantedKey);
    folds.add(asked);
    return () => void folds.delete(asked);
  }, []);
}

function wordsOf(item: Element): Words {
  const body = item.matches(BODY) ? item : (item.querySelector(BODY) ?? item);
  const walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const out: Words = { folded: '', nodes: [], starts: [], q: '', places: [] };
  const parts: string[] = [];
  let at = 0;
  let block: Element | null = null;
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    const parent = n.parentElement;
    if (!parent || !n.data || parent.closest(NOT_WORDS)) continue;
    const here = parent.closest(BLOCKS);
    if (here !== block && parts.length) {
      parts.push(BLOCK);
      at += BLOCK.length;
    }
    block = here;
    out.nodes.push(n);
    out.starts.push(at);
    parts.push(n.data);
    at += n.data.length;
  }
  out.folded = foldText(parts.join(''));
  return out;
}

/** A place in an item's words, as text nodes; null when the page changed since they were read. */
function spanAt(w: Words, { from, to }: Place): StaticRangeInit | null {
  const nodeAt = (place: number) => {
    let lo = 0;
    let hi = w.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (w.starts[mid]! <= place) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const a = nodeAt(from);
  const b = nodeAt(to - 1);
  const startContainer = w.nodes[a];
  const endContainer = w.nodes[b];
  if (!startContainer?.isConnected || !endContainer?.isConnected) return null;
  const startOffset = from - w.starts[a]!;
  const endOffset = to - w.starts[b]!;
  if (startOffset > startContainer.length || endOffset > endContainer.length) return null;
  return { startContainer, startOffset, endContainer, endOffset };
}

function rangeAt(w: Words, place: Place | undefined): Range | null {
  const s = place ? spanAt(w, place) : null;
  if (!s) return null;
  const r = document.createRange();
  r.setStart(s.startContainer, s.startOffset);
  r.setEnd(s.endContainer, s.endOffset);
  return r;
}

export interface FindOptions {
  /** The scrolling box the items are in. */
  box: RefObject<HTMLElement | null>;
  /** Each searchable item on the page, and its unique key (e.g. "m:12", "t:12", or entry index). */
  selector: string;
  idOf(el: HTMLElement): string;
  /** A closed container holding an item key (e.g. a collapsed ToolGroup), for viewport ordering. */
  containerOf?(key: string): HTMLElement | null;
  /** An item's place among all of them, when that isn't its numeric key. */
  ordOf?(key: string): number | undefined;
  /** Every item with the words, the ones that aren't on the page or are closed too. */
  lookup?(query: string): Promise<FindHit[]>;
  /** Brings an item onto the page (what it's folded in opens by itself: useRevealed). */
  reach?(key: string): void;
  /** Older items are being read right now. */
  loading?(): boolean;
  /** Reading at a place now, not following what comes in. */
  follow(on: boolean): void;
  /** Changes when an item came/went or Recording mode toggled. */
  version: unknown;
  onError(e: unknown): void;
}

export interface Find {
  open: boolean;
  query: string;
  /** Which one I'm at, from the top (0: none yet), and how many there are. */
  at: number;
  total: number;
  /** Still looking, or bringing an older item onto the page. */
  looking: boolean;
  /** Counts each Ctrl+F: the box takes the caret and marks its words. */
  asked: number;
  start(): void;
  close(): void;
  type(query: string): void;
  older(): void;
  newer(): void;
}

/** What I looked for last, in any chat: there again at the next Ctrl+F. */
let lastWords = '';
/** Closes the bar that is open now. Two chats can be side by side, and the marks are the page's: one looks at a time. */
let leaveOpen: (() => void) | null = null;
/** The words in the bar that is open now, for Search (Ctrl+Shift+F). */
let openWords = '';
export const findWords = () => openWords;

const registry = () => (typeof CSS !== 'undefined' && 'highlights' in CSS ? CSS.highlights : null);

/** Marked on the page, one line and short: what I want to find. */
function selectedWords(box: HTMLElement): string {
  const s = window.getSelection();
  if (!s || s.isCollapsed || !s.anchorNode || !box.contains(s.anchorNode)) return '';
  const t = s.toString().trim();
  return t.length <= 100 && !t.includes('\n') ? t : '';
}

function numericFallback(key: string): number {
  const n = Number(key);
  return Number.isFinite(n) ? n : 0;
}

export function useFind(options: FindOptions): Find {
  const opt = useRef(options);
  opt.current = options;
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState(0);
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState({ at: 0, total: 0 });
  const [looking, setLooking] = useState(false);

  /** What the marks are for now, as it is compared; and what is in the box. */
  const q = useRef('');
  const typed = useRef('');
  typed.current = foldQuery(query);
  /** I typed since it was opened: go to the nearest one. Words from last time are only marked. */
  const typing = useRef(false);
  const hits = useRef<FindHit[]>([]);
  const words = useRef(new WeakMap<Element, Words>());
  /** Counts what makes the marks be drawn anew: an item that changed, other words. */
  const stamp = useRef(0);
  const drawn = useRef('');
  /** The one I'm at: the k-th in an item, `from` letters into it. */
  const cur = useRef<{ key: string; k: number; from: number } | null>(null);
  /** On its way onto the page or opening, and which way I was going. */
  const want = useRef<{ key: string; way: -1 | 1; since: number } | null>(null);
  const far = useRef<number | undefined>(undefined);
  /** The far or closed one that timer goes to. */
  const soon = useRef<{ key: string; k: number } | null>(null);
  /** Counts searches: an older one that answers late is dropped. */
  const turn = useRef(0);
  const jump = useRef(0);
  /** What had the caret before, to give it back. */
  const before = useRef<HTMLElement | null>(null);

  const onPage = useCallback(() => {
    const { box, selector, idOf } = opt.current;
    const out = new Map<string, HTMLElement>();
    for (const el of box.current?.querySelectorAll<HTMLElement>(selector) ?? []) {
      const k = idOf(el);
      if (k) out.set(k, el);
    }
    return out;
  }, []);
  const wordsIn = useCallback((el: Element) => {
    let w = words.current.get(el);
    if (!w) words.current.set(el, (w = wordsOf(el)));
    if (w.q !== q.current) {
      w.q = q.current;
      w.places = placesOf(w.folded, w.q);
    }
    return w;
  }, []);

  /** Every item with the words, oldest first: counted on the page when fully rendered, else as the chat said. */
  const list = useCallback(
    (page = onPage()) => {
      const { ordOf } = opt.current;
      const out: { key: string; ord: number; n: number }[] = [];
      if (!q.current) return out;
      const said = new Map(hits.current.map((h) => [findHitKey(h), h.ord]));
      for (const [key, el] of page) {
        if (isPartial(el)) continue;
        const n = wordsIn(el).places.length;
        if (n) out.push({ key, ord: said.get(key) ?? ordOf?.(key) ?? numericFallback(key), n });
      }
      for (const h of hits.current) {
        const key = findHitKey(h);
        const el = page.get(key);
        if (!el || isPartial(el)) out.push({ key, ord: h.ord, n: h.n });
      }
      return out.sort((a, b) => a.ord - b.ord || a.key.localeCompare(b.key));
    },
    [onPage, wordsIn],
  );

  /** Draws the marks near what is in view, and counts. */
  const paint = useCallback(() => {
    const marks = registry();
    const box = opt.current.box.current;
    const page = onPage();
    const all = list(page);
    const here = cur.current;
    let at = 0;
    let total = 0;
    for (const m of all) {
      if (here?.key === m.key) at = total + Math.min(here.k, m.n - 1) + 1;
      total += m.n;
    }
    setShown((was) => (was.at === at && was.total === total ? was : { at, total }));
    if (!marks || !box) return;
    const view = box.getBoundingClientRect();
    const near = all.filter((m) => {
      const el = page.get(m.key);
      if (!el || isPartial(el)) return false;
      const r = el.getBoundingClientRect();
      return here?.key === m.key || (r.bottom > view.top - view.height && r.top < view.bottom + view.height);
    });
    const key = `${stamp.current} ${here?.key} ${here?.k} ${near.map((m) => m.key).join()}`;
    if (key === drawn.current) return;
    drawn.current = key;
    const ranges: StaticRange[] = [];
    let current: StaticRange | null = null;
    for (const m of near) {
      const w = wordsIn(page.get(m.key)!);
      const mine = here?.key === m.key ? Math.min(here.k, m.n - 1) : -1;
      w.places.forEach((place, k) => {
        if (k !== mine && ranges.length >= MARKS) return;
        const span = spanAt(w, place);
        if (!span) return;
        if (k === mine) current = new StaticRange(span);
        else ranges.push(new StaticRange(span));
      });
    }
    if (ranges.length) marks.set(ALL, new Highlight(...ranges));
    else marks.delete(ALL);
    if (current) {
      const one = new Highlight(current);
      one.priority = 1;
      marks.set(CURRENT, one);
    } else marks.delete(CURRENT);
  }, [list, onPage, wordsIn]);

  /** Scrolls to a place on the page, unless it is in view. False when it isn't there (yet). */
  const show = useCallback(
    (el: HTMLElement, k: number): boolean => {
      const box = opt.current.box.current;
      const w = wordsIn(el);
      const range = rangeAt(w, w.places[k]);
      if (!box || !range) return false;
      // A wide code block or table scrolls sideways on its own.
      for (let p = range.startContainer.parentElement; p && p !== box; p = p.parentElement) {
        if (p.scrollWidth <= p.clientWidth + 1 || !/auto|scroll/.test(getComputedStyle(p).overflowX)) continue;
        const r = range.getBoundingClientRect();
        const b = p.getBoundingClientRect();
        if (r.left < b.left + 8 || r.right > b.right - 8) p.scrollLeft += r.left - b.left - b.width / 3;
      }
      const r = range.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      // I read here now, also when it was in view: a reply being written would push it away. (A chat that fits whole
      // has nothing to come back down to.)
      if (box.scrollHeight > box.clientHeight + 1) opt.current.follow(false);
      if (r.top < b.top + TOP_ROOM || r.bottom > b.bottom - BOTTOM_ROOM)
        box.scrollTop += r.top - b.top - (b.height - r.height) / 2;
      return true;
    },
    [wordsIn],
  );

  /** Goes to an item's place: the k-th, or its last one. */
  const go = useCallback(
    (key: string, k: number, way: -1 | 1) => {
      window.clearTimeout(far.current);
      soon.current = null;
      cancelAnimationFrame(jump.current);
      const el = onPage().get(key);
      const ready = isReady(el);
      const places = ready ? wordsIn(el).places : [];
      const place = ready ? Math.max(0, Math.min(k, places.length - 1)) : k;
      cur.current = { key, k: place, from: places[place]?.from ?? 0 };
      if (ready && places.length && show(el, place)) {
        want.current = null;
        setLooking(false);
        // What it scrolled past gets its real height only now, which moves the place: put right as it settles.
        let left = STEADY_FRAMES;
        const steady = () => {
          if (left-- <= 0 || cur.current?.key !== key || cur.current.k !== place || !el.isConnected) return;
          show(el, place);
          jump.current = requestAnimationFrame(steady);
        };
        jump.current = requestAnimationFrame(steady);
      } else {
        want.current = { key, way, since: want.current?.key === key ? want.current.since : performance.now() };
        setLooking(true);
        reveal(key);
        opt.current.reach?.(key);
      }
      paint();
    },
    [onPage, paint, show, wordsIn],
  );

  /** From where I am, the nearest place above the bottom of what I see; with none, the first one below. */
  const fromHere = useCallback(
    (now: boolean) => {
      const page = onPage();
      const all = list(page);
      if (!all.length) {
        cur.current = null;
        want.current = null;
        setLooking(false);
        return paint();
      }
      // Still in the item I'm at (one more letter typed): from the same spot in it.
      const here = cur.current && all.find((m) => m.key === cur.current!.key);
      const el = here && page.get(here.key);
      if (here && el && !isPartial(el)) {
        const k = wordsIn(el).places.findIndex((p) => p.from >= cur.current!.from);
        return go(here.key, k < 0 ? LAST : k, -1);
      }
      const box = opt.current.box.current;
      const edge = box ? box.getBoundingClientRect().bottom - BOTTOM_ROOM : 0;
      // From the newest back, up to the first one there is: asking where a word stands has its whole item laid out.
      let best: { key: string; k: number } | null = null;
      // With none there: the newest one further back than the page goes, else the first one below.
      let back: { key: string; k: number } | null = null;
      let below: { key: string; k: number } | null = null;
      for (let i = all.length - 1; i >= 0 && !best; i--) {
        const m = all[i]!;
        const on = page.get(m.key);
        if (!on || isPartial(on)) {
          const holder = on ?? opt.current.containerOf?.(m.key) ?? null;
          if (holder) {
            if (holder.getBoundingClientRect().top <= edge) best = { key: m.key, k: LAST };
            else {
              below = { key: m.key, k: 0 };
              back = null;
            }
          } else {
            back ??= { key: m.key, k: LAST };
          }
          continue;
        }
        const w = on.getBoundingClientRect().top <= edge ? wordsIn(on) : null;
        let k = w ? w.places.length - 1 : -1;
        while (w && k >= 0 && (rangeAt(w, w.places[k])?.getBoundingClientRect().top ?? 0) > edge) k--;
        if (k >= 0) best = { key: m.key, k };
        else {
          below = { key: m.key, k: 0 };
          back = null;
        }
      }
      const { key, k } = (best ?? back ?? below)!;
      const pickedEl = page.get(key);
      if (now || isReady(pickedEl)) return go(key, k, -1);
      // Far back or inside a closed step, and maybe I'm still typing: fetch/open a moment later.
      cur.current = { key, k, from: 0 };
      paint();
      window.clearTimeout(far.current);
      soon.current = { key, k };
      far.current = window.setTimeout(() => go(key, k, -1), FAR_MS);
    },
    [go, list, onPage, paint, wordsIn],
  );

  const look = useCallback(
    async (how: 'go' | 'typed' | 'stay') => {
      const mine = ++turn.current;
      // An item that came in meanwhile changes nothing about where I'm going.
      if (how !== 'stay') {
        window.clearTimeout(far.current);
        soon.current = null;
      }
      const { lookup, onError } = opt.current;
      const text = typed.current;
      let found: FindHit[] = [];
      if (text && lookup) {
        // Slow only in a very long chat: said then.
        const slow = window.setTimeout(() => turn.current === mine && setLooking(true), 300);
        try {
          found = await lookup(text);
        } catch (e) {
          if (turn.current === mine) onError(e);
        } finally {
          window.clearTimeout(slow);
        }
        if (turn.current !== mine) return;
        if (!want.current) setLooking(false);
      }
      hits.current = found;
      if (q.current !== text) {
        q.current = text;
        stamp.current++;
        want.current = null;
        setLooking(false);
      }
      if (how === 'stay') {
        if (cur.current && !list().some((m) => m.key === cur.current!.key)) cur.current = null;
        paint();
      } else fromHere(how === 'go');
    },
    [fromHere, paint],
  );

  /** The next place that way, round the end to the other one. */
  const step = useCallback(
    (way: -1 | 1) => {
      // Enter right after the last letter: those words first.
      if (typed.current !== q.current) return void look('go');
      // It says "3 of 3" and hasn't gone there yet: there, not past it.
      if (soon.current) return go(soon.current.key, soon.current.k, way);
      if (!cur.current) return fromHere(true);
      const all = list();
      if (!all.length) return paint();
      const i = all.findIndex((m) => m.key === cur.current!.key);
      if (i < 0) return go(all.at(way < 0 ? -1 : 0)!.key, way < 0 ? LAST : 0, way);
      const k = Math.min(cur.current.k, all[i]!.n - 1) + way;
      if (k >= 0 && k < all[i]!.n) return go(all[i]!.key, k, way);
      const next = all[(i + way + all.length) % all.length]!;
      go(next.key, way < 0 ? LAST : 0, way);
    },
    [fromHere, go, list, look, paint],
  );

  /** What was asked for is open on the page now: there. Without the words after all, or it never came: the next one. */
  const settle = useCallback(() => {
    const w = want.current;
    if (!w) return;
    const el = onPage().get(w.key);
    const ready = isReady(el);
    const n = ready ? wordsIn(el).places.length : -1;
    // There, however long it took.
    if (ready && n > 0) return go(w.key, cur.current?.key === w.key ? cur.current.k : 0, w.way);
    if (n !== 0) {
      // Reading a long chat takes as long as it takes: the wait counts from its end.
      if (!el && opt.current.loading?.()) w.since = performance.now();
      if (performance.now() - w.since < GIVE_UP_MS) return;
    }
    const ord =
      hits.current.find((h) => findHitKey(h) === w.key)?.ord ?? opt.current.ordOf?.(w.key) ?? numericFallback(w.key);
    hits.current = hits.current.filter((h) => findHitKey(h) !== w.key);
    want.current = null;
    setLooking(false);
    const left = list().filter((m) => m.key !== w.key);
    const next =
      w.way < 0 ? (left.findLast((m) => m.ord < ord) ?? left.at(-1)) : (left.find((m) => m.ord > ord) ?? left[0]);
    if (next) return go(next.key, w.way < 0 ? LAST : 0, w.way);
    cur.current = null;
    paint();
  }, [go, list, onPage, paint, wordsIn]);

  const isOpen = useRef(false);
  isOpen.current = open;
  const leave = useCallback(() => setOpen(false), []);
  const start = useCallback(() => {
    const box = opt.current.box.current;
    if (!box) return;
    if (leaveOpen !== leave) leaveOpen?.();
    leaveOpen = leave;
    const at = document.activeElement;
    if (at instanceof HTMLElement && at !== document.body && !at.closest('.find-bar')) before.current = at;
    const marked = selectedWords(box);
    if (marked) typing.current = true;
    setQuery((now) => marked || (isOpen.current ? now : lastWords));
    setOpen(true);
    setAsked((n) => n + 1);
  }, [leave]);
  const close = useCallback(() => {
    // At the bottom anyway: what comes in next is followed again.
    const box = opt.current.box.current;
    if (box && box.scrollHeight - box.scrollTop - box.clientHeight <= AT_END) opt.current.follow(true);
    setOpen(false);
    const back = before.current;
    before.current = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  }, []);
  const type = useCallback((text: string) => {
    typing.current = true;
    setQuery(text);
  }, []);

  // What I type is looked for a moment after I stop.
  useEffect(() => {
    if (!open) return;
    openWords = query.trim();
    if (openWords) lastWords = openWords;
    const t = window.setTimeout(
      () => {
        if (typed.current !== q.current || !typing.current) void look(typing.current ? 'typed' : 'stay');
      },
      typing.current && typed.current ? TYPING_MS : 0,
    );
    return () => window.clearTimeout(t);
  }, [open, query, look]);

  // An item came or went, or Recording mode toggled meanwhile: re-scan and count again.
  const { version } = options;
  useEffect(() => {
    if (!open || !q.current) return;
    words.current = new WeakMap();
    stamp.current++;
    const t = window.setTimeout(() => typed.current === q.current && void look('stay'), 400);
    return () => window.clearTimeout(t);
  }, [version]); // eslint-disable-line react-hooks/exhaustive-deps

  // While it's open the marks follow the page: what is drawn anew, unfolded, or scrolled to.
  useLayoutEffect(() => {
    const box = opt.current.box.current;
    if (!open || !box) return;
    let frame = 0;
    const follow = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        if (want.current) settle();
        else paint();
      });
    };
    const mo = new MutationObserver((changes) => {
      let any = false;
      for (const c of changes) {
        const el = c.target instanceof Element ? c.target : c.target.parentElement;
        // An answer still being written has its place once it is there in full.
        if (el?.closest('.draft')) continue;
        any = true;
        const item = el?.closest(opt.current.selector);
        if (item) words.current.delete(item);
      }
      if (!any) return;
      stamp.current++;
      follow();
    });
    mo.observe(box, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'data-find-partial'],
    });
    // My own scrolling comes before putting a jump right.
    const mine = () => cancelAnimationFrame(jump.current);
    box.addEventListener('scroll', follow, { passive: true });
    box.addEventListener('wheel', mine, { passive: true });
    box.addEventListener('pointerdown', mine, { passive: true });
    const waiting = window.setInterval(() => want.current && settle(), 500);
    return () => {
      mo.disconnect();
      box.removeEventListener('scroll', follow);
      box.removeEventListener('wheel', mine);
      box.removeEventListener('pointerdown', mine);
      window.clearInterval(waiting);
      window.clearTimeout(far.current);
      soon.current = null;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(jump.current);
      // Closed: nothing marked, and the next Ctrl+F starts from what I see then.
      turn.current++;
      words.current = new WeakMap();
      hits.current = [];
      q.current = '';
      cur.current = null;
      want.current = null;
      typing.current = false;
      wantedKey = null;
      drawn.current = '';
      openWords = '';
      if (leaveOpen === leave) leaveOpen = null;
      setShown({ at: 0, total: 0 });
      setLooking(false);
      const marks = registry();
      marks?.delete(ALL);
      marks?.delete(CURRENT);
    };
  }, [open, paint, settle, leave]);

  // Ctrl+F opens it, or goes back to its box; F3 and Ctrl+G step through; Escape closes it, except from another
  // box or menu, which have their own Escape (in the message box it stops the model).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog:modal, [aria-modal="true"]')) return;
      // With two chats side by side, for the one I'm in.
      if (!hasKeys(opt.current.box.current)) return;
      const k = e.key.toLowerCase();
      const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey;
      if (ctrl && !e.shiftKey && k === 'f') {
        e.preventDefault();
        start();
      } else if (open && (k === 'f3' || (ctrl && k === 'g'))) {
        e.preventDefault();
        step(e.shiftKey ? 1 : -1);
      } else if (open && k === 'escape' && !e.defaultPrevented) {
        const t = e.target instanceof Element ? e.target : null;
        if (t?.closest('input, textarea, select, [role="menu"], [role="listbox"]') && !t.closest('.find-bar')) return;
        e.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, start, step, close]);

  return {
    open,
    query,
    at: shown.at,
    total: shown.total,
    looking,
    asked,
    start,
    close,
    type,
    older: useCallback(() => step(-1), [step]),
    newer: useCallback(() => step(1), [step]),
  };
}
