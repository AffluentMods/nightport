// The built-in development knowledge, for every kind of workspace: which entries there are, the map a
// chat starts from, and the list of one topic. Neither the map nor a list ever holds an entry's body:
// a chat sees what there is, then reads the few it needs (retrieve.ts). No Electron imports: the app
// and the memory server that runs outside it both use this. Nothing here reads my own notes or files.
import { WORKSPACES, WORKSPACE_IDS, type WorkspaceId } from '../shared/workspace';
import { checkEntry, parseKnowledgeId, type Evidence, type KnowledgeEntry, type KnowledgeProblem } from './schema';

export interface KnowledgeCatalog {
  entries: ReadonlyMap<string, KnowledgeEntry>;
  problems: readonly KnowledgeProblem[];
}

/** Who is asking. Roblox entries exist only for a caller that says `allowRoblox: true`. */
export interface KnowledgeAccess {
  allowRoblox?: boolean;
  /** The kinds of work the chat's project is set up for. They come first; nothing else is hidden. */
  workspaces?: readonly WorkspaceId[];
}

function catalogFrom(packs: readonly (readonly [string, readonly unknown[]])[]): KnowledgeCatalog {
  const entries = new Map<string, KnowledgeEntry>();
  const problems: KnowledgeProblem[] = [];
  for (const [name, list] of packs)
    list.forEach((raw, i) => {
      const where = `${name}[${i}]`;
      const { entry, problems: own } = checkEntry(raw, where);
      problems.push(...own);
      if (!entry) return;
      if (entries.has(entry.id))
        problems.push({ where, id: entry.id, level: 'error', message: 'another entry has this id' });
      else entries.set(entry.id, entry);
    });
  return { entries, problems };
}

/** Builds a catalog from entries. The first of two with one id stays. */
export const buildCatalog = (raw: readonly unknown[], name = 'entries'): KnowledgeCatalog => catalogFrom([[name, raw]]);

/** Builds a catalog from pack files: their paths, and their text as it is on disk. */
export function catalogFromPacks(files: Readonly<Record<string, string>>): KnowledgeCatalog {
  const packs: [string, unknown[]][] = [];
  const broken: KnowledgeProblem[] = [];
  // In the order of their names, so the same packs always give the same catalog.
  for (const file of Object.keys(files).sort()) {
    const name = file.split('/').at(-1)!;
    const bad = (message: string) => broken.push({ where: name, id: '', level: 'error', message });
    try {
      const list: unknown = JSON.parse(files[file]!.replace(/^\uFEFF/, ''));
      if (Array.isArray(list)) packs.push([name, list]);
      else bad('is not a list of entries');
    } catch {
      bad('is not valid JSON');
    }
  }
  const built = catalogFrom(packs);
  return { entries: built.entries, problems: [...broken, ...built.problems] };
}

let bundled: KnowledgeCatalog | undefined;

/**
 * The catalog that ships with the app. The packs are put in the bundle as text when it is built, so
 * there are no files to find at run time, and they are read the first time somebody asks.
 */
export function bundledKnowledge(): KnowledgeCatalog {
  bundled ??= catalogFromPacks(
    import.meta.glob('./packs/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>,
  );
  return bundled;
}

// Only checked entries get here, so their ids always have three parts.
export const workspaceOf = (entry: KnowledgeEntry): WorkspaceId => parseKnowledgeId(entry.id)!.workspace;
export const topicOf = (entry: KnowledgeEntry): string => entry.id.split('/')[1]!;
export const workspaceTitle = (id: WorkspaceId): string => WORKSPACES.find((w) => w.id === id)?.title ?? id;

export const workspaceVisible = (id: WorkspaceId, access: KnowledgeAccess): boolean =>
  id !== 'roblox' || access.allowRoblox === true;

/** Whether this caller may know the entry is there at all. */
export const canSee = (entry: KnowledgeEntry, access: KnowledgeAccess): boolean =>
  workspaceVisible(workspaceOf(entry), access);

/** At most `max` characters on one line, cut at a word where there is one. */
export function clip(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 3);
  const space = cut.lastIndexOf(' ');
  // Never half of a character that takes two places.
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}...`;
}

export type Freshness = 'current' | 'aging' | 'stale' | 'unreviewed';
const DAY_MS = 86_400_000;

/** How old an entry's last check is: within half a year, within a year, longer ago, or never. */
export function freshnessOf(reviewed: string, now: Date): Freshness {
  const days = reviewed ? (now.getTime() - Date.parse(`${reviewed}T00:00:00Z`)) / DAY_MS : Number.NaN;
  // A day still to come (with a day of slack for time zones) is not a check that happened.
  if (Number.isNaN(days) || days < -1) return 'unreviewed';
  return days <= 183 ? 'current' : days <= 365 ? 'aging' : 'stale';
}

/** What a list says about an entry. Never its body. */
export interface KnowledgeCard {
  id: string;
  title: string;
  summary: string;
  when: string;
  evidence: Evidence;
  reviewed: string;
  freshness: Freshness;
  /** How long its body is, in characters. */
  chars: number;
}

export const cardOf = (e: KnowledgeEntry, now: Date): KnowledgeCard => ({
  id: e.id,
  title: clip(e.title, 120),
  summary: clip(e.summary, 240),
  when: clip(e.when, 200),
  evidence: e.evidence,
  reviewed: e.reviewed,
  freshness: freshnessOf(e.reviewed, now),
  chars: e.body.length,
});

export interface TopicCount {
  topic: string;
  entries: number;
}

export interface MapWorkspace {
  id: WorkspaceId;
  title: string;
  /** One of the chat's own workspaces. */
  own: boolean;
  entries: number;
  topics: TopicCount[];
  /** Topics there was no room for here. */
  moreTopics: number;
}

export interface KnowledgeMap {
  kind: 'map';
  entries: number;
  workspaces: MapWorkspace[];
  /** Workspaces with nothing in them yet. */
  empty: WorkspaceId[];
}

const MAP_TOPICS_OWN = 40;
const MAP_TOPICS_OTHER = 12;

function topicCounts(entries: readonly KnowledgeEntry[]): TopicCount[] {
  const counts = new Map<string, number>();
  for (const e of entries) counts.set(topicOf(e), (counts.get(topicOf(e)) ?? 0) + 1);
  return [...counts]
    .map(([topic, n]) => ({ topic, entries: n }))
    .sort((a, b) => b.entries - a.entries || (a.topic < b.topic ? -1 : 1));
}

/** All there is, in one small answer: each workspace with its topics, the chat's own first. */
export function knowledgeMap(catalog: KnowledgeCatalog, access: KnowledgeAccess = {}): KnowledgeMap {
  const workspaces: MapWorkspace[] = [];
  const empty: WorkspaceId[] = [];
  const all = [...catalog.entries.values()];
  for (const id of WORKSPACE_IDS) {
    if (!workspaceVisible(id, access)) continue;
    const list = all.filter((e) => workspaceOf(e) === id);
    if (!list.length) {
      empty.push(id);
      continue;
    }
    const own = access.workspaces?.includes(id) ?? false;
    const topics = topicCounts(list);
    const shown = topics.slice(0, own ? MAP_TOPICS_OWN : MAP_TOPICS_OTHER);
    const moreTopics = topics.length - shown.length;
    workspaces.push({ id, title: workspaceTitle(id), own, entries: list.length, topics: shown, moreTopics });
  }
  workspaces.sort((a, b) => Number(b.own) - Number(a.own));
  return { kind: 'map', entries: workspaces.reduce((n, w) => n + w.entries, 0), workspaces, empty };
}

export interface KnowledgeTopicsArgs {
  workspace: string;
  /** With it, the entries of that topic. Without it, the workspace's topics. */
  topic?: string;
  offset?: number;
}

export interface KnowledgeTopics {
  kind: 'topics';
  workspace: string;
  topic: string;
  topics: TopicCount[];
  entries: KnowledgeCard[];
  total: number;
  /** The offset that gives the rest, or null when this is all. */
  next: number | null;
  /** Why there is nothing here, or ''. */
  gap: string;
}

const LIST_TOPICS = 60;
const LIST_ENTRIES = 25;

/** One workspace's topics, or one topic's entries, a page at a time. No bodies. */
export function knowledgeTopics(
  catalog: KnowledgeCatalog,
  args: KnowledgeTopicsArgs,
  access: KnowledgeAccess = {},
  now: Date = new Date(),
): KnowledgeTopics {
  const workspace = clip(args.workspace.toLowerCase(), 80);
  const topic = clip((args.topic ?? '').toLowerCase(), 160);
  const offset = Math.max(0, Math.floor(args.offset ?? 0) || 0);
  const out: KnowledgeTopics = {
    kind: 'topics',
    workspace,
    topic,
    topics: [],
    entries: [],
    total: 0,
    next: null,
    gap: '',
  };
  const known = WORKSPACE_IDS.filter((w) => workspaceVisible(w, access));
  if (!known.some((w) => w === workspace))
    return { ...out, gap: `There is no workspace "${workspace}". There are: ${known.join(', ')}.` };
  const all = [...catalog.entries.values()].filter((e) => workspaceOf(e) === workspace);
  if (!all.length) return { ...out, gap: `Nothing is written for ${workspace} yet.` };
  const topics = topicCounts(all);
  const nextOf = (total: number, size: number) => (offset + size < total ? offset + size : null);
  if (!topic)
    return {
      ...out,
      topics: topics.slice(offset, offset + LIST_TOPICS),
      total: topics.length,
      next: nextOf(topics.length, LIST_TOPICS),
    };
  const list = all.filter((e) => topicOf(e) === topic).sort((a, b) => (a.id < b.id ? -1 : 1));
  if (!list.length)
    return {
      ...out,
      topics: topics.slice(0, LIST_TOPICS),
      gap: `${workspace} has no topic "${topic}". Its topics are listed here.`,
    };
  return {
    ...out,
    entries: list.slice(offset, offset + LIST_ENTRIES).map((e) => cardOf(e, now)),
    total: list.length,
    next: nextOf(list.length, LIST_ENTRIES),
  };
}
