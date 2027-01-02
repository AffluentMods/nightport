// The guides on 3D assets, consoles and headsets, media and marketing (electron/knowledge/packs/depth-production.json).
// Each JavaScript example is taken out of the guide as it is written there and run here, so "tested" is about the very
// text a chat reads. Made-up data only: no network, no paid service, no console, no headset, no store account.
// tests/qa/depth-production/check-media.mjs holds the media guides against the real ffmpeg, where there is one.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import { searchKnowledge } from '../../electron/knowledge/retrieve';
import { checkEntry } from '../../electron/knowledge/schema';
import type { WorkspaceId } from '../../electron/shared/workspace';

const ROOT = path.join(import.meta.dirname, '../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const LAB = path.join(ROOT, 'tests/qa/depth-production');

// The everyday words of these guides, for as long as they aren't in asked.ts. The public source has no tests/qa.
vi.mock('../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = path.join(import.meta.dirname, '../qa/depth-production/asked.json');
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
const entries = readPack('depth-production.json');

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const used = new Set<string>();
async function code(id: string): Promise<Record<string, Code>> {
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`no guide ${id}`);
  used.add(id);
  const js = [...entry.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
  const text = Buffer.from(js).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${text}`)) as Record<string, Code>;
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

describe('the pack', () => {
  it('has guides in the agreed format', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const say = (what: string) => bad.push(`${e.id}: ${what}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      if (!/^(game|vr|custom)\/[a-z0-9]+(-[a-z0-9]+)*\/[a-z0-9]+(-[a-z0-9]+)*$/.test(e.id)) say('id');
      const { problems } = checkEntry(e, e.id);
      if (problems.length) say(JSON.stringify(problems));
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 2 || e.sources.some((s) => !s.startsWith('https://'))) say('sources');
      const heads = [...e.body.replace(/^```[\s\S]*?^```$/gm, '').matchAll(/^## (.+)$/gm)].map((h) => h[1]);
      if (heads.join() !== 'Decision,Alternatives,Worked example,Failure modes,Checks') say(`parts ${heads}`);
      const part = (name: string) => e.body.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      if ((part('Failure modes').match(/^- /gm) ?? []).length < 4) say('too few failure modes');
      const checks = (part('Checks').match(/^- .*$/gm) ?? []).filter((c) => !c.startsWith('- Proof'));
      if (checks.length < 3) say('too few checks');
      for (const c of checks) if (!/\d/.test(c)) say(`a check without a number: ${c}`);
      if (e.body.length > 7000) say(`${e.body.length} characters`);
      if (e.evidence !== 'tested' || !e.body.includes('tests/unit/depth-production.test.ts')) say('proof');
      const words = [e.title, e.summary, e.when, e.body, ...e.keywords, ...e.sources].join('\n');
      if (/[\u2013\u2014]/.test(words)) say('a long dash');
      if (/\b[A-Z]:[\\/]|\/home\/|\/Users\//.test(words)) say('a path');
    }
    expect(bad).toEqual([]);
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
    const count = (w: string) => entries.filter((e) => e.id.startsWith(`${w}/`)).length;
    expect([count('game'), count('vr'), count('custom/media-production'), count('custom/marketing')]).toEqual([
      7, 4, 10, 9,
    ]);
  });

  it('says nothing twice, neither here nor in another pack', () => {
    const runs = (e: Entry) => {
      const words = e.body
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^- Proof.*$/gm, ' ')
        .replace(/^## Evidence[\s\S]*/m, ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return new Set(range(Math.max(0, words.length - 8)).map((i) => words.slice(i, i + 9).join(' ')));
    };
    const others = readdirSync(PACKS)
      .filter((f) => f.endsWith('.json') && f !== 'depth-production.json')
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
    expect(others.map((e) => e.id).filter((id) => entries.some((e) => e.id === id))).toEqual([]);
  });

  it.skipIf(!existsSync(LAB))('is what the entries make', () => {
    const made = spawnSync(process.execPath, [path.join(LAB, 'build.mjs'), '--check'], { encoding: 'utf8' });
    expect(made.stderr + made.stdout).toContain('up to date');
  });
});

describe.skipIf(!existsSync(LAB))('found by the words people use', () => {
  const ask = (query: string, workspace: WorkspaceId) =>
    searchKnowledge(bundledKnowledge(), { query }, { allowRoblox: false, workspaces: [workspace] }, new Date());

  it('has 40 to 75 plain words for each guide, each once', () => {
    const words = JSON.parse(readFileSync(path.join(LAB, 'asked.json'), 'utf8')) as Record<string, string>;
    expect(Object.keys(words).sort()).toEqual(entries.map((e) => e.id).sort());
    for (const [id, line] of Object.entries(words)) {
      const list = line.split(' ');
      expect(new Set(list).size, id).toBe(list.length);
      expect(list.length, id).toBeGreaterThanOrEqual(40);
      // A guide that took another one in has the words of both.
      expect(list.length, id).toBeLessThanOrEqual(
        id === 'game/asset-pipeline/generated-models-worth-keeping' ? 100 : 75,
      );
      expect(line, id).toMatch(/^[a-z0-9 ]+$/);
    }
  });

  it('puts each guide first for its own title', () => {
    const wrong = entries.filter((e) => ask(e.title, e.id.split('/')[0] as WorkspaceId).hits[0]?.id !== e.id);
    expect(wrong.map((e) => e.title)).toEqual([]);
  });

  // Written after the words of the guides, and the words weren't changed for them.
  const QUESTIONS = [
    ['game', 'the bumps on my rock are lit from below', 'baked-maps-that-match-the-engine'],
    ['game', 'my blender model has holes when i look at it from the other side', 'what-survives-the-export'],
    ['game', 'the tree suddenly changes its shape when i come closer', 'levels-of-detail-by-screen-size'],
    ['game', 'may i put a model from an ai generator into a game i sell', 'generated-models-worth-keeping'],
    ['game', 'downloaded walk animation twists the arms of my hero', 'one-rig-for-every-clip'],
    ['game', 'game is broken after the xbox was in standby', 'suspend-resume-and-changing-users'],
    ['game', 'how many months to bring our pc game to playstation', 'port-plan-by-what-blocks'],
    ['vr', 'ghost images around the hands with spacewarp', 'half-rate-with-motion-vectors'],
    ['vr', 'can i release without ever trying a real headset', 'what-a-simulator-cannot-sign-off'],
    ['vr', 'the app crashes on a pico and runs on a quest', 'one-build-many-headsets'],
    ['vr', 'nobody can read the text on the glasses in sunlight', 'glasses-that-only-add-light'],
    ['custom', 'the ai pictures all have a different style', 'one-look-across-a-set'],
    ['custom', 'colours of my screenshot look dull after the upload', 'images-with-the-right-colour-and-size'],
    ['custom', 'i need a really good video that shows off my app', 'product-demo-that-shows-the-product'],
    ['custom', 'apple rejected the preview video', 'one-master-many-versions'],
    ['custom', 'subtitles vanish before i have read them', 'captions-people-can-follow'],
    ['custom', 'the script ordered the same picture twice and we paid twice', 'paid-generations-kept-and-counted'],
    ['custom', 'there is a click each time the background music starts over', 'music-that-loops-and-has-papers'],
    ['custom', 'my video is much quieter than the others', 'loudness-measured-not-guessed'],
    ['custom', 'footsteps sound like a machine gun', 'sound-effects-in-layers'],
    ['custom', 'who made this image and are we allowed to use it', 'rights-ledger-for-every-asset'],
    ['custom', 'people do not understand what my product is for', 'position-against-what-they-use-now'],
    ['custom', 'what is left for me if i sell it for five dollars', 'price-after-fees-and-tax'],
    ['custom', 'visitors look at our homepage and leave again', 'landing-page-where-every-claim-has-proof'],
    ['custom', 'when do i have to announce the release', 'launch-counted-back-from-the-day'],
    ['custom', 'steam refused my capsule picture', 'store-page-that-shows-the-product'],
    ['custom', 'spent 200 on facebook and sold nothing', 'ads-with-a-stop-rule'],
    ['custom', 'which of my videos brought the buyers', 'where-customers-came-from'],
    ['custom', 'how many people still use it after a month', 'retention-by-one-definition'],
    ['custom', 'our posts sound like a robot wrote them', 'one-voice-and-logo-everywhere'],
  ] as const;
  it('finds nine of ten everyday questions among the first three', () => {
    const missed = QUESTIONS.filter(
      ([workspace, query, slug]) =>
        !ask(query, workspace)
          .hits.slice(0, 3)
          .some((h) => h.id.endsWith(`/${slug}`)),
    );
    expect(missed.length, missed.map((q) => q[1]).join('; ')).toBeLessThanOrEqual(QUESTIONS.length / 10);
  });
});

describe('3D', () => {
  it('baked maps: green turned, three greys packed, a map treated as a colour noticed', async () => {
    const guide = await code('game/asset-pipeline/baked-maps-that-match-the-engine');
    const { flipGreen, packOrm, normalProblems, gapFor } = guide;
    const flat = Uint8Array.from(range(400).map((i) => [128, 128, 255, 255][i % 4]!));
    const tilted = Uint8Array.from([128, 200, 230, 255]);
    expect([...flipGreen(tilted)]).toEqual([128, 55, 230, 255]);
    expect(flipGreen(flipGreen(tilted))).toEqual(tilted);
    expect([...packOrm([1, 2], [3, 4], [5, 6])]).toEqual([1, 3, 5, 255, 2, 4, 6, 255]);
    expect(() => packOrm([1], [3, 4], [5, 6])).toThrow('size');
    expect(normalProblems(flat)).toEqual([]);
    expect(normalProblems(flipGreen(flat))).toEqual([]); // light has to tell, as the guide says
    const asColour = flat.map((v, i) => (i % 4 < 2 ? 188 : v));
    expect(normalProblems(asColour)[0]).toMatch(/lengths/);
    expect(normalProblems(flat.map((v, i) => (i % 4 === 2 ? 0 : v)))).toEqual([expect.stringMatching(/inwards/)]);
    const one = Uint8Array.from(range(800).map((i) => (i === 2 ? 0 : [128, 128, 255, 255][i % 4]!)));
    expect(normalProblems(one)).toEqual([]); // 1 of 200 is noise
    expect([gapFor(2048, 256), gapFor(256, 256), gapFor(256, 1024)]).toEqual([16, 2, 2]);
  });

  it('export: the file itself is read, and all that gets lost is named', async () => {
    const guide = await code('game/asset-pipeline/what-survives-the-export');
    const { readGlb, lostOnTheWay, drawnTwice } = guide;
    const glb = (value: unknown) => {
      let json = JSON.stringify(value);
      json = json.padEnd(Math.ceil(json.length / 4) * 4);
      const b = Buffer.alloc(20 + json.length);
      [0x46546c67, 2, b.length, json.length, 0x4e4f534a].forEach((v, i) => b.writeUInt32LE(v, i * 4));
      b.write(json, 20);
      return b;
    };
    const target = { extensions: ['KHR_texture_transform'], clips: ['walk'], boneSets: 1 };
    const good = {
      extensionsRequired: ['KHR_texture_transform'],
      animations: [{ name: 'walk' }],
      materials: [{ name: 'skin', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
      meshes: [{ name: 'body', primitives: [{ material: 0, attributes: { TEXCOORD_0: 1, JOINTS_0: 2 } }] }],
      images: [{ bufferView: 3 }, { uri: 'data:image/png;base64,AA' }],
      nodes: [{ name: 'root' }, { name: 'a', scale: [1, 2, 1] }],
    };
    expect(lostOnTheWay(readGlb(glb(good)), target)).toEqual([]);
    const bad = {
      extensionsRequired: ['KHR_draco_mesh_compression'],
      materials: good.materials,
      meshes: [
        { name: 'body', primitives: [{ material: 0, attributes: { JOINTS_1: 2 } }] },
        { name: 'hat', primitives: [{ attributes: {} }] },
      ],
      images: [{ uri: 'skin.png' }],
      nodes: [{ name: 'arm', scale: [-1, 1, 1] }],
    };
    expect(lostOnTheWay(bad, target)).toEqual([
      'needs KHR_draco_mesh_compression',
      'no clip walk',
      'body has pictures and no UVs',
      'body has too many bones a point',
      'hat has no material',
      'skin.png is a file beside it',
      'arm is mirrored or flat',
    ]);
    expect(lostOnTheWay({}, { extensions: [] })).toEqual([]);
    expect(() => readGlb(glb(good).subarray(0, 60))).toThrow('cut off');
    expect(() => readGlb(Buffer.from('solid cube, which is an STL file'))).toThrow('not a GLB');
    const old = glb(good);
    old.writeUInt32LE(1, 4);
    expect(() => readGlb(old)).toThrow('version 1');
    expect(drawnTwice({ materials: [{ name: 'leaf', doubleSided: true }, { name: 'bark' }] })).toEqual(['leaf']);
    expect(drawnTwice({})).toEqual([]);
    expect(lostOnTheWay({ meshes: bad.meshes.slice(0, 1), materials: [{}] }, { extensions: [] })).toEqual([
      'body has too many bones a point',
    ]);
  });

  it('levels of detail: by size on screen, and quiet on the line', async () => {
    const guide = await code('game/asset-pipeline/levels-of-detail-by-screen-size');
    const { shareOfScreen, pickLevel, pixelsPerTriangle, trianglesInView } = guide;
    expect(shareOfScreen(2, 10, 90)).toBeCloseTo(0.1, 9);
    expect(shareOfScreen(2, 10, 30) / shareOfScreen(2, 10, 90)).toBeCloseTo(1 / Math.tan(Math.PI / 12), 9); // a scope
    expect(shareOfScreen(2, 0, 90)).toBe(Infinity);
    const starts = [0.5, 0.2, 0.05];
    expect([1, 0.5, 0.49, 0.2, 0.06, 0.04].map((s) => pickLevel(s, starts))).toEqual([0, 0, 1, 1, 2, 3]);
    expect([0.49, 0.451, 0.449].map((s) => pickLevel(s, starts, 0))).toEqual([0, 0, 1]);
    expect([0.51, 0.549, 0.551].map((s) => pickLevel(s, starts, 1))).toEqual([1, 1, 0]);
    expect([pickLevel(0.051, starts, 3), pickLevel(0.056, starts, 3), pickLevel(0.9, starts, 3)]).toEqual([3, 2, 0]);
    let [level, switches] = [0, 0];
    for (const i of range(600)) {
      const next = pickLevel(0.5 + 0.04 * Math.sin(i), starts, level); // somebody standing right on the line
      if (next !== level) switches++;
      level = next;
    }
    expect(switches).toBe(0);
    expect(pixelsPerTriangle(0.1, 1000, 5000)).toBeCloseTo(4, 9);
    expect(pixelsPerTriangle(3, 1000, 2000)).toBe(1000);
    const tree = { triangles: [1000, 500, 100], starts };
    expect(trianglesInView([1, 0.3, 0.1, 0.01].map((share) => ({ ...tree, share })))).toBe(1600);
  });

  it('generated models: the price of a kept one, and every reason not to ship', async () => {
    const guide = await code('game/asset-pipeline/generated-models-worth-keeping');
    const { costPerKept, whyNotShip } = guide;
    const sum = { tries: 40, kept: 10, priceOfTry: 0.4, minutesOfRepair: 150, hourly: 40 };
    expect(costPerKept(sum)).toBeCloseTo(11.6, 9);
    expect(16 / 116).toBeCloseTo(0.14, 2); // as the text says
    expect(costPerKept({ ...sum, priceOfTry: 0.8, minutesOfRepair: 75 })).toBeLessThan(costPerKept(sum));
    expect(costPerKept({ ...sum, kept: 0 })).toBe(Infinity);
    const licence = { commercial: true, notIn: ['EU', 'UK', 'KR'], copySaved: true };
    const model = { licence, inputsOwned: true, file: 'stone.glb', acceptedBy: 'ada' };
    expect(whyNotShip(model, { countries: ['US'] }, '2026-12-30')).toEqual([]);
    expect(whyNotShip(model, { countries: ['US', 'EU', 'KR'] }, '2026-12-30')).toEqual(['not allowed in EU, KR']);
    const poor = { licence: { commercial: false }, linkEnds: '2026-12-30' };
    expect(whyNotShip(poor, { countries: ['US'] }, '2026-12-30')).toHaveLength(6);
    expect(whyNotShip({ ...model, acceptedBy: ' ' }, { countries: ['US'] }, '2026-12-30')).toEqual([
      'nobody looked at it',
    ]);
    expect(whyNotShip(poor, { countries: ['US'] }, '2026-12-30')[4]).toMatch(/ran out/);
    expect(whyNotShip(poor, { countries: ['US'] }, '2026-12-29')[4]).toMatch(/download it/);
    expect(whyNotShip({}, { countries: [] }, '2026-12-30')).toEqual(['no licence on file']);
  });

  it('one rig: four bones a point, a full map, a matching rest pose', async () => {
    const guide = await code('game/animation/one-rig-for-every-clip');
    const { fourStrongest, mapProblems, restPoseOff, scalePath } = guide;
    const weights = [0.05, 0.4, 0.2, 0.2, 0.1, -0.3].map((weight, bone) => ({ bone, weight }));
    const kept = fourStrongest(weights) as { bone: number; weight: number }[];
    expect(kept.map((w) => w.bone)).toEqual([1, 2, 3, 4]);
    expect(kept.reduce((n, w) => n + w.weight, 0)).toBeCloseTo(1, 9);
    expect(kept[0]!.weight).toBeCloseTo(4 / 9, 9);
    expect(() => fourStrongest([{ bone: 1, weight: 0 }])).toThrow('no bone');
    expect(mapProblems(['hips', 'head'], { hips: 'Hips', head: 'Head' }, ['Hips', 'Head', 'Tail'])).toEqual([]);
    expect(mapProblems(['hips', 'head', 'hand'], { hips: 'Hips', head: 'Hips', hand: 'Hnd' }, ['Hips'])).toEqual([
      'Hnd does not exist',
      'Hips is used twice',
    ]);
    expect(mapProblems(['hips'], {}, [])).toEqual(['hips has no partner']);
    expect(restPoseOff([1, 0, 0], [1, -1, 0])).toBeCloseTo(45, 9); // T against A
    expect([restPoseOff([2, 0, 0], [5, 0, 0]), restPoseOff([1, 0, 0], [-1, 0, 0])]).toEqual([0, 180]);
    expect(scalePath([[0, 1, 2]], 1, 0.5)).toEqual([[0, 0.5, 1]]);
  });
});

describe('consoles and headsets', () => {
  it('suspend: each reason has its own cure, and hours asleep are no time', async () => {
    const { makeSession } = await code('game/release/suspend-resume-and-changing-users');
    const saves: string[] = [];
    const start = (online = false) => makeSession({ save: (w: string) => saves.push(w), user: 'ada', pad: 1, online });
    const s = start();
    expect([s.step(0), s.step(0.016)]).toEqual([0, 0.016]);
    s.suspend();
    expect(saves).toEqual(['suspend']);
    expect([s.running(), s.step(1)]).toEqual([false, 0]);
    s.resume({ user: 'ada', pads: [1], network: false });
    expect([...s.why]).toEqual(['ready']); // offline: not a word on the network
    s.ready();
    expect([s.step(600_000), s.step(600_000.02)]).toEqual([0, expect.closeTo(0.02, 6)]);
    expect(s.step(600_100)).toBe(0.1);

    const o = start(true);
    o.suspend();
    o.resume({ user: 'bob', pads: [2], network: false });
    expect([...o.why]).toEqual(['user', 'pad', 'network', 'ready']);
    o.network(true);
    o.ready();
    expect([...o.why]).toEqual(['user', 'pad']);
    expect(o.takeUser('bob')).toBe('load their save');
    expect([o.padBack(2, 'ada'), o.running()]).toEqual([false, false]);
    expect([o.padBack(2, 'bob'), o.running()]).toEqual([true, true]);
    o.padLost(1); // the old pad doesn't matter any more
    expect(o.running()).toBe(true);
    o.padLost(2);
    expect(o.running()).toBe(false);
    o.network(false);
    expect([...o.why]).toEqual(['pad', 'network']);
    expect(start().takeUser('ada')).toBe('go on');
    const off = start();
    off.network(false);
    expect(off.running()).toBe(true);
  });

  it('port plan: the longest chain, and what others decide comes first', async () => {
    const { planPort } = await code('game/release/port-plan-by-what-blocks');
    const plan = planPort({
      pad: { days: 10 },
      access: { days: 30, theirs: true },
      kit: { days: 40, after: ['access'], theirs: true },
      plugin: { days: 20, after: ['kit'] },
      art: { days: 50 },
      test: { days: 15, after: ['plugin', 'art', 'pad'] },
    });
    expect(plan.days).toBe(105);
    expect(plan.chain).toEqual(['access', 'kit', 'plugin', 'test']);
    expect(plan.first[0]).toBe('access');
    expect(plan.first).toHaveLength(3);
    expect(plan.times.test).toEqual({ start: 90, end: 105, waitsFor: 'plugin' });
    expect(plan.times.pad).toEqual({ start: 0, end: 10, waitsFor: undefined });
    const mixed = planPort({ a: { days: 1 }, b: { days: 9 }, c: { days: 5 }, d: { days: 1, after: ['a', 'b', 'c'] } });
    expect([mixed.days, mixed.chain]).toEqual([10, ['b', 'd']]);
    const two = planPort({
      small: { days: 1 },
      big: { days: 1 },
      b: { days: 1, after: ['big'] },
      c: { days: 1, after: ['b'] },
    });
    expect(two.first).toEqual(['big', 'small']);
    expect(() => planPort({ a: { days: 1, after: ['b'] }, b: { days: 1, after: ['a'] } })).toThrow('waits for itself');
    expect(() => planPort({ a: { days: 1, after: ['x'] } })).toThrow('no task x');
  });

  it('spacewarp: true vectors, calm switching, nothing made up over a cut', async () => {
    const guide = await code('vr/standalone-performance/half-rate-with-motion-vectors');
    const { motionVector, makeWarpSwitch } = guide;
    const move = (x: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
    expect(motionVector([0.2, 0, 0], move(0.1), move(0))[0]).toBeCloseTo(0.1, 9);
    expect(motionVector([0.2, 0, 0], move(0.1), move(0.1))).toEqual([0, 0, 0]);
    expect(motionVector([0.2, 0, 0], move(0), move(0), [0.1, 0, 0])[0]).toBeCloseTo(0.1, 9); // moved by its shader
    const eye = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0]; // w = -z: far things move less
    const across = (z: number) => motionVector([1, 0, z], eye, eye, [0, 0, z])[0];
    expect([across(-1), across(-10)]).toEqual([1, expect.closeTo(0.1, 9)]);
    const ask = makeWarpSwitch({ hz: 72, calm: 3 });
    expect(ask({ gpuMs: 13 }).warp).toBe(false);
    expect(ask({ gpuMs: 13.5 })).toEqual({ warp: true, extrapolate: true });
    expect(ask({ gpuMs: 11, cut: true })).toEqual({ warp: true, extrapolate: false });
    expect([5, 5, 11, 5, 5].map((gpuMs) => ask({ gpuMs }).warp)).toEqual([true, true, true, true, true]);
    expect(ask({ gpuMs: 5 }).warp).toBe(false);
    expect(ask({ gpuMs: 14, handsBusy: true }).warp).toBe(false);
  });

  it('simulators: weak, old or foreign evidence leaves a claim open', async () => {
    const { openClaims } = await code('vr/headset-testing/what-a-simulator-cannot-sign-off');
    const claims = [
      { name: 'menus', about: 'flow' },
      { name: 'smooth', about: 'speed' },
    ];
    const now = { build: '7', devices: ['A', 'B'] };
    const proof = [
      { claim: 'menus', kind: 'simulator', device: 'PC', build: '7', passed: true },
      { claim: 'smooth', kind: 'device', device: 'A', build: '7', passed: true },
      { claim: 'smooth', kind: 'simulator', device: 'B', build: '7', passed: true },
    ];
    expect(openClaims(claims, proof, now)).toEqual(['smooth on B: only weaker evidence than device']);
    const people = { claim: 'smooth', kind: 'people', device: 'B', build: '7', passed: true };
    expect(openClaims(claims, [...proof, people], now)).toEqual([]);
    expect(openClaims(claims, [...proof, { ...people, passed: false }], now)).toEqual(['smooth on B: failed']);
    expect(openClaims(claims, proof, { build: '8', devices: ['A'] })).toEqual([
      'menus on any: no simulator test of this build',
      'smooth on A: no device test of this build',
    ]);
    expect(() => openClaims([{ name: 'x', about: 'magic' }], [], now)).toThrow('magic');
    const unit = { claim: 'menus', kind: 'unit', device: 'PC', build: '7', passed: true };
    expect(openClaims(claims.slice(0, 1), [unit], now)).toEqual(['menus on any: only weaker evidence than simulator']);
  });

  it('many headsets: planned steps down, a rate from the list, hands that let go', async () => {
    const guide = await code('vr/input-mapping/one-build-many-headsets');
    const { negotiate, pickRate, makeJoint } = guide;
    const wishes = [
      { name: 'stereo', needs: ['XR_core'] },
      { name: 'hands', needs: ['XR_hands'], otherwise: 'controllers' },
    ];
    expect(negotiate(wishes, ['XR_core', 'XR_hands'])).toEqual({
      use: { stereo: 'full', hands: 'full' },
      missing: [],
      start: true,
    });
    const refused = negotiate(wishes, ['XR_core', 'XR_hands'], (n: string) => n !== 'hands');
    expect(refused.use.hands).toBe('controllers');
    expect(negotiate(wishes, [])).toMatchObject({ missing: ['stereo'], start: false });
    const rates = [120, 72, 90];
    expect([6, 8, 10, 30].map((ms) => pickRate(rates, ms))).toEqual([120, 90, 72, 72]);
    expect(pickRate([], 5)).toBe(null);
    const joint = makeJoint(250);
    expect(joint({ valid: false }, 0)).toBe(null);
    expect(joint({ valid: true, at: [1, 2, 3] }, 10)).toEqual({ at: [1, 2, 3], sure: true });
    expect(joint({ valid: false, at: [0, 0, 0] }, 260)).toEqual({ at: [1, 2, 3], sure: false });
    expect([joint(undefined, 261), joint({ valid: true, at: [4, 4, 4] }, 300)?.at]).toEqual([null, [4, 4, 4]]);
  });

  it('see-through glasses: black adds nothing, the sun wins', async () => {
    const guide = await code('vr/augmented-reality/glasses-that-only-add-light');
    const { luminance, contrastSeen, worldLimit, litShare } = guide;
    const [white, black, green, blue] = [
      [255, 255, 255],
      [0, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
    ];
    expect([luminance(black), luminance(white)]).toEqual([0, expect.closeTo(1, 9)]);
    expect(luminance(green)).toBeGreaterThan(9 * luminance(blue));
    expect(contrastSeen(white, black, { world: 100, display: 1000 })).toBeCloseTo(11, 6);
    expect(contrastSeen(white, black, { world: 5000, display: 1000 })).toBeCloseTo(1.2, 6);
    expect(contrastSeen(black, black, { world: 5, display: 1000 })).toBe(1);
    const limit = worldLimit(white, black, 1000, 3);
    expect(contrastSeen(white, black, { world: limit, display: 1000 })).toBeCloseTo(3, 9);
    expect(litShare([255, 255, 255, 255, 0, 0, 0, 255])).toBeCloseTo(0.5, 9);
  });
});

/** A small real PNG. */
function png(width: number, height: number, type: number, hints: string[] = []) {
  const chunk = (name: string, data: Buffer) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    return Buffer.concat([size, Buffer.from(name, 'latin1'), data, Buffer.alloc(4)]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, type], 8);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', head),
    ...hints.map((h) => chunk(h, Buffer.alloc(4))),
    chunk('IDAT', deflateSync(Buffer.alloc(8))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const tone = (hz: number, db: number, seconds: number, rate = 48000) =>
  Float64Array.from(range(rate * seconds), (i) => 10 ** (db / 20) * Math.sin((2 * Math.PI * hz * i) / rate));

describe('media', () => {
  it('one look: a picture that strays is named, a brief with holes refused', async () => {
    const { print, strays, brief } = await code('custom/media-production/one-look-across-a-set');
    const fill = (...c: number[]) => range(16).flatMap(() => [...c, 255]);
    expect(print(fill(255, 255, 255))).toEqual({
      light: expect.closeTo(1, 9),
      contrast: expect.closeTo(0, 6),
      colour: 0,
      warm: 0,
    });
    expect(print([...fill(0, 0, 0), ...fill(255, 255, 255)]).contrast).toBeCloseTo(0.5, 9);
    expect(print(fill(255, 0, 0))).toMatchObject({ colour: 1, warm: 1 });
    const approved = [print(fill(120, 100, 80)), print(fill(140, 110, 90))];
    expect(strays(print(fill(130, 105, 85)), approved)).toEqual([]);
    expect(strays(print(fill(80, 100, 120)), approved)).toEqual(['warm']);
    expect(strays(print(fill(20, 0, 0)), approved)).toContain('light');
    const look = {
      use: 'card',
      light: 'left',
      colours: ['red', 'sand'],
      line: 'thick',
      camera: 'near',
      background: 'plain',
      never: ['text'],
    };
    expect(brief({ subject: 'A fox', look })).toMatch(/^A fox\. use: card\. .*colours: red, sand.*never: text$/);
    expect(() => brief({ subject: 'A fox', look: { ...look, line: '', never: [] } })).toThrow('missing: line, never');
    expect(() => brief({ look })).toThrow('missing: subject');
  });

  it('images: the file is read, not its name, and shrunk in linear light', async () => {
    const guide = await code('custom/media-production/images-with-the-right-colour-and-size');
    const { readPng, refuse, melt } = guide;
    const file = readPng(png(920, 430, 2, ['gAMA', 'sRGB']));
    expect(file).toMatchObject({ width: 920, height: 430, alpha: false, colour: 'sRGB' });
    expect(readPng(png(1, 1, 6, ['iCCP', 'cICP']))).toMatchObject({ alpha: true, colour: 'cICP' });
    expect(readPng(png(1, 1, 3, ['tRNS']))).toMatchObject({ alpha: true, colour: 'says nothing' });
    expect(() => readPng(Buffer.from('GIF89a and more'))).toThrow('not a PNG');
    expect(() => readPng(png(1, 1, 2).subarray(0, -12))).toThrow('cut off');
    const rule = { width: 920, height: 430, maxBytes: 5000, alpha: false, colour: 'sRGB' };
    expect(refuse(file, rule)).toEqual([]);
    expect(refuse({ width: 900, height: 430, bytes: 5001, alpha: true, colour: 'iCCP' }, rule)).toHaveLength(4);
    expect(refuse(file, {})).toEqual([]);
    expect(refuse({ ...file, bytes: 5000 }, rule)).toEqual([]);
    expect(
      melt([
        [0, 0, 0, 255],
        [255, 255, 255, 255],
      ]),
    ).toEqual([188, 188, 188, 255]);
    expect(
      melt([
        [255, 0, 0, 255],
        [255, 255, 255, 0],
      ]),
    ).toEqual([255, 0, 0, 128]); // no light rim
    expect(melt([[9, 9, 9, 0]])).toEqual([0, 0, 0, 0]);
  });

  it('product video: early product, time to read, proof, free of buttons', async () => {
    const guide = await code('custom/media-production/product-demo-that-shows-the-product');
    const { zoomFor, readingTime, reviewShots } = guide;
    expect((14 * 390) / 1920).toBeCloseTo(2.84, 2); // "3 points high"
    expect(zoomFor({ textPx: 14, recordedWidth: 1920 })).toBeCloseTo(3.87, 2);
    expect(zoomFor({ textPx: 60, recordedWidth: 1080 })).toBe(1);
    expect([readingTime('Go'), readingTime(' one two three four five ')]).toEqual([1, 1.5]);
    const exact = [
      { from: 0, to: 1.5, shows: 'product', text: 'one two three four five' },
      { from: 1.5, to: 3.5, shows: 'product' },
      { from: 3.5, to: 5.5, shows: 'end' },
    ];
    expect(reviewShots(exact, { length: 5.5 })).toEqual([]);
    const free = { left: 0.05, top: 0.1, right: 0.85, bottom: 0.8 };
    const box = { left: 0.1, top: 0.2, right: 0.8, bottom: 0.3 };
    const cut = [
      { from: 0, to: 2, shows: 'product', text: 'Server down again?', box },
      { from: 2, to: 7, shows: 'product' },
      { from: 7, to: 12, shows: 'product', claim: 'Opens in 2 s', proof: 'recording 4' },
      { from: 12, to: 17, shows: 'product' },
      { from: 17, to: 20, shows: 'end', text: 'Free for one server' },
    ];
    expect(reviewShots(cut, { length: 20, free })).toEqual([]);
    const poor = [
      {
        from: 0,
        to: 6,
        shows: 'title',
        text: 'A very long sentence that nobody manages to read in this short time',
        box: { ...box, bottom: 0.9 },
      },
      { from: 0.5, to: 8, shows: 'product', claim: 'Best app', proof: ' ' },
      { from: 8, to: 19, shows: 'end' },
    ];
    expect(reviewShots(poor, { length: 20, free })).toEqual([
      'the shots do not fill the length',
      'shot 1: text lies under the buttons of the app',
      'gap or overlap before shot 2',
      'shot 2: "Best app" has no proof',
      'less than 60% shows the product',
    ]);
    expect(reviewShots([{ from: 0, to: 3, shows: 'title', text: 'a b c d e f g h i j k' }], { length: 3 })).toEqual([
      'the product comes too late',
      'no time for the last sentence',
      'shot 1: too short to read',
      'less than 60% shows the product',
    ]);
  });

  it('versions: what ffprobe wrote is held against the rule, and the index is in front', async () => {
    const { wrongWith, startsFast } = await code('custom/media-production/one-master-many-versions');
    const video = {
      codec_type: 'video',
      codec_name: 'h264',
      width: 1920,
      height: 1080,
      avg_frame_rate: '60/1',
      r_frame_rate: '60/1',
      pix_fmt: 'yuv420p',
      color_space: 'bt709',
      duration: '20.0',
    };
    const audio = { codec_type: 'audio', sample_rate: '48000', duration: '20.02' };
    const probe = { streams: [video, audio], format: { duration: '20.0', size: '1000' } };
    const rule = { sizes: ['1920x1080'], fps: [30, 60], seconds: [15, 30], codec: 'h264', maxBytes: 1000, sound: true };
    expect(wrongWith(probe, rule)).toEqual([]);
    const ntsc = { ...video, avg_frame_rate: '30000/1001', r_frame_rate: '30000/1001' };
    expect(wrongWith({ ...probe, streams: [ntsc, audio] }, rule)).toEqual(['29.97 frames a second']);
    const phone = { ...video, side_data_list: [{ rotation: -90 }] };
    expect(wrongWith({ ...probe, streams: [phone, audio] }, rule)).toEqual(['size 1080x1920']);
    const bad = {
      streams: [
        { ...video, codec_name: 'hevc', avg_frame_rate: '57/1', pix_fmt: 'yuv444p', color_space: undefined },
        { ...audio, sample_rate: '44100', duration: '19' },
      ],
      format: { duration: '31', size: '1001' },
    };
    expect(wrongWith(bad, rule)).toEqual([
      '57.00 frames a second',
      'the frame rate changes',
      '31 s long',
      'codec hevc',
      'pixels yuv444p',
      'colour not stated',
      'too large',
      'sound at 44100',
      'picture and sound differ in length',
    ]);
    expect(wrongWith({ ...probe, streams: [video] }, rule)).toEqual(['no sound']);
    expect(wrongWith({ ...probe, streams: [audio] }, rule)).toEqual(['no picture']);
    const atom = (kind: string, bytes = 0) => {
      const b = Buffer.alloc(8 + bytes);
      b.writeUInt32BE(b.length);
      b.write(kind, 4, 'latin1');
      return b;
    };
    const large = Buffer.concat([atom('free', 8), atom('moov')]); // a box with a 64 bit size
    large.writeUInt32BE(1, 0);
    large.writeBigUInt64BE(16n, 8);
    expect(startsFast(Buffer.concat([atom('ftyp', 12), atom('moov', 9), atom('mdat')]))).toBe(true);
    expect(startsFast(Buffer.concat([atom('ftyp', 12), atom('mdat', 9), atom('moov')]))).toBe(false);
    expect([startsFast(large), startsFast(atom('ftyp'))]).toEqual([true, false]);
  });

  it('captions: broken by sense, slow enough, safe in the file', async () => {
    const guide = await code('custom/media-production/captions-people-can-follow');
    const { breakLines, captionProblems, toVtt } = guide;
    expect(breakLines('Open the settings')).toEqual(['Open the settings']);
    expect(breakLines('Pick the server you want, then press the green button', 42)).toEqual([
      'Pick the server you want,',
      'then press the green button',
    ]);
    for (const row of breakLines('The files are copied while you go on working in the other window', 42))
      expect(row).not.toMatch(/ (a|an|the|of|to)$/);
    expect(() => breakLines('word '.repeat(30), 42)).toThrow('too long');
    const good = [
      { from: 0, to: 2, text: 'Connect once.' },
      { from: 2, to: 4.5, text: 'Then it is there\non every device.' },
    ];
    expect(captionProblems(good, { length: 5 })).toEqual([]);
    const bad = [
      { from: 0, to: 1, text: 'This is far too much text' },
      { from: 0.9, to: 1.5, text: 'a\nb\nc' },
      { from: 2, to: 9, text: 'x'.repeat(43) },
    ];
    expect(captionProblems(bad, { length: 8 })).toEqual([
      '1: too fast',
      '2: too many lines',
      '2: too short',
      '2: overlaps the one before',
      '3: a line is too long',
      '3: ends after the video',
    ]);
    expect(toVtt([{ from: 3661.5, to: 3662.0004, text: 'a < b & c' }])).toBe(
      'WEBVTT\n\n01:01:01.500 --> 01:01:02.000\na &lt; b &amp; c\n',
    );
    expect(toVtt([{ from: 0, to: 59.9996, text: 'x' }])).toContain('00:01:00.000');
  });

  it('paid jobs: once, within the budget, unknown stays unknown, and the file is kept', async () => {
    const guide = await code('custom/media-production/paid-generations-kept-and-counted');
    const { wishKey, makeDesk } = guide;
    const wish = { model: 'm-1', text: 'a fox', price: 2, options: { size: 1, seed: 7 } };
    expect(wishKey(wish)).toBe(wishKey({ ...wish, options: { seed: 7, size: 1 } }));
    expect(
      new Set([wish, { ...wish, take: 2 }, { ...wish, model: 'm-2' }, { ...wish, inputs: ['a'] }].map(wishKey)).size,
    ).toBe(4);
    let [orders, broken, status, linkDown] = [0, false, 0, true];
    let look: unknown = { state: 'running' };
    const api = {
      order: async () => {
        orders++;
        if (status) throw Object.assign(new Error('no'), { status });
        if (broken) throw new Error('line broke');
        return `job${orders}`;
      },
      look: async () => look,
      fetch: async () => {
        if (linkDown) throw new Error('later');
        return Buffer.from('picture');
      },
    };
    const [store, files] = [new Map(), new Map()];
    const desk = makeDesk({ api, store, files, budget: 6 });
    const row = await desk.order(wish);
    await desk.order(wish);
    expect([orders, row.state, desk.spent()]).toEqual([1, 'running', 2]);
    expect((await desk.collect(row.key)).state).toBe('running');
    look = { state: 'done', link: 'https://files.example/1' };
    await expect(desk.collect(row.key)).rejects.toThrow('later');
    expect(row.state).toBe('running');
    linkDown = false;
    await desk.collect(row.key);
    expect(row.state).toBe('kept');
    expect(files.get(row.file)?.toString()).toBe('picture');
    broken = true;
    const lost = await desk.order({ ...wish, take: 2 });
    await desk.order({ ...wish, take: 2 });
    expect([lost.state, orders, desk.spent()]).toEqual(['unknown', 2, 4]);
    status = 400;
    expect((await desk.order({ ...wish, take: 3 })).state).toBe('refused');
    expect(desk.spent()).toBe(4);
    status = 500;
    expect((await desk.order({ ...wish, take: 4 })).state).toBe('unknown');
    await expect(desk.order({ ...wish, take: 5 })).rejects.toThrow('budget');
    expect(orders).toBe(4);
    [status, broken] = [0, false];
    look = { state: 'failed', reason: 'content' };
    const other = makeDesk({ api, store: new Map(), files, budget: 2 });
    const failed = await other.order(wish);
    expect(await other.collect(failed.key)).toMatchObject({ state: 'failed', reason: 'content' });
    expect(await other.collect('nothing')).toBe(undefined);

    // A price nobody knows must not switch the limit off.
    const sent = orders;
    look = { state: 'running' };
    const fresh = new Map();
    const small = makeDesk({ api, store: fresh, files, budget: 10 });
    for (const price of [undefined, null, NaN, Infinity, -1, '2'])
      await expect(small.order({ model: 'test', text: 'odd price', price })).rejects.toThrow(
        'the price is not an amount',
      );
    await expect(small.order({ model: 'test', text: 'expensive', price: 500 })).rejects.toThrow('budget');
    expect([orders - sent, fresh.size, small.spent()]).toEqual([0, 0, 0]);
    expect((await small.order({ model: 'test', text: 'free', price: 0 })).state).toBe('running');
    expect((await small.order({ model: 'test', text: 'all of it', price: 10 })).state).toBe('running');
    expect([orders - sent, small.spent()]).toEqual([2, 10]);
    for (const budget of [undefined, null, NaN, Infinity, -1, '10'])
      expect(() => makeDesk({ api, store: new Map(), files, budget })).toThrow('the budget is not an amount');
    for (const price of [undefined, NaN, -5, '3'])
      for (const state of ['running', 'refused']) {
        const old = makeDesk({ api, store: new Map([['k', { key: 'k', state, price }]]), files, budget: 10 });
        await expect(old.order({ model: 'test', text: 'next', price: 1 })).rejects.toThrow('the stored price of k');
        expect(() => old.spent()).toThrow('the stored price of k');
      }
    expect(orders - sent).toBe(2);
  });

  it('music: whole bars in samples, no jump at the seam, papers in place', async () => {
    const guide = await code('custom/media-production/music-that-loops-and-has-papers');
    const { samplesPerBar, loopLength, secondRound, seam, crossfade, trackProblems } = guide;
    expect(samplesPerBar({ bpm: 120 })).toBe(96000);
    expect(samplesPerBar({ bpm: 130 })).toBeCloseTo(88615.38, 2);
    expect(loopLength({ bpm: 120, bars: 8 })).toEqual({ samples: 768000, offMs: 0 });
    expect(loopLength({ bpm: 130, bars: 13 }).samples).toBe(1152000);
    expect(loopLength({ bpm: 130, bars: 4 }).offMs).toBeLessThan(0.011);
    expect(secondRound([1, 2, 3, 4, 5], 2)).toEqual([3, 4]);
    expect(() => secondRound([1, 2, 3], 2)).toThrow('two full rounds');
    const whole = tone(100, 0, 0.1); // ten full waves
    expect(seam(whole)).toBeLessThan(1.1);
    expect(seam(whole.slice(0, -120))).toBeGreaterThan(50); // a quarter wave short
    for (const at of [0, 0.3, 0.5, 1]) {
      const [a, b] = crossfade(at);
      expect(a * a + b * b).toBeCloseTo(1, 9);
    }
    expect(crossfade(0)).toEqual([1, 0]);
    const papers = { maker: 'a', licence: 'b', receipt: 'c', allowedUses: 'd', dateOfTerms: 'e' };
    const layers = [
      { samples: 10, rate: 48000 },
      { samples: 10, rate: 48000 },
    ];
    expect(trackProblems({ layers, papers })).toEqual([]);
    expect(
      trackProblems({ layers: [layers[0], { samples: 10, rate: 44100 }], papers: { ...papers, receipt: '' } }),
    ).toEqual(['layers differ in length or rate', 'no receipt']);
    expect(trackProblems({ layers, papers: { ...papers, licence: '  ' } })).toEqual(['no licence']);
    expect(trackProblems({ layers })).toHaveLength(5);
    expect(seam([0, 1, 1.1, 1.2, 1.3, 1.2, 1.1])).toBeCloseTo(1.1, 9); // held against the larger steps
  });

  it('loudness: agrees with the test cases of EBU Tech 3341', async () => {
    const { loudness, gainFor } = await code('custom/media-production/loudness-measured-not-guessed');
    const stereo = (...parts: [number, number][]) => {
      const one = Float64Array.from(parts.flatMap(([db, s]) => [...tone(1000, db, s)]));
      return [one, one];
    };
    const near = (value: number, wanted: number) => expect(Math.abs(value - wanted)).toBeLessThanOrEqual(0.1);
    near(loudness(stereo([-23, 20])), -23); // case 1
    near(loudness(stereo([-33, 20])), -33); // case 2
    near(loudness(stereo([-36, 10], [-23, 60], [-36, 10])), -23); // case 3: the relative gate
    near(loudness(stereo([-72, 10], [-36, 10], [-23, 60], [-36, 10], [-72, 10])), -23); // case 4: both gates
    near(loudness(stereo([-26, 20], [-20, 20.1], [-26, 20])), -23); // case 5
    near(loudness([tone(1000, -23, 5)]), -26); // one channel is 3 lower
    expect(loudness([new Float64Array(48000)])).toBe(-Infinity);
    expect(gainFor({ lufs: -20, peakDb: -4 }, { target: -14, peak: -1 })).toEqual({ gain: 6, over: 3 });
    expect(gainFor({ lufs: -10, peakDb: 0 }, { target: -14, peak: -1 })).toEqual({ gain: -4, over: 0 });
  }, 30_000);

  it('sound effects: attacks lined up, no repeats, on the frame', async () => {
    const guide = await code('custom/media-production/sound-effects-in-layers');
    const { attackAt, stack, makeBag, placeOnFrame } = guide;
    expect(attackAt([0, 0.01, 0.5, -1])).toBe(2);
    expect(attackAt([0, 0])).toBe(-1);
    const both = stack([{ samples: [0, 0, 0.5, 0.2] }, { samples: [0.5, 0.1], gainDb: 0 }]);
    expect([...both.samples]).toEqual([0, 0, 1, expect.closeTo(0.3, 9)]);
    expect([both.peak, both.clips]).toEqual([1, false]);

    expect(stack([{ samples: [0.8] }, { samples: [0.8] }]).clips).toBe(true);
    expect(stack([{ samples: [1], gainDb: -20 }]).peak).toBeCloseTo(0.1, 9);
    expect(() => stack([{ samples: [0] }])).toThrow('silent');
    let s = 5;
    const random = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const next = makeBag(4, random);
    const picks = range(400).map(() => next());
    expect(picks.filter((p, i) => i && p.index === picks[i - 1]!.index)).toEqual([]);
    for (const i of range(100)) expect(new Set(picks.slice(i * 4, i * 4 + 4).map((p) => p.index)).size).toBe(4);
    for (const p of picks) {
      expect(Math.abs(12 * Math.log2(p.speed))).toBeLessThanOrEqual(1.000001);
      expect(Math.abs(20 * Math.log10(p.gain))).toBeLessThanOrEqual(1.500001);
    }
    expect(makeBag(4)({ semitones: 0 }).speed).toBe(1);
    expect(Math.max(...picks.map((p) => p.speed))).toBeGreaterThan(1.05); // it uses the whole range, both ways
    expect(Math.min(...picks.map((p) => p.speed))).toBeLessThan(0.95);
    expect(attackAt([0.09, 0.11, 1])).toBe(1);
    expect([makeBag(1)().index, placeOnFrame(60, 30, 480)]).toEqual([0, 1.99]);
  });

  it('rights: a file without a line, a wrong use or a missing proof stops the build', async () => {
    const guide = await code('custom/media-production/rights-ledger-for-every-asset');
    const { rightsProblems, credits } = guide;
    const by = {
      path: 'b.wav',
      hash: '2',
      licence: 'CC-BY-4.0',
      title: 'Rain',
      maker: 'Ada',
      link: 'https://x.example',
      proof: 'p',
      changed: true,
    };
    const own = { path: 'a.png', hash: '1', licence: 'own' };
    const use = { commercial: true, change: false, closed: true };
    expect(rightsProblems({ 'a.png': '1', 'b.wav': '2' }, [own, by], use)).toEqual([]);
    const say = (row: object, hash = '1') =>
      rightsProblems({ f: hash }, [{ path: 'f', hash: '1', proof: 'p', ...row }], use);
    expect(rightsProblems({ f: '1' }, [], use)).toEqual(['f: not in the list']);
    expect(say({ licence: 'royalty free' })[0]).toMatch(/nobody wrote down/);
    expect(say({ licence: 'royalty free', terms: { commercial: true, change: true, credit: false } })).toEqual([]);
    expect(say({ licence: 'royalty free', terms: { commercial: true, change: true } })[0]).toMatch(/nobody wrote down/);
    expect(say({ licence: 'constructor' })[0]).toMatch(/nobody wrote down/);
    expect(say({ licence: 'own' }, '9')).toEqual(['f: changed since it was listed']);
    expect(say({ ...by, path: 'f', hash: '1', licence: 'CC-BY-NC-4.0' })).toEqual(['f: not for products']);
    expect(say({ ...by, path: 'f', hash: '1', licence: 'CC-BY-ND-4.0' })).toEqual(['f: must not be changed']);
    expect(say({ ...by, path: 'f', hash: '1', licence: 'CC-BY-SA-4.0' })).toEqual(['f: would pass its licence on']);
    expect(say({ licence: 'CC-BY-4.0', proof: '' })).toEqual(['f: credit is incomplete', 'f: no proof saved']);
    expect(say({ licence: 'own', machine: { model: 'm' }, person: true })).toEqual([
      'f: model or plan is missing',
      'f: shows a real person without consent',
    ]);
    // An edit that is planned counts like one that was made.
    const nd = { ...by, licence: 'CC-BY-ND-4.0', changed: false };
    const nds = (row: object, intended: object) => rightsProblems({ 'b.wav': '2' }, [{ ...nd, ...row }], intended);
    expect(nds({}, { commercial: true, change: true })).toEqual(['b.wav: must not be changed']);
    expect(nds({ changed: true }, { commercial: true, change: false })).toEqual(['b.wav: must not be changed']);
    expect(nds({}, { commercial: true, change: false })).toEqual([]);
    expect(nds({}, {})).toEqual(['b.wav: must not be changed']); // not said: the strict reading
    expect(nds({ licence: 'CC-BY-NC-4.0' }, {})).toEqual(['b.wav: not for products']);
    expect(nds({ licence: 'CC-BY-NC-4.0' }, { commercial: false })).toEqual([]);
    expect(nds({ licence: 'CC-BY-SA-4.0' }, { closed: false })).toEqual([]);
    for (const blank of ['', '  ', '\t\n', undefined, null, true, 7]) {
      for (const field of ['title', 'maker', 'link'])
        expect(nds({ [field]: blank }, use)).toEqual(['b.wav: credit is incomplete']);
      expect(nds({ proof: blank }, use)).toEqual(['b.wav: no proof saved']);
      expect(nds({ person: true, consent: blank }, use)).toEqual(['b.wav: shows a real person without consent']);
      expect(nds({ machine: { model: 'm', plan: blank } }, use)).toEqual(['b.wav: model or plan is missing']);
    }
    expect(nds({ person: true, consent: 'form 3', machine: { model: 'm', plan: 'p' } }, use)).toEqual([]);
    expect(rightsProblems({ f: undefined }, [{ path: 'f', licence: 'own' }], use)).toEqual([
      'f: changed since it was listed',
    ]);
    // Two lines for one file: the same twice does no harm, different ones stop it in either order.
    const free = { ...nd, licence: 'CC0-1.0' };
    for (const list of [
      [nd, free],
      [free, nd],
    ])
      expect(rightsProblems({ 'b.wav': '2' }, list, use)).toEqual(['b.wav: two lines that disagree']);
    expect(rightsProblems({ 'b.wav': '2' }, [nd, { ...nd }], use)).toEqual([]);
    expect(credits([by, { ...by }])).toHaveLength(1);
    expect(credits([own, by])).toEqual(['"Rain" by Ada, CC-BY-4.0, https://x.example, changed']);
  });
});

describe('marketing', () => {
  it('positioning: people are counted, and what the rival does too is dropped', async () => {
    const guide = await code('custom/marketing/position-against-what-they-use-now');
    const { whatTheyUse, pitchFrom } = guide;
    const talk = (uses: string, ...pains: string[]) => ({
      uses,
      pains,
      quotes: Object.fromEntries(pains.map((p) => [p, 'q'])),
    });
    const talks = [
      talk('notes', 'slow', 'slow', 'lost'),
      talk('notes', 'slow', 'lost'),
      talk('paper', 'slow', 'lost'),
      talk('notes', 'slow', 'dear'),
    ];
    expect(whatTheyUse(talks)).toEqual({
      alternatives: [
        ['notes', 3],
        ['paper', 1],
      ],
      pains: [
        ['slow', 4],
        ['lost', 3],
        ['dear', 1],
      ],
    });
    expect(whatTheyUse([{ uses: 'x', pains: ['made up'] }]).pains).toEqual([]); // no quote, no pain
    const even = ['b', 'c', 'a'].map((uses) => ({ uses, pains: [] }));
    expect(whatTheyUse(even).alternatives.map((a: [string, number]) => a[0])).toEqual(['a', 'b', 'c']);
    const strength = (what: string, solves: string, more = {}) => ({ what, solves, proof: 'p', alsoIn: [], ...more });
    const pitch = pitchFrom(talks, [
      strength('backup', 'lost'),
      strength('fast', 'slow'),
      strength('cheap', 'dear'),
      strength('search', 'slow', { alsoIn: ['notes'] }),
      strength('sync', 'slow', { proof: '' }),
    ]);
    expect(pitch).toEqual({
      against: 'notes',
      lead: 'fast',
      also: ['backup'],
      dropped: ['cheap: only 1 people said it hurts', 'search: notes does it too', 'sync: no proof'],
    });
    expect(pitchFrom([], [strength('x', 'y')]).lead).toBe(null);
    expect(pitchFrom(talks, [strength('fast', 'slow', { proof: ' ' })]).dropped).toEqual(['fast: no proof']);
  });

  it('price: what reaches you, and back to the price on the shelf', async () => {
    const { keep, priceToKeep, evenAt, salesNeeded } = await code('custom/marketing/price-after-fees-and-tax');
    const [card, paddle, gumroad] = [
      [0.029, 0.3],
      [0.05, 0.5],
      [0.1, 0.5],
    ].map(([share, fixed]) => ({ share, fixed }));
    expect([card, paddle, gumroad].map((w) => keep(5, w))).toEqual([4.555, 4.25, 4].map((v) => expect.closeTo(v, 9)));
    expect([card, paddle, gumroad].map((w) => keep(50, w))).toEqual([48.25, 47, 44.5].map((v) => expect.closeTo(v, 9)));
    expect(keep(12, { share: 0, tax: 0.2 })).toBeCloseTo(10, 9);
    expect(keep(10, { share: 0.1, refunds: 0.1 })).toBeCloseTo(8, 9); // 9 sales of 9, less the lost fee of 1
    expect(keep(10, { share: 0.1, refunds: 0.1, feeBack: true })).toBeCloseTo(8.1, 9);
    const way = { share: 0.05, fixed: 0.5, tax: 0.19, refunds: 0.04 };
    expect(keep(priceToKeep(20, way), way)).toBeCloseTo(20, 9);
    expect(() => priceToKeep(1, { share: 1 })).toThrow('nothing');
    const flat = { share: 0, fixed: 1 };
    expect(evenAt(flat, paddle)).toBeCloseTo(10, 9);
    expect(evenAt(card, gumroad)).toBe(null); // cards alone always leave more
    expect(evenAt(card, card)).toBe(null);
    expect(salesNeeded(10, 5, paddle)).toBeGreaterThan(2);
  });

  it('landing page: a promise without proof or with an old one is found', async () => {
    const guide = await code('custom/marketing/landing-page-where-every-claim-has-proof');
    const { unproven, pageProblems } = guide;
    const register = [{ says: 'Opens a log in 3 seconds.', proof: 'run 12', checkedOn: '2026-12-01' }];
    const page = 'Your servers in one place. Opens a log in 3 seconds! The best client.\nUsed by 500 teams';
    expect(unproven(page, register, '2026-12-30')).toEqual([
      'no proof: The best client.',
      'no proof: Used by 500 teams',
    ]);
    expect(unproven('Opens a log in 3 seconds.', register, '2027-05-30')).toEqual([]);
    expect(unproven('Opens a log in 3 seconds.', register, '2027-05-31')).toEqual([
      'too old: Opens a log in 3 seconds.',
    ]);
    expect(unproven('A quiet program for notes.', [], '2026-12-30')).toEqual([]);
    expect(unproven(page, [{ ...register[0], proof: ' ' }], '2026-12-30')).toHaveLength(3);
    expect(unproven(page, [{ ...register[0], checkedOn: undefined }], '2026-12-30')[0]).toMatch(/^too old/);

    const good = {
      headline: 'All your servers in one quiet window',
      buttons: [
        { text: 'Download for Windows', main: true },
        { text: 'See prices' },
        { text: 'Download for Windows', main: true },
      ],
      blocks: ['what', 'who', 'proof', 'price', 'risk', 'action'],
    };
    expect(pageProblems(good)).toEqual([]);
    expect(
      pageProblems({
        headline: 'word '.repeat(13).trim(),
        buttons: [
          { text: 'Get started', main: true },
          { text: 'Buy', main: true },
        ],
        blocks: ['price', 'what', 'who', 'proof', 'action'],
      }),
    ).toEqual([
      'nothing answers: risk',
      'the answers come in another order than the questions',
      'the headline is too long',
      'needs exactly one main action',
      'empty button: Get started',
    ]);
  });

  it('launch: counted back over weekends and holidays, late steps shown', async () => {
    const { before, countBack, goOrNot } = await code('custom/marketing/launch-counted-back-from-the-day');
    expect(before('2027-03-02', 1)).toBe('2027-03-01');
    expect(before('2027-03-01', 1, { working: true })).toBe('2027-02-26'); // Monday back to Friday
    expect(before('2027-03-01', 1, { working: true, holidays: ['2027-02-26'] })).toBe('2027-02-25');
    expect(() => before('soon', 1)).toThrow('not a date');
    const steps = {
      page: { days: 14 },
      review: { days: 7, working: true, leadsTo: 'page' },
      build: { days: 5 },
    };
    expect(countBack('2027-03-02', steps, { today: '2027-02-10' })).toEqual([
      { name: 'review', latestStart: '2027-02-05', late: true },
      { name: 'page', latestStart: '2027-02-16', late: false },
      { name: 'build', latestStart: '2027-02-25', late: false },
    ]);
    expect(countBack('2027-03-02', { build: { days: 5 } }, { today: '2027-02-25' })[0].late).toBe(false);
    const ring = { a: { days: 1, leadsTo: 'b' }, b: { days: 1, leadsTo: 'a' } };
    expect(() => countBack('2027-03-02', ring, { today: '2027-01-01' })).toThrow('waits for itself');
    expect(() => countBack('2027-03-02', { a: { days: 1, leadsTo: 'x' } }, { today: '2027-01-01' })).toThrow(
      'no step x',
    );
    const gate = [
      { what: 'buy works', must: true, ok: true },
      { what: 'video', ok: false },
    ];
    expect(goOrNot(gate)).toEqual({ go: true, stops: [], accept: ['video'] });
    expect(goOrNot([...gate, { what: 'crash fixed', must: true }])).toMatchObject({
      go: false,
      stops: ['crash fixed'],
    });
  });

  it('store page: sizes, words on the picture, and a difference that may be chance', async () => {
    const guide = await code('custom/marketing/store-page-that-shows-the-product');
    const { STEAM, steamProblems, difference } = guide;
    const art = Object.fromEntries(
      Object.entries(STEAM as Record<string, [number, number]>).map(([k, [width, height]]) => [
        k,
        { width, height, words: ['Fox', 'Run'] },
      ]),
    );
    const screenshots = range(5).map(() => ({ width: 1920, height: 1080 }));
    expect(steamProblems({ ...art, screenshots }, { name: 'Fox Run' })).toEqual([]);
    const bad = {
      ...art,
      main: undefined,
      small: { width: 231, height: 87, words: ['Fox', '9/10'] },
      screenshots: [{ width: 1280, height: 1080 }],
    };
    expect(steamProblems(bad, { name: 'Fox Run' })).toEqual([
      'small is 231 x 87, not 462 x 174',
      'small has more than the name: 9/10',
      'main is missing',
      'fewer than 5 screenshots',
      'screenshot 1 is too small',
    ]);
    const a = { visitors: 1000, installs: 100 };
    expect(difference(a, { visitors: 1000, installs: 120 })).toMatchObject({
      better: expect.closeTo(0.2, 9),
      sure: false,
    });
    expect(difference(a, { visitors: 1000, installs: 140 }).sure).toBe(true);
    expect(difference(a, { visitors: 1000, installs: 140 }).z).toBeCloseTo(2.752, 3);
    expect(difference({ visitors: 1000, installs: 140 }, a).sure).toBe(true); // clearly worse is sure as well
  });

  it('ads: the limit, the luck and the stop', async () => {
    const guide = await code('custom/marketing/ads-with-a-stop-rule');
    const { mostPerCustomer, luck, decide, testCost } = guide;
    const limit = mostPerCustomer({ keeps: 9, stays: 0.8 });
    expect(limit).toBeCloseTo(21.96, 9);
    expect(testCost({ ideas: 3, limit })).toBeCloseTo(197.64, 9);
    expect(luck({ spent: 30, sales: 0, limit: 10 })).toBeCloseTo(Math.exp(-3), 12);
    expect(luck({ spent: 20, sales: 1, limit: 10 })).toBeCloseTo(3 * Math.exp(-2), 12);
    expect(luck({ spent: 10, sales: 60, limit: 10 })).toBe(1);
    const at = (spent: number, sales: number) => decide({ spent, sales, limit: 10, budget: 100 });
    expect([at(29, 0), at(30, 0), at(60, 2), at(50, 2)]).toEqual(['wait', 'stop', 'wait', 'wait']);
    expect([at(100, 10), at(100, 9), at(70, 2)]).toEqual(['more', 'stop', 'stop']);
    const known = { spent: 500, sales: 0, limit: 10, budget: 100 };
    for (const field of ['spent', 'sales', 'limit', 'budget'])
      for (const bad of [undefined, NaN, -1, Infinity]) expect(() => decide({ ...known, [field]: bad })).toThrow();
  });

  it('sources: one spelling, no person in a link, a no is a no', async () => {
    const { tagged, mayKeep, compare } = await code('custom/marketing/where-customers-came-from');
    const link = tagged('https://app.example/?a=1#top', {
      source: 'YouTube ',
      medium: 'video',
      campaign: 'Launch 1.7',
    });
    expect(link).toBe('https://app.example/?a=1&utm_source=youtube&utm_medium=video&utm_campaign=launch-1-7#top');
    const ok = { source: 'a', medium: 'video', campaign: 'b' };
    expect(() => tagged('https://a.example', { ...ok, medium: 'Video' })).toThrow('medium is one of');
    expect(() => tagged('https://a.example', { ...ok, campaign: ' - ' })).toThrow('no campaign');
    expect(() => tagged('https://a.example', { ...ok, source: 'ada@mail.example' })).toThrow('person');
    expect(() => tagged('https://a.example', { ...ok, campaign: 'user 1234567' })).toThrow('person');
    expect(mayKeep(link, { gpc: true, agreed: { analytics: true, ads: true } })).toEqual({
      source: 'youtube',
      analytics: true,
      ads: false,
    });
    expect(mayKeep('https://app.example/', {})).toEqual({ source: 'unknown', analytics: false, ads: false });
    expect(mayKeep(link, { agreed: { ads: true } }).ads).toBe(true);
    const orders = [
      { source: 'youtube', said: 'youtube' },
      { source: 'reddit', said: 'youtube' },
      { said: 'friend' },
      { source: 'reddit' },
    ];
    expect(compare(orders)).toEqual({
      rows: {
        youtube: { link: 1, said: 2 },
        reddit: { link: 2, said: 0 },
        unknown: { link: 1, said: 0 },
        friend: { link: 0, said: 1 },
      },
      agree: 0.5,
    });
    expect(compare([]).agree).toBe(null);
    const three = [...orders, { source: 'reddit', said: 'reddit' }];
    expect(compare(three).agree).toBeCloseTo(2 / 3, 9);
  });

  it('retention: two kinds, no number for young groups, money and customers apart', async () => {
    const { stayed, byWeek, moneyKept } = await code('custom/marketing/retention-by-one-definition');
    const people = [
      { began: '2026-12-01', active: ['2026-12-01', '2026-12-08'] },
      { began: '2026-12-01', active: ['2026-12-20'] },
      { began: '2026-12-02', active: ['2026-12-03'] },
      { began: '2026-12-02', active: [] },
    ];
    expect([stayed(people, 7, '2026-12-30'), stayed(people, 7, '2026-12-30', 'from')]).toEqual([0.25, 0.5]);
    expect([stayed(people, 7, '2026-12-09'), stayed(people, 7, '2026-12-10')]).toEqual([null, 0.25]);
    expect(stayed([], 1, '2026-12-30')).toBe(null);
    const at = (began: string) => ({ began, active: [] });
    expect(Object.keys(byWeek(['2026-12-27', '2026-12-28', '2027-01-03', '2027-01-04'].map(at)))).toEqual([
      '2026-12-21',
      '2026-12-28',
      '2027-01-04',
    ]);
    expect(moneyKept({ a: 10, b: 10, c: 20 }, { a: 30, c: 10, d: 99 })).toEqual({
      gross: 0.5,
      net: 1,
      customersLost: 1 / 3,
    });
    expect(moneyKept({}, { a: 1 })).toBe(null);
    expect(1 - 0.95 ** 12).toBeCloseTo(0.46, 2); // as the text says
  });

  it('brand kit: wrong names, worn words and a logo nobody can see', async () => {
    const { readCopy, logoOn } = await code('custom/marketing/one-voice-and-logo-everywhere');
    const kit = {
      name: 'FoxRun',
      wrongNames: ['Foxrun', 'Fox Run'],
      avoid: { seamless: '', utilize: 'use', 'c++': 'C++ 20' },
      longest: 8,
    };
    expect(readCopy('FoxRun keeps your notes. It works offline! Try it.', kit)).toEqual([]);
    expect(readCopy('Foxrun is seamless. We UTILIZE c++! Wow!', kit)).toEqual([
      'Foxrun: write FoxRun',
      'seamless: leave it out',
      'utilize: say "use"',
      'c++: say "C++ 20"',
      'more than one exclamation mark',
    ]);
    expect(readCopy('Seamlessly and reutilized are other words.', kit)).toEqual([]);
    expect(readCopy('One two three four five six seven eight nine.', kit)[0]).toMatch(/^9 words/);
    expect(readCopy('It runs. It syncs. It sings.', kit)).toEqual(['three sentences begin alike']);
    expect(readCopy('It runs. It syncs. Then it sings.', kit)).toEqual([]);
    const logos = { dark: '#111111', light: '#ffffff' };
    expect(logoOn('#000000', logos)).toEqual({ name: 'light', contrast: expect.closeTo(21, 6), enough: true });
    expect(logoOn('#ffffff', logos).name).toBe('dark');
    expect(logoOn('#0000ff', { red: '#ff0000' }).contrast).toBeCloseTo(0.2626 / 0.1222, 4);
    expect(logoOn('#777777', { grey: '#888888' }).enough).toBe(false);
  });
});

it('every guide had its code run above', () => {
  expect(entries.filter((e) => !used.has(e.id)).map((e) => e.id)).toEqual([]);
});
