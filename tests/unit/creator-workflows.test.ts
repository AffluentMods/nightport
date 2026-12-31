import { expect, it } from 'vitest';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';
const rows = [
  [
    'game/environment-art/forest-path',
    'how do I scatter trees along a forest path in Blender',
    'geometry nodes keep trees out of a trail',
    'Distance Min',
  ],
  [
    'custom/media-production/character-occlusion',
    'why does my character change after walking behind a pillar',
    'AI video identity drift after occlusion',
    'Alpha Over',
  ],
  [
    'custom/marketing/steam-demo-outreach',
    'how do I get creators to play my Steam Next Fest demo',
    'indie game press kit creator outreach wishlists',
    'April 25',
  ],
  [
    'custom/marketing/fair-comparisons',
    'how do I compare my app against a competitor fairly',
    'software comparison page benchmark qualified installs low traffic',
    'cold start',
  ],
  [
    'custom/media-production/vertical-walkthrough',
    'why are my reel captions hidden by buttons',
    'vertical app walkthrough safe zones TikTok Shorts text cut off',
    '1248',
  ],
] as const;
for (const [id, query, other, word] of rows)
  it(id, () => {
    for (const context of [{}, { workspaces: [id.startsWith('game/') ? ('game' as const) : ('custom' as const)] }]) {
      const reader = knowledgeFor(context, bundledKnowledge());
      for (const q of [query, other]) {
        const result = reader.search({ query: q });
        expect.soft(result.hits[0]?.id, q).toBe(id);
        if (q === query) expect.soft(result.gap, q).toBeNull();
      }
      expect(reader.read({ ids: [id] }).entries[0]?.body).toContain(word);
    }
  });
it('keeps the complete caption inside the stepped preview', () => {
  const fits = (x: number, y: number, w: number, h: number) =>
    w > 0 && h > 0 && x >= 120 && y >= 288 && x + w <= (y + h <= 840 ? 888 : 780) && y + h <= 1248;
  expect(fits(140, 930, 620, 170)).toBe(true);
  expect(fits(120, 700, 768, 140)).toBe(true);
  expect(fits(120, 700, 768, 141)).toBe(false);
  expect(fits(140, 1300, 620, 170)).toBe(false);
});
it('checks the exit against the last visible frame', () => {
  const accept = (x: number, glove: string) => Math.abs(x - (200 + (78 - 65) * 4)) <= 2 && glove === 'left';
  expect(accept(252, 'left')).toBe(true);
  expect(accept(252, 'right')).toBe(false);
  expect(accept(240, 'left')).toBe(false);
});
it('uses tracked visits and preserves failures in comparisons', () => {
  const visits = { total: 300, trusted: 230, tracked: 80, wishlists: 8 };
  expect(visits.wishlists / visits.tracked).toBe(0.1);
  function summarize(times: (number | null)[]) {
    const valid = times.filter((t) => t !== null).sort((a, b) => a - b);
    const n = valid.length;
    return [n, times.length, n ? (valid[Math.floor((n - 1) / 2)]! + valid[Math.floor(n / 2)]!) / 2 : null];
  }
  expect(summarize([12, 16, 14])).toEqual([3, 3, 14]);
  expect(summarize([9, null, 11])).toEqual([2, 3, 10]);
  expect(summarize([null])).toEqual([0, 1, null]);
});

it('rejects dropped or duplicated campaign tags even when the app path survives', () => {
  const valid = (href: string) => {
    const u = new URL(href);
    return (
      u.origin === 'https://store.steampowered.com' &&
      u.pathname === '/app/123/' &&
      Object.entries({ utm_source: 'coop_channel', utm_medium: 'video', utm_campaign: 'demo_june' }).every(
        ([k, v]) => u.searchParams.getAll(k).length === 1 && u.searchParams.get(k) === v,
      )
    );
  };
  const link =
    'https://store.steampowered.com/app/123/?utm_source=coop_channel&utm_medium=video&utm_campaign=demo_june';
  expect(valid(link)).toBe(true);
  expect(valid(link.replace('&', '?'))).toBe(false);
  expect(valid(link + '&utm_source=other')).toBe(false);
  expect(valid(link.replace('123', '456'))).toBe(false);
});
it('reports Wilson intervals for sparse example conversions', () => {
  function bounds(k: number, n: number) {
    const z = 1.96,
      p = k / n,
      mid = p + (z * z) / (2 * n),
      half = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
    return [mid - half, mid + half].map((x) => Number(((100 * x) / (1 + (z * z) / n)).toFixed(1)));
  }
  expect(bounds(4, 100)).toEqual([1.6, 9.8]);
  expect(bounds(6, 100)).toEqual([2.8, 12.5]);
});
it('keeps neighboring edits and marketing tasks separate', () => {
  const reader = knowledgeFor({}, bundledKnowledge());
  for (const [q, id] of [
    ['how do I fix lip sync drift in Blender', 'custom/media-production/repair-lip-sync'],
    ['how do I provide live captions during a stream', 'custom/media-production/live-captions-during-a-stream'],
    ['how do I get creators to play my Steam Next Fest demo', 'custom/marketing/steam-demo-outreach'],
    ['software comparison page benchmark qualified installs low traffic', 'custom/marketing/fair-comparisons'],
    ['how do I make painted metal edge wear look realistic in Blender', 'game/materials/paint-wear'],
    ['how do I scatter trees along a forest path in Blender', 'game/environment-art/forest-path'],
  ] as const)
    expect(reader.search({ query: q }).hits[0]?.id, q).toBe(id);
});
