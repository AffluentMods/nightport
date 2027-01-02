// The guides in electron/knowledge/packs/vr-19.json, and what was added to older ones in games.json and depth-production.json. Each JavaScript
// example is taken out of the guide as it is written there and run here. Nothing here ran on a headset: the numbers are
// held against what the studies and the makers' pages print.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { bundledKnowledge } from '../../../../electron/knowledge/catalog';
import { searchKnowledge } from '../../../../electron/knowledge/retrieve';
import { checkEntry } from '../../../../electron/knowledge/schema';

const ROOT = path.join(import.meta.dirname, '../../../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const LAB = path.join(ROOT, 'tests/qa/kn19-vr');

// The everyday words of these guides, for as long as they aren't in asked.ts. The public source has no tests/qa.
vi.mock('../../../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = path.join(import.meta.dirname, '../../../qa/kn19-vr/asked.json');
  const words = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>) : {};
  return { ASKED: { ...words, ...ASKED } };
});

interface Entry {
  id: string;
  title: string;
  summary: string;
  when: string;
  keywords: string[];
  body: string;
  sources: string[];
  reviewed: string;
  evidence: string;
}
const readPack = (file: string) => JSON.parse(readFileSync(path.join(PACKS, file), 'utf8')) as Entry[];
const entries = readPack('vr-19.json');

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const used = new Set<string>();
const jsOf = (e: Entry) => [...e.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
async function code(id: string, from = entries): Promise<Record<string, Code>> {
  const entry = from.find((e) => e.id === `vr/${id}`);
  if (!entry) throw new Error(`no guide ${id}`);
  used.add(entry.id);
  const text = Buffer.from(jsOf(entry)).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${text}`)) as Record<string, Code>;
}

describe('the pack', () => {
  it('has five guides in the agreed form', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const say = (what: string) => bad.push(`${e.id}: ${what}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      const { problems } = checkEntry(e, e.id);
      if (problems.length) say(JSON.stringify(problems));
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 3 || new Set(e.sources).size !== e.sources.length) say('sources');
      const heads = [...e.body.replace(/^```[\s\S]*?^```$/gm, '').matchAll(/^## (.+)$/gm)].map((h) => h[1]!);
      if (heads.slice(0, 5).join() !== 'Decision,Alternatives,Worked example,Failure modes,Checks')
        say(`parts ${heads}`);
      if (heads.length !== 6 || !/^(Limits|Dates \(read 2026-12-31\))$/.test(heads[5]!)) say(`last part ${heads[5]}`);
      const part = (name: string) => e.body.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      const fails = part('Failure modes').match(/^- .*$/gm) ?? [];
      if (fails.length < 5 || fails.some((f) => !f.startsWith('- **') || !f.includes('Fix'))) say('failure modes');
      const checks = part('Checks').match(/^- .*$/gm) ?? [];
      if (!checks.at(-1)?.includes('tests/unit/knowledge/vr/vr-19.test.ts')) say('proof');
      if (checks.length < 4) say('too few checks');
      if (e.body.length > 9000) say(`${e.body.length} characters`);
      if (e.evidence !== 'tested' || e.reviewed !== '2026-12-31') say('evidence');
      const words = [e.title, e.summary, e.when, e.body, ...e.keywords, ...e.sources].join('\n');
      if (/[\u2013\u2014]/.test(words)) say('a long dash');
      if (/\b[A-Z]:[\\/]|\/home\/|\/Users\//.test(words)) say('a path of somebody');
    }
    expect(bad).toEqual([]);
    expect(entries).toHaveLength(5);
  });

  it('names only guides that exist', () => {
    const ids = new Set(
      readdirSync(PACKS)
        .filter((f) => f.endsWith('.json'))
        .flatMap(readPack)
        .map((e) => e.id),
    );
    const named = entries.flatMap((e) => [...e.body.matchAll(/\bvr\/[a-z-]+\/[a-z0-9-]+\b/g)].map((m) => m[0]));
    expect(named.filter((n) => !ids.has(n))).toEqual([]);
  });

  it('says nothing twice, neither here nor in another pack', () => {
    const runs = (e: Entry) => {
      const words = e.body
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^- Proof.*$/gm, ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return new Set(words.slice(8).map((_, i) => words.slice(i, i + 9).join(' ')));
    };
    const others = readdirSync(PACKS)
      .filter((f) => f.endsWith('.json') && f !== 'vr-19.json')
      .flatMap(readPack);
    const seen = new Map<string, string>();
    for (const e of others) for (const r of runs(e)) seen.set(r, e.id);
    const twice: string[] = [];
    for (const e of entries)
      for (const r of runs(e)) {
        if (seen.has(r)) twice.push(`${e.id} and ${seen.get(r)}: ${r}`);
        seen.set(r, e.id);
      }
    expect(twice).toEqual([]);
    expect(others.filter((o) => entries.some((e) => e.id === o.id))).toEqual([]);
  });

  it.skipIf(!existsSync(LAB))('is what the entries make', () => {
    const made = spawnSync(process.execPath, [path.join(LAB, 'build.mjs'), '--check'], { encoding: 'utf8' });
    expect(made.stderr + made.stdout).toContain('up to date');
  });
});

describe.skipIf(!existsSync(LAB))('found by the words people use', () => {
  const ask = (query: string, workspaces?: ['vr']) =>
    searchKnowledge(bundledKnowledge(), { query }, { allowRoblox: false, workspaces }, new Date()).hits.map(
      (h) => h.id,
    );

  it('has 40 to 75 plain words for each guide, each once', () => {
    const words = JSON.parse(readFileSync(path.join(LAB, 'asked.json'), 'utf8')) as Record<string, string>;
    expect(Object.keys(words).sort()).toEqual(entries.map((e) => e.id).sort());
    for (const [id, line] of Object.entries(words)) {
      const list = line.split(' ');
      expect(new Set(list).size, id).toBe(list.length);
      expect(list.length, id).toBeGreaterThanOrEqual(40);
      expect(list.length, id).toBeLessThanOrEqual(75);
      expect(line, id).toMatch(/^[a-z0-9 ]+$/);
    }
  });

  it('puts each guide first for its own title, among all guides', () => {
    for (const e of entries) expect(ask(e.title)[0], e.title).toBe(e.id);
  });

  const OWN = [
    ['how big should a button be for finger, ray and gaze in vr', 'spatial-ui/target-sizes-for-finger-ray-and-gaze'],
    [
      'is there proof that a vignette and snap turning together help',
      'comfort-locomotion/what-the-comfort-studies-show',
    ],
    [
      'my quest 3 app is slower with passthrough and on battery',
      'standalone-performance/passthrough-lowers-the-clocks',
    ],
    ['the user refused the room permission on quest', 'augmented-reality/when-a-person-says-no-to-room-data'],
    ['which age group do I pick for my quest game', 'store-requirements/ages-privacy-and-pictures'],
  ] as const;
  it('comes first for its own plain question', () => {
    const missed = OWN.flatMap(([q, id]) =>
      [ask(q)[0], ask(q, ['vr'])[0]].filter((first) => first !== `vr/${id}`).map((first) => `${q}: ${first}`),
    );
    expect(missed).toEqual([]);
  });

  // What somebody asks who makes a first VR game, for the guides that task 169 added to.
  const BEGINNER = [
    ['why does the sound in my vr game not come from the right direction', 'spatial-audio/sounds-with-a-place'],
    ['how do I add subtitles to my vr game for deaf players', 'accessibility/seated-one-handed-and-heard'],
    ['how do I test my vr game without putting the headset on every time', 'headset-testing/replay-what-hands-did'],
    ['can I test my vr game with only a simulator', 'headset-testing/what-a-simulator-cannot-sign-off'],
    ['meta rejected my quest game because of the privacy policy', 'store-requirements/ages-privacy-and-pictures'],
  ] as const;
  it('comes first for the questions of a beginner', () => {
    const found = BEGINNER.flatMap(([q]) => [ask(q)[0], ask(q, ['vr'])[0]]);
    expect(found).toEqual(BEGINNER.flatMap(([, id]) => [`vr/${id}`, `vr/${id}`]));
  });

  // A question next door, which has its own guide, doesn't land on the new one.
  const NEXT_DOOR = [
    ['smooth turning makes players sick', 'vr/comfort-locomotion/turning-teleport-and-vignette'],
    ['text in the headset is blurry and too small', 'vr/spatial-ui/readable-at-any-distance'],
    ['how large must letters be on quest 3s', 'vr/spatial-ui/readable-at-any-distance'],
    ['virtual objects drift away from the real table', 'vr/augmented-reality/things-that-stay-in-place'],
    [
      'quest store refused my game because it keeps running behind the system menu',
      'vr/store-requirements/pause-focus-and-quit',
    ],
    ['controller vibration feels the same for everything', 'vr/hands-interactions/short-pulses-that-mean-something'],
  ] as const;
  it('leaves the questions next door to their own guides', () => {
    expect(NEXT_DOOR.map(([q]) => [q, ask(q)[0]])).toEqual(NEXT_DOOR.map((x) => [...x]));
  });

  // Written after the words of the guides, and the words weren't changed for them.
  const LATER = [
    ['people keep hitting the wrong key on my floating keyboard', 'spatial-ui/target'],
    ['minimum hit target for hand tracking', 'spatial-ui/target'],
    ['how accurate is eye tracking on quest pro', 'spatial-ui/target'],
    ['how many testers do I need to compare two comfort options', 'comfort-locomotion/what'],
    ['does a tunnel vignette really reduce cybersickness', 'comfort-locomotion/what'],
    ['which gpu level do I get in mixed reality', 'standalone-performance/passthrough'],
    ['runs at 72 fps with the link cable but not without', 'standalone-performance/passthrough'],
    ['how long can I use the cpu boost', 'standalone-performance/passthrough'],
    ['scene anchors come back empty', 'augmented-reality/when'],
    ['place a board game on the floor without scanning the room', 'augmented-reality/when'],
  ] as const;
  it('finds nine of ten later questions among the first three', () => {
    const missed = LATER.filter(
      ([q, id]) =>
        !ask(q)
          .slice(0, 3)
          .some((hit) => hit.startsWith(`vr/${id}`)),
    );
    expect(missed.length, missed.map(([q]) => `${q}: ${ask(q)[0]}`).join('\n')).toBeLessThanOrEqual(1);
  });
});

describe('target sizes', () => {
  const load = () => code('spatial-ui/target-sizes-for-finger-ray-and-gaze');
  it("turns angles into the makers' millimetres and back", async () => {
    const { mmFor, degreesOf, dpToMm } = await load();
    // Microsoft prints 16 mm for 2 degrees at 45 cm and 35 mm for 1 degree at 2 m. Android prints 1024 dp at 1.75 m.
    expect(mmFor(2, 0.45)).toBeCloseTo(15.7, 1);
    expect(mmFor(1, 2)).toBeCloseTo(34.9, 1);
    expect(Math.abs(dpToMm(1024, 1.75) - 1556.24)).toBeLessThan(1);
    expect(degreesOf(mmFor(2.7, 1.3), 1.3)).toBeCloseTo(2.7, 9);
    expect(degreesOf(dpToMm(8, 2), 2)).toBeCloseTo(0.4, 1);
    expect(degreesOf(32, 0.45)).toBeCloseTo(4.07, 1);
    expect(degreesOf(32, 2)).toBeLessThan(1);
  });

  it('gives the shares in the text, the same as throwing dice', async () => {
    const { rayHits } = await load();
    const text = entries.find((e) => e.id.includes('target-sizes'))!.body;
    for (const [width, percent] of [
      [1, 67],
      [1.5, 84],
      [2, 92],
      [2.5, 96],
      [3, 98],
    ] as const) {
      expect(Math.abs(rayHits(width) * 100 - percent), `${width}`).toBeLessThan(0.6);
      expect(text).toContain(`${percent}% `.trim());
    }
    // Another way to the same number: clicks drawn from the printed distribution.
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const normal = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
    for (const width of [1, 2, 4]) {
      let hits = 0;
      for (let i = 0; i < 40_000; i++) {
        const x = -0.0623 * width - 0.0846 + (0.1102 * width + 0.2313) * normal();
        const y = (0.0715 * width + 0.2311) * normal();
        if (Math.hypot(x, y) < width / 2) hits++;
      }
      expect(Math.abs(hits / 40_000 - rayHits(width)), `${width}`).toBeLessThan(0.01);
    }
    // The neighbour gets little, and less with the gap of Android.
    expect(rayHits(2, 2, 2)).toBeLessThan(0.04);
    expect(rayHits(2, 2.4, 2)).toBeLessThan(rayHits(2, 2, 2));
  });

  it('sizes a target for each pointer', async () => {
    const { targetFor, rayHits } = await load();
    expect(targetFor({ by: 'finger', metres: 0.45 })).toEqual({ mm: 22, degrees: 2.8, gapMm: 4 });
    expect(targetFor({ by: 'finger', metres: 0.45, error: 13 }).mm).toBe(26);
    // A better tracker doesn't make the button smaller than the maker's least.
    expect(targetFor({ by: 'finger', metres: 0.45, error: 5 }).mm).toBe(22);
    const ray = targetFor({ by: 'ray', metres: 2 });
    expect(ray.degrees).toBeGreaterThanOrEqual(2.3);
    expect(ray.degrees).toBeLessThanOrEqual(2.5);
    expect(rayHits(ray.degrees)).toBeGreaterThan(0.945);
    expect(targetFor({ by: 'gaze', metres: 2 }).degrees).toBe(4.4);
    expect(targetFor({ by: 'gaze', metres: 2, error: 6.71 }).degrees).toBe(13.4);
    expect(() => targetFor({ by: 'ray', metres: 2, want: 0.999 })).toThrow('not reached');
    expect(() => targetFor({ by: 'foot', metres: 2 })).toThrow('no numbers');
  });

  it('names what is too small and what is too close', async () => {
    const { hardToHit } = await load();
    const row = [
      { id: 'yes', x: 0, y: 0, mm: 32 },
      { id: 'no', x: 33, y: 0, mm: 32 },
      { id: 'close', x: 200, y: 0, mm: 12 },
      { id: 'below', x: 0, y: 80, mm: 32 },
    ];
    expect(hardToHit(row, { by: 'finger', metres: 0.45 })).toEqual([
      'close: 12 mm, needs 22',
      'yes and no: 1 mm apart, needs 4',
    ]);
    expect(hardToHit(row, { by: 'ray', metres: 2 }).filter((l: string) => l.includes(' mm, needs'))).toHaveLength(4);
  });
});

describe('comfort studies', () => {
  const load = () => code('comfort-locomotion/what-the-comfort-studies-show');
  // Table 1 of the study: average, spread and people.
  const none = { mean: 64.37, sd: 45.02, n: 52 };
  const narrow = { mean: 45.48, sd: 35.24, n: 56 };
  const snap = { mean: 33.73, sd: 29.39, n: 52 };
  const both = { mean: 58.11, sd: 41.95, n: 41 };

  it('reads the table of the study as the authors do', async () => {
    const { compare } = await load();
    expect(none.n + narrow.n + snap.n + both.n).toBe(201);
    expect(compare(none, snap)).toEqual({ difference: 30.6, range: [16, 45.3], clear: true });
    expect(compare(none, narrow).clear).toBe(true);
    expect(compare(both, snap).clear).toBe(true);
    expect(compare(none, both).clear).toBe(false);
    expect(compare(both, narrow).clear).toBe(false);
    const body = entries.find((e) => e.id.includes('comfort-studies'))!.body;
    for (const g of [none, narrow, snap, both]) expect(body).toContain(`| ${g.n} | ${g.mean.toFixed(1)} |`);
  });

  it('counts people', async () => {
    const { peopleNeeded, couldStillBe, compare } = await load();
    expect(peopleNeeded(20, 40)).toBe(63);
    expect(Math.round(couldStillBe(8) * 100)).toBe(31);
    expect((1 - couldStillBe(8)) ** 8).toBeCloseTo(0.05, 9);
    const eight = compare({ ...none, n: 4 }, { ...narrow, n: 4 });
    expect(eight.clear).toBe(false);
    expect(eight.range[0]).toBeLessThan(0);
  });

  it('starts with one remedy for each movement', async () => {
    const { firstSettings, withSmoothTurn } = await load();
    expect(firstSettings()).toMatchObject({ move: 'teleport', turn: 'snap', vignette: 'off' });
    expect(firstSettings({ newToVr: false, walking: 'smooth' })).toMatchObject({ move: 'smooth', vignette: 'off' });
    expect(withSmoothTurn(firstSettings())).toMatchObject({ turn: 'smooth', vignette: 'strong' });
  });
});

describe('clocks with passthrough', () => {
  const load = () => code('standalone-performance/passthrough-lowers-the-clocks');
  it('knows the highest levels of each state', async () => {
    const { ceiling } = await load();
    expect(ceiling()).toEqual({ gpu: 4, cpu: 4, mhz: 545, ghz: 1.92 });
    expect(ceiling({ passthrough: true })).toEqual({ gpu: 2, cpu: 3, mhz: 456, ghz: 1.65 });
    expect(ceiling({ passthrough: true, boundary: true })).toMatchObject({ gpu: 3, cpu: 3, mhz: 492 });
    expect(ceiling({ dynamicResolution: true }).gpu).toBe(5);
    expect(ceiling({ dynamicResolution: true, trade: 1 })).toMatchObject({ gpu: 6, cpu: 3, mhz: 640 });
    expect(ceiling({ trade: -1 })).toMatchObject({ gpu: 3, cpu: 5, ghz: 2.05 });
    // Neither a traded level nor dynamic resolution opens anything with passthrough.
    expect(ceiling({ passthrough: true, trade: 1, dynamicResolution: true }).gpu).toBe(2);
    expect(ceiling({ passthrough: true, veryHot: true })).toMatchObject({ gpu: 1, cpu: 2 });
  });

  it('says whether a VR frame still fits', async () => {
    const { atSpeed, fits } = await load();
    expect(atSpeed(11, 545, 456)).toBeCloseTo(13.15, 2);
    expect(640 / 456).toBeCloseTo(1.4, 2);
    expect(fits({ ms: 11, measuredMhz: 545 })).toEqual({ ms: 11, may: 11.8, ok: true, mhz: 545 });
    expect(fits({ ms: 11, measuredMhz: 545, passthrough: true }).ok).toBe(false);
    expect(fits({ ms: 8, measuredMhz: 545, passthrough: true, extraMs: 1 }).ok).toBe(true);
  });

  it('names each reason not to trust a run', async () => {
    const { doubts } = await load();
    const good = { power: 'battery', passthrough: true, minutes: 30, skippedSeconds: 45, mhz: 456 };
    expect(doubts(good)).toEqual([]);
    expect(doubts({ ...good, power: 'airlink' })).toEqual([]);
    expect(doubts({ ...good, power: 'link', mhz: 640 })).toEqual([
      'on power, with the charging boost',
      '640 MHz read, 456 is the most on battery',
    ]);
    expect(doubts({ ...good, power: 'usb', chargingBoostOff: true })).toEqual([]);
    expect(doubts({ ...good, batterySaver: true })).toHaveLength(1);
    expect(doubts({ ...good, boundaryShown: true })).toHaveLength(1);
    expect(doubts({ ...good, skippedSeconds: 10 })).toEqual(['the first 45 seconds are boosted']);
    expect(doubts({ ...good, minutes: 5 })).toEqual(['too short to get warm']);
  });

  it('keeps the CPU boost to 45 seconds and a fifth', async () => {
    const { boostLeft } = await load();
    expect(boostLeft({ runSeconds: 30 })).toBe(0);
    expect(boostLeft({ runSeconds: 200 })).toBe(0);
    expect(boostLeft({ runSeconds: 300 })).toBe(15);
    expect(boostLeft({ runSeconds: 3600 })).toBe(45);
    expect(boostLeft({ runSeconds: 600, usedSeconds: 60 })).toBe(15);
    for (let run = 45; run < 4000; run += 37)
      expect(45 + boostLeft({ runSeconds: run })).toBeLessThanOrEqual(Math.max(45, 0.2 * run));
  });
});

describe('room permissions', () => {
  const load = () => code('augmented-reality/when-a-person-says-no-to-room-data');
  const scene = 'com.oculus.permission.USE_SCENE';
  it('uses, asks or goes on, for each system', async () => {
    const { roomPlan } = await load();
    const now = (system: string, wants: string[], answers = {}) =>
      roomPlan(system, wants, answers).map((p: Code) => p.now);
    expect(now('quest', ['shapes', 'depth', 'anchors'])).toEqual(['explain and ask', 'explain and ask', 'use']);
    expect(now('quest', ['shapes', 'depth'], { [scene]: 'yes' })).toEqual(['use', 'use']);
    expect(roomPlan('quest', ['shapes'], { [scene]: 'no' })[0]).toEqual({
      want: 'shapes',
      now: 'go on without',
      permission: scene,
      instead: 'place by hand on the floor',
    });
    expect(now('quest', ['hands'])).toEqual(['look it up']);
    // On Android XR a yes for shapes isn't a yes for depth.
    const coarse = { 'android.permission.SCENE_UNDERSTANDING_COARSE': 'yes' };
    expect(now('androidxr', ['shapes', 'anchors', 'depth'], coarse)).toEqual(['use', 'use', 'explain and ask']);
    expect(now('androidxr', ['hands'], { 'android.permission.HAND_TRACKING': 'never again' })).toEqual([
      'go on without',
    ]);
    expect(now('visionos', ['anchors', 'shapes'], { worldSensing: 'no' })).toEqual(['use', 'go on without']);
    expect(() => roomPlan('fridge', [])).toThrow('unknown system');
  });

  it('tells refused from never scanned', async () => {
    const { whyEmpty } = await load();
    expect(whyEmpty({ permitted: false, found: 0 })).toContain('refused');
    expect(whyEmpty({ permitted: true, found: 0 })).toContain('not scanned');
    expect(whyEmpty({ permitted: true, found: 4 })).toBe('there is data');
  });

  it('puts a thing on the floor without knowing the room', async () => {
    const { placeByHand } = await load();
    const eye = { x: 1, y: 1.5, z: 2 };
    const down = placeByHand(eye, { x: 0, y: -1, z: -1 });
    expect([down.x, down.y]).toEqual([1, 0]);
    expect(down.z).toBeCloseTo(0.5, 9);
    expect(placeByHand(eye, { x: 0, y: -0.1, z: -5 }).z).toBeCloseTo(-1, 9);
    expect(placeByHand(eye, { x: 0, y: 1, z: -1 }).z).toBeCloseTo(1, 9);
    expect(placeByHand(eye, { x: 0, y: -1, z: 0 })).toEqual({ x: 1, y: 0, z: 2 });
    const far = placeByHand(eye, { x: 3, y: -0.01, z: 4 });
    expect(Math.hypot(far.x - 1, far.z - 2)).toBeCloseTo(3, 9);
  });
});

describe('ages, privacy and pictures', () => {
  const load = () => code('store-requirements/ages-privacy-and-pictures');
  const today = '2026-12-31';
  it('lists what each age group still needs', async () => {
    const { ageTasks } = await load();
    const always = ['answer the IARC questions', 'keep out people under 10'];
    expect(ageTasks({ group: 'adults', today })).toEqual(always);
    expect(ageTasks({ group: 'adults', features: ['friends'], today })).toEqual([
      ...always,
      'send the Data Use Checkup',
    ]);
    expect(ageTasks({ group: 'mixed', today })).toEqual([
      ...always,
      'build in Get Age Category',
      'send the Data Use Checkup',
    ]);
    expect(ageTasks({ group: 'mixed', hasAgeCheck: true, lastCheckup: '2026-06-01', today })).toEqual(always);
    expect(ageTasks({ group: 'mixed', hasAgeCheck: true, lastCheckup: '2026-01-10', today })).toHaveLength(3);
    expect(ageTasks({ group: 'children', features: ['leaderboard'], hasAgeCheck: true, today })).toEqual([
      ...always,
      'take out leaderboard',
      'take out Get Age Category',
    ]);
    expect(() => ageTasks({ group: 'babies', today })).toThrow('no such group');
  });

  it('finds the gaps in a policy, and asks less of a game that collects nothing', async () => {
    const { policyGaps } = await load();
    const page = { https: true, openToAll: true, ownPage: true, namesApp: true };
    expect(policyGaps({ ...page, collectsNothing: true })).toEqual([]);
    expect(policyGaps(page)).toHaveLength(6);
    const full = { ...page, whatData: true, whatFor: true, deletionSteps: true, free: true, exceptions: true };
    expect(policyGaps(full)).toEqual(['give the right to everybody, not to one region']);
    expect(policyGaps({ ...full, allCountries: true })).toEqual([]);
  });

  it('measures pictures by the sizes in the table, and sees doubles', async () => {
    const { pictureFaults } = await load();
    const shots = [1, 2, 3, 4, 5].map((n) => ({
      name: `${n}.png`,
      kind: 'screenshot',
      width: 2560,
      height: 1440,
      hash: `${n}`,
    }));
    expect(pictureFaults(shots)).toEqual([]);
    expect(pictureFaults(shots.map((s) => ({ ...s, hash: 'same' })))).toEqual(['1 different screenshots, needs 5']);
    expect(pictureFaults([...shots, { name: 'x', kind: 'poster' }])).toEqual(['x: what is poster?']);
    const body = entries.find((e) => e.id.includes('ages-privacy'))!.body;
    const rows = {
      landscape: 'Cover, landscape',
      square: 'Cover, square',
      portrait: 'Cover, portrait',
      hero: 'Hero cover',
    };
    for (const [kind, row] of Object.entries({ ...rows, small: 'Small landscape', icon: 'Icon' })) {
      const size = body.match(new RegExp(`\\| ${row} \\| (\\d+ x \\d+) \\|`))![1]!;
      const [width, height] = size.split(' x ').map(Number);
      expect(pictureFaults([...shots, { name: 'a', kind, width, height }]), kind).toEqual([]);
      expect(pictureFaults([...shots, { name: 'a', kind, width: 9, height }])[0], kind).toContain(`needs ${size}`);
    }
  });
});

describe('what was added to older guides', () => {
  const games = readPack('games.json');
  it('sounds: names files with a direction baked in, and sends all to both ears', async () => {
    const { wrongFiles, toEars } = await code('spatial-audio/sounds-with-a-place', games);
    const files = [
      { id: 'step', channels: 1, placed: true },
      { id: 'door', channels: 2, placed: true },
      { id: 'music', channels: 2 },
      { id: 'forest', channels: 4 },
      { id: 'film', channels: 6 },
    ];
    expect(wrongFiles(files).map((l: string) => l.split(':')[0])).toEqual(['door', 'film']);
    expect(toEars([0.8, 0], true)).toEqual([0.4, 0.4]);
    expect(toEars([0.8, 0], false)).toEqual([0.8, 0]);
  });

  it('accessibility: captions of 32 by 2 that lose no word', async () => {
    const { captions } = await code('accessibility/seated-one-handed-and-heard', games);
    const said = 'Put the blue key into the lock on your left, then step back before the old door falls over.';
    const made = captions(said) as string[][];
    expect(made.flat().join(' ')).toBe(said);
    expect(made.length).toBeGreaterThan(1);
    for (const c of made) expect(c.length).toBeLessThanOrEqual(2);
    for (const row of made.flat()) expect(row.length).toBeLessThanOrEqual(32);
    expect(captions('  ')).toEqual([]);
    expect(captions('a'.repeat(70)).flat()).toEqual(['a'.repeat(32), 'a'.repeat(32), 'a'.repeat(6)]);
  });

  it('accessibility: counts flashes the way WCAG describes them', async () => {
    const { mostFlashes } = await code('accessibility/seated-one-handed-and-heard', games);
    const blink = (perSecond: number, hz: number, low = 0, high = 1) =>
      Array.from({ length: hz * 4 }, (_, i) => (Math.floor((i * perSecond * 2) / hz) % 2 ? high : low));
    for (const hz of [72, 90, 120]) {
      expect(mostFlashes(blink(2, hz), hz), `${hz}`).toBe(2);
      expect(mostFlashes(blink(3, hz), hz), `${hz}`).toBe(3);
      expect(mostFlashes(blink(10, hz), hz), `${hz}`).toBe(10);
    }
    // Too faint, or both pictures bright: no flash by that definition. A slow fade isn't one either.
    expect(mostFlashes(blink(10, 72, 0.5, 0.55), 72)).toBe(0);
    expect(mostFlashes(blink(10, 72, 0.85, 1), 72)).toBe(0);
    expect(
      mostFlashes(
        Array.from({ length: 288 }, (_, i) => i / 288),
        72,
      ),
    ).toBe(0);
    // A flash that swells over several frames counts like a hard one.
    const soft = Array.from({ length: 288 }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * 5 * i) / 72));
    expect(mostFlashes(soft, 72)).toBe(5);
    // From bright to brighter is no half of a flash.
    expect(mostFlashes([0.85, 1, 0.7], 72)).toBe(0);
    expect(mostFlashes([], 72)).toBe(0);
  });

  it('replays: a job for the simulator with the wait it really has', async () => {
    const { replayJob, withoutJob } = await code('headset-testing/replay-what-hands-did', games);
    const job = replayJob({ recording: 'a.vrs', output: 'b.vrs', seconds: 30, after: 1000 });
    expect(job.settings.session_capture).toEqual({
      exec_state: 'replay',
      record_path: 'a.vrs',
      replay_path: 'b.vrs',
      delay_start_ms: 1000,
      quit_buffer_ms: 5000,
      quit_when_complete: true,
    });
    expect(job.askedToQuitAfter).toBe(36);
    expect(job.stopByForceAfter).toBeGreaterThan(job.askedToQuitAfter);
    expect(withoutJob({ theme: 'dark', ...job.settings })).toEqual({ theme: 'dark' });
  });

  it('store: reads a build against the manifest page', async () => {
    const { buildFaults } = await code('store-requirements/pause-focus-and-quit', games);
    const good = {
      target: 34,
      min: 32,
      bits: 64,
      apkBytes: 9e8,
      headTracking: true,
      excludeFromRecents: true,
      devices: ['quest3'],
      created: '2027-02-01',
    };
    expect(buildFaults(good)).toEqual([]);
    expect(buildFaults({ ...good, target: 32 })).toEqual(['targetSdkVersion 32, needs 34']);
    expect(buildFaults({ ...good, target: 32, created: '2026-11-01' })).toEqual([]);
    expect(buildFaults({ ...good, target: 32, created: '2027-01-15' })).toHaveLength(1);
    expect(buildFaults({ ...good, permissions: ['MIC'], uses: [] })).toEqual(['permission without a use: MIC']);
    const bad = { min: 28, bits: 32, apkBytes: 1e9, obbBytes: 4e9, debuggable: true, devices: [] };
    expect(buildFaults({ ...bad, target: 35, created: '2027-02-01' })).toHaveLength(9);
  });

  it('the store guides point at each other, and the simulator guide knows both simulators', () => {
    const body = (id: string, from: Entry[]) => from.find((e) => e.id === `vr/${id}`)!.body;
    expect(body('store-requirements/pause-focus-and-quit', games)).toContain('ages-privacy-and-pictures');
    expect(body('store-requirements/ages-privacy-and-pictures', entries)).toContain('pause-focus-and-quit');
    const sim = body('headset-testing/what-a-simulator-cannot-sign-off', readPack('depth-production.json'));
    for (const name of ['Meta XR Simulator', 'Meta Spatial Simulator', 'null driver']) expect(sim).toContain(name);
  });

  it('gives the letter sizes in the table, for each headset', async () => {
    const { letters, HEADSETS } = await code('spatial-ui/readable-at-any-distance', games);
    const body = games.find((e) => e.id === 'vr/spatial-ui/readable-at-any-distance')!.body;
    for (const name of Object.keys(HEADSETS)) {
      const cells = body
        .split('\n')
        .find((l) => l.startsWith(`| ${name} |`))!
        .split('|')
        .map((c) => c.trim());
      expect(letters(name, 2, { layer: true }).comfortable.degrees, name).toBeCloseTo(Number(cells[4]), 9);
      if (HEADSETS[name].drawn)
        expect(letters(name, 2).comfortable.degrees.toFixed(2), name).toBe(cells[3]!.replace(' degrees', ''));
      else expect(() => letters(name, 2)).toThrow('measure');
      expect(letters(name, 2, { layer: true }).least.degrees).toBeLessThan(
        letters(name, 2, { layer: true }).comfortable.degrees,
      );
    }
    expect(letters('Quest 3', 2)).toEqual({ least: { degrees: 0.49, mm: 18 }, comfortable: { degrees: 0.79, mm: 28 } });
    expect(letters('Meta VR Glasses', 0.45, { layer: true }).comfortable.degrees).toBe(0.65);
    // A larger render scale helps until the screen itself is the limit, and never beyond the layer.
    expect(letters('Quest 3', 2, { scale: 3 })).toEqual(letters('Quest 3', 2, { layer: true }));
    expect(letters('Quest 3', 2, { scale: 0.8 }).comfortable.degrees).toBeGreaterThan(0.9);
  });

  it('looks for a nearer anchor on Quest', async () => {
    const { anchorFor, REACH } = await code('augmented-reality/things-that-stay-in-place', games);
    const anchors = [{ x: 0, y: 0, z: 0, yaw: 0 }];
    const lamp = { x: 5, y: 0, z: 0 };
    expect(anchorFor(anchors, lamp)).toBe(anchors[0]);
    expect(anchorFor(anchors, lamp, REACH.quest)).toBeNull();
  });

  it('the turning guide puts no vignette on top of snap turning', () => {
    const guide = games.find((e) => e.id === 'vr/comfort-locomotion/turning-teleport-and-vignette')!;
    expect(guide.body).toContain('201 players');
    expect(guide.body).toContain('what-the-comfort-studies-show');
    expect(guide.body).not.toContain('30 degree turns and a strong vignette');
  });
});

it('ran the code of every guide', () => {
  expect(entries.filter((e) => !used.has(e.id)).map((e) => e.id)).toEqual([]);
});
