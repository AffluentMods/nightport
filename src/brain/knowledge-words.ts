// The words the Knowledge page uses for what the app says about a guide. Pure.
import type { Freshness } from '../../electron/knowledge/catalog';
import type { Evidence } from '../../electron/knowledge/schema';

/** Topic names whose letters stand for something. */
const LETTERS = new Set('ai api ci cli cpu css db gpu html llm npc qa sdk sql ui ux vfx vr'.split(' '));

/** "data-pipelines" as "Data pipelines", "ui" as "UI". */
export function topicTitle(topic: string): string {
  const words = topic
    .split('-')
    .map((w) => (LETTERS.has(w) ? w.toUpperCase() : w))
    .join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const guides = (n: number): string => `${n} ${n === 1 ? 'guide' : 'guides'}`;

export interface Mark {
  text: string;
  /** It needs a second look before anyone relies on it. */
  careful: boolean;
}

export const evidenceMark = (e: Evidence): Mark =>
  e === 'tested'
    ? { text: 'Tested', careful: false }
    : e === 'source'
      ? { text: 'From its sources, not run', careful: false }
      : { text: 'Draft, not checked', careful: true };

/** "29 Dec 2026", whatever the time zone. */
const dayOf = (reviewed: string): string =>
  new Date(`${reviewed}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

export function freshnessMark(freshness: Freshness, reviewed: string): Mark {
  if (freshness === 'unreviewed') return { text: 'No review date', careful: true };
  const day = `Reviewed ${dayOf(reviewed)}`;
  if (freshness === 'current') return { text: day, careful: false };
  return freshness === 'aging'
    ? { text: `${day}, getting old`, careful: true }
    : { text: `${day}, over a year ago`, careful: true };
}

/** A source's address and what to call it: its own words, or else the site and page. */
export function sourceOf(source: string): { href: string; label: string } | null {
  const href = /https:\/\/[^\s<>"]+/.exec(source)?.[0].replace(/[).,;]+$/, '');
  if (!href) return null;
  const words = source.replace(href, '').replace(/^[\s()[\]:.,;-]+|[\s()[\]:,;-]+$/g, '');
  return { href, label: words || href.replace(/^https:\/\/(?:www\.)?/, '').replace(/\/$/, '') };
}
