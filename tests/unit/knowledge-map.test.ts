import { describe, expect, it } from 'vitest';
import {
  buildCatalog,
  bundledKnowledge,
  catalogFromPacks,
  clip,
  freshnessOf,
  type KnowledgeAccess,
} from '../../electron/knowledge/catalog';
import {
  EXCERPT_MAX,
  READ_MAX,
  READ_MAX_CHARS,
  SEARCH_MAX,
  knowledgeFor,
  knowledgeText,
  type KnowledgeText,
} from '../../electron/knowledge/retrieve';
import { checkEntry, parseKnowledgeId, type KnowledgeEntry } from '../../electron/knowledge/schema';
import { WORKSPACE_IDS } from '../../electron/shared/workspace';

const NOW = new Date('2026-12-29T12:00:00Z');

const entry = (id: string, more: Partial<KnowledgeEntry> = {}): KnowledgeEntry => ({
  id,
  title: `About ${id.split('/')[2]!.replaceAll('-', ' ')}`,
  summary: 'A made-up summary.',
  when: 'A made-up situation.',
  keywords: [],
  body: 'BODYMARK made-up text.',
  sources: ['https://docs.example.com/page'],
  reviewed: '2026-12-01',
  evidence: 'source',
  ...more,
});

const SESSIONS = entry('web/auth/session-cookies', {
  title: 'Session cookies or tokens',
  summary: 'How to keep a browser signed in without exposing the session.',
  when: 'Adding sign-in to a website, or choosing where the session lives.',
  keywords: ['session', 'cookie', 'jwt', 'login', 'csrf'],
  body: [
    'BODYMARK Start with a server session.',
    '',
    '## Decision',
    'Use an opaque session id in an HttpOnly cookie. Alternatives: a signed token for calls between services.',
    '',
    '## Worked example',
    '```ts',
    '# not a heading',
    "res.setHeader('Set-Cookie', cookie);",
    '```',
    '',
    '## Failure modes',
    'The session cookie is lost on a cross-site redirect when SameSite is Strict.',
    '',
    '### On old browsers',
    'They ignore SameSite.',
    '',
    '## Checks',
    'A stolen page script cannot read the cookie: document.cookie is empty.',
  ].join('\n'),
});
const ROBLOX = entry('roblox/data/zyzzyva-saves', {
  title: 'Zyzzyva player saves',
  keywords: ['datastore', 'zyzzyva'],
  body: 'BODYMARK DataStoreService and zyzzyva sessions.',
});
const SAMPLE = [
  SESSIONS,
  entry('web/performance/loading', {
    title: 'Loading a page fast',
    when: 'A page is slow to show its largest picture.',
    keywords: ['lcp', 'performance', 'images'],
  }),
  entry('backend/data/migrations', {
    title: 'Database migrations with no downtime',
    when: 'Changing a table that is in use.',
    keywords: ['postgres', 'schema', 'migration'],
  }),
  entry('game/loop/fixed-step', {
    title: 'A fixed step for the game loop',
    when: 'Physics differs between frame rates.',
    keywords: ['physics', 'frame rate', 'timestep'],
  }),
  entry('desktop/windows/csharp-shell', { title: 'A C# window shell', keywords: ['C#', '.NET', 'WinUI'] }),
  ROBLOX,
];
const catalog = buildCatalog(SAMPLE);
const know = (access: KnowledgeAccess = {}, from = catalog) => knowledgeFor(access, from, () => NOW);

describe('the format', () => {
  it('takes a good entry as it is, for every workspace', () => {
    for (const w of WORKSPACE_IDS) {
      const e = entry(`${w}/some-topic/some-entry`);
      expect(checkEntry(e, 'x')).toEqual({ entry: e, problems: [] });
    }
  });

  it.each([
    'web/auth',
    'web/auth/a/b',
    'Web/auth/a',
    'web/auth/a_b',
    'web/auth/-a',
    'nowhere/auth/a',
    '../auth/a',
    `web/a/${'a'.repeat(200)}`,
    '',
  ])('refuses the id %j', (id) => expect(parseKnowledgeId(id)).toBeNull());

  it.each([
    ['no title', { title: ' ' }],
    ['a body that is not text', { body: 3 }],
    ['keywords in one text', { keywords: 'a, b' }],
    ['an empty source', { sources: [''] }],
    ['a day that does not exist', { reviewed: '2026-02-30' }],
    ['another date format', { reviewed: '12/01/2026' }],
    ['an unknown kind of evidence', { evidence: 'proven' }],
    ['a field that is not in the format', { author: 'someone' }],
  ])('leaves out an entry with %s and says so', (_name, wrong) => {
    const { entries, problems } = buildCatalog([{ ...entry('web/a/bad'), ...wrong }, entry('web/a/good')], 'web.json');
    expect([...entries.keys()]).toEqual(['web/a/good']);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ where: 'web.json[0]', id: 'web/a/bad', level: 'error' });
  });

  it('counts an entry as a draft when it claims a check it does not show', () => {
    const { entries, problems } = buildCatalog([
      entry('web/a/one', { reviewed: '' }),
      entry('web/a/two', { sources: ['a page I saw'] }),
      entry('web/a/three', { evidence: 'tested', reviewed: '' }),
    ]);
    expect([...entries.values()].map((e) => e.evidence)).toEqual(['draft', 'draft', 'draft']);
    expect(problems.every((p) => p.level === 'warning')).toBe(true);
    expect(entries.get('web/a/two')!.sources).toEqual([]);
  });

  it('keeps the good packs when one is broken, and the first of two entries with one id', () => {
    const { entries, problems } = catalogFromPacks({
      './packs/b.json': JSON.stringify([entry('web/a/x', { title: 'Second' })]),
      './packs/a.json': `\uFEFF${JSON.stringify([entry('web/a/x', { title: 'First' })])}`,
      './packs/c.json': '[{',
      './packs/d.json': '{}',
    });
    expect(entries.get('web/a/x')!.title).toBe('First');
    expect(problems.map((p) => p.where)).toEqual(['c.json', 'd.json', 'b.json[0]']);
  });

  it('reads the packs that ship, with no entry left out', () => {
    expect(bundledKnowledge().problems.filter((p) => p.level === 'error')).toEqual([]);
    expect(bundledKnowledge()).toBe(bundledKnowledge());
  });
});

describe('the map and the lists', () => {
  it('names every workspace, the chat its own first, and the empty ones', () => {
    const map = know({ workspaces: ['game'] }).map();
    expect(map.workspaces.map((w) => w.id)).toEqual(['game', 'desktop', 'web', 'backend']);
    expect(map.workspaces[0]).toMatchObject({ own: true, entries: 1, topics: [{ topic: 'loop', entries: 1 }] });
    expect(map.empty).toContain('vr');
    expect(map.entries).toBe(5);
  });

  it('never holds a body', () => {
    const k = know({ allowRoblox: true });
    const lists = [k.map(), k.topics({ workspace: 'web' }), k.topics({ workspace: 'web', topic: 'auth' })];
    for (const l of lists) {
      expect(JSON.stringify(l)).not.toContain('BODYMARK');
      expect(knowledgeText(l)).not.toContain('BODYMARK');
    }
    expect(lists[2]).toMatchObject({ entries: [{ id: SESSIONS.id, freshness: 'current', evidence: 'source' }] });
  });

  it('gives a long list a page at a time', () => {
    const k = know({}, buildCatalog(Array.from({ length: 60 }, (_, i) => entry(`web/a/e${i}`))));
    const ids = new Set<string>();
    let offset: number | null = 0;
    for (let n = 0; offset !== null && n < 9; n++) {
      const page = k.topics({ workspace: 'web', topic: 'a', offset });
      expect(page.entries.length).toBeLessThanOrEqual(25);
      for (const e of page.entries) ids.add(e.id);
      offset = page.next;
    }
    expect(ids.size).toBe(60);
  });

  it('says so when a workspace or topic has nothing', () => {
    expect(know().topics({ workspace: 'vr' }).gap).toContain('Nothing is written for vr');
    expect(know().topics({ workspace: 'nope' }).gap).toContain('no workspace "nope"');
    const wrong = know().topics({ workspace: 'web', topic: 'nope' });
    expect(wrong.gap).toContain('no topic "nope"');
    expect(wrong.topics.map((t) => t.topic)).toEqual(['auth', 'performance']);
  });
});

describe('the search', () => {
  const first = (query: string, access?: KnowledgeAccess) => know(access).search({ query }).hits[0]?.id;

  it('finds the entry a question is about', () => {
    expect(first('where should I keep the login session')).toBe(SESSIONS.id);
    expect(first('postgres schema change without downtime')).toBe('backend/data/migrations');
    expect(first('physics is different at another framerate')).toBe('game/loop/fixed-step');
    expect(first('my page is slow')).toBe('web/performance/loading');
    expect(first('window in C#')).toBe('desktop/windows/csharp-shell');
    expect(first('authentication')).toBe(SESSIONS.id);
  });

  it('puts the chat its own workspace first when two fit the same', () => {
    const two = buildCatalog([
      entry('web/ui/menus', { title: 'Menus' }),
      entry('game/ui/menus', { title: 'Menus' }),
      entry('data/ui/menus', { title: 'Menus' }),
    ]);
    const hits = know({ workspaces: ['mobile-game'] }, two).search({ query: 'menus' }).hits;
    expect(hits[0]).toMatchObject({ workspace: 'game', from: 'related' });
    expect(know({ workspaces: ['data'] }, two).search({ query: 'menus' }).hits[0]).toMatchObject({
      workspace: 'data',
      from: 'own',
    });
    const only = know({ workspaces: ['data'] }, two).search({ query: 'menus', workspace: 'web' });
    expect(only.hits.map((h) => h.workspace)).toEqual(['web']);
  });

  it('points at the section that answers what is asked', () => {
    const ref = (query: string) => know().search({ query }).hits[0]!.ref;
    expect(ref('why does the session cookie fail')).toBe(`${SESSIONS.id}#failure-modes`);
    expect(ref('which session to choose')).toBe(`${SESSIONS.id}#decision`);
    expect(ref('verify the session cookie')).toBe(`${SESSIONS.id}#checks`);
    const read = know().read({ ids: [ref('why does the session cookie fail')] }).entries[0]!;
    expect(read.section).toBe('Failure modes');
    expect(read.body).toContain('cross-site redirect');
  });

  it('gives an old or unchecked entry a lower place, and says how old it is', () => {
    const k = know(
      {},
      buildCatalog([
        entry('web/a/draft', { title: 'Caching', evidence: 'draft', reviewed: '' }),
        entry('web/a/old', { title: 'Caching', reviewed: '2024-01-01' }),
        entry('web/a/tested', { title: 'Caching', evidence: 'tested' }),
      ]),
    );
    const found = k.search({ query: 'caching' });
    expect(found.hits.map((h) => [h.id, h.freshness])).toEqual([
      ['web/a/tested', 'current'],
      ['web/a/old', 'stale'],
      ['web/a/draft', 'unreviewed'],
    ]);
    expect(knowledgeText(found)).toMatch(/over a year ago: look it up again[\s\S]*draft: verify it/);
  });

  it('keeps to its limits whatever is asked', () => {
    const long = 'word '.repeat(5000);
    const many = buildCatalog(
      Array.from({ length: 50 }, (_, i) =>
        entry(`web/a/e${i}`, {
          title: `Caching ${long}`,
          summary: long,
          when: long,
          body: `caching ${long}`,
          sources: Array.from({ length: 20 }, (_u, n) => `https://docs.example.com/${n}`),
        }),
      ),
    );
    const k = know({}, many);
    expect(k.search({ query: 'caching' }).hits).toHaveLength(5);
    for (const limit of [0, -3, Number.NaN, 1000, Infinity]) {
      const n = k.search({ query: 'caching', limit }).hits.length;
      expect(n).toBeGreaterThan(0);
      expect(n).toBeLessThanOrEqual(SEARCH_MAX);
    }
    const found = k.search({ query: `caching ${long}`, limit: 99 });
    expect(found.total).toBe(50);
    for (const h of found.hits) {
      expect(h.excerpt.length).toBeLessThanOrEqual(EXCERPT_MAX);
      expect(h.sources).toHaveLength(2);
      expect(h.moreSources).toBe(18);
      expect(h).not.toHaveProperty('body');
    }
    expect(knowledgeText(found).length).toBeLessThan(12_000);
  });

  it('says when nothing covers the question, and what is near', () => {
    const none = know({ workspaces: ['web'] }).search({ query: 'quantum teleportation of llamas' });
    expect(none.hits).toEqual([]);
    expect(none.gap).toMatchObject({ level: 'none', missing: ['quantum', 'teleportation', 'llamas'] });
    expect(none.gap!.nearest[0]!.workspace).toBe('web');
    expect(knowledgeText(none)).toContain('primary documentation');

    const weak = know().search({ query: 'cookie banner consent wording for lawyers' });
    expect(weak.hits[0]!.id).toBe(SESSIONS.id);
    expect(weak.gap).toMatchObject({ level: 'weak' });
    expect(weak.gap!.missing).toContain('consent');
    expect(know().search({ query: 'session cookie' }).gap).toBeNull();

    // "choose" is what is wanted, not what it is about: having it answers nothing about queues.
    const asking = know().search({ query: 'which queue should I choose' });
    expect(asking.hits).toEqual([]);
    expect(asking.gap!.missing).toEqual(['queue']);
  });

  it('has an answer for an empty question, an empty catalog and odd input', () => {
    for (const query of ['', '   ', 'how do I', '???', '__proto__ constructor', '[(*+?\\'])
      expect(know().search({ query }).gap?.level).toBe('none');
    const empty = know({}, buildCatalog([]));
    expect(empty.search({ query: 'session' }).gap!.message).toContain('Nothing is written');
    expect(knowledgeText(empty.map())).toContain('Nothing is written yet');
    expect(know().search({ query: 'session', workspace: 'nope' }).gap!.message).toContain('no workspace "nope"');
  });
});

describe('the reader', () => {
  it('gives the text with its sources, evidence and age', () => {
    const read = know().read({ ids: [SESSIONS.id] });
    expect(read.entries[0]).toMatchObject({
      body: SESSIONS.body,
      next: null,
      sources: SESSIONS.sources,
      evidence: 'source',
      reviewed: '2026-12-01',
      freshness: 'current',
    });
    const text = knowledgeText(read);
    expect(text).toContain('https://docs.example.com/page');
    expect(text).toContain('from its sources, not run; checked 2026-12-01');
  });

  it('reads one section with the smaller ones in it, and no heading from code', () => {
    const { entries } = know().read({ ids: [`${SESSIONS.id}#failure-modes`] });
    expect(entries[0]!.body).toMatch(/^## Failure modes[\s\S]*They ignore SameSite\.$/);
    expect(entries[0]!.sections.map((s) => s.ref.split('#')[1])).toEqual([
      'decision',
      'worked-example',
      'failure-modes',
      'on-old-browsers',
      'checks',
    ]);
    expect(know().read({ ids: [`${SESSIONS.id}#nope`] }).notRead[0]!.reason).toContain('failure-modes');
  });

  it('gives four at most and names the rest', () => {
    const ids = Array.from({ length: 30 }, (_, i) => `web/a/e${i}`);
    const k = know({}, buildCatalog(ids.map((id) => entry(id))));
    const read = k.read({ ids: [ids[0]!, ...ids] });
    expect(read.entries.map((e) => e.id)).toEqual(ids.slice(0, READ_MAX));
    expect(read.notRead[0]!.ref).toBe('web/a/e4');
    expect(read.notRead).toHaveLength(11);
  });

  it('reads a long body in parts that add up to the whole', () => {
    const body = Array.from({ length: 400 }, (_, i) => `Paragraph ${i} ${'\u{1F9ED} text '.repeat(12)}`).join('\n\n');
    const solid = '\u{1F9ED}'.repeat(20_000);
    const k = know({}, buildCatalog([entry('web/a/long', { body }), entry('web/a/solid', { body: solid })]));
    for (const [id, whole] of [
      ['web/a/long', body],
      ['web/a/solid', solid],
    ] as const) {
      const parts: string[] = [];
      let next: string | null = id;
      for (let n = 0; next && n < 20; n++) {
        const e: KnowledgeText = k.read({ ids: [next] }).entries[0]!;
        expect(e.body.length).toBeLessThanOrEqual(READ_MAX_CHARS);
        parts.push(e.body);
        next = e.next;
      }
      expect(next).toBeNull();
      expect(parts.length).toBeGreaterThan(2);
      expect(parts.join('').replace(/\s/g, '')).toBe(whole.replace(/\s/g, ''));
    }
    const both = k.read({ ids: ['web/a/long', 'web/a/solid'] }).entries;
    expect(both.reduce((n, e) => n + e.body.length, 0)).toBeLessThanOrEqual(READ_MAX_CHARS);
    expect(both.every((e) => e.next && e.body.length > READ_MAX_CHARS / 4)).toBe(true);
  });

  it('goes on inside one section and stops at its end', () => {
    const body = `## One\n${'one line\n'.repeat(3000)}\n## Two\nother`;
    const k = know({}, buildCatalog([entry('web/a/long', { body })]));
    let ref: string | null = 'web/a/long#one';
    let all = '';
    for (let n = 0; ref && n < 9; n++) {
      const e: KnowledgeText = k.read({ ids: [ref] }).entries[0]!;
      all += `${e.body}\n`;
      ref = e.next;
    }
    expect(all.match(/one line/g)).toHaveLength(3000);
    expect(all).not.toContain('other');
  });

  it('answers ids that are wrong, and none at all', () => {
    const ids = ['web/auth/none', '__proto__', '../../x', `${SESSIONS.id}@999999`];
    const read = know().read({ ids });
    expect(read.entries).toEqual([]);
    expect(read.notRead.map((n) => n.ref)).toEqual(ids);
    expect(knowledgeText(know().read({ ids: [' '] }))).toContain('Give the ids');
  });
});

describe('Roblox entries', () => {
  const closed: KnowledgeAccess[] = [
    {},
    { workspaces: ['roblox'] },
    { allowRoblox: false },
    { allowRoblox: 'true' as unknown as boolean },
    { allowRoblox: 1 as unknown as boolean },
  ];

  it.each(closed)('leave no trace for a caller that was not allowed: %j', (access) => {
    const k = know(access);
    const without = know(access, buildCatalog(SAMPLE.filter((e) => e !== ROBLOX)));
    // Every answer is the very one a catalog without them gives, down to the scores.
    const all = (x: typeof k) => [
      x.map(),
      x.topics({ workspace: 'roblox' }),
      x.topics({ workspace: 'web' }),
      x.search({ query: 'zyzzyva player saves datastore' }),
      x.search({ query: 'zyzz' }),
      x.search({ query: 'session cookie' }),
      x.search({ query: 'saves', workspace: 'roblox' }),
      x.read({ ids: [ROBLOX.id] }),
      x.read({ ids: [`${ROBLOX.id}#nope`] }),
    ];
    expect(all(k)).toEqual(all(without));
    expect(
      k
        .map()
        .workspaces.concat()
        .map((w) => w.id),
    ).not.toContain('roblox');
    expect(k.map().empty).not.toContain('roblox');
  });

  it('are there for one that was', () => {
    const k = know({ allowRoblox: true, workspaces: ['roblox'] });
    expect(k.map().workspaces[0]).toMatchObject({ id: 'roblox', own: true });
    expect(k.search({ query: 'data store sessions' }).hits[0]!.id).toBe(ROBLOX.id);
    expect(k.read({ ids: [ROBLOX.id] }).entries[0]!.body).toContain('DataStoreService');
  });
});

describe('small parts', () => {
  it('tells the age of a check', () => {
    const at = (d: string) => freshnessOf(d, NOW);
    expect([at('2026-12-30'), at('2026-07-01'), at('2026-01-15'), at('2025-12-01'), at(''), at('2027-06-01')]).toEqual([
      'current',
      'current',
      'aging',
      'stale',
      'unreviewed',
      'unreviewed',
    ]);
  });

  it('cuts a line without breaking a character', () => {
    for (let n = 10; n < 30; n++) {
      const cut = clip('\u{1F9ED}'.repeat(50), n);
      expect(cut.length).toBeLessThanOrEqual(n);
      expect(cut).toMatch(/^(?:\u{1F9ED})+\.\.\.$/u);
    }
  });
});

// Far more than the packs hold, so the size of a chat's context and the wait stay small as they grow.
describe('with 3,000 entries of 6,000 characters', () => {
  const WORDS = Array.from({ length: 6000 }, (_, i) => `w${((i * 7919) % 6000).toString(36)}q`);
  const word = (n: number) => WORDS[Math.floor((((n * 48271) % 2147483647) / 2147483647) * WORDS.length)]!;
  const list = Array.from({ length: 3000 }, (_, i) =>
    entry(`${WORKSPACE_IDS[i % WORKSPACE_IDS.length]!}/topic-${i % 37}/entry-${i}`, {
      title: `${word(i + 1)} ${word(i + 5000)}`,
      keywords: [word(i + 9000), word(i + 12_000)],
      body: Array.from({ length: 1000 }, (_u, n) => word(i * 1000 + n + 1)).join(' '),
    }),
  );

  it('answers in little text and little time', () => {
    const text = JSON.stringify(list);
    const t0 = performance.now();
    const big = catalogFromPacks({ 'big.json': text });
    const t1 = performance.now();
    const k = know({ allowRoblox: true, workspaces: ['web', 'backend'] }, big);
    k.search({ query: word(1) });
    const t2 = performance.now();
    const times: number[] = [];
    let longest = 0;
    for (let i = 0; i < 200; i++) {
      const at = performance.now();
      const found = k.search({ query: `how do I ${word(i + 1)} ${word(i + 5000)} ${word(i + 77)}`, limit: 10 });
      times.push(performance.now() - at);
      expect(found.hits.length).toBeGreaterThan(0);
      longest = Math.max(longest, knowledgeText(found).length);
    }
    times.sort((a, b) => a - b);
    const map = knowledgeText(k.map());
    console.log(
      `packs ${(text.length / 1e6).toFixed(1)} MB: read ${(t1 - t0).toFixed(0)} ms, index and first search ` +
        `${(t2 - t1).toFixed(0)} ms, search median ${times[100]!.toFixed(2)} ms, 95% ${times[190]!.toFixed(2)} ms; ` +
        `map ${map.length}, longest search ${longest} characters`,
    );
    expect(map.length).toBeLessThan(8000);
    expect(longest).toBeLessThan(12_000);
    // Generous: this PC is often busy with builds. The printed numbers are the real ones.
    expect(times[100]!).toBeLessThan(250);
  });
});
