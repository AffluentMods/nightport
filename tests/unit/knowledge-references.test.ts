// The VR reference guides (electron/knowledge/packs/vr-references.json), the addresses they and the VR notes of Game
// Studio cite, and the citations of the Roblox cards that were repaired with them. Each JavaScript example is taken out
// of the guide as it is written there and run here. No network: whether a page is alive was looked at by hand on the
// day each source names. What is checked here is that the dead addresses stay out and that every source can be found.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { VR_SOURCES, VR_TOPICS, formatVrReference, VR_PACK_IDS } from '../../electron/games/studio-vr';
import { WORKSPACE_IDS } from '../../electron/shared/workspace';

const ROOT = path.join(import.meta.dirname, '../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const CARDS = path.join(ROOT, 'electron/roblox/vault-template');
const GAMES = path.join(ROOT, 'tests/qa/knowledge-games/entries');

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
const entries = readPack('vr-references.json');
const others = readdirSync(PACKS)
  .filter((f) => f.endsWith('.json') && f !== 'vr-references.json')
  .flatMap(readPack);

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const example = (e: Entry) => [...e.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
const used = new Set<string>();
async function code(id: string): Promise<Record<string, Code>> {
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`no guide ${id}`);
  used.add(id);
  const text = Buffer.from(example(entry)).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${text}`)) as Record<string, Code>;
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** Addresses that were cited here and lead nowhere, or to a page about something else. */
const DEAD = [
  'unreal-engine/developing-for-head-mounted-experiences-with-openxr-in-unreal-engine',
  'unreal-engine/openxr-stereo-layers-overview-in-unreal-engine',
  'unreal-engine/vr-performance-features-in-unreal-engine',
  'documentation/unreal/unreal-performance',
  'native/android/mobile-vulkan-msaa',
  'create.roblox.com/docs/performance-optimization/identify/memory',
  'create.roblox.com/docs/creator-hub',
  'www.indg.vc/blog/',
  'unreal-engine/procedural-content-generation-overview',
];

describe('the pack', () => {
  it('has guides in the agreed format', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const say = (what: string) => bad.push(`${e.id}: ${what}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      if (!/^vr\/[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(e.id)) say('id');
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (!/^20\d\d-[01]\d-[0-3]\d$/.test(e.reviewed)) say('review day');
      if (!e.sources.length || new Set(e.sources).size !== e.sources.length) say('sources');
      const heads = [...e.body.matchAll(/^## (.+)$/gm)].map((h) => h[1]);
      if (heads.join() !== 'Decision,Alternatives,Worked example,Failure modes,Checks') say(`parts ${heads.join()}`);
      const part = (name: string) => e.body.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      if ((part('Failure modes').match(/^- /gm) ?? []).length < 4) say('too few failure modes');
      if ((part('Alternatives').match(/^- /gm) ?? []).length < 2) say('too few alternatives');
      const checks = (part('Checks').match(/^- (?!Proof).*$/gm) ?? []) as string[];
      if (checks.length < 3 || checks.some((c) => !/\d/.test(c))) say('a check without a number');
      if (e.body.length > 7000) say(`${e.body.length} characters`);
      // "Tested" is about the example, and the guide names this file as the proof.
      if (e.evidence !== 'tested' || !example(e)) say('nothing to run');
      if (!e.body.includes('- Proof: tests/unit/knowledge-references.test.ts runs the JavaScript above'))
        say('no proof');
      const all = JSON.stringify(e);
      if (/[\u2013\u2014]/.test(all)) say('a long dash');
      if (/[A-Z]:[\\/]{2}|\/home\/|\/Users\/|@[a-z]+\.(com|dev)|localhost/.test(all)) say('a path or address');
    }
    expect(bad).toEqual([]);
    expect(WORKSPACE_IDS as readonly string[]).toContain('vr');
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
  });

  it('cites official pages only', () => {
    for (const e of entries)
      for (const s of e.sources)
        expect(s, e.id).toMatch(/^https:\/\/(registry\.khronos\.org|dev\.epicgames\.com|developers\.meta\.com)\/\S+$/);
  });

  it('says nothing that another pack of this copy says already', () => {
    expect(others.length).toBeGreaterThan(0);
    const runs = (e: Entry) => {
      const words = e.body
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^- Proof.*$/gm, ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return new Set(range(Math.max(0, words.length - 8)).map((i) => words.slice(i, i + 9).join(' ')));
    };
    const seen = new Map<string, string>();
    for (const e of others) for (const r of runs(e)) seen.set(r, e.id);
    const twice: string[] = [];
    for (const e of entries)
      for (const r of runs(e)) {
        if (seen.has(r)) twice.push(`${e.id} and ${seen.get(r)}: ${r}`);
        seen.set(r, e.id);
      }
    expect(twice).toEqual([]);
    const taken = new Set(others.flatMap((e) => [e.id, e.title.toLowerCase()]));
    expect(entries.filter((e) => taken.has(e.id) || taken.has(e.title.toLowerCase()))).toEqual([]);
  });
});

describe('what the VR notes cite', () => {
  it('leads from every VR topic to a guide a chat can read', () => {
    const ids = new Set([...entries, ...others].map((e) => e.id));
    expect(VR_TOPICS.filter((t) => !ids.has(t.knowledge)).map((t) => t.id)).toEqual([]);
    // A topic has a guide of its own, and each new guide but the list of sources belongs to one.
    expect(new Set(VR_TOPICS.map((t) => t.knowledge)).size).toBe(VR_TOPICS.length);
    const led = new Set(VR_TOPICS.map((t) => t.knowledge));
    expect(entries.map((e) => e.id).filter((id) => !led.has(id))).toEqual([
      'vr/official-sources/which-page-settles-it',
    ]);
    const text = formatVrReference(VR_PACK_IDS);
    for (const t of VR_TOPICS) expect(text).toContain(`Guide: ${t.knowledge}`);
  });

  it('has each official source in the list of sources, with its edition and the day it was read', () => {
    const list = entries.find((e) => e.id === 'vr/official-sources/which-page-settles-it')!;
    expect(VR_SOURCES.map((s) => s.url).filter((u) => !list.sources.includes(u))).toEqual([]);
    for (const s of VR_SOURCES) {
      expect(s.checked, s.id).toMatch(/^20\d\d-[01]\d-[0-3]\d$/);
      expect(s.edition, s.id).toMatch(
        /^(OpenXR 1\.1\.\d+|Unreal Engine 5\.\d+ documentation, undated|Updated 20\d\d-\d\d-\d\d)$/,
      );
      // A page can't have been read before it was changed.
      const changed = /^Updated (.+)$/.exec(s.edition)?.[1];
      if (changed) expect(changed <= s.checked, s.id).toBe(true);
    }
  });

  it('cites none of the dead addresses, in the notes, the guides or the Roblox cards', () => {
    const texts: [string, string][] = [
      ['studio-vr.ts', readFileSync(path.join(ROOT, 'electron/games/studio-vr.ts'), 'utf8')],
      ...readdirSync(PACKS).map((f): [string, string] => [f, readFileSync(path.join(PACKS, f), 'utf8')]),
      // What games.json is made from. It isn't in every copy of the source.
      ...(existsSync(GAMES)
        ? readdirSync(GAMES).map((f): [string, string] => [
            f,
            // Written short there: ue: stands for Epic's documentation.
            readFileSync(path.join(GAMES, f), 'utf8').replaceAll('ue:', 'unreal-engine/'),
          ])
        : []),
      ...readdirSync(CARDS, { recursive: true, encoding: 'utf8' })
        .filter((f) => f.endsWith('.md'))
        .map((f): [string, string] => [f, readFileSync(path.join(CARDS, f), 'utf8')]),
    ];
    expect(texts.length).toBeGreaterThan(100);
    const found = texts.flatMap(([file, text]) =>
      DEAD.filter(
        (d) =>
          new RegExp(`${d.replaceAll('.', '\\.')}(?![a-z0-9-])`).test(text) || (d.endsWith('/') && text.includes(d)),
      ).map((d) => `${file}: ${d}`),
    );
    expect(found).toEqual([]);
  });

  it('cites Epic on generated levels by the article itself, and says what it is good for', () => {
    const guide = others.find((e) => e.id === 'game/procedural-generation/dungeons-that-can-be-finished')!;
    expect(guide.sources).toContain(
      'https://dev.epicgames.com/documentation/en-us/unreal-engine/procedural-content-generation-overview-for-unreal-engine',
    );
    expect(guide.body).toContain("Unreal's PCG graph");
  });

  it('keeps QPTR as a measure of thumbnails, never of the ranking', () => {
    const cards = readdirSync(CARDS, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.md'));
    const lines = cards.flatMap((f) =>
      readFileSync(path.join(CARDS, f), 'utf8')
        .split('\n')
        .filter((l) => l.includes('QPTR'))
        .map((l) => `${path.basename(f)}: ${l}`),
    );
    expect(lines.length).toBeGreaterThan(5);
    // Every line that speaks of it is about thumbnails, or says that it left the ranking.
    const about = /thumbnail|June 2026|PTR and QPTR|Discovery signals and QPTR|gave QPTR gains/i;
    expect(lines.filter((l) => !about.test(l))).toEqual([]);
    const ranks = /rank/i;
    expect(lines.filter((l) => ranks.test(l) && !l.includes('June 2026'))).toEqual([]);
  });

  it('says on the repaired Roblox cards what the current pages say', () => {
    const card = (rel: string) => readFileSync(path.join(CARDS, '10-playbook', rel), 'utf8');
    const memory = card('08-mobile/R-08.01-two-gb-phone-memory.md');
    expect(memory).toContain('https://create.roblox.com/docs/studio/optimization/memory-usage');
    expect(memory).toContain('is not in that post or in the Creator Docs');
    const publish = card('12-live-ops-and-launch/R-12.01-publishing-prerequisites.md');
    expect(publish).toContain('https://create.roblox.com/docs/production/publishing/account-verification');
    expect(publish).toContain('at least 2 days old');
    // Roblox took QPTR out of the ranking in June 2026: the card may not tell anyone to raise it for that.
    const discovery = card('11-thumbnails-and-storefront/R-11.01-discovery-signals-qptr.md');
    expect(discovery).toContain('out of this ranking in June 2026');
    expect(discovery).not.toContain('Optimize QPTR');
    for (const c of [memory, publish, discovery]) expect(c).toContain('last_verified: 2026-12-29');
  });
});

describe('in the knowledge library, where that is in this copy', () => {
  it("passes the library's own check", async () => {
    for (const load of Object.values(import.meta.glob('../../electron/knowledge/schema.ts'))) {
      const { checkEntry } = (await load()) as {
        checkEntry: (raw: unknown, where: string) => { entry: unknown; problems: unknown[] };
      };
      for (const e of entries) expect(checkEntry(e, e.id), e.id).toEqual({ entry: e, problems: [] });
    }
  });

  it('is found by the words people use, and leaves the other VR questions to their guides', async () => {
    for (const load of Object.values(import.meta.glob('../../electron/knowledge/retrieve.ts'))) {
      const { knowledgeFor } = (await load()) as {
        knowledgeFor: (access: { allowRoblox: boolean; workspaces: string[] }) => {
          search: (args: { query: string }) => { hits: { id: string }[]; gap: unknown };
        };
      };
      const vr = knowledgeFor({ allowRoblox: false, workspaces: ['vr'] });
      for (const [query, want] of [
        ['player floats above the floor in the headset', 'vr/comfort-locomotion/where-the-floor-is'],
        ['stage or local floor reference space', 'vr/comfort-locomotion/where-the-floor-is'],
        ['overlay text is blurry, use a compositor layer', 'vr/spatial-ui/sharp-panels-as-layers'],
        ['smoke particles overdraw on the headset', 'vr/standalone-performance/see-through-surfaces-and-tiles'],
        ['gun points too high on one controller', 'vr/input-mapping/hold-with-grip-point-with-aim'],
        ['haptics feel like constant buzzing', 'vr/hands-interactions/short-pulses-that-mean-something'],
        ['holster moves when I look down', 'vr/hands-interactions/holsters-that-follow-the-body'],
        ['official VR documentation sources', 'vr/official-sources/which-page-settles-it'],
        ['objects slip out of the hand when grabbing', 'vr/hands-interactions/grabs-that-hold'],
        ['smooth turning makes players sick', 'vr/comfort-locomotion/turning-teleport-and-vignette'],
        ['headset drops frames on quest', 'vr/standalone-performance/a-budget-for-every-frame'],
      ] as const) {
        const answer = vr.search({ query });
        expect(answer.hits[0]?.id, query).toBe(want);
        expect(answer.gap, query).toBeNull();
      }
    }
  });
});

describe('the examples, run as they stand in the guides', () => {
  it('chooses a space that is there, and keeps a real place where it was after recentring', async () => {
    const { chooseSpace, floorAt, seenFromNew, placeAt } = await code('vr/comfort-locomotion/where-the-floor-is');
    const all = ['LOCAL', 'LOCAL_FLOOR', 'STAGE', 'VIEW'];
    expect(chooseSpace(all, { located: true, walks: true }).space).toBe('STAGE');
    // Offered and not located: the case that is missed when the room was set up long ago.
    expect(chooseSpace(all, { located: false, walks: true })).toEqual({
      space: 'LOCAL_FLOOR',
      hasFloor: true,
      canWalk: false,
    });
    expect(chooseSpace(all, { located: true }).space).toBe('LOCAL_FLOOR');
    const old = chooseSpace(['LOCAL', 'STAGE'], { located: false, walks: true });
    expect(old.space).toBe('LOCAL');
    expect([floorAt(old, 1.62), floorAt(chooseSpace(all), 1.62)]).toEqual([-1.62, 0]);

    const near = (a: Code, b: Code) => {
      for (const k of ['x', 'y', 'z']) expect(a[k], k).toBeCloseTo(b[k], 9);
    };
    // Turned a quarter to the left: what was on the left is now in front (-z).
    const left = { x: 0, y: 0, z: 0, yaw: Math.PI / 2 };
    near(seenFromNew({ x: -1, y: 1, z: 0 }, left), { x: 0, y: 1, z: -1 });
    near(seenFromNew({ x: 0, y: 0, z: -1 }, left), { x: 1, y: 0, z: 0 });
    near(seenFromNew({ x: 2, y: 0, z: 3 }, { x: 2, y: 0, z: 3, yaw: 1 }), { x: 0, y: 0, z: 0 });
    const table = { x: 1, y: 0.8, z: -2 };
    const changes = [
      { time: 10, valid: true, pose: { x: 1, y: 0, z: 0, yaw: 0 } },
      { time: 20, valid: false, pose: null },
    ];
    near(placeAt(table, changes, 9.99), table);
    near(placeAt(table, changes, 10), { x: 0, y: 0.8, z: -2 });
    expect(placeAt(table, changes, 20)).toBeNull();
  });

  it('gives panels to the compositor by priority, inside both limits', async () => {
    const { panelPixels, layerCost, planLayers } = await code('vr/spatial-ui/sharp-panels-as-layers');
    // The figure in the guide's own text.
    expect(panelPixels(1, 1.5, 20.67)).toBe(763);
    expect(panelPixels(1, 3, 20.67)).toBeLessThan(panelPixels(1, 1.5, 20.67));
    expect([layerCost(0), layerCost(1), layerCost(4)].map((n: number) => n.toFixed(2))).toEqual([
      '0.10',
      '0.60',
      '0.60',
    ]);
    const plan = planLayers([
      { id: 'video', share: 1, priority: 1, alpha: 1 },
      { id: 'reticle', share: 0, priority: 9, alpha: 1 },
      { id: 'hidden', share: 1, priority: 10, alpha: 0 },
      { id: 'text', share: 0.4, priority: 5, alpha: 1 },
      { id: 'map', share: 0.4, priority: 5, alpha: 0.5 },
    ]);
    expect(plan.layers).toEqual(['reticle', 'text', 'map']);
    expect(plan.inScene).toEqual(['video']);
    expect(plan.noOrder).toEqual(['text', 'map']);
    expect(plan.ms).toBeCloseTo(0.7, 9);
    const many = planLayers(
      range(20).map((i) => ({ id: i, share: 0, priority: i, alpha: 1 })),
      { ms: 100 },
    );
    // 16 with the scene itself.
    expect([many.layers.length, many.inScene.length, many.layers[0]]).toEqual([15, 5, 19]);
  });

  it('tells what the frame waits for, and counts tiles as Meta does', async () => {
    const m = await code('vr/standalone-performance/see-through-surfaces-and-tiles');
    expect(m.whatLimits({ full: 15, nothing: 14.5, tiny: 14 })).toBe('processor');
    expect(m.whatLimits({ full: 15, nothing: 6, tiny: 14.5 })).toBe('vertices');
    expect(m.whatLimits({ full: 15, nothing: 6, tiny: 8 })).toBe('pixels');
    // Meta's example: a tile of 96 by 176 with 4 samples for both eyes just about fills 1 MB.
    expect((96 * 176 * 2 * 4 * 8) / (1024 * 1024)).toBeCloseTo(1.03, 2);
    expect(m.tileCount({ width: 1680, height: 1760 })).toBe(181);
    expect(m.tileCount({ width: 1680, height: 1760, memory: 2 * 1024 * 1024 })).toBe(91);
    expect(m.tileCount({ width: 1680, height: 1760, samples: 8 })).toBe(361);
    const heavy = m.overdraw([
      { name: 'smoke', share: 0.5, layers: 10 },
      { name: 'glass', share: 0.3, layers: 1 },
    ]);
    expect([heavy.paints, heavy.good, heavy.worst]).toEqual([5.3, false, 'smoke']);
    expect(m.overdraw([])).toEqual({ paints: 0, good: true, worst: null });
    expect(m.costlyPasses([{ name: 'main' }])).toEqual([]);
    expect(m.costlyPasses([{ name: 'bloom', loads: true, keepsSamples: true, fullView: true }])).toHaveLength(3);
  });

  it('mirrors the tilt for the left hand, and shoots along the barrel', async () => {
    const { holdOffset, rayFor, between } = await code('vr/input-mapping/hold-with-grip-point-with-aim');
    const table = { touch: { x: 0.01, y: 0.02, pitch: -35, yaw: 3, roll: 2 } };
    expect(holdOffset(table, 'touch', 'right')).toMatchObject({
      x: 0.01,
      y: 0.02,
      pitch: -35,
      yaw: 3,
      roll: 2,
      known: true,
    });
    expect(holdOffset(table, 'touch', 'left', 4)).toMatchObject({ x: -0.01, y: 0.02, pitch: -31, yaw: -3, roll: -2 });
    expect(holdOffset(table, 'touch', 'right', 90).pitch).toBe(-20);
    expect(holdOffset(table, 'never-seen', 'right')).toMatchObject({ pitch: 0, z: 0, known: false });
    expect(holdOffset(table, 'toString', 'right').known).toBe(false);
    const aim = { at: { x: 0, y: 1, z: 0 }, along: { x: 0, y: 0, z: -1 } };
    const muzzle = { at: { x: 0, y: 1.1, z: -0.2 }, along: { x: 0, y: 0.1, z: -1 } };
    expect(rayFor({ held: { muzzle }, aim })).toEqual({ from: 'muzzle', ...muzzle });
    expect(rayFor({ held: { cup: true }, aim }).from).toBe('aim');
    expect(rayFor({ held: null, aim: null })).toBeNull();
    expect(between(aim.along, aim.along)).toBe(0);
    expect(between(aim.along, muzzle.along)).toBeCloseTo(5.71, 2);
    expect(between({ x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: -3 })).toBeCloseTo(90, 9);
  });

  it('sends one pulse for one event, and lets the strong one win', async () => {
    const { makeHaptics } = await code('vr/hands-interactions/short-pulses-that-mean-something');
    const h = makeHaptics(0.5);
    expect(h.ask('left', 'hit', 1)).toEqual({ hand: 'left', nanoseconds: 80_000_000, amplitude: 0.5, frequency: 0 });
    expect(h.ask('left', 'touch', 1.01)).toBeNull(); // the hit is still running
    expect(h.ask('right', 'touch', 1.01)).not.toBeNull(); // the other hand is free
    expect(h.ask('left', 'touch', 1.09)).not.toBeNull();
    expect(h.ask('left', 'hit', 1.095)).toBeNull(); // the same kind again, too soon
    expect(h.ask('left', 'hit', 1.11)).not.toBeNull(); // the strong one cuts in
    expect(h.ask('left', 'click', 5, false)).toBeNull();
    expect(h.ask('left', 'sneeze', 5)).toBeNull();
    expect(h.ask('left', 'hit', 6)).not.toBeNull();
    h.stop();
    expect(h.ask('left', 'touch', 6.01)).not.toBeNull();
    const off = makeHaptics(0);
    expect(['touch', 'take', 'click', 'hit'].map((k) => off.ask('left', k, 1))).toEqual([null, null, null, null]);
  });

  it('keeps the belt still while people look about, and each item once', async () => {
    const m = await code('vr/hands-interactions/holsters-that-follow-the-body');
    // The head turned by yaw (left is positive) and then tipped by pitch (down is positive).
    const look = (yaw: number, pitch = 0) => {
      const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
      return [
        { x: -sy * cp, y: -sp, z: -cy * cp },
        { x: -sy * sp, y: cp, z: -cy * sp },
      ] as const;
    };
    for (const yaw of [0, 1, -2.5])
      for (const pitch of [-90, -60, 0, 45, 89, 90, 100])
        expect(m.heading(...look(yaw, rad(pitch))), `${yaw} ${pitch}`).toBeCloseTo(yaw, 9);

    const body = m.makeBody();
    expect(body(...look(0), 0.01)).toBeCloseTo(0, 9);
    for (const turn of [35, -35, 20, -39]) expect(body(...look(rad(turn)), 0.01)).toBeCloseTo(0, 9);
    expect(body(...look(1.2), 0.01)).toBeCloseTo(0.5, 9); // far: the belt comes along and keeps its distance
    let yaw = 0;
    for (let i = 0; i < 300; i++) yaw = body(...look(1.2), 0.01, true);
    expect(yaw).toBeCloseTo(1.2, 3);
    // Over the seam at half a turn it takes the short way.
    const back = m.makeBody();
    back(...look(3), 0.01);
    expect(back(...look(-3), 0.01)).toBeCloseTo(3, 9);

    const head = { x: 1, y: 1.6, z: 2 };
    const hip = { right: 0.2, ahead: -0.05, height: 0.55 };
    const at = m.slotAt(head, 0, hip);
    expect([at.x, at.y, at.z].map((n) => n.toFixed(2))).toEqual(['1.20', '0.88', '2.05']);
    const turned = m.slotAt(head, Math.PI / 2, hip); // facing -x, the right hand is at -z
    expect([turned.x, turned.y, turned.z].map((n) => n.toFixed(2))).toEqual(['1.05', '0.88', '1.80']);

    const slots = m.makeSlots(['hip', 'chest']);
    expect([slots.put('sword', 'hip'), slots.put('torch', 'hip'), slots.put('sword', 'chest')]).toEqual([
      true,
      false,
      false,
    ]);
    expect(slots.put('sword', 'nowhere')).toBe(false);
    expect([slots.take('hip'), slots.take('hip')]).toEqual(['sword', null]); // two hands, one sword
    expect([slots.letGo('sword'), slots.letGo('sword'), slots.take('hip')]).toEqual(['hip', 'hip', 'sword']);
    expect([slots.put('torch', 'hip'), slots.letGo('sword'), slots.letGo('map')]).toEqual([true, 'chest', null]);

    // A thousand random moves: what is in a hand, in a slot and on the floor is always every item, once.
    const names = ['hip', 'chest', 'back'];
    const items = ['a', 'b', 'c', 'd'];
    const game = m.makeSlots(names);
    let seed = 7;
    const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const loose = new Set(items);
    for (let i = 0; i < 1000; i++) {
      const item = [...loose][pick(Math.max(1, loose.size))];
      const move = pick(3);
      if (move === 0) {
        const got = game.take(names[pick(3)]);
        if (got !== null) {
          expect(loose.has(got)).toBe(false);
          loose.add(got);
        }
      } else if (item && (move === 1 ? game.put(item, names[pick(3)]) : game.letGo(item))) loose.delete(item);
    }
    const kept = names.map((n) => game.take(n)).filter((x) => x !== null);
    expect([...loose, ...kept].toSorted()).toEqual(items);
  });

  it('judges a page by what it says, not by its status alone', async () => {
    const { judgePage } = await code('vr/official-sources/which-page-settles-it');
    const want = { url: 'https://docs.example.com/layers/', title: 'Stereo Layers' };
    const got = (patch: object) => ({
      status: 200,
      url: 'https://docs.example.com/layers',
      title: 'Stereo Layers | Docs',
      ...patch,
    });
    expect(judgePage(want, got({}))).toBe('good');
    expect(judgePage(want, got({ title: null }))).toBe('gone'); // "200 OK" with nothing on it
    expect(judgePage(want, got({ status: 404 }))).toBe('gone');
    expect(judgePage(want, got({ url: 'https://docs.example.com/xr/layers' }))).toBe('moved');
    expect(judgePage(want, got({ title: 'Welcome' }))).toBe('another page');
    for (const status of [0, 403, 429, 503]) expect(judgePage(want, got({ status }))).toBe('try again');
  });

  it('left no example out', () => {
    expect([...used].toSorted()).toEqual(entries.map((e) => e.id).toSorted());
  });
});
