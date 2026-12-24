import { describe, expect, it } from 'vitest';
import { interiorPoints, seeded, splitRegions, type RegionEntry, type Vec3 } from '../../src/brain/brainLayout';

// splitRegions keeps each point's distance to its nearest seed and updates it with only the newest
// seed, instead of measuring every point against every seed for each new one (that, and the hub
// distance placeRegion now works out once per region, was a third of opening the Brain on 15
// projects). The regions must come out exactly as the plain way made them.

const dist3 = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** The seeds the way they were picked before: every point against every seed so far. */
function plainSeeds(points: Vec3[], entries: RegionEntry[]): Vec3[] {
  const seeds: Vec3[] = [];
  for (const e of entries) {
    let best = points[0]!;
    let bestScore = -Infinity;
    for (const p of points) {
      let gap = Infinity;
      for (const q of seeds) gap = Math.min(gap, dist3(p, q));
      const score = (seeds.length ? gap : 0) + (e.prefer ? e.prefer(p) : seeds.length ? 0 : p.z);
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    seeds.push(best);
  }
  return seeds;
}

describe('brain regions', () => {
  it('picks the same seeds as measuring against every seed, with and without a preference', () => {
    const points = interiorPoints(null, 1500);
    const rand = seeded('regions');
    const entries: RegionEntry[] = Array.from({ length: 15 }, (_, i) => ({
      key: `p:${i}`,
      name: `P${i}`,
      weight: 1 + Math.floor(rand() * 40),
      ...(i % 4 === 3 ? { prefer: (p: Vec3) => -p.y * 0.5 } : {}),
    }));
    const regions = splitRegions(points, entries);
    const seeds = plainSeeds(points, entries);
    expect(regions).toHaveLength(entries.length);
    // Each region holds its seed (a region with room always takes the seed nearest to it: itself).
    regions.forEach((r, k) => expect(r.points).toContain(seeds[k]));
    // And every point is in exactly one region.
    expect(regions.reduce((n, r) => n + r.points.length, 0)).toBe(points.length);
  });
});
