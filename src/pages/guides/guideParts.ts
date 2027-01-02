// A guide as the page shows it: what to do, an example, how to check, and what if it did not help. Every guide has
// its own headings; this puts each section under the question it answers and loses none. Pure, so it is unit-tested.

export interface GuideSection {
  title: string;
  text: string;
}

export type PartId = 'do' | 'example' | 'check' | 'stuck' | 'more';

export interface GuidePart {
  id: PartId;
  title: string;
  /** Each with its own heading, left empty where the part's says the same. */
  sections: GuideSection[];
}

const PARTS: readonly { id: PartId; title: string; fits: RegExp }[] = [
  { id: 'do', title: 'Do this', fits: /^(?:decision|decide|choose|pipeline|steps?|do this)\b/i },
  { id: 'example', title: 'An example', fits: /\bexamples?\b/i },
  { id: 'check', title: 'Check that it worked', fits: /^(?:failure )?(?:checks?|tests?|verification|verify)\b/i },
  {
    id: 'stuck',
    title: 'If it did not help',
    fits: /^(?:recovery|alternatives?)\b|\b(?:failures?|diagnose)\b/i,
  },
  { id: 'more', title: 'Good to know', fits: /./ },
];
/** A section named like this needs no second heading under its part's. */
const SAID = /^(?:decision|worked example|examples?|checks|failure checks)$/i;

/** The body cut at its "##" headings. What looks like one inside a block of code isn't. */
export function sectionsIn(body: string): { intro: string; sections: GuideSection[] } {
  const intro: string[] = [];
  const sections: { title: string; lines: string[] }[] = [];
  let fence: string | null = null;
  for (const line of body.split(/\r?\n/)) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (mark) {
      const [, ticks, after] = mark;
      if (fence === null) fence = ticks!;
      else if (ticks![0] === fence[0] && ticks!.length >= fence.length && !after!.trim()) fence = null;
    }
    const head = fence === null && !mark ? /^ {0,3}##\s+(.+?)\s*#*\s*$/.exec(line) : null;
    if (head) sections.push({ title: head[1]!, lines: [] });
    else (sections.at(-1)?.lines ?? intro).push(line);
  }
  return {
    intro: intro.join('\n').trim(),
    sections: sections.map((s) => ({ title: s.title, text: s.lines.join('\n').trim() })),
  };
}

/** The body's sections by the question they answer, in the order the page shows them. */
export function guideParts(body: string): { intro: string; parts: GuidePart[] } {
  const { intro, sections } = sectionsIn(body);
  const parts = PARTS.map((p): GuidePart => ({ id: p.id, title: p.title, sections: [] }));
  for (const s of sections) {
    const part = parts[PARTS.findIndex((p) => p.fits.test(s.title))] ?? parts.at(-1)!;
    part.sections.push({ title: SAID.test(s.title) ? '' : s.title, text: s.text });
  }
  return { intro, parts: parts.filter((p) => p.sections.length > 0) };
}
