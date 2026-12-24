// Reply to part of an answer, or all of it: the words go into this chat's message box as a quote
// ("> ..."), with the caret after it for my reply. The chat's own box takes it: the event carries
// the element it came from, and only a box in the same chat page picks it up. No React.

const EVENT = 'nightport:quote';
/** A quote longer than this is cut, so one reply can't fill the box with a whole essay. */
const MAX = 4000;

export interface QuoteDetail {
  text: string;
  /** Where the words came from (a message), to find that chat's box. */
  from: Element;
}

/** The words as a Markdown quote: each line starts with "> ", blank lines kept inside it. */
export function quoteOf(text: string): string {
  let t = text.replace(/\r\n?/g, '\n').trim();
  if (t.length > MAX) t = `${t.slice(0, MAX).trimEnd()}...`;
  return t
    .split('\n')
    .map((line) => (line.trim() ? `> ${line}` : '>'))
    .join('\n');
}

/** What the box holds after a quote goes in: below what I'd typed, then a blank line for my reply. */
export function withQuote(current: string, text: string): string {
  const before = current.replace(/\s+$/, '');
  return `${before ? `${before}\n\n` : ''}${quoteOf(text)}\n\n`;
}

export function sendQuote(text: string, from: Element): void {
  if (!text.trim()) return;
  window.dispatchEvent(new CustomEvent<QuoteDetail>(EVENT, { detail: { text, from } }));
}

/** The chat page an element is in (where its message box is), or null. */
export const chatPageOf = (el: Element | null) => el?.closest('[data-testid="chat-pane"]') ?? null;

export function onQuote(listener: (d: QuoteDetail) => void): () => void {
  const h = (e: Event) => listener((e as CustomEvent<QuoteDetail>).detail);
  window.addEventListener(EVENT, h);
  return () => window.removeEventListener(EVENT, h);
}
