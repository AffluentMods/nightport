// What one piece of the built-in development knowledge looks like, and the check every entry passes
// before a chat can find it. The packs (packs/*.json) hold one array of entries per subject. An
// entry that breaks the format is left out and reported, never guessed at, and one bad entry never
// takes the others with it. Pure.
import { WORKSPACE_IDS, type WorkspaceId } from '../shared/workspace';

/** draft: not checked. source: checked against the sources it names. tested: also run, with proof. */
export const EVIDENCE = ['draft', 'source', 'tested'] as const;
export type Evidence = (typeof EVIDENCE)[number];

export interface KnowledgeEntry {
  /** workspace/topic/slug, lower case with hyphens. The workspace is one of WORKSPACE_IDS. */
  id: string;
  title: string;
  summary: string;
  /** The situation that calls for it. */
  when: string;
  keywords: string[];
  /** Markdown. Only a read gives it. */
  body: string;
  /** Public pages it rests on, each with its https address. */
  sources: string[];
  /** The day it was last checked (YYYY-MM-DD), or '' when it never was. */
  reviewed: string;
  evidence: Evidence;
}

export interface KnowledgeProblem {
  /** The pack and place in it, like "web.json[3]". */
  where: string;
  /** The entry's id, or '' when it has none that can be read. */
  id: string;
  /** error: the entry was left out. warning: it was kept, with the part named here put right. */
  level: 'error' | 'warning';
  message: string;
}

const FIELDS = ['id', 'title', 'summary', 'when', 'keywords', 'body', 'sources', 'reviewed', 'evidence'];
const TEXT_FIELDS = ['title', 'summary', 'when', 'body'] as const;
const PART = '[a-z0-9]+(?:-[a-z0-9]+)*';
const ID = new RegExp(`^(${PART})/(${PART})/(${PART})$`);
const ID_MAX = 160;
const SOURCE_MAX = 400;

export interface KnowledgeId {
  workspace: WorkspaceId;
  topic: string;
  slug: string;
}

/** An id's three parts, or null when it isn't one. */
export function parseKnowledgeId(id: string): KnowledgeId | null {
  const m = id.length <= ID_MAX ? ID.exec(id) : null;
  const workspace = WORKSPACE_IDS.find((w) => w === m?.[1]);
  return m && workspace ? { workspace, topic: m[2]!, slug: m[3]! } : null;
}

/** Whether a text is a real day written YYYY-MM-DD (2026-02-30 is not). */
function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

const isTextList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((s) => typeof s === 'string' && s.trim() !== '');

/** Checks one entry. The entry is null when it can't be used; the problems say why. */
export function checkEntry(
  raw: unknown,
  where: string,
): { entry: KnowledgeEntry | null; problems: KnowledgeProblem[] } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    return { entry: null, problems: [{ where, id: '', level: 'error', message: 'is not an object' }] };
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id : '';
  const problems: KnowledgeProblem[] = [];
  const say = (level: KnowledgeProblem['level'], message: string) => problems.push({ where, id, level, message });

  if (!parseKnowledgeId(id))
    say('error', 'id must be workspace/topic/slug in lower case with hyphens, with a known workspace');
  for (const f of TEXT_FIELDS) {
    const v = r[f];
    if (typeof v !== 'string' || !v.trim()) say('error', `${f} must be a text that is not empty`);
  }
  for (const f of ['keywords', 'sources'])
    if (!isTextList(r[f])) say('error', `${f} must be a list of texts, none of them empty`);
  if (typeof r.reviewed !== 'string' || (r.reviewed !== '' && !isDay(r.reviewed)))
    say('error', 'reviewed must be a day (YYYY-MM-DD) or empty');
  if (!EVIDENCE.some((e) => e === r.evidence)) say('error', `evidence must be one of ${EVIDENCE.join(', ')}`);
  const extra = Object.keys(r).filter((k) => !FIELDS.includes(k));
  if (extra.length) say('error', `has fields that are not in the format: ${extra.slice(0, 5).join(', ')}`);
  if (problems.length) return { entry: null, problems };

  const e = r as unknown as KnowledgeEntry;
  const sources = e.sources
    .map((s) => s.trim())
    .filter((s) => s.length <= SOURCE_MAX && /https:\/\/[^\s/]+\.[^\s/]+/.test(s));
  if (sources.length < e.sources.length)
    say('warning', `a source with no https address, or longer than ${SOURCE_MAX} characters, was left out`);
  // A claim of having been checked needs the day, and the pages it was checked against.
  let evidence = e.evidence;
  if (evidence !== 'draft' && (!e.reviewed || (evidence === 'source' && !sources.length))) {
    say('warning', `says "${evidence}" without a review day or a source, so it counts as a draft`);
    evidence = 'draft';
  }
  return {
    entry: {
      id,
      title: e.title.trim(),
      summary: e.summary.trim(),
      when: e.when.trim(),
      keywords: e.keywords.map((k) => k.trim()),
      body: e.body.replace(/\r\n?/g, '\n').trim(),
      sources,
      reviewed: e.reviewed,
      evidence,
    },
    problems,
  };
}
