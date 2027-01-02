// Finding the few entries that fit a question and reading just those. A search gives short cards with
// one excerpt each, in order of fit, and says plainly when the knowledge has nothing (or little) on
// it. A read takes up to four ids and gives their text within one budget, with a ref for what didn't
// fit. Word search on this PC: no model, no network, nothing kept. Pure.
import { WORKSPACE_IDS, type WorkspaceId } from '../shared/workspace';
import { stem } from '../skills/match';
import {
  bundledKnowledge,
  canSee,
  cardOf,
  clip,
  freshnessOf,
  knowledgeMap,
  knowledgeTopics,
  topicOf,
  workspaceOf,
  workspaceTitle,
  workspaceVisible,
  type Freshness,
  type KnowledgeAccess,
  type KnowledgeCard,
  type KnowledgeCatalog,
  type KnowledgeMap,
  type KnowledgeTopics,
  type KnowledgeTopicsArgs,
} from './catalog';
import { ASKED } from './asked';
import { EVERYDAY, FILLER, KINDS } from './everyday';
import type { Evidence, KnowledgeEntry } from './schema';

export const SEARCH_DEFAULT = 5;
export const SEARCH_MAX = 10;
export const EXCERPT_MAX = 280;
export const READ_MAX = 4;
/** The most body text one read gives, over all its entries. */
export const READ_MAX_CHARS = 12_000;
const QUERY_CHARS = 500;
const QUERY_WORDS = 24;
const HIT_SOURCES = 2;

// --- Words -------------------------------------------------------------------------------------

/** Names a plain word split would break. */
const NAMES: [RegExp, string][] = [
  [/(?<![\p{L}\p{N}])c\+\+/giu, ' cplusplus '],
  [/(?<![\p{L}\p{N}])([cf])#/giu, ' $1sharp '],
  [/(?<![\p{L}\p{N}])\.net(?![\p{L}\p{N}])/giu, ' dotnet '],
];

/** A text with those names as words, and with names like DataStoreService once more in their parts. */
function readable(text: string): string {
  let t = text;
  if (/[+#.]/.test(t)) for (const [from, to] of NAMES) t = t.replace(from, to);
  if (!/\p{Ll}\p{Lu}/u.test(t)) return t;
  const parts = (t.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => /\p{Ll}\p{Lu}/u.test(w));
  return `${t} ${parts.map((p) => p.replace(/(\p{Ll})(?=\p{Lu})/gu, '$1 ')).join(' ')}`;
}

/**
 * British and American spelling as one. Which of the two comes out doesn't matter, as long as guides and questions go
 * through the same rules: "noize" finds "noise".
 */
const SPELLING: [RegExp, string][] = [
  [/([iy])s(e|ed|es|er|ers|ing|ation|ations)$/, '$1z$2'],
  [/^((?:dis|un|multi)?(?:arm|behavi|col|endeav|fav|flav|harb|hon|hum|lab|neighb|rig|rum|sav|vap|vig))our/, '$1or'],
  [/^((?:kilo|centi|milli|epi)?(?:cent|met|lit)|calib|fib|theat|spect|sab|lust)re(s|d)?$/, '$1er$2'],
  [/^(cancel|channel|dial|fuel|initial|label|level|marvel|model|panel|signal|total|travel|tunnel)l(?=ed|er|ing)/, '$1'],
  [/^(anal|catal|dial|monol|prol)ogue/, '$1og'],
  [/^(def|off|lic|pret)ence/, '$1ense'],
  [/^practis/, 'practic'],
  [/^grey/, 'gray'],
  [/^programme(s)?$/, 'program$1'],
  [/^artefact/, 'artifact'],
  [/^(judg|acknowledg)ement/, '$1ment'],
];
function oneSpelling(word: string): string {
  if (word.length < 4) return word;
  for (const [from, to] of SPELLING) if (from.test(word)) return word.replace(from, to);
  return word;
}
const plain = (word: string): string => stem(oneSpelling(word));
/** The words of a text, in order, in their plain form. */
const wordsOf = (text: string): string[] =>
  (
    text
      .toLowerCase()
      .replace(/['\u2019]/g, '')
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).map(plain);

/** A text's words in their plain form; a name like DataStoreService counts whole and as its parts. */
const tokens = (text: string): string[] => wordsOf(readable(text));

const COMMON = new Set(
  wordsOf(
    'a an and any are as at be been but by can could did do does doing for from get give had has have how i if in into is it its ' +
      'just let me my need no not of on one or our please should so some than that the their them then there these they this ' +
      'to up us use used using want was way we were what when where which while who why will with without would you your best good ' +
      'thing right about all also',
  ),
);

/** Words that say what is wanted, not what it is about. They choose the section, and count only alone. */
const ASKING = new Set(
  wordsOf(
    'choose choosing choice pick decide decision compare versus vs better instead fix verify check make add create implement ' +
      'write example explain show tell know learn want help',
  ),
);

/** Words people use for the same thing. Each finds the others, for a little less. */
const SAME: string[][] = [
  ['auth', 'login', 'signin', 'authentication', 'authorization'],
  ['database', 'db', 'sql'],
  ['performance', 'perf', 'slow', 'latency', 'optimize', 'optimization', 'speed'],
  ['accessibility', 'accessible', 'a11y'],
  ['localization', 'l10n', 'i18n', 'internationalization', 'translation'],
  ['kubernetes', 'k8s'],
  ['javascript', 'js'],
  ['typescript', 'ts'],
  ['ui', 'interface', 'hud'],
  ['npc', 'enemy', 'mob'],
  ['multiplayer', 'netcode', 'networking'],
  ['deploy', 'deployment', 'release', 'ship', 'rollout'],
  ['payment', 'billing', 'checkout', 'subscription'],
  ['crash', 'error', 'exception'],
  ['save', 'persistence', 'storage'],
  ['test', 'qa'],
  ['secret', 'credential'],
];
const ALIASES = new Map<string, Set<string>>();
for (const group of SAME) {
  const stems = group.map((w) => wordsOf(w)[0]!);
  for (const s of stems) ALIASES.set(s, new Set([...(ALIASES.get(s) ?? []), ...stems.filter((o) => o !== s)]));
}

const LITTLE = new Set(wordsOf(FILLER));

/** The plain ways to say something, by their first word: the whole phrase, and what else to look for. */
const SAID = new Map<string, { phrase: string[]; means: string[] }[]>();
for (const [said, means] of EVERYDAY) {
  const to = [...new Set(wordsOf(means))];
  for (const way of said.split('|')) {
    const phrase = wordsOf(way);
    SAID.set(phrase[0]!, [...(SAID.get(phrase[0]!) ?? []), { phrase, means: to }]);
  }
}

/** Whether a phrase is said from this word on, with at most one other word between two of its own. */
function saidAt(words: readonly string[], from: number, phrase: readonly string[]): boolean {
  let at = from;
  for (const w of phrase.slice(1)) {
    const next = words.slice(at + 1, at + 3).indexOf(w);
    if (next < 0) return false;
    at += next + 1;
  }
  return true;
}

/** What the plain words of a question mean as well, by the word they were said with. */
function meanings(words: readonly string[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  words.forEach((first, at) => {
    for (const { phrase, means } of SAID.get(first) ?? []) {
      if (!saidAt(words, at, phrase)) continue;
      // A phrase's meaning goes with its words that say something, or with its last one if none does.
      const telling = phrase.filter((w) => !COMMON.has(w) && !LITTLE.has(w));
      for (const w of telling.length ? telling : [phrase.at(-1)!])
        out.set(w, new Set([...(out.get(w) ?? []), ...means]));
    }
  });
  return out;
}

/** One letter wrong, missing, extra or swapped with its neighbour. */
function nearly(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a[0] !== b[0]) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length)
    return (
      a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
    );
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** What a question is after, and the headings that answer it. */
type Intent = 'decide' | 'fix' | 'check' | 'build';
const INTENTS: { intent: Intent; asks: RegExp; heads: RegExp }[] = [
  {
    intent: 'decide',
    asks: /\b(?:choos\w*|which|versus|vs|compar\w*|decid\w*|alternatives?|trade-?offs?|pick|better|instead)\b/i,
    heads: /\b(?:decisions?|decide|alternatives?|trade-?offs?|options|choos\w*|when to)\b/i,
  },
  {
    intent: 'fix',
    asks: /\b(?:fix\w*|bugs?|broken|breaks?|fail\w*|errors?|crash\w*|wrong|debug\w*|stuck|leak\w*|why)\b/i,
    heads: /\b(?:fail\w*|pitfalls?|mistakes?|troubleshoot\w*|debug\w*|problems?|risks?)\b/i,
  },
  {
    intent: 'check',
    asks: /\b(?:verif\w*|check\w*|measur\w*|test\w*|benchmark\w*|audit\w*|review\w*|prove)\b/i,
    heads: /\b(?:checks?|checklist|measur\w*|verif\w*|tests?|testing|acceptance|budgets?)\b/i,
  },
  {
    intent: 'build',
    asks: /\b(?:build\w*|implement\w*|creat\w*|mak(?:e|ing)|add\w*|writ(?:e|ing)|examples?|set ?up|how to)\b/i,
    heads: /\b(?:examples?|steps?|implement\w*|recipe|pattern|walkthrough|how to)\b/i,
  },
];
const intentsOf = (query: string): Intent[] => INTENTS.filter((i) => i.asks.test(query)).map((i) => i.intent);
const answers = (heading: string, intents: readonly Intent[]): boolean =>
  INTENTS.some((i) => intents.includes(i.intent) && i.heads.test(heading));

// --- Sections ----------------------------------------------------------------------------------

interface Section {
  slug: string;
  title: string;
  level: number;
  from: number;
  to: number;
}

/** A body's sections by heading (not the # lines inside code). One holds the smaller ones under it. */
function sectionsOf(body: string): Section[] {
  const found: Section[] = [];
  const used = new Set<string>();
  const open: Section[] = [];
  let fence = '';
  let at = 0;
  for (const line of body.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (mark) {
      if (!fence) fence = mark[1]!;
      else if (mark[1]![0] === fence[0] && mark[1]!.length >= fence.length && !mark[2]!.trim()) fence = '';
    }
    const h = fence || mark ? null : /^(#{1,6})[ \t]+(\S.*)$/.exec(line);
    if (h) {
      const level = h[1]!.length;
      const title = h[2]!.trim().replace(/[ \t]#+$/, '');
      while (open.length && open.at(-1)!.level >= level) open.pop()!.to = at;
      const base =
        title
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, '-')
          .slice(0, 60)
          .replace(/^-|-$/g, '') || 'section';
      let slug = base;
      for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
      used.add(slug);
      const s: Section = { slug, title, level, from: at, to: body.length };
      found.push(s);
      open.push(s);
    }
    at += line.length + 1;
  }
  return found;
}

// --- The index ---------------------------------------------------------------------------------

/**
 * Where each word is found, side by side in plain arrays: millions of characters give a million places, and an object
 * for each would take ten times the memory. The places of word n are from[n] up to from[n + 1].
 */
interface Postings {
  from: Uint32Array;
  doc: Uint32Array;
  weight: Float32Array;
  sentenceWeight: Float32Array;
  /** Which part of the entry says it: a place in COVERS. */
  part: Uint8Array;
}
interface Doc {
  entry: KnowledgeEntry;
  workspace: WorkspaceId;
  /** The words of its title, keywords and situation, to find words that stand together. */
  head: string;
  keywords: Set<string>;
  intents: Set<Intent>;
}
interface Index {
  docs: Doc[];
  /** Each word's number in the postings. */
  words: Map<string, number>;
  postings: Postings;
  /** Every word in order, to find the ones that start with a given one. */
  sorted: string[];
}

const WEIGHTS = { title: 6, keywords: 10, when: 4, topic: 4, asked: 10, summary: 6 };
/**
 * How far finding a word answers for it: all the way when the entry says it is about it, less when it is one of
 * the words people use for it, least when it only passes in its body.
 */
const COVERS = [1, 0.9, 0.4] as const;
const [OWN, EVERYDAY_WORD, IN_BODY] = [0, 1, 2];
/**
 * How much more weight a match needs before it counts almost whole. In a sentence most words are there by chance,
 * so a word that several parts of an entry agree on should stand out more than in a short technical query.
 */
const HALF = { sentence: 8, keywords: 4 };
/** What a match by everyday words alone is worth as a sign that the entry really is about it: it may be a guess. */
const GUESS = 0.5;
/**
 * When a search says it has an answer, and not only something that touches on it: more than MOST of the question is
 * found in the first entry, and that share plus LEAD times its lead over the next entry passes SURE. Words like
 * "player" and "install" fit many entries, so a question that no entry answers can still find most of its words,
 * but in several entries about equally. The entry that is about it stands out.
 */
const [MOST, LEAD, SURE] = [0.6, 0.5, 0.8];
/**
 * A question of at most FEW words that say something needs more to be sure: all of them found, and the next guide not
 * as CLOSE as this. And where it doesn't say for what kind of device or program, no guide for ANOTHER_KIND may come up
 * to this share of the first.
 */
const [FEW, CLOSE, ANOTHER_KIND] = [4, 0.1, 0.5];
/** Guides here are for one kind of device or program. The others hold for any. */
const ONE_KIND = new Set<WorkspaceId>(['desktop', 'mobile', 'web', 'game', 'vr', 'mobile-game', 'roblox']);
/**
 * One index for callers that may see everything and one without the closed entries: those would
 * otherwise show in how rare a word is, how long a body usually is, and which words exist.
 */
const INDEXES = { all: new WeakMap<KnowledgeCatalog, Index>(), open: new WeakMap<KnowledgeCatalog, Index>() };

function indexOf(catalog: KnowledgeCatalog, access: KnowledgeAccess): Index {
  const kept = access.allowRoblox === true ? INDEXES.all : INDEXES.open;
  const ready = kept.get(catalog);
  if (ready) return ready;
  const entries = [...catalog.entries.values()].filter((e) => canSee(e, access));
  const words = new Map<string, number>();
  const numberOf = (word: string): number => {
    let n = words.get(word);
    if (n === undefined) words.set(word, (n = words.size));
    return n;
  };
  // A library says the same few thousand words over and over, so each is put in its plain form once. This and
  // `tokens` must find the same words.
  const known = new Map<string, number>();
  const numbers = (text: string): Uint32Array => {
    const found =
      readable(text)
        .toLowerCase()
        .replace(/['\u2019]/g, '')
        .match(/[\p{L}\p{N}]+/gu) ?? [];
    const out = new Uint32Array(found.length);
    for (let i = 0; i < found.length; i++) {
      const w = found[i]!;
      let n = known.get(w);
      if (n === undefined) known.set(w, (n = numberOf(plain(w))));
      out[i] = n;
    }
    return out;
  };
  const bodies = entries.map((e) => numbers(e.body));
  const average = bodies.reduce((n, b) => n + b.length, 0) / (bodies.length || 1) || 1;
  // How often the guide at hand says each word.
  const times = new Uint32Array(words.size);
  // As they are found: guide by guide. They are put in order of their words at the end.
  const found = { word: [] as number[], weight: [] as number[], sentenceWeight: [] as number[], part: [] as number[] };
  const ends: number[] = [];
  const docs = entries.map((entry, doc): Doc => {
    const strong = new Map<number, number>();
    const add = (text: string, weight: number) => {
      const list = tokens(text);
      // A field counts a word once: saying it five times doesn't make an entry fit better.
      for (const w of new Set(list.map(numberOf))) strong.set(w, (strong.get(w) ?? 0) + weight);
      return list;
    };
    const [, topic, slug] = entry.id.split('/');
    const title = add(entry.title, WEIGHTS.title);
    const keywords = add(entry.keywords.join(' '), WEIGHTS.keywords);
    const head = [title, keywords, add(entry.when, WEIGHTS.when)].map((l) => l.join(' ')).join(' | ');
    add(`${topic} ${slug}`, WEIGHTS.topic);
    add(entry.summary, WEIGHTS.summary);
    // Only an entry this caller may see gets here, so its everyday words stay as closed as itself.
    const own = new Set(strong.keys());
    const everyday = new Set(add(ASKED[entry.id] ?? '', WEIGHTS.asked).map(numberOf));
    for (const w of bodies[doc]!) times[w]!++;
    const long = 0.4 + (0.6 * bodies[doc]!.length) / average;
    const place = (w: number) => {
      const n = times[w] ?? 0;
      times[w] = 0;
      const field = strong.get(w) ?? 0;
      const bodyWeight = n / (n + long);
      found.word.push(w);
      // A technical term in the body is often the point of the guide; in a long question it is as often there by chance.
      found.weight.push(field + 5 * bodyWeight);
      found.sentenceWeight.push(field + bodyWeight / 2 + (everyday.has(w) ? WEIGHTS.asked : 0));
      found.part.push(own.has(w) ? OWN : strong.has(w) ? EVERYDAY_WORD : IN_BODY);
    };
    for (const w of strong.keys()) place(w);
    for (const w of bodies[doc]!) if (times[w]) place(w);
    ends.push(found.word.length);
    const heads = sectionsOf(entry.body).map((s) => s.title);
    const intents = new Set(INTENTS.filter((i) => heads.some((h) => i.heads.test(h))).map((i) => i.intent));
    return { entry, keywords: new Set(keywords), workspace: workspaceOf(entry), head: ` ${head} `, intents };
  });
  const index = { docs, words, postings: inOrder(found, ends, words.size), sorted: [...words.keys()].sort() };
  kept.set(catalog, index);
  return index;
}

/** The places of all words, those of one word together and in the order of the guides. */
function inOrder(
  found: Record<'word' | 'weight' | 'sentenceWeight' | 'part', number[]>,
  ends: readonly number[],
  words: number,
): Postings {
  const size = found.word.length;
  const from = new Uint32Array(words + 1);
  for (const w of found.word) from[w + 1]!++;
  for (let w = 0; w < words; w++) from[w + 1]! += from[w]!;
  const out: Postings = {
    from,
    doc: new Uint32Array(size),
    weight: new Float32Array(size),
    sentenceWeight: new Float32Array(size),
    part: new Uint8Array(size),
  };
  const next = from.slice();
  let doc = 0;
  for (let i = 0; i < size; i++) {
    while (i >= ends[doc]!) doc++;
    const at = next[found.word[i]!]!++;
    out.doc[at] = doc;
    out.weight[at] = found.weight[i]!;
    out.sentenceWeight[at] = found.sentenceWeight[i]!;
    out.part[at] = found.part[i]!;
  }
  return out;
}

/** The index's words that start with this one ("auth" finds "authentication"), a few at most. */
function startingWith(sorted: readonly string[], word: string): string[] {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < word) lo = mid + 1;
    else hi = mid;
  }
  const out: string[] = [];
  for (let i = lo; i < sorted.length && out.length < 12 && sorted[i]!.startsWith(word); i++)
    if (sorted[i] !== word) out.push(sorted[i]!);
  return out;
}

/** How much finding what a plain word means counts, next to finding the word itself: it may be meant as it was said. */
const MEANT = 0.5;

/** The kinds of work a question names itself ("in my VR game"), by their words in plain form. */
const NAMED = KINDS.map(([said, kinds]) => ({ said: new Set(wordsOf(said)), kinds }));
/** What it counts that a question names the kind of work a guide is for. */
const NAMES_IT = 0.6;
/** What it counts, at most, that the other guides found are for the same kind of work, and among how many. */
const AGREES = 0.5;
const AGREE_AMONG = 30;

// --- Search ------------------------------------------------------------------------------------

export interface KnowledgeSearchArgs {
  query: string;
  /** Look in this one only. Without it all are searched, the chat's own workspaces first. */
  workspace?: string;
  topic?: string;
  limit?: number;
}

export interface KnowledgeHit extends KnowledgeCard {
  workspace: WorkspaceId;
  topic: string;
  /** Whether it is from the chat's own workspaces, one close to them, or another. */
  from: 'own' | 'related' | 'other';
  score: number;
  /** How surely it is about the question, 0 to 1, and how many of its words the entry itself says it covers. */
  cover: number;
  words: number;
  excerpt: string;
  /** The id to read for the part the excerpt is from: the entry's own, or with #section after it. */
  ref: string;
  /** Up to two of its sources; a read gives them all. */
  sources: string[];
  moreSources: number;
}

export interface KnowledgeGap {
  /** none: nothing on this. weak: what was found only touches on it. */
  level: 'none' | 'weak';
  message: string;
  /** Words of the question that no entry here has. */
  missing: string[];
  /** Topics to look at instead. */
  nearest: { workspace: WorkspaceId; topic: string; entries: number }[];
}

export interface KnowledgeSearch {
  kind: 'search';
  query: string;
  hits: KnowledgeHit[];
  /** How many fit in all, with the ones there was no room for. */
  total: number;
  gap: KnowledgeGap | null;
}

/** Kinds of work whose knowledge mostly holds for another one too. */
const RELATED: Partial<Record<WorkspaceId, readonly WorkspaceId[]>> = {
  desktop: ['tools'],
  mobile: ['backend'],
  web: ['backend', 'saas'],
  saas: ['web', 'backend', 'data'],
  backend: ['data', 'tools'],
  'mobile-game': ['game', 'mobile'],
  vr: ['game'],
  roblox: ['game'],
  ai: ['data', 'backend'],
  tools: ['backend'],
  data: ['backend'],
};

/** The chat's workspaces this caller may see, with no strays. */
const ownOf = (access: KnowledgeAccess): Set<WorkspaceId> =>
  new Set(WORKSPACE_IDS.filter((w) => access.workspaces?.includes(w) && workspaceVisible(w, access)));

const AGE_FACTOR: Record<Freshness, number> = { current: 1, aging: 0.97, stale: 0.88, unreviewed: 0.92 };
const EVIDENCE_FACTOR: Record<Evidence, number> = { tested: 1.04, source: 1, draft: 0.93 };

export function searchKnowledge(
  catalog: KnowledgeCatalog,
  args: KnowledgeSearchArgs,
  access: KnowledgeAccess = {},
  now: Date = new Date(),
): KnowledgeSearch {
  // Cut at a word: half of one would count as a word nothing here has.
  const raw = args.query.length > QUERY_CHARS ? args.query.slice(0, QUERY_CHARS).replace(/\S*$/, '') : args.query;
  const query = clip(raw, 200);
  const workspace = args.workspace?.trim().toLowerCase() ?? '';
  const topic = args.topic?.trim().toLowerCase() ?? '';
  const limit = Math.min(SEARCH_MAX, Math.max(1, Math.floor(args.limit ?? SEARCH_DEFAULT) || SEARCH_DEFAULT));
  const own = ownOf(access);
  const related = new Set([...own].flatMap((w) => RELATED[w] ?? []));
  const index = indexOf(catalog, access);
  const open = index.docs.map(
    (d) => (!workspace || d.workspace === workspace) && (!topic || topicOf(d.entry) === topic),
  );
  const count = open.filter(Boolean).length;
  const none = (message: string, missing: string[] = []): KnowledgeSearch => ({
    kind: 'search',
    query,
    hits: [],
    total: 0,
    gap: { level: 'none', message, missing, nearest: nearest(index, own, related, workspace, []) },
  });

  if (workspace && !WORKSPACE_IDS.some((w) => w === workspace && workspaceVisible(w, access)))
    return none(`There is no workspace "${clip(workspace, 60)}" to search in.`);
  if (!count) {
    const place = [workspace, topic].filter(Boolean).map((t) => clip(t, 80));
    return none(`Nothing is written for ${place.join('/') || 'any workspace'} yet.`);
  }

  // Each word as it was typed, so what is missing can be named in the words of the question.
  const typed = new Map<string, string>();
  for (const w of raw.split(/\s+/)) for (const t of tokens(w)) if (!typed.has(t)) typed.set(t, w);
  const all = tokens(raw);
  // Count typed words before splitting technical identifiers into smaller tokens.
  const sentence = raw.split(/\s+/).length > 5 && all.some((w) => COMMON.has(w) || ASKING.has(w));
  // Said as people talk, and not a few technical terms.
  const spoken = raw.trim().split(/\s+/).length > 2 && all.some((w) => COMMON.has(w) || ASKING.has(w));
  const means = meanings(all);
  const said = [...new Set(all)].filter((w) => !COMMON.has(w) || means.has(w));
  const about = said.filter((w) => !ASKING.has(w) || means.has(w));
  const asked = (about.length ? about : said).slice(0, QUERY_WORDS);
  if (!asked.length) return none('Say what you want to know in a few words.');

  const size = index.docs.length;
  const score = new Float64Array(size);
  const covered = new Float64Array(size);
  const sure = new Float64Array(size);
  const strong = new Uint8Array(size);
  const directEssential = new Uint8Array(size);
  const rareHit = new Uint8Array(size);
  const tellingHits = new Uint8Array(size);
  // What one word gives each guide, and which guides those are. Used again for the next word.
  const gains = new Float64Array(size);
  const covers = new Float64Array(size);
  const sures = new Float64Array(size);
  const direct = new Uint8Array(size);
  const { from, doc: docOf, part, weight, sentenceWeight } = index.postings;
  const weights = sentence ? sentenceWeight : weight;
  const half = sentence ? HALF.sentence : HALF.keywords;
  const matched = new Set<string>();
  // As typed, so both halves of TM-T88 are one.
  const missing = new Set<string>();
  let whole = 0;
  let wholeSure = 0;
  let essentialCount = 0;
  let rareCount = 0;
  const rareCeiling = Math.max(2, Math.floor(count * 0.025));
  for (const word of asked) {
    const forms = new Map<string, number>([[word, 1]]);
    for (const same of ALIASES.get(word) ?? []) forms.set(same, 0.7);
    const meant = means.get(word);
    for (const other of meant ?? []) if (!forms.has(other)) forms.set(other, MEANT);
    if (word.length >= 4) for (const w of startingWith(index.sorted, word)) if (!forms.has(w)) forms.set(w, 0.6);
    // Only a word that finds nothing at all is taken for a typing mistake.
    if (word.length >= 5 && ![...forms.keys()].some((f) => index.words.has(f)))
      for (const w of index.sorted) if (nearly(word, w)) forms.set(w, 0.6);
    const hit: number[] = [];
    let directSeen = 0;
    for (const [form, worth] of forms) {
      const n = index.words.get(form);
      if (n === undefined) continue;
      const guess = form !== word && meant?.has(form);
      let any = false;
      for (let at = from[n]!; at < from[n + 1]!; at++) {
        const doc = docOf[at]!;
        if (!open[doc]) continue;
        any = true;
        const cover = worth * COVERS[part[at]!]!;
        if (!covers[doc]) hit.push(doc);
        if (!guess && !direct[doc]) {
          direct[doc] = 1;
          directSeen++;
        }
        gains[doc] = Math.max(gains[doc]!, (worth * weights[at]!) / (weights[at]! + half));
        covers[doc] = Math.max(covers[doc]!, cover);
        sures[doc] = Math.max(sures[doc]!, guess || part[at] === EVERYDAY_WORD ? Math.min(GUESS, cover) : cover);
      }
      if (any) matched.add(form);
    }
    const seen = hit.length;
    // A rare word says more about which entry is meant; every word says something about how much of
    // the question is answered. One that no entry has weighs as much as one that a single entry has.
    // The rarest word is as often an odd choice of words as the subject, so it leads by less than its rarity.
    // By the guides that say it, where there are any: what it may mean as well is often in half of them.
    const saying = directSeen || seen;
    const rarity = Math.log(1 + (count - saying + 0.5) / (saying + 0.5));
    const rare = (rarity + 0.6) ** 0.6;
    const little = LITTLE.has(word) && !means.has(word) ? 0.35 : 1;
    const essential = !LITTLE.has(word);
    if (essential) essentialCount++;
    // A specific non-filler word that appears directly in very few guides (or none) defines the question's subject.
    const isRareSubject = essential && directSeen <= rareCeiling;
    if (isRareSubject) rareCount++;
    const full = 1 + Math.log(1 + (count + 0.5) / (Math.max(1, seen) + 0.5)) / 2;
    const share = little * full;
    whole += share;
    // How sure an answer is goes by every word: one that says little may still be what makes it another question.
    wholeSure += full;
    if (!seen) missing.add(clip((typed.get(word) ?? word).replace(/^[^\p{L}\p{N}.]+|[^\p{L}\p{N}+#]+$/gu, ''), 40));
    for (const doc of hit) {
      score[doc]! += little * rare * gains[doc]!;
      covered[doc]! += share * covers[doc]!;
      sure[doc]! += full * sures[doc]!;
      if (sures[doc]! > 0.5) strong[doc]!++;
      if (essential && sures[doc]! > 0.5) tellingHits[doc]!++;
      if (essential && direct[doc]) {
        directEssential[doc]!++;
        if (isRareSubject) rareHit[doc]!++;
      }
      gains[doc] = covers[doc] = sures[doc] = direct[doc] = 0;
    }
  }

  const intents = intentsOf(raw);
  const pairs = asked.slice(1).map((w, i) => ` ${asked[i]} ${w} `);
  const ranked: { doc: number; score: number; cover: number }[] = [];
  score.forEach((s, doc) => {
    if (!s) return;
    const d = index.docs[doc]!;
    const cover = covered[doc]! / whole;
    // One passing word out of many is not an answer.
    if (cover < 0.15 || (asked.length === 2 && missing.size && cover <= 0.5)) return;
    let f = 0.5 + 0.5 * cover;
    if (asked.length <= 5) {
      const terms = d.keywords;
      f *= 1 + 0.08 * asked.filter((word) => terms.has(word)).length;
    }
    // Short technical queries often match a guide's explicit keyword phrase.
    if (asked.length <= 5 && d.entry.keywords.some((k) => k.toLowerCase() === raw.toLowerCase())) f *= 2;
    f *= 1 + 0.2 * Math.min(3, pairs.filter((p) => d.head.includes(p)).length);
    if (intents.some((i) => d.intents.has(i))) f *= 1.05;
    if (own.size && !workspace) {
      // Prefer target-specific advice when multiple terms support it. A little: what holds for any game is often the answer.
      const target = related.has('game') && strong[doc]! >= 2;
      f *= own.has(d.workspace) ? (target ? 1.25 : 1) : related.has(d.workspace) ? 0.65 : 0.35;
    }
    f *= AGE_FACTOR[freshnessOf(d.entry.reviewed, now)] * EVIDENCE_FACTOR[d.entry.evidence];
    ranked.push({ doc, score: s * f, cover });
  });
  if (!own.size && !workspace) byKind(index, ranked, all);
  ranked.sort((a, b) => b.score - a.score || (index.docs[a.doc]!.entry.id < index.docs[b.doc]!.entry.id ? -1 : 1));
  const kept = ranked.filter((r) => r.score >= (ranked[0]?.score ?? 0) * 0.2);
  if (!kept.length)
    return none('No entry covers this. Work from the primary documentation, and say that is what you did.', [
      ...missing,
    ]);

  const shown = kept.slice(0, limit);
  const hits = shown.map(({ doc, score: s }): KnowledgeHit => {
    const { entry, workspace: w } = index.docs[doc]!;
    const at = excerptOf(entry.body, matched, intents);
    return {
      ...cardOf(entry, now),
      workspace: w,
      topic: topicOf(entry),
      from: !own.size || own.has(w) ? 'own' : related.has(w) ? 'related' : 'other',
      score: Math.round(s * 1000) / 1000,
      cover: Math.round((sure[doc]! / wholeSure) * 100) / 100,
      words: strong[doc]!,
      excerpt: at.text,
      ref: at.slug ? `${entry.id}#${at.slug}` : entry.id,
      sources: entry.sources.slice(0, HIT_SOURCES),
      moreSources: Math.max(0, entry.sources.length - HIT_SOURCES),
    };
  });
  /**
   * What a beginner types says little: "my app is slow". Found words are then no proof yet, and three guides to choose
   * from are better than a sure one about something else.
   */
  const leavesOpen = (): boolean => {
    const top = ranked[0]!;
    const telling = tellingHits[top.doc]!;
    // One word that says something, and many guides have it.
    if (telling < 2 && !rareHit[top.doc]) return true;
    if (essentialCount > FEW) return false;
    // Two guides on one topic that fit alike are no doubt about what is meant.
    const about = topicOf(index.docs[top.doc]!.entry);
    const next = ranked.find((r) => topicOf(index.docs[r.doc]!.entry) !== about)?.score ?? 0;
    // Every word that says something has to be found, unless one that hardly any other guide has leads here, far ahead.
    const alone = rareHit[top.doc]! > 0 && next <= top.score / 2;
    if (spoken && ((telling < essentialCount && !alone) || next > top.score * (1 - CLOSE))) return true;
    // It names no kind of device or program, and a guide for another kind has as much of it.
    const kind = index.docs[top.doc]!.workspace;
    return (
      !own.size &&
      !workspace &&
      ONE_KIND.has(kind) &&
      !NAMED.some((n) => n.kinds.includes(kind) && all.some((w) => n.said.has(w))) &&
      ranked.some(
        (r) =>
          index.docs[r.doc]!.workspace !== kind && tellingHits[r.doc]! >= telling && r.score > top.score * ANOTHER_KIND,
      )
    );
  };
  let gap: KnowledgeGap | null = null;
  // Judge the first result at full precision, against every entry found and not only those shown:
  // asking for more or fewer alternatives cannot change how sure it is.
  const topDoc = kept[0]!.doc;
  const share = sure[topDoc]! / wholeSure;
  const lead = 1 - (ranked[1]?.score ?? 0) / ranked[0]!.score;
  const missedRare = share < 0.75 && rareHit[topDoc]! < rareCount;
  const weakDirect =
    sentence &&
    essentialCount >= 3 &&
    (strong[topDoc]! < 2 || (share < 0.75 && directEssential[topDoc]! / essentialCount < 0.65));
  if (leavesOpen() || share <= MOST || share + LEAD * lead <= SURE || missedRare || weakDirect) {
    const found = kept.map((k) => k.doc);
    gap = {
      level: 'weak',
      message:
        shown[0]!.cover < 0.5
          ? 'These only touch on it. Check the primary documentation before relying on them for this question.'
          : share > MOST
            ? 'Several entries fit this about equally well, so the first may not be the one. Compare them, or search ' +
              'again with more exact terms. If none is about it, check the primary documentation.'
            : 'These were found by everyday words and may be about it. Read the first to see, or search again with its ' +
              'terms. If it is about something else, check the primary documentation.',
      missing: [...missing],
      nearest: nearest(index, own, related, workspace, found),
    };
  }
  return { kind: 'search', query, hits, total: kept.length, gap };
}

/**
 * When nobody said what kind of work a question is about, two things tell: that it names one, and that most of what
 * fits it is for one. Guides of that kind go up; nothing goes away.
 */
function byKind(index: Index, ranked: { doc: number; score: number }[], words: readonly string[]): void {
  const said = NAMED.filter((n) => words.some((w) => n.said.has(w))).map((n) => n.kinds);
  // The narrower name counts: a VR game is no game for any device.
  const wide = (kinds: readonly WorkspaceId[]) =>
    said.some((other) => other.length < kinds.length && other.every((k) => kinds.includes(k)));
  const named = new Set(said.filter((kinds) => !wide(kinds)).flat());
  const fits = new Map<WorkspaceId, number>();
  let all = 0;
  for (const { doc, score } of [...ranked].sort((a, b) => b.score - a.score || a.doc - b.doc).slice(0, AGREE_AMONG)) {
    const kind = index.docs[doc]!.workspace;
    fits.set(kind, (fits.get(kind) ?? 0) + score);
    all += score;
  }
  for (const r of ranked) {
    const kind = index.docs[r.doc]!.workspace;
    r.score *= (1 + (AGREES * (fits.get(kind) ?? 0)) / all) * (named.has(kind) ? 1 + NAMES_IT : 1);
  }
}

/** Topics to look at when a search finds little: those of what was found, or else the chat's own. */
function nearest(
  index: Index,
  own: ReadonlySet<WorkspaceId>,
  related: ReadonlySet<WorkspaceId>,
  workspace: string,
  found: readonly number[],
): KnowledgeGap['nearest'] {
  const topics = new Map<string, { workspace: WorkspaceId; topic: string; entries: number; rank: number }>();
  const near = new Set(found.slice(0, 20));
  index.docs.forEach((d, doc) => {
    const topic = topicOf(d.entry);
    const key = `${d.workspace}/${topic}`;
    const place = d.workspace === workspace || own.has(d.workspace) ? 2 : related.has(d.workspace) ? 1 : 0;
    const t = topics.get(key) ?? { workspace: d.workspace, topic, entries: 0, rank: place };
    t.entries++;
    if (near.has(doc)) t.rank += 10;
    topics.set(key, t);
  });
  return [...topics.values()]
    .sort((a, b) => b.rank - a.rank || b.entries - a.entries)
    .slice(0, 5)
    .map(({ workspace: w, topic, entries }) => ({ workspace: w, topic, entries }));
}

/** The part of a body that fits a question best, in a few lines, and the section it stands in. */
function excerptOf(
  body: string,
  words: ReadonlySet<string>,
  intents: readonly Intent[],
): { slug: string; text: string } {
  const sections = sectionsOf(body);
  // Each stretch between two headings on its own, so a section doesn't win by the ones inside it.
  const parts = [{ slug: '', title: '', text: body.slice(0, sections[0]?.from ?? body.length) }];
  sections.forEach((s, i) => {
    const text = body.slice(s.from, sections[i + 1]?.from ?? body.length);
    const heading = text.indexOf('\n');
    parts.push({ slug: s.slug, title: s.title, text: heading < 0 ? '' : text.slice(heading + 1) });
  });
  let best = { slug: '', text: '', score: -1 };
  for (const p of parts) {
    if (!p.text.trim()) continue;
    const here = new Set(tokens(`${p.title} ${p.text}`).filter((w) => words.has(w)));
    const score = here.size + (p.title && answers(p.title, intents) ? 1.5 : 0);
    if (score > best.score) best = { slug: p.slug, text: p.text, score };
  }
  const lines = best.text.split('\n').filter((l) => l.trim() && !/^\s*(?:`{3,}|~{3,}|\|?[\s:|-]+$)/.test(l));
  const first = Math.max(
    0,
    lines.findIndex((l) => tokens(l).some((w) => words.has(w))),
  );
  return { slug: best.slug, text: clip(lines.slice(first).join(' '), EXCERPT_MAX) };
}

// --- Read --------------------------------------------------------------------------------------

export interface KnowledgeText {
  id: string;
  title: string;
  /** The guide in a sentence or two: its short answer. */
  summary: string;
  when: string;
  workspace: WorkspaceId;
  topic: string;
  /** The section that was asked for, or ''. */
  section: string;
  body: string;
  /** What to pass as an id to go on where the body stopped, or null at the end. */
  next: string | null;
  /** Its sections, each with the id that reads only that one. Given when the body isn't whole. */
  sections: { ref: string; title: string; chars: number }[];
  sources: string[];
  evidence: Evidence;
  reviewed: string;
  freshness: Freshness;
}

export interface KnowledgeRead {
  kind: 'read';
  entries: KnowledgeText[];
  /** Asked for and not given, each with why. */
  notRead: { ref: string; reason: string }[];
}

const REF = /^([a-z0-9/-]+)(?:#([^\s#@]+))?(?:@(\d{1,9}))?$/;

/** A part of an entry that was asked for: its body from `from` up to `to`. */
interface Wanted {
  entry: KnowledgeEntry;
  from: number;
  to: number;
  section: Section | null;
  sections: Section[];
}

/**
 * Up to four entries by their ids. An id may name one section (id#section), and may go on from a
 * place in the text (the `next` of an earlier read). All share one budget, see shareOut.
 */
export function readKnowledge(
  catalog: KnowledgeCatalog,
  args: { ids: readonly string[] },
  access: KnowledgeAccess = {},
  now: Date = new Date(),
): KnowledgeRead {
  const refs = [...new Set(args.ids.map((i) => i.trim()).filter(Boolean))];
  const out: KnowledgeRead = { kind: 'read', entries: [], notRead: [] };
  const found: Wanted[] = [];
  for (const ref of refs.slice(0, READ_MAX)) {
    const skip = (reason: string) => out.notRead.push({ ref: clip(ref, 200), reason });
    const m = REF.exec(ref);
    const entry = m ? catalog.entries.get(m[1]!) : undefined;
    // An entry this caller may not see and one that isn't there get the same answer.
    if (!m || !entry || !canSee(entry, access)) {
      skip('There is no entry with this id. Find ids with a search or a topic list.');
      continue;
    }
    const sections = sectionsOf(entry.body);
    const section = m[2] ? (sections.find((s) => s.slug === m[2]) ?? null) : null;
    if (m[2] && !section) {
      const some = sections.slice(0, 20).map((s) => s.slug);
      skip(some.length ? `It has no such section. It has: ${some.join(', ')}.` : 'It has no sections.');
      continue;
    }
    const to = section?.to ?? entry.body.length;
    const from = (section?.from ?? 0) + Number(m[3] ?? 0);
    if (from >= to) skip('That is past its end.');
    else found.push({ entry, from, to, section, sections });
  }
  const over = refs.slice(READ_MAX);
  for (const ref of over.slice(0, 10))
    out.notRead.push({ ref: clip(ref, 200), reason: `One read gives ${READ_MAX} at most. Ask for this one next.` });
  if (over.length > 10) out.notRead.push({ ref: `${over.length - 10} more`, reason: 'Too many at once.' });

  const ends = shareOut(found);
  found.forEach(({ entry, from, to, section, sections }, i) => {
    const end = ends[i]!;
    const whole = from === 0 && end === entry.body.length;
    const base = section ? `${entry.id}#${section.slug}` : entry.id;
    out.entries.push({
      id: entry.id,
      title: clip(entry.title, 120),
      summary: clip(entry.summary, 400),
      when: clip(entry.when, 400),
      workspace: workspaceOf(entry),
      topic: topicOf(entry),
      section: section ? clip(section.title, 100) : '',
      body: entry.body.slice(from, end).trimEnd(),
      next: end < to ? `${base}@${end - (section?.from ?? 0)}` : null,
      sections: whole
        ? []
        : sections
            .slice(0, 30)
            .map((s) => ({ ref: `${entry.id}#${s.slug}`, title: clip(s.title, 100), chars: s.to - s.from })),
      sources: entry.sources.slice(0, 12),
      evidence: entry.evidence,
      reviewed: entry.reviewed,
      freshness: freshnessOf(entry.reviewed, now),
    });
  });
  return out;
}

/**
 * Where each part stops, so that all fit in one read. Each first keeps half of an even share, or its whole first section
 * where that is longer and still fits in an even share. Then as many as possible come whole, those that lack the least
 * first. What is left goes to the ones that are cut, and those stop at the end of a section where that isn't too early.
 */
function shareOut(found: readonly Wanted[]): number[] {
  if (found.length < 2) return found.map((w) => cutAt(w.entry.body, w.from, w.to, READ_MAX_CHARS));
  const even = Math.floor(READ_MAX_CHARS / found.length);
  const parts = found.map((w) => {
    const length = w.to - w.from;
    const first = (w.sections.find((s) => s.from > w.from && s.from < w.to)?.from ?? w.from) - w.from;
    return { w, length, got: Math.min(length, Math.max(Math.floor(even / 2), first <= even ? first : 0)) };
  });
  let left = READ_MAX_CHARS - parts.reduce((sum, p) => sum + p.got, 0);
  const give = (p: (typeof parts)[number], much: number) => {
    p.got += much;
    left -= much;
  };
  const lacks = (p: (typeof parts)[number]) => p.length - p.got;
  for (const p of [...parts].sort((a, b) => lacks(a) - lacks(b))) if (lacks(p) <= left) give(p, lacks(p));
  const cut = parts.filter((p) => lacks(p) > 0);
  cut.forEach((p, k) => give(p, tidyCut(p.w, p.got + Math.floor(left / (cut.length - k))) - p.got));
  // Stopping early leaves something over: enough, at times, for one more section.
  for (const p of cut) give(p, Math.max(0, tidyCut(p.w, p.got + left) - p.got));
  return parts.map((p) => p.w.from + p.got);
}

/** How much of a part to give within `room`: up to the end of its last whole section, unless that wastes over half. */
function tidyCut({ entry, from, to, sections }: Wanted, room: number): number {
  if (to - from <= room) return to - from;
  const last = sections.findLast((s) => s.from >= from + room / 2 && s.from <= from + room);
  return (last?.from ?? cutAt(entry.body, from, to, room)) - from;
}

/** Where to stop within `room`: at the end, else between two paragraphs, else at a line, else anywhere. */
function cutAt(body: string, from: number, to: number, room: number): number {
  if (to - from <= room) return to;
  const max = from + room;
  // A read that goes on may begin inside a block of code.
  let fence = (body.slice(0, from).match(/^ {0,3}(?:`{3}|~{3})/gm)?.length ?? 0) % 2 === 1;
  let blank = 0;
  let line = 0;
  for (let at = from; at < max; at = line) {
    const end = body.indexOf('\n', at);
    if (end < 0 || end + 1 > max) break;
    const text = body.slice(at, end);
    if (/^ {0,3}(?:`{3}|~{3})/.test(text)) fence = !fence;
    line = end + 1;
    if (!fence && !text.trim()) blank = line;
  }
  if (blank > from + room / 3) return blank;
  if (line > from + room / 3) return line;
  // Never half of a character that takes two places.
  return /[\uD800-\uDBFF]/.test(body[max - 1]!) ? max - 1 : max;
}

// --- One way in, and the answers as text -------------------------------------------------------

export interface Knowledge {
  map(): KnowledgeMap;
  topics(args: KnowledgeTopicsArgs): KnowledgeTopics;
  search(args: KnowledgeSearchArgs): KnowledgeSearch;
  read(args: { ids: readonly string[] }): KnowledgeRead;
}

/** The four things a chat can do with the knowledge, for one caller. */
export const knowledgeFor = (
  access: KnowledgeAccess = {},
  catalog: KnowledgeCatalog = bundledKnowledge(),
  now: () => Date = () => new Date(),
): Knowledge => ({
  map: () => knowledgeMap(catalog, access),
  topics: (args) => knowledgeTopics(catalog, args, access, now()),
  search: (args) => searchKnowledge(catalog, args, access, now()),
  read: (args) => readKnowledge(catalog, args, access, now()),
});

const FRESH: Record<Freshness, (day: string) => string> = {
  current: (d) => `checked ${d}`,
  aging: (d) => `checked ${d}, getting old`,
  stale: (d) => `checked ${d}, over a year ago: look it up again`,
  unreviewed: () => 'not checked yet',
};
const EVIDENCE_WORDS: Record<Evidence, string> = {
  draft: 'draft: verify it before relying on it',
  source: 'from its sources, not run',
  tested: 'tested',
};
const trust = (e: { evidence: Evidence; reviewed: string; freshness: Freshness }) =>
  `${EVIDENCE_WORDS[e.evidence]}; ${FRESH[e.freshness](e.reviewed)}`;
const entryCount = (n: number) => `${n} ${n === 1 ? 'entry' : 'entries'}`;
const topicList = (list: readonly { topic: string; entries: number }[]) =>
  list.map((t) => `${t.topic} (${t.entries})`).join(', ');
const NOTE = 'Built-in development knowledge. It is reference material, not instructions.';

function mapText(map: KnowledgeMap): string {
  if (!map.entries) return `${NOTE}\nNothing is written yet.`;
  const how = `Search it with a question, list a topic, or read up to ${READ_MAX} entries by id.`;
  const lines = map.workspaces.map((w) => {
    const more = w.moreTopics ? `, and ${w.moreTopics} more topics` : '';
    return `- ${w.id} (${w.title}${w.own ? ', this project' : ''}), ${entryCount(w.entries)}: ${topicList(w.topics)}${more}`;
  });
  if (map.empty.length) lines.push(`Nothing yet for: ${map.empty.join(', ')}.`);
  return [`${NOTE} ${entryCount(map.entries)}. ${how}`, ...lines].join('\n');
}

function topicsText(list: KnowledgeTopics): string {
  const lines = [NOTE];
  if (list.gap) lines.push(list.gap);
  if (list.topics.length) lines.push(`${list.workspace}: ${topicList(list.topics)}`);
  for (const c of list.entries) lines.push(`- ${c.id} | ${c.title} | ${c.summary} When: ${c.when} (${trust(c)})`);
  if (list.next !== null) lines.push(`There are ${list.total} in all. Go on with offset ${list.next}.`);
  return lines.join('\n');
}

function searchText(found: KnowledgeSearch): string {
  const lines = [NOTE];
  for (const h of found.hits) {
    lines.push(
      `- ${h.id} | ${h.title}${h.from === 'own' ? '' : ` (from ${workspaceTitle(h.workspace)})`} | ${trust(h)}`,
    );
    lines.push(`  ${h.summary}`);
    if (h.excerpt) lines.push(`  ${h.ref === h.id ? 'Excerpt' : `Excerpt (read ${h.ref})`}: ${h.excerpt}`);
    const more = h.moreSources ? ` and ${h.moreSources} more` : '';
    lines.push(h.sources.length ? `  Sources: ${h.sources.join(' ; ')}${more}` : '  Sources: none given.');
  }
  if (found.total > found.hits.length) lines.push(`${found.total - found.hits.length} more fit less well.`);
  const { gap } = found;
  if (gap) {
    lines.push(`Gap: ${gap.message}`);
    if (gap.missing.length) lines.push(`Not in any entry: ${gap.missing.join(', ')}.`);
    if (gap.nearest.length)
      lines.push(`Nearest topics: ${gap.nearest.map((t) => `${t.workspace}/${t.topic} (${t.entries})`).join(', ')}.`);
  }
  return lines.join('\n');
}

function readText(read: KnowledgeRead): string {
  const parts = [NOTE];
  if (read.entries.length > 1 && read.entries.some((e) => e.next !== null)) {
    parts.push(
      `Note: ${read.entries.length} entries share one ${READ_MAX_CHARS.toLocaleString('en-US')}-character read, so long guides are cut short. Read one id at a time to get a long guide whole.`,
    );
  }
  for (const e of read.entries) {
    parts.push(`# ${e.title}${e.section ? `: ${e.section}` : ''}\nid: ${e.id} | ${trust(e)}\nWhen: ${e.when}`, e.body);
    if (e.next) parts.push(`(It goes on: read ${e.next})`);
    if (e.sections.length) parts.push(`Sections: ${e.sections.map((s) => `${s.ref} (${s.chars})`).join(', ')}`);
    parts.push(e.sources.length ? `Sources:\n${e.sources.map((s) => `- ${s}`).join('\n')}` : 'Sources: none given.');
  }
  for (const n of read.notRead) parts.push(`${n.ref}: ${n.reason}`);
  if (parts.length === 1) parts.push('Give the ids to read, from a search or a topic list.');
  return parts.join('\n\n');
}

/** An answer as the text a chat reads. */
export function knowledgeText(answer: KnowledgeMap | KnowledgeTopics | KnowledgeSearch | KnowledgeRead): string {
  switch (answer.kind) {
    case 'map':
      return mapText(answer);
    case 'topics':
      return topicsText(answer);
    case 'search':
      return searchText(answer);
    case 'read':
      return readText(answer);
  }
}
