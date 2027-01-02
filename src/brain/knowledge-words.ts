// The words the Guides pages use: a subject, a topic, and what the app says about a guide. Pure.
import type { Freshness } from '../../electron/knowledge/catalog';
import type { Evidence } from '../../electron/knowledge/schema';
import { WORKSPACES, type WorkspaceId } from '../../electron/shared/workspace';

/** The kinds of work in the words people use, in the order the page shows them. */
const SUBJECTS: readonly [WorkspaceId, string][] = [
  ['desktop', 'Computer apps'],
  ['mobile', 'Phone apps'],
  ['web', 'Websites'],
  ['game', 'Games'],
  ['vr', 'VR'],
  ['ai', 'AI apps'],
  ['data', 'Data'],
  ['backend', 'Online services'],
  ['mobile-game', 'Phone games'],
  ['roblox', 'Roblox'],
  ['saas', 'Paid online services'],
  ['tools', 'Developer tools'],
  ['custom', 'Everything else'],
];
export const SUBJECT_ORDER: readonly WorkspaceId[] = SUBJECTS.map(([id]) => id);
export const subjectTitle = (id: WorkspaceId): string =>
  SUBJECTS.find(([s]) => s === id)?.[1] ?? WORKSPACES.find((w) => w.id === id)?.title ?? id;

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
    ? { text: 'Example was run', careful: false }
    : e === 'source'
      ? { text: 'From its sources, not run', careful: false }
      : { text: 'Draft, not checked', careful: true };

/** "December 2026", whatever the time zone. */
const dayOf = (reviewed: string): string =>
  new Date(`${reviewed}T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

export function freshnessMark(freshness: Freshness, reviewed: string): Mark {
  if (freshness === 'unreviewed') return { text: 'No check date', careful: true };
  const day = `Checked ${dayOf(reviewed)}`;
  if (freshness === 'current') return { text: day, careful: false };
  return freshness === 'aging'
    ? { text: `${day}, getting old`, careful: true }
    : { text: `${day}, over a year ago`, careful: true };
}

/** Both in one line: "Example was run. Checked December 2026". */
export function trustWords(c: { evidence: Evidence; freshness: Freshness; reviewed: string }): Mark {
  const marks = [evidenceMark(c.evidence), freshnessMark(c.freshness, c.reviewed)];
  return { text: marks.map((m) => m.text).join('. '), careful: marks.some((m) => m.careful) };
}

/** A source's address and what to call it: its own words, or else the site and page. */
export function sourceOf(source: string): { href: string; label: string } | null {
  const href = /https:\/\/[^\s<>"]+/.exec(source)?.[0].replace(/[).,;]+$/, '');
  if (!href) return null;
  const words = source.replace(href, '').replace(/^[\s()[\]:.,;-]+|[\s()[\]:,;-]+$/g, '');
  return { href, label: words || href.replace(/^https:\/\/(?:www\.)?/, '').replace(/\/$/, '') };
}
