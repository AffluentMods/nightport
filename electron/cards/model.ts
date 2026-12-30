// The Brain's cards, as data: reading a Markdown file into a card (its properties, title,
// summary, evidence and links), deciding whether it is stale, and writing the compact index text
// a model reads first. Pure: no files, no database, no Electron.
import { createHash } from 'node:crypto';
import path from 'node:path';
import { linkRefs, linkTargets } from '../vault/links';
import { firstHeading, parseFrontMatter, prop, stripComments } from '../vault/markdown';

/** The shared scope: playbooks and knowledge in the vault, read by every project. */
export const PLAYBOOKS = 'playbooks';

/**
 * The folder of a project's vault that only the person writes: vision, design tokens, what must
 * not be touched. Models read its cards and never change them (chat/human-rules-guard.ts).
 */
export const HUMAN_RULES_DIR = '00_Human_Rules';

/** Whether a path (relative or absolute, either slash) is that folder or inside one. */
export const inHumanRules = (p: string): boolean =>
  p
    .split(/[\\/]+/)
    // Windows opens "name." and "name " as "name".
    .some((s) => s.replace(/[. ]+$/, '').toLowerCase() === HUMAN_RULES_DIR.toLowerCase());

export const CARD_TYPES = [
  'rule-card',
  'pattern-card',
  'gotcha-card',
  'blueprint-card',
  'craft-card',
  'moc',
  'manifest',
  'sop',
  'adr',
  'project',
  'asset',
  'source',
  'note',
] as const;
export type CardType = (typeof CARD_TYPES)[number];
export const CARD_STATUSES = ['draft', 'active', 'needs-review', 'superseded', 'archived', ''] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];
export const CARD_EVIDENCE = ['runtime', 'source', 'unverified', ''] as const;
export type CardEvidence = (typeof CARD_EVIDENCE)[number];

/** Human-readable evidence tag for index/search/read outputs, or empty when none is claimed. */
export function evidenceLabel(evidence: CardEvidence | string | undefined): string {
  if (evidence === 'runtime') return 'runtime-verified';
  if (evidence === 'source') return 'source-only';
  if (evidence === 'unverified') return 'unverified';
  return '';
}

/** A card id: letters, digits and - _ . / (a path without its .md is one). */
export const CARD_ID = /^[\p{L}\p{N}][\p{L}\p{N} _.\-/()]{0,199}$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SUMMARY_MAX = 240;
const COMBINED_SUMMARY_MAX = 460;
const META_MAX = 240;
const LINK_MAX = 300;
const RUNTIME_VERIFY_KEYS = ['runtime_verified', 'studio_verified', 'device_verified', 'engine_verified'] as const;

export interface CardLink {
  target: string;
  kind: 'wikilink' | 'markdown';
}

export interface ParsedCard {
  /** The `id` property, when the card has a usable one. */
  ownId: string | null;
  title: string;
  type: CardType;
  domain: string;
  status: CardStatus;
  lastVerified: string | null;
  reviewCycleDays: number | null;
  /** The `cover` property: an image beside the card, as written. */
  cover: string | null;
  /** The `description` property, when present. */
  description: string;
  /** The `when_to_use` property: guidance on which tasks should open this card. */
  whenToUse: string;
  /** Evidence backing this card: runtime-verified, source-only, unverified, or empty. */
  evidence: CardEvidence;
  /** Explicit runtime verification flag when declared (yes/true -> true, no/false -> false, omitted -> null). */
  runtimeVerified: boolean | null;
  summary: string;
  /** The body, without the properties block. */
  body: string;
  /** What its wikilinks and relative Markdown card links point at, without aliases or headings, each once. */
  links: string[];
  /** Extracted card links with syntax kind so folder-relative Markdown links resolve distinctly from wikilinks. */
  linkEdges: CardLink[];
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 3).trimEnd()}...` : s);

/** A slug for a scope or a file name: lower case words joined by hyphens. */
export function slugOf(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'untitled';
}

/** The first paragraph of prose under the title: the fallback summary. */
function firstProse(body: string): string {
  for (const block of stripComments(body).split(/\r?\n\s*\r?\n/)) {
    const text = oneLine(block);
    if (!text || /^(#|\||```|---|!\[|<)/.test(text)) continue;
    return oneLine(
      text
        .replace(/^[-*>]\s+/, '')
        // A link reads as its words: [[id|the pack]] is "the pack", [[id]] is "id".
        .replace(/!?\[\[([^\]|]*)\|?([^\]]*)\]\]/g, (_m, target: string, alias: string) => alias || target)
        .replace(/[*_`]/g, ''),
    );
  }
  return '';
}

/**
 * Whether a link target can refer to a Markdown card rather than a non-card asset (.base, .png,
 * .ts, .json, etc.). Allows no extension, .md/.markdown, and numeric suffixes like R-01.01.
 */
export function isCardLinkTarget(target: string): boolean {
  const clean = target.trim();
  if (!clean || clean.length > LINK_MAX) return false;
  const base = path.posix.basename(clean.replace(/\\/g, '/'));
  if (!base || base === '.' || base === '..') return false;
  const ext = path.posix.extname(base).toLowerCase();
  if (!ext || ext === '.md' || ext === '.markdown') return true;
  if (/^\.\d+$/.test(ext)) return true;
  return !/^\.[a-z][a-z0-9]{0,7}$/i.test(ext);
}

/** [[target]], [[target|alias]] and [[target#heading]] in a body, outside code. */
export function wikilinks(body: string): string[] {
  const out = new Set<string>();
  for (const ref of linkRefs({}, body, { embeds: false, properties: false })) {
    if (ref.kind !== 'wikilink') continue;
    const target = oneLine(ref.target.split('#')[0]!).replace(/\.md$/i, '');
    if (target && target.length <= LINK_MAX) out.add(target);
  }
  return [...out];
}

/** Extracts wikilinks and relative Markdown card links using shared vault link extraction. */
export function cardLinks(props: Record<string, string | string[]>, body: string): CardLink[] {
  // Reuse linkTargets/linkRefs so code fences, inline code, HTML comments, embeds and external URLs stay aligned.
  const refs = linkRefs(props, body, { embeds: false });
  if (!refs.length && !linkTargets(props, body, { embeds: false }).length) return [];
  const seen = new Set<string>();
  const out: CardLink[] = [];
  for (const ref of refs) {
    const raw = oneLine(ref.target.split('#')[0]!).replace(/\\/g, '/');
    if (!raw || raw.length > LINK_MAX) continue;
    if (ref.kind === 'markdown') {
      if (!isCardLinkTarget(raw)) continue;
      const key = raw.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ target: raw, kind: 'markdown' });
    } else {
      const clean = raw.replace(/\.(md|markdown)$/i, '');
      if (!clean || !isCardLinkTarget(clean)) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ target: clean, kind: 'wikilink' });
    }
  }
  return out;
}

const parseBool = (raw: string | null): boolean | null => {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v === 'yes' || v === 'true' || v === '1') return true;
  if (v === 'no' || v === 'false' || v === '0') return false;
  return null;
};

/** Whether a card cites sources in front matter or a non-empty `## Sources` section. */
function hasSourceCitations(props: Record<string, string | string[]>, body: string): boolean {
  for (const key of ['sources', 'source']) {
    const v = props[key];
    if (Array.isArray(v) ? v.some((x) => x.trim()) : typeof v === 'string' && v.trim()) return true;
  }
  const clean = stripComments(body);
  const m = /^#{2,3}\s+sources\s*$/im.exec(clean);
  if (!m) return false;
  const rest = clean.slice(m.index + m[0].length);
  for (const line of rest.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^#{1,6}\s+/.test(trimmed)) return false;
    return true;
  }
  return false;
}

/**
 * Classifies evidence conservatively: any explicit `*_verified: no` blocks a runtime claim.
 * Distinguishes runtime-verified cards from source-only (docs/cited) and unverified cards.
 */
function parseEvidence(
  props: Record<string, string | string[]>,
  body: string,
): { evidence: CardEvidence; runtimeVerified: boolean | null } {
  let sawTrue = false;
  let sawFalse = false;
  for (const key of RUNTIME_VERIFY_KEYS) {
    const parsed = parseBool(prop(props, key));
    if (parsed === true) sawTrue = true;
    else if (parsed === false) sawFalse = true;
  }
  const rawEvidence = (prop(props, 'evidence') ?? '').trim().toLowerCase();
  const hasSources = hasSourceCitations(props, body);

  if (sawFalse) return { evidence: hasSources ? 'source' : 'unverified', runtimeVerified: false };
  if (sawTrue || rawEvidence === 'runtime' || rawEvidence === 'runtime-verified')
    return { evidence: 'runtime', runtimeVerified: true };
  if (rawEvidence === 'source' || rawEvidence === 'source-only' || rawEvidence === 'docs')
    return { evidence: 'source', runtimeVerified: null };
  if (rawEvidence === 'unverified') return { evidence: 'unverified', runtimeVerified: false };
  if (hasSources) return { evidence: 'source', runtimeVerified: null };
  return { evidence: '', runtimeVerified: null };
}

/** Reads a Markdown file's text into a card. `fileTitle` is its name without .md. */
export function parseCard(text: string, fileTitle: string): ParsedCard {
  const { props, body } = parseFrontMatter(text);
  const p = (k: string) => prop(props, k);
  const rawType = (p('type') ?? '').toLowerCase();
  const rawStatus = (p('status') ?? '').toLowerCase();
  const verified = p('last_verified');
  const cycle = Number(p('review_cycle_days'));
  const ownId = p('id');
  const description = cut(oneLine(p('description') ?? ''), META_MAX);
  const whenToUse = cut(oneLine(p('when_to_use') ?? ''), META_MAX);
  const baseSummary = oneLine(p('summary') ?? p('description') ?? firstProse(body));
  let summary: string;
  if (whenToUse && !baseSummary.toLowerCase().includes(whenToUse.toLowerCase())) {
    const lead = cut(baseSummary, SUMMARY_MAX);
    summary = lead
      ? cut(`${lead}${/[.!?]$/.test(lead) ? '' : '.'} When to use: ${whenToUse}`, COMBINED_SUMMARY_MAX)
      : cut(`When to use: ${whenToUse}`, COMBINED_SUMMARY_MAX);
  } else {
    summary = cut(baseSummary, SUMMARY_MAX);
  }
  const { evidence, runtimeVerified } = parseEvidence(props, body);
  const linkEdges = cardLinks(props, body);
  return {
    ownId: ownId && CARD_ID.test(ownId) ? ownId : null,
    title: cut(oneLine(p('title') ?? firstHeading(body) ?? fileTitle), 200) || fileTitle,
    type: (CARD_TYPES as readonly string[]).includes(rawType) ? (rawType as CardType) : 'note',
    domain: cut(oneLine(p('domain') ?? ''), 80),
    status: (CARD_STATUSES as readonly string[]).includes(rawStatus) ? (rawStatus as CardStatus) : '',
    lastVerified: verified && DATE.test(verified) ? verified : null,
    reviewCycleDays: Number.isInteger(cycle) && cycle > 0 && cycle <= 3650 ? cycle : null,
    cover: p('cover'),
    description,
    whenToUse,
    evidence,
    runtimeVerified,
    summary,
    body,
    links: linkEdges.map((e) => e.target),
    linkEdges,
  };
}

export const hashOf = (text: string) => createHash('sha256').update(text).digest('hex');

/** Whole days from a YYYY-MM-DD date to today (local), or null without a date. */
export function daysSince(date: string | null, now: Date = new Date()): number | null {
  if (!date || !DATE.test(date)) return null;
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const then = Date.UTC(y, m - 1, d);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.floor((today - then) / 86_400_000);
}

/**
 * Stale: it has a review cycle and was last checked longer ago than that (or never). A card with no
 * review cycle is never stale: it made no promise to be re-checked. Retired cards aren't either.
 */
export function isStale(
  c: { lastVerified: string | null; reviewCycleDays: number | null; status: string },
  now: Date = new Date(),
): boolean {
  if (!c.reviewCycleDays || c.status === 'superseded' || c.status === 'archived') return false;
  const days = daysSince(c.lastVerified, now);
  return days === null || days > c.reviewCycleDays;
}

export interface IndexLine {
  id: string;
  title: string;
  type: string;
  domain: string;
  status: string;
  summary: string;
  stale: boolean;
  evidence?: CardEvidence;
}

/** The most characters of index text a model gets for one scope (about 600 tokens a block). */
export const L0_MAX = 2400;
export const L1_MAX = 9000;

/**
 * The compact index of one scope, compiled from its cards: first what is in it (types and domains,
 * with counts), then one line per card grouped by domain. Cut at a budget, saying what was left out.
 */
export function compileIndex(scopeName: string, cards: readonly IndexLine[]): { l0: string; l1: string } {
  const live = cards.filter((c) => c.status !== 'archived' && c.status !== 'superseded');
  const count = (key: (c: IndexLine) => string) => {
    const m = new Map<string, number>();
    for (const c of live) m.set(key(c) || '(none)', (m.get(key(c) || '(none)') ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  const types = count((c) => c.type)
    .map(([t, n]) => `${t} ${n}`)
    .join(', ');
  const domains = count((c) => c.domain);
  const stale = live.filter((c) => c.stale).length;
  const drafts = live.filter((c) => c.status === 'draft').length;
  const runtimeCount = live.filter((c) => c.evidence === 'runtime').length;
  const sourceCount = live.filter((c) => c.evidence === 'source').length;
  const unverifiedCount = live.filter((c) => c.evidence === 'unverified').length;
  const evidenceParts = [
    runtimeCount ? `${runtimeCount} runtime-verified` : '',
    sourceCount ? `${sourceCount} source-only` : '',
    unverifiedCount ? `${unverifiedCount} unverified` : '',
  ].filter(Boolean);
  const l0Lines = [
    `${scopeName}: ${live.length} ${live.length === 1 ? 'card' : 'cards'}${cards.length > live.length ? ` (${cards.length - live.length} retired, not listed)` : ''}.`,
    types ? `By type: ${types}.` : '',
    drafts ? `${drafts} ${drafts === 1 ? 'draft' : 'drafts'}: verify before treating as settled.` : '',
    evidenceParts.length ? `Evidence: ${evidenceParts.join(', ')}.` : '',
    stale ? `${stale} past their review date: treat those as possibly out of date.` : '',
    domains.length ? 'Domains:' : '',
    ...domains.map(([d, n]) => `- ${d} (${n})`),
  ].filter(Boolean);
  let l0 = l0Lines.join('\n');
  if (l0.length > L0_MAX) l0 = `${l0.slice(0, L0_MAX - 40).trimEnd()}\n(more domains not listed)`;

  const byDomain = new Map<string, IndexLine[]>();
  for (const c of live) {
    const k = c.domain || '(none)';
    byDomain.set(k, [...(byDomain.get(k) ?? []), c]);
  }
  const out: string[] = [];
  let used = 0;
  let left = 0;
  for (const [domain] of domains) {
    const group = (byDomain.get(domain) ?? []).sort((a, b) => a.title.localeCompare(b.title));
    const head = `## ${domain}`;
    if (used + head.length > L1_MAX) {
      left += group.length;
      continue;
    }
    out.push(head);
    used += head.length + 1;
    for (const c of group) {
      const ev = evidenceLabel(c.evidence);
      const line = `- [[${c.id}]] ${c.title} | ${c.type}${c.status ? `, ${c.status}` : ''}${ev ? `, ${ev}` : ''}${c.stale ? ', past review' : ''}${c.summary ? ` | ${cut(c.summary, 120)}` : ''}`;
      if (used + line.length > L1_MAX) {
        left += 1;
        continue;
      }
      out.push(line);
      used += line.length + 1;
    }
  }
  if (left) out.push(`(${left} more ${left === 1 ? 'card' : 'cards'} not listed: use brain_search.)`);
  return { l0, l1: out.join('\n') };
}

/** Reciprocal rank fusion of ranked id lists (keyword, and semantic when there is one). */
export function fuseRanks(lists: readonly (readonly string[])[], k = 60): string[] {
  const score = new Map<string, number>();
  for (const list of lists)
    list.forEach((id, i) => score.set(id.toLowerCase(), (score.get(id.toLowerCase()) ?? 0) + 1 / (k + i + 1)));
  const first = new Map<string, string>();
  for (const list of lists) for (const id of list) if (!first.has(id.toLowerCase())) first.set(id.toLowerCase(), id);
  return [...score].sort((a, b) => b[1] - a[1]).map(([id]) => first.get(id)!);
}
