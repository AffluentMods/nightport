// Whether the built-in development knowledge keeps to its format, covers what it should and is found when asked for.
// The packs (electron/knowledge/packs) are checked wherever they are. What a senior person would look for in each kind
// of work, the questions and the claims about the code are in tests/qa/knowledge, which the public source is without:
// those parts are skipped there. To check packs and a search from another folder before they are put together:
//   KNOWLEDGE_ROOT=<checkout with electron/knowledge> KNOWLEDGE_PACKS=<a pack folder> KNOWLEDGE_REPORT=<file.json>
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CardIndex, type CardRoot } from '../../electron/cards/index';
import { brainGetIndexTool, brainReadCardsTool, brainSearchTool } from '../../electron/cards/queries';
import { STUDIO_PACKS } from '../../electron/games/studio-packs';
import { VR_TOPICS } from '../../electron/games/studio-vr';
import type { Logger } from '../../electron/log';
import { seedRobloxKnowledgeVault } from '../../electron/roblox/vault-template';
import { STUDIO_ROLES } from '../../electron/shared/game-studio';
import { WORKSPACES, WORKSPACE_IDS, type WorkspaceId } from '../../electron/shared/workspace';
import { BUILTIN_SKILLS } from '../../electron/skills/builtin';
import { indexSkills, searchSkills } from '../../electron/skills/match';
import { ROBLOX_SKILLS } from '../../electron/skills/roblox';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';

const REPO = path.join(import.meta.dirname, '../..');
const ROOT = process.env.KNOWLEDGE_ROOT || REPO;
const PACKS = process.env.KNOWLEDGE_PACKS || path.join(ROOT, 'electron/knowledge/packs');
const QA = path.join(REPO, 'tests/qa/knowledge');
const hasQa = existsSync(QA);
const packFiles = existsSync(PACKS)
  ? readdirSync(PACKS)
      .filter((f) => f.endsWith('.json'))
      .sort()
  : [];
const engine = path.join(ROOT, 'electron/knowledge/retrieve.ts');

const json = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
/** About four characters to a token: the same rough count as the app's own. */
const tokensOf = (text: string) => Math.round(text.length / 4);

// --- The format every entry keeps to ---

interface Entry {
  id: string;
  title: string;
  summary: string;
  when: string;
  keywords: string[];
  body: string;
  sources: string[];
  reviewed: string;
  evidence: 'draft' | 'source' | 'tested';
}
const FIELDS = ['body', 'evidence', 'id', 'keywords', 'reviewed', 'sources', 'summary', 'title', 'when'];
const PART = '[a-z0-9]+(?:-[a-z0-9]+)*';
const ID = new RegExp(`^(${PART})/(${PART})/(${PART})$`);
const isDay = (d: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(d) &&
  !Number.isNaN(Date.parse(d)) &&
  new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);

/** What is wrong with an entry, in words. A test it says it passed has to be one that is there. */
function wrongWith(raw: unknown, today: string, isTest: (file: string) => boolean): string[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['is not an object'];
  const e = raw as Entry;
  const bad: string[] = [];
  if (Object.keys(e).sort().join() !== FIELDS.join()) bad.push(`has the fields ${Object.keys(e).sort().join(', ')}`);
  for (const f of ['id', 'title', 'summary', 'when', 'body'] as const)
    if (typeof e[f] !== 'string' || !e[f].trim()) bad.push(`${f} is empty or no text`);
  for (const f of ['keywords', 'sources'] as const)
    if (!Array.isArray(e[f]) || e[f].some((s) => typeof s !== 'string' || !s.trim())) bad.push(`${f} is no text list`);
  if (bad.length) return bad;
  const id = ID.exec(e.id);
  if (!id || !WORKSPACE_IDS.includes(id[1] as WorkspaceId)) bad.push('id is not workspace/topic/slug');
  if (!e.keywords.length) bad.push('has no keywords');
  if (e.sources.some((s) => !/^https:\/\/[^\s/]+\.[^\s/]+/.test(s))) bad.push('a source is not an https address');
  if (typeof e.reviewed !== 'string' || (e.reviewed && !isDay(e.reviewed))) bad.push('reviewed is not a day');
  else if (e.reviewed > today) bad.push('reviewed is a day to come');
  if (!['draft', 'source', 'tested'].includes(e.evidence)) bad.push('evidence is not draft, source or tested');
  if (e.evidence !== 'draft' && (!e.reviewed || !e.sources.length)) bad.push('is checked by nothing, or never');
  if (e.evidence === 'tested' && !(e.body.match(/\btests\/[\w./-]+\.\w+/g) ?? []).some(isTest))
    bad.push('says tested and names no test that is there');
  const text = JSON.stringify(e);
  if (/[\u2013\u2014]/.test(text)) bad.push('has a long dash');
  if (/[a-z]:\\{1,4}users\\{1,4}(?!<)|\/(?:Users|home)\/(?!<)\w/i.test(text)) bad.push('has a path from a person');
  return bad;
}

/** What a body leaves out of a decision, other ways, an example, how it fails and a check with a number. */
function thinIn(body: string): string[] {
  const heads = [...body.matchAll(/^#+ +(.+)$/gm)].map((m) => m[1]!).join(' | ');
  return [
    /decision|decide|choos|approach/i.test(heads) ? '' : 'decision',
    /alternative|trade|instead of|rather than|options|when not|compare/i.test(`${heads} ${body}`) ? '' : 'alternatives',
    /example|walkthrough|recipe/i.test(heads) ? '' : 'worked example',
    /fail|pitfall|mistake|goes wrong/i.test(heads) ? '' : 'failure modes',
    /check|measur|verif|accept|test/i.test(heads) && /\d/.test(body) ? '' : 'measurable checks',
  ].filter(Boolean);
}

const packs = packFiles.map((file) => ({ file, list: json<Entry[]>(path.join(PACKS, file)) }));
const entries = packs.flatMap((p) => (Array.isArray(p.list) ? p.list : []));

describe('the format of the knowledge', () => {
  const good: Entry = {
    id: 'tools/cli-design/exit-codes',
    title: 'Exit codes',
    summary: 'Say how it went.',
    when: 'A script runs your command.',
    keywords: ['cli'],
    body: '## Decision\n0 is well.',
    sources: ['https://example.com/a'],
    reviewed: '2026-01-02',
    evidence: 'source',
  };
  const say = (change: Partial<Record<keyof Entry, unknown>> & { more?: string }) =>
    wrongWith({ ...good, ...change }, '2026-02-01', (f) => f === 'tests/unit/there.test.ts').join('; ');

  it('takes a good entry, and says what is wrong with a bad one', () => {
    expect(say({})).toBe('');
    expect(say({ reviewed: '', evidence: 'draft', sources: [] })).toBe('');
    expect(say({ id: 'cooking/soup/leek' })).toContain('id is not');
    expect(say({ id: 'tools/CLI/x' })).toContain('id is not');
    expect(say({ id: 'tools/cli' })).toContain('id is not');
    expect(say({ keywords: 'cli' })).toContain('keywords is no text list');
    expect(say({ more: 'x' })).toContain('has the fields');
    expect(say({ sources: ['http://example.com'] })).toContain('https');
    expect(say({ reviewed: '2026-02-30' })).toContain('not a day');
    expect(say({ reviewed: '2026-03-01' })).toContain('to come');
    expect(say({ reviewed: '' })).toContain('checked by nothing');
    expect(say({ body: 'One \u2014 two' })).toContain('long dash');
    expect(say({ body: ['See C:', 'Users', 'sam', 'notes'].join('\\') })).toContain('path from a person');
  });

  it('believes "tested" only with a test that is there', () => {
    expect(say({ evidence: 'tested' })).toContain('names no test');
    expect(say({ evidence: 'tested', body: 'Shown by tests/unit/gone.test.ts' })).toContain('names no test');
    expect(say({ evidence: 'tested', body: 'Shown by tests/unit/there.test.ts.' })).toBe('');
  });

  it('sees what a body leaves out', () => {
    expect(thinIn('## Decision\nUse A rather than B.\n## Example\nx\n## Failure checks\nUnder 50 ms.')).toEqual([]);
    expect(thinIn('Just do it well.')).toHaveLength(5);
  });

  it.skipIf(!packFiles.length)('holds for every entry of every pack, and no id is there twice', () => {
    const today = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const isTest = (f: string) => existsSync(path.join(ROOT, f)) || existsSync(path.join(REPO, f));
    const bad = packs.flatMap(({ file, list }) =>
      Array.isArray(list)
        ? list.flatMap((e, i) => wrongWith(e, today, isTest).map((w) => `${file}[${i}] ${e?.id ?? ''}: ${w}`))
        : [`${file}: is not a list`],
    );
    expect(bad).toEqual([]);
    const ids = entries.map((e) => e.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });
});

// --- What should be covered, and what is ---

interface Topic {
  id: string;
  title: string;
  cross: string[];
  state: 'none' | 'reminder' | 'partial';
  today: string[];
  gap: string;
  acceptance: string[];
  sources: { url: string; status: number; page: string }[];
}
interface Query {
  id: string;
  kind: 'find' | 'short' | 'cross' | 'wording' | 'scope' | 'irrelevant' | 'missing';
  workspace: WorkspaceId;
  allowRoblox: boolean;
  query: string;
  expect: string[];
  exclude: string[];
}
interface Inventory {
  held: { what: string; file: string; proof: string }[];
  reach: { who: string; file: string; proof: string }[];
  claims: { id: string; file: string; proof: string }[];
}
const topics = hasQa ? json<{ topics: Topic[] }>(path.join(QA, 'coverage.json')).topics : [];
const queries = hasQa ? json<Query[]>(path.join(QA, 'queries.json')) : [];
const packMap = hasQa ? json<{ entries: Record<string, string[]> }>(path.join(QA, 'pack-map.json')).entries : {};
const topicIds = new Set(topics.map((t) => t.id));
/** The topics an entry is about: by its own id, or as read by hand. */
const topicsOf = (id: string): string[] => {
  const own = id.split('/').slice(0, 2).join('/');
  return [...new Set([...(topicIds.has(own) ? [own] : []), ...(packMap[id] ?? [])])];
};
const covered = new Set(entries.flatMap((e) => topicsOf(e.id)));

describe.skipIf(!hasQa)('the list of what should be covered', () => {
  it('has every workspace, and embedded, cloud, accessibility and security across them', () => {
    expect(topicIds.size).toBe(topics.length);
    for (const w of WORKSPACE_IDS)
      expect(topics.filter((t) => t.id.startsWith(`${w}/`)).length, w).toBeGreaterThanOrEqual(8);
    for (const [cross, least] of [
      ['embedded', 8],
      ['cloud', 7],
      ['accessibility', 5],
      ['security', 8],
    ] as const)
      expect(topics.filter((t) => t.cross.includes(cross)).length, cross).toBeGreaterThanOrEqual(least);
  });

  it('gives each topic a gap, two checks and a public source, and says rightly what is there today', () => {
    const packIds = new Set(STUDIO_PACKS.filter((p) => p.version > 0).map((p) => p.id));
    const skills = new Set([...BUILTIN_SKILLS, ...ROBLOX_SKILLS].map((s) => s.name));
    const there: Record<string, (ref: string) => boolean> = {
      pack: (r) => packIds.has(r),
      skill: (r) => skills.has(r),
      'vr-topic': (r) => VR_TOPICS.some((t) => t.id === r),
      'roblox-card': (r) => existsSync(path.join(REPO, 'electron/roblox/vault-template', r)),
    };
    const bad: string[] = [];
    for (const t of topics) {
      if (!new RegExp(`^(${PART})/${PART}$`).test(t.id)) bad.push(`${t.id}: not workspace/topic`);
      if (!t.gap || t.acceptance.length < 2) bad.push(`${t.id}: no gap or too few checks`);
      if (!t.sources.length || t.sources.some((s) => !s.url.startsWith('https://'))) bad.push(`${t.id}: sources`);
      for (const ref of t.today) {
        const at = ref.indexOf(':');
        if (!there[ref.slice(0, at)]?.(ref.slice(at + 1))) bad.push(`${t.id}: ${ref} is not there`);
      }
      const state = !t.today.length ? 'none' : t.today.every((r) => r.startsWith('pack:')) ? 'reminder' : 'partial';
      if (state !== t.state) bad.push(`${t.id}: is ${state}, not ${t.state}`);
    }
    expect(bad).toEqual([]);
  });

  it('puts only topics that are there in the questions and in the map of entries', () => {
    const bad = [
      ...queries.flatMap((q) => q.expect.filter((e) => !topicIds.has(e)).map((e) => `${q.id}: ${e}`)),
      ...Object.entries(packMap).flatMap(([id, to]) => to.filter((e) => !topicIds.has(e)).map((e) => `${id}: ${e}`)),
      ...queries.flatMap((q) =>
        q.exclude.filter((e) => !WORKSPACE_IDS.some((w) => e === `${w}/`)).map((e) => `${q.id}: ${e}`),
      ),
    ];
    expect(bad).toEqual([]);
    expect(new Set(queries.map((q) => q.id)).size).toBe(queries.length);
    for (const w of WORKSPACE_IDS)
      expect(queries.filter((q) => q.workspace === w && q.kind === 'find').length, w).toBeGreaterThanOrEqual(3);
  });

  it('keeps its claims about the code true', () => {
    const inventory = json<Inventory>(path.join(QA, 'inventory.json'));
    const gone = [...inventory.held, ...inventory.reach, ...inventory.claims]
      .filter((c) => !readFileSync(path.join(REPO, c.file), 'utf8').includes(c.proof))
      .map((c) => `${c.file}: ${c.proof}`);
    expect(gone).toEqual([]);
    // The numbers in it.
    expect(WORKSPACES).toHaveLength(13);
    expect(STUDIO_ROLES).toHaveLength(25);
    expect(STUDIO_ROLES.filter((r) => r.brief.endsWith('report evidence and gaps.'))).toHaveLength(13);
    expect(STUDIO_PACKS.filter((p) => p.version > 0)).toHaveLength(33);
    expect(BUILTIN_SKILLS).toHaveLength(36);
    expect(ROBLOX_SKILLS).toHaveLength(12);
  });
});

// --- Finding it ---

/** One way to look things up: the ids it gives, best first, and the text a model has to read for them. */
interface Way {
  search(q: Query): { ids: string[]; text: string; gap: string };
}
interface Result {
  id: string;
  kind: Query['kind'];
  query: string;
  expect: string[];
  ids: string[];
  /** Where the first right one is, from 1; 0 when it isn't there. */
  rank: number;
  noise: string[];
  gap: string;
  tokens: number;
  ms: number;
}
function ask(way: Way, q: Query, right: (id: string) => string[]): Result {
  way.search(q);
  const start = performance.now();
  for (let i = 0; i < 5; i++) way.search(q);
  const ms = (performance.now() - start) / 5;
  const { ids, text, gap } = way.search(q);
  return {
    id: q.id,
    kind: q.kind,
    query: q.query,
    expect: q.expect,
    ids,
    rank: ids.findIndex((id) => right(id).some((t) => q.expect.includes(t))) + 1,
    noise: ids.filter((id) => q.exclude.some((x) => id.startsWith(x))),
    gap,
    tokens: tokensOf(text),
    ms: Math.round(ms * 100) / 100,
  };
}
const share = (part: number, of: number) => (of ? Math.round((part / of) * 1000) / 1000 : null);
const upTo = (list: number[], p: number) =>
  [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))] ?? 0;
function sum(results: Result[]) {
  const asked = results.filter((r) => r.expect.length);
  const unknown = results.filter((r) => r.kind === 'irrelevant' || r.kind === 'missing');
  return {
    questions: asked.length,
    first: share(asked.filter((r) => r.rank === 1).length, asked.length),
    inFive: share(asked.filter((r) => r.rank >= 1 && r.rank <= 5).length, asked.length),
    withNoise: share(asked.filter((r) => r.noise.length).length, asked.length),
    falseAnswers: unknown.filter((r) => r.ids.length && !r.gap).map((r) => r.id),
    tokens: {
      middle: upTo(
        results.map((r) => r.tokens),
        0.5,
      ),
      most: Math.max(0, ...results.map((r) => r.tokens)),
    },
    ms: {
      middle: upTo(
        results.map((r) => r.ms),
        0.5,
      ),
      most: Math.max(0, ...results.map((r) => r.ms)),
    },
  };
}

const report: Record<string, unknown> = {};
afterAll(() => {
  if (process.env.KNOWLEDGE_REPORT) writeFileSync(process.env.KNOWLEDGE_REPORT, `${JSON.stringify(report, null, 2)}\n`);
});

describe.skipIf(!hasQa)('what a chat finds today, before the built-in knowledge', () => {
  const log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as unknown as Logger;
  let dir = '';
  let db: DatabaseSync;

  beforeAll(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'knowledge-coverage-'));
    db = openDatabase(path.join(dir, 'app.db'));
    const store = new Store(db);
    const roots: CardRoot[] = ['Toy Harbor', 'Paper Shop'].map((name) => {
      const at = path.join(dir, name);
      mkdirSync(at);
      writeFileSync(path.join(at, 'README.md'), `# ${name}\n\nA made-up project.\n`);
      return { scope: name.toLowerCase().replace(' ', '-'), name, projectId: store.addProject(at, name).id, dir: at };
    });
    seedRobloxKnowledgeVault(roots[0]!.dir);
    const index = new CardIndex({
      db,
      log,
      roots: (wanted) => roots.filter((r) => !wanted || wanted(r.scope)),
      denied: () => false,
      op: () => () => undefined,
    });
    index.scan();
    index.close();
  });
  afterAll(() => {
    db?.close();
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  const idsIn = (text: string) => [...text.matchAll(/^- \[\[(.+?)\]\]/gm)].map((m) => m[1]!);

  it('keeps the Roblox notes to the project that has them', () => {
    expect(idsIn(brainSearchTool(db, { query: 'remote rate limit', project: 'toy-harbor' })).length).toBeGreaterThan(0);
    for (const q of queries.filter((x) => x.workspace === 'roblox' || x.kind === 'scope'))
      expect(idsIn(brainSearchTool(db, { query: q.query, project: 'paper-shop' })), q.id).toEqual([]);
  });

  it('measures the notes, the skills and what they cost to read', () => {
    const cardTopics = new Map<string, string[]>();
    for (const t of topics)
      for (const ref of t.today.filter((r) => r.startsWith('roblox-card:'))) {
        const slug = ref.split('/').at(-1)!.replace(/\.md$/, '');
        const id = /^([A-Z]-[\d.]+)/.exec(slug)?.[1] ?? slug;
        cardTopics.set(id, [...(cardTopics.get(id) ?? []), t.id]);
      }
    const cards: Way = {
      search: (q) => {
        const text = brainSearchTool(db, { query: q.query, project: 'toy-harbor' });
        return { ids: idsIn(text), text, gap: text.startsWith('No card') ? 'none' : '' };
      },
    };
    const index = indexSkills(
      [...BUILTIN_SKILLS, ...ROBLOX_SKILLS].map((s) => ({ ...s, description: `${s.does} ${s.when}` })),
    );
    const skills: Way = {
      search: (q) => {
        const found = searchSkills(index, q.query);
        return {
          ids: found.map((s) => s.name),
          text: found.map((s) => `${s.name}: ${s.description}`).join('\n'),
          gap: found.length ? '' : 'none',
        };
      },
    };
    const roblox = queries.filter((q) => q.workspace === 'roblox');
    const byCard = roblox.map((q) => ask(cards, q, (id) => cardTopics.get(id) ?? []));
    const bySkill = queries.map((q) =>
      ask(skills, q, (name) => topics.filter((t) => t.today.includes(`skill:${name}`)).map((t) => t.id)),
    );
    const list = brainGetIndexTool(db, { project: 'toy-harbor' });
    const four = brainReadCardsTool(db, { ids: ['P-07', 'P-08', 'P-12', 'R-05.01'] });
    report.today = {
      robloxNotes: {
        inKeywords: sum(byCard.filter((r) => r.kind === 'short')),
        inPlainWords: sum(byCard.filter((r) => r.kind !== 'short')),
        results: byCard,
      },
      skills: { ...sum(bySkill), results: bySkill },
      indexTokens: tokensOf(list),
      fourCardsTokens: tokensOf(four),
    };
    // Every word of a question has to be in a note, so whole sentences find nothing today: measured, not asked for.
    expect(sum(byCard.filter((r) => r.kind === 'short')).inFive!).toBeGreaterThanOrEqual(0.5);
  });
});

interface Found {
  hits: { id: string }[];
  gap: { level: string } | null;
}
interface Core {
  search(a: { query: string }): Found;
  map(): { kind: string };
  read(a: { ids: string[] }): { entries: { body: string }[] };
}
interface Retrieve {
  knowledgeFor(access: { allowRoblox?: boolean; workspaces?: string[] }, catalog?: unknown): Core;
  knowledgeText(answer: unknown): string;
}

describe.skipIf(!hasQa || !packFiles.length || !existsSync(engine))(
  'what a chat finds in the built-in knowledge',
  () => {
    let core: Retrieve;
    let catalog: unknown;
    beforeAll(async () => {
      core = (await import(/* @vite-ignore */ pathToFileURL(engine).href)) as Retrieve;
      const make = (await import(
        /* @vite-ignore */ pathToFileURL(path.join(ROOT, 'electron/knowledge/catalog.ts')).href
      )) as {
        catalogFromPacks(files: Record<string, string>): unknown;
      };
      catalog = make.catalogFromPacks(
        Object.fromEntries(packFiles.map((f) => [f, readFileSync(path.join(PACKS, f), 'utf8')])),
      );
    });
    const forQuery = (q: Query) =>
      core.knowledgeFor({ allowRoblox: q.allowRoblox, workspaces: [q.workspace] }, catalog);

    it('finds what it has, hides Roblox where it must, and says when it has nothing', () => {
      const way: Way = {
        search: (q) => {
          const found = forQuery(q).search({ query: q.query });
          return { ids: found.hits.map((h) => h.id), text: core.knowledgeText(found), gap: found.gap?.level ?? '' };
        },
      };
      const results = queries.map((q) => ask(way, q, topicsOf));
      const has = results.filter((r) => r.expect.some((t) => covered.has(t)));
      const hasNot = results.filter((r) => r.expect.length && !r.expect.some((t) => covered.has(t)));
      const map = core.knowledgeText(core.knowledgeFor({ allowRoblox: true }, catalog).map());
      const biggest = [...entries].sort((a, b) => b.body.length - a.body.length).slice(0, 4);
      const read = core.knowledgeText(
        core.knowledgeFor({ allowRoblox: true }, catalog).read({ ids: biggest.map((e) => e.id) }),
      );
      report.builtIn = {
        packs: packs.map((p) => ({ file: p.file, entries: p.list.length })),
        entries: entries.length,
        topicsCovered: covered.size,
        topicsWanted: topics.length,
        notCovered: topics.filter((t) => !covered.has(t.id)).map((t) => t.id),
        thin: entries
          .map((e) => ({ id: e.id, chars: e.body.length, missing: thinIn(e.body) }))
          .filter((e) => e.missing.length),
        bodyChars: {
          middle: upTo(
            entries.map((e) => e.body.length),
            0.5,
          ),
          most: Math.max(...entries.map((e) => e.body.length)),
        },
        mapTokens: tokensOf(map),
        fourLongestTokens: tokensOf(read),
        everythingTokens: tokensOf(entries.map((e) => e.body).join('\n')),
        withAnEntry: sum(has),
        inKeywords: sum(has.filter((r) => r.kind === 'short')),
        inPlainWords: sum(has.filter((r) => r.kind !== 'short')),
        missed: has.filter((r) => !r.rank || r.rank > 5).map((r) => ({ id: r.id, query: r.query, found: r.ids })),
        // Nothing is written for these: the right answer is to say so.
        withoutAnEntry: {
          questions: hasNot.length,
          saidSo: hasNot.filter((r) => r.gap).length,
          falselySure: hasNot.filter((r) => !r.gap).map((r) => r.id),
        },
        unknown: sum(results.filter((r) => r.kind === 'irrelevant' || r.kind === 'missing')).falseAnswers,
        results,
      };
      for (const r of results.filter((x) => x.kind === 'scope'))
        expect(
          r.ids.filter((id) => id.startsWith('roblox/')),
          r.id,
        ).toEqual([]);
      expect(sum(results.filter((r) => r.kind === 'irrelevant' || r.kind === 'missing')).falseAnswers).toEqual([]);
      // The least it may fall to; what it should reach is in tests/qa/knowledge/README.md.
      expect(sum(has.filter((r) => r.kind === 'short')).inFive ?? 1).toBeGreaterThanOrEqual(0.9);
      expect(sum(has.filter((r) => r.kind !== 'short')).inFive ?? 1).toBeGreaterThanOrEqual(0.9);
    });

    it('gives a chat without Roblox no sign that there is any', () => {
      const plain = core.knowledgeFor({ workspaces: ['game'] }, catalog);
      expect(core.knowledgeText(plain.map())).not.toMatch(/roblox\//i);
      const ids = entries.filter((e) => e.id.startsWith('roblox/')).map((e) => e.id);
      if (ids.length) expect(plain.read({ ids: ids.slice(0, 4) }).entries).toEqual([]);
    });
  },
);
