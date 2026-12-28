// Searching Settings: the page is headings (h2) with their parts under them, written by each
// settings component. A search keeps the sections with every word somewhere in them (heading,
// labels, help text, the choices in a menu), hides the rest, and marks the words where they are.
// Works on the page as drawn, so a part added later is searchable without being listed here.

/** The data attribute a hidden part carries (React never sets it, so it never fights it). */
export const HIDDEN_ATTR = 'data-search-hidden';
const HIGHLIGHT = 'settings-search';

/**
 * The words to look for, lowercased; none for an empty search. One-letter words ("pair a phone")
 * are left out, unless that is all I typed: they match nearly everything.
 */
export function searchWords(query: string): string[] {
  const all = query.toLowerCase().split(/\s+/).filter(Boolean);
  const real = all.filter((w) => w.length > 1);
  return real.length ? real : all;
}

/** Whether text has every word in it. */
export const matchesAll = (text: string, words: readonly string[]) => {
  const t = text.toLowerCase();
  return words.every((w) => t.includes(w));
};

/** The text a part can be found by: what it shows, plus labels and hints that only show on hover. */
function searchableText(el: Element): string {
  const extra = [...el.querySelectorAll('[placeholder], [aria-label], [title]')].map((e) =>
    [e.getAttribute('placeholder'), e.getAttribute('aria-label'), e.getAttribute('title')].join(' '),
  );
  return `${el.textContent ?? ''} ${extra.join(' ')}`;
}

/**
 * Shows only the sections that match, under `page` (its direct children; what comes before the
 * first h2, the title and the search box, always shows). Returns the ids of the headings shown.
 */
export function filterSections(page: HTMLElement, query: string): string[] {
  const words = searchWords(query);
  const groups: { head: HTMLElement; parts: HTMLElement[] }[] = [];
  for (const child of [...page.children] as HTMLElement[]) {
    if (child.tagName === 'H2') groups.push({ head: child, parts: [child] });
    else groups.at(-1)?.parts.push(child);
  }
  const shown: string[] = [];
  for (const g of groups) {
    const hit = !words.length || matchesAll(g.parts.map(searchableText).join(' '), words);
    for (const p of g.parts) {
      if (hit) p.removeAttribute(HIDDEN_ATTR);
      else p.setAttribute(HIDDEN_ATTR, '');
    }
    if (hit) shown.push(g.head.id);
  }
  highlight(
    groups.flatMap((g) => g.parts).filter((p) => !p.hasAttribute(HIDDEN_ATTR)),
    words,
  );
  return shown;
}

/** Marks each word where it shows, with the CSS Highlight API (no change to the page's own nodes). */
function highlight(parts: readonly HTMLElement[], words: readonly string[]): void {
  const registry = typeof CSS !== 'undefined' && 'highlights' in CSS ? CSS.highlights : null;
  if (!registry) return;
  registry.delete(HIGHLIGHT);
  if (!words.length) return;
  const ranges: Range[] = [];
  for (const part of parts) {
    const walk = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const parent = n.parentElement;
      if (!parent || parent.closest(`[${HIDDEN_ATTR}], select, option, script, style, textarea, input`)) continue;
      const text = (n.textContent ?? '').toLowerCase();
      for (const w of words) {
        for (let i = text.indexOf(w); i >= 0; i = text.indexOf(w, i + w.length)) {
          const r = document.createRange();
          r.setStart(n, i);
          r.setEnd(n, i + w.length);
          ranges.push(r);
        }
      }
    }
  }
  if (ranges.length) registry.set(HIGHLIGHT, new Highlight(...ranges));
}

/** Clears the marks (leaving Settings). */
export function clearHighlight(): void {
  if (typeof CSS !== 'undefined' && 'highlights' in CSS) CSS.highlights.delete(HIGHLIGHT);
}
