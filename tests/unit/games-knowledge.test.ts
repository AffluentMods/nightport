// The guides on games, mobile games and headsets (electron/knowledge/packs/games.json). Each JavaScript example is taken
// out of the guide as it is written there and run here, so "tested" is about the very text a chat reads. Made-up data
// only: no engine, no network, no clock. The C# is checked against Unity's own libraries where Unity is installed and
// NIGHTPORT_REAL_UNITY=1 is set. The GDScript and C++ are not run anywhere, and their guides say so.
import { spawnSync } from 'node:child_process';
import * as disk from 'node:fs';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { WORKSPACE_IDS } from '../../electron/shared/workspace';

const ROOT = path.join(import.meta.dirname, '../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const LAB = path.join(ROOT, 'tests/qa/knowledge-games');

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
const entries = readPack('games.json');
const blocks = (e: Entry, lang: string) =>
  [...e.body.matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)].filter((m) => m[1] === lang).map((m) => m[2]!);

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const used = new Set<string>();
async function code(id: string): Promise<Record<string, Code>> {
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`no guide ${id}`);
  used.add(id);
  const text = Buffer.from(blocks(entry, 'js').join('\n')).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${text}`)) as Record<string, Code>;
}
/** A seeded random source of the test's own, so that no example is judged with its own. */
function chance(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (((s >>> 8) ^ (s << 5)) >>> 0) / 4294967296;
  };
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const temp = mkdtempSync(path.join(os.tmpdir(), 'games-knowledge-'));
afterAll(() => rmSync(temp, { recursive: true, force: true, maxRetries: 5 }));

describe('the pack', () => {
  it('has guides in the agreed format, for the three kinds of game work', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const say = (what: string) => bad.push(`${e.id}: ${what}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      const m = /^([a-z-]+)\/[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/.exec(e.id);
      if (!m || !['game', 'mobile-game', 'vr'].includes(m[1]!) || !(WORKSPACE_IDS as readonly string[]).includes(m[1]!))
        say('id');
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (!/^20\d\d-[01]\d-[0-3]\d$/.test(e.reviewed)) say('review day');
      if (!e.sources.length || e.sources.some((s) => !/^https:\/\/[a-z0-9.-]+\.[a-z]+\/\S*$/.test(s))) say('sources');
      const heads = [...e.body.matchAll(/^## (.+)$/gm)].map((h) => h[1]).filter((h) => h !== 'In the engines');
      if (heads.join() !== 'Decision,Alternatives,Worked example,Failure modes,Checks') say(`parts ${heads}`);
      const part = (name: string) => e.body.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      if ((part('Failure modes').match(/^- /gm) ?? []).length < 4) say('too few failure modes');
      if ((part('Alternatives').match(/^- /gm) ?? []).length < 2) say('too few alternatives');
      const checks = (part('Checks').match(/^- .*$/gm) ?? []).filter(
        (c) => !/^- (Proof|The (C#|GDScript|C\+\+))/.test(c),
      );
      if (checks.length < 3 || checks.some((c) => !/\d/.test(c))) say('a check without a number');
      // One read gives 12,000 characters at most.
      // The one on turning took a second guide in.
      if (e.body.length > (e.id === 'vr/comfort-locomotion/turning-teleport-and-vignette' ? 9000 : 7000))
        say(`${e.body.length} characters`);
      if (/[\u2013\u2014]/.test(JSON.stringify(e))) say('a long dash');
      const all = [e.title, e.summary, e.when, e.body, ...e.keywords, ...e.sources].join('\n');
      if (/[A-Z]:[\\/]|\/home\/|\/Users\/|@[a-z]+\.(com|dev)|localhost/.test(all)) say('a path or address');
    }
    expect(bad).toEqual([]);
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
    const count = (w: string) => entries.filter((e) => e.id.startsWith(`${w}/`)).length;
    expect([count('game') >= 25, count('mobile-game') >= 9, count('vr') >= 12]).toEqual([true, true, true]);
  });

  it('claims no more than was done', () => {
    for (const e of entries) {
      expect(['source', 'tested'], e.id).toContain(e.evidence);
      const ran = blocks(e, 'js').length > 0;
      expect(e.evidence === 'tested', e.id).toBe(ran);
      expect(e.body.includes('tests/unit/games-knowledge.test.ts'), e.id).toBe(ran);
      expect(e.body.includes('It was not run in a game.'), e.id).toBe(blocks(e, 'csharp').length > 0);
      expect(e.body.includes('written from the manual and not run'), e.id).toBe(blocks(e, 'gdscript').length > 0);
      expect(e.body.includes('written from the manual and not compiled'), e.id).toBe(blocks(e, 'cpp').length > 0);
    }
  });

  it('says nothing twice, neither here nor in another pack of this copy', () => {
    const runs = (e: Entry) => {
      const words = e.body
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^- (Proof|The (C#|GDScript|C\+\+)).*$/gm, ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return new Set(range(Math.max(0, words.length - 8)).map((i) => words.slice(i, i + 9).join(' ')));
    };
    const others = readdirSync(PACKS)
      .filter((f) => f.endsWith('.json') && f !== 'games.json')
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

  it("passes the library's own check, and is found by it, where that is in this copy", async () => {
    for (const load of Object.values(import.meta.glob('../../electron/knowledge/schema.ts'))) {
      const { checkEntry } = (await load()) as {
        checkEntry: (raw: unknown, where: string) => { entry: unknown; problems: unknown[] };
      };
      for (const e of entries) expect(checkEntry(e, e.id), e.id).toEqual({ entry: e, problems: [] });
    }
    for (const load of Object.values(import.meta.glob('../../electron/knowledge/retrieve.ts'))) {
      const { knowledgeFor } = (await load()) as {
        knowledgeFor: (access: { allowRoblox: boolean; workspaces: string[] }) => {
          search: (args: { query: string }) => { hits: { id: string }[]; gap: unknown };
        };
      };
      for (const [workspace, query, want] of [
        ['game', 'enemies get stuck on corners', 'game/enemy-ai-navigation/'],
        ['game', 'generate dungeons that can always be finished', 'game/procedural-generation/'],
        ['game', 'players hit each other late with high ping', 'game/multiplayer-netcode/'],
        ['game', 'save file is corrupt after a crash', 'game/save-systems/'],
        ['mobile-game', 'a call comes in while a match is running', 'mobile-game/interruptions/'],
        ['mobile-game', 'buttons are too far away for my thumbs', 'mobile-game/touch-controls/'],
        ['vr', 'objects slip out of the hand when grabbing', 'vr/hands-interactions/'],
        ['vr', 'virtual table drifts away from the real one', 'vr/augmented-reality/'],
      ] as const) {
        const answer = knowledgeFor({ allowRoblox: false, workspaces: [workspace] }).search({ query });
        expect(answer.hits[0]?.id, query).toContain(want);
        expect(answer.gap, query).toBeNull();
      }
    }
  });

  const unity = process.env.NIGHTPORT_REAL_UNITY === '1' && existsSync(path.join(LAB, 'check-unity.mjs'));
  it.skipIf(!unity)('has C# that compiles against the libraries of Unity', { timeout: 120_000 }, () => {
    const out = spawnSync(process.execPath, [path.join(LAB, 'check-unity.mjs')], { encoding: 'utf8' });
    expect(`${out.stdout}${out.stderr}`).toContain('3 of 3 guides compile');
  });
});

describe('the examples on game systems', () => {
  it('core loop: tells who finished a loop and who went on by themselves', async () => {
    const { loopReport } = await code('game/core-loop/goals-at-three-lengths');
    const log = [
      { player: 'a', t: 10, type: 'start' },
      { player: 'b', t: 12, type: 'start' },
      { player: 'a', t: 70, type: 'loop' },
      { player: 'a', t: 75, type: 'fail' },
      { player: 'b', t: 212, type: 'loop' },
      { player: 'b', t: 213, type: 'quit' },
      { player: 'c', t: 220, type: 'start' },
      { player: 'c', t: 230, type: 'quit' },
      { player: 'd', t: 231, type: 'loop' }, // never started: not counted
      { player: 'e', t: 240, type: 'start' },
      { player: 'e', t: 400, type: 'loop' },
      { player: 'e', t: 401, type: 'start' },
    ];
    expect(loopReport(log)).toEqual({ players: 4, finished: 3, wentAgain: 2, middleFirstLoop: 160 });
    expect(loopReport([])).toEqual({ players: 0, finished: 0, wentAgain: 0, middleFirstLoop: null });
  });

  it('jump: the same height at 30, 60 and 144 frames, one jump per press, forgiving at edges', async () => {
    const { jumpArc, fixedClock, makeJumper } = await code('game/movement-feel/same-jump-at-every-frame-rate');
    expect(jumpArc(2, 0.4).gravity).toBeCloseTo(-25, 9);
    expect(jumpArc(2, 0.4).speed).toBeCloseTo(10, 9);
    expect(makeJumper().drawnY(0)).toBe(0);
    const tops = [30, 60, 144].map((fps) => {
      const j = makeJumper();
      const clock = fixedClock(1 / 60, (dt: number) => j.step(dt));
      let top = 0;
      j.press();
      for (let n = 0; n < fps * 2; n++) top = Math.max(top, j.drawnY(clock(1 / fps).alpha));
      expect(j.state.jumps).toBe(1);
      expect(j.state).toMatchObject({ y: 0, grounded: true });
      return top;
    });
    for (const top of tops) expect(Math.abs(top / 2 - 1)).toBeLessThan(0.02);
    // The usual mistake differs by more than that.
    const wrong = (fps: number) => {
      let [y, v, top] = [0, 10, 0];
      while (y >= 0) {
        v -= 25 / fps;
        y += v / fps;
        top = Math.max(top, y);
      }
      return top;
    };
    expect(Math.abs(wrong(30) / wrong(144) - 1)).toBeGreaterThan(0.02);

    // Off a ledge: a press after 80 ms still jumps, one after 200 ms does not.
    for (const [late, jumps] of [
      [0.08, 1],
      [0.2, 0],
    ] as const) {
      const j = makeJumper();
      const steps = Math.round(late * 100);
      for (let i = 0; i < steps; i++) j.step(0.01, -Infinity);
      j.press();
      for (let i = 0; i < 30; i++) j.step(0.01, -Infinity);
      expect(j.state.jumps, `${late} late`).toBe(jumps);
    }
    // Before landing: the same with the buffer.
    for (const [early, jumps] of [
      [0.08, 2],
      [0.2, 1],
    ] as const) {
      const j = makeJumper();
      j.press();
      for (let i = 0; i < Math.round((0.8 - early) * 100); i++) j.step(0.01);
      j.press();
      for (let i = 0; i < 60; i++) j.step(0.01);
      expect(j.state.jumps, `${early} early`).toBe(jumps);
    }
    // A stall is caught up in part, the rest is counted, and nothing falls through the floor.
    let steps = 0;
    const clock = fixedClock(1 / 60, () => steps++, 8);
    expect(clock(0.2).dropped).toBeCloseTo(4 / 60, 6);
    expect(steps).toBe(8);
    expect(clock(1 / 120).alpha).toBeCloseTo(0.5, 6);
  });

  it('platforms, slopes and camera: riders stay put, speed is kept, walls are respected', async () => {
    const { easeTo, carry, alongSlope, cameraDistance } = await code('game/movement-feel/platforms-slopes-and-camera');
    // A quarter turn of a platform at (5, 0): +x goes to -z, as with a turn about an upward y axis.
    const quarter = carry({ x: 7, y: 1, z: 0 }, { x: 5, y: 1, z: 0, yaw: 0 }, { x: 6, y: 3, z: 0, yaw: Math.PI / 2 });
    expect(quarter.x).toBeCloseTo(6, 9);
    expect(quarter.y).toBe(3);
    expect(quarter.z).toBeCloseTo(-2, 9);
    let rider = { x: 2, y: 0, z: 1 };
    const pose = (t: number) => ({ x: Math.sin(t), y: t / 10, z: 0, yaw: (t * Math.PI) / 2 });
    for (let n = 0; n < 3600; n++) rider = carry(rider, pose(n / 60), pose((n + 1) / 60));
    const [end, start] = [pose(60), pose(0)];
    expect(Math.hypot(rider.x - end.x, rider.z - end.z)).toBeCloseTo(Math.hypot(2 - start.x, 1), 6);
    for (const slope of [0, 20, 40]) {
      const a = (slope * Math.PI) / 180;
      const v = alongSlope({ x: 3, z: 4 }, { x: -Math.sin(a), y: Math.cos(a), z: 0 });
      expect(Math.hypot(v.x, v.y, v.z)).toBeCloseTo(5, 9);
      expect(v.x * -Math.sin(a) + v.y * Math.cos(a)).toBeCloseTo(0, 9);
    }
    expect(alongSlope({ x: 1, z: 0 }, { x: -Math.sin(0.9), y: Math.cos(0.9), z: 0 })).toBeNull();
    expect(alongSlope({ x: 0, z: 0 }, { x: 0, y: 1, z: 0 })).toEqual({ x: 0, y: 0, z: 0 });
    expect(cameraDistance(4, 4, 1.5, 1 / 60)).toBeCloseTo(1.4, 9); // in at once
    const out = cameraDistance(1.4, 4, 10, 1 / 60);
    expect(out).toBeGreaterThan(1.4);
    expect(out).toBeLessThan(1.7); // and out slowly
    const eased = (fps: number) => range(fps).reduce((v) => easeTo(v, 1, 5, 1 / fps), 0);
    expect(eased(30)).toBeCloseTo(eased(144), 9);
  });

  it('physics: knows when a body passes a wall, and has a spring that is exact for any step', async () => {
    const { tunnelCheck, spring } = await code('game/movement-feel/physics-that-stays-stable');
    const arrow = tunnelCheck({ speed: 90, wall: 0.1, depth: 0.6, stepsPerSecond: 50 });
    expect(arrow).toMatchObject({ safe: false, stepsNeeded: 129 });
    expect(arrow.travel).toBeCloseTo(1.8, 9);
    for (const speed of [10, 33, 90, 400]) {
      const { stepsNeeded } = tunnelCheck({ speed, wall: 0.1, depth: 0.3, stepsPerSecond: 60 });
      expect(tunnelCheck({ speed, wall: 0.1, depth: 0.3, stepsPerSecond: stepsNeeded }).safe).toBe(true);
      // By trying: some place of the body touches the wall in at least one step, wherever it starts.
      for (let start = 0; start < 1; start += 0.01) {
        let touched = false;
        for (let x = -start * (speed / stepsNeeded); x < 1; x += speed / stepsNeeded)
          touched ||= x + 0.15 >= 0.5 && x - 0.15 <= 0.6;
        expect(touched).toBe(true);
      }
    }
    const go = (hz: number) => range(hz).reduce((s) => spring(s.x, s.v, 0, 8, 1 / hz), { x: 1, v: 20 });
    expect(go(20).x).toBeCloseTo(go(200).x, 9);
    expect(go(20).v).toBeCloseTo(go(200).v, 9);
    // Against a very fine simulation of the same spring.
    let [x, v] = [1, 20];
    for (let n = 0; n < 200_000; n++) {
      v += (-64 * x - 16 * v) / 200_000;
      x += v / 200_000;
    }
    expect(go(20).x).toBeCloseTo(x, 3);
    const far = spring(1, 0, 0, 50, 10);
    expect(Math.abs(far.x)).toBeLessThan(1e-9); // a huge step doesn't blow up
  });

  it('architecture: a replay gives the same state, the old state is kept, strange commands do nothing', async () => {
    const { newGame, apply, replay } = await code('game/architecture/rules-apart-from-the-engine');
    const random = chance(5);
    const log = range(1000).map(() =>
      random() < 0.5 ? { type: 'open' } : { type: 'buy', item: 'rope', price: Math.floor(random() * 6) },
    );
    const first = JSON.stringify(replay(42, log));
    for (let n = 0; n < 3; n++) expect(JSON.stringify(replay(42, log))).toBe(first);
    expect(JSON.stringify(replay(43, log))).not.toBe(first);
    const half = JSON.parse(JSON.stringify(replay(42, log.slice(0, 500)))) as Code; // a save in the middle
    expect(JSON.stringify(log.slice(500).reduce((s: Code, c) => apply(s, c).state, half))).toBe(first);
    const before = newGame(1);
    const kept = JSON.stringify(before);
    expect(apply(before, { type: 'buy', item: 'rope', price: 4 }).state).toMatchObject({ gold: 6, bag: ['rope'] });
    for (const price of [10, 0]) // the last coin can be spent
      expect(apply(before, { type: 'buy', item: 'x', price }).state.gold).toBe(10 - price);
    expect(JSON.stringify(before)).toBe(kept);
    for (const price of [11, -5, 0.5, NaN])
      expect(apply(before, { type: 'buy', item: 'x', price }).events[0].type).toBe('refused');
    for (const type of ['constructor', 'toString', 'fly'])
      expect(apply(before, { type })).toEqual({ state: before, events: [{ type: 'refused', why: 'unknown' }] });
  });

  it('combat: a fast blade never misses, counts once, and a dodge lasts for the swing', async () => {
    const { lineDistance, makeSwing, afterArmor } = await code('game/combat/hits-that-always-land-once');
    // The distance against a search over both lines.
    const random = chance(9);
    const p = () => [random() * 4 - 2, random() * 4 - 2, random() * 4 - 2];
    for (let n = 0; n < 200; n++) {
      const [a1, a2, b1, b2] = [p(), p(), p(), p()] as number[][] as [number[], number[], number[], number[]];
      let best = Infinity;
      for (let i = 0; i <= 60; i++)
        for (let j = 0; j <= 60; j++)
          best = Math.min(
            best,
            Math.hypot(
              ...[0, 1, 2].map((k) => a1[k]! + ((a2[k]! - a1[k]!) * i) / 60 - b1[k]! - ((b2[k]! - b1[k]!) * j) / 60),
            ),
          );
      const got = lineDistance(a1, a2, b1, b2);
      expect(got).toBeLessThanOrEqual(best + 1e-9);
      expect(best - got).toBeLessThan(0.08);
    }
    expect(lineDistance([0, 0, 0], [0, 0, 0], [3, 4, 0], [3, 4, 0])).toBe(5);
    expect(lineDistance([0, 0, 0], [2, 0, 0], [0, 1, 0], [2, 1, 0])).toBe(1); // side by side

    const blade = (t: number) => [0.5, 1, 1.5].map((r) => [-6 + 40 * t, 1, r]); // 40 m/s to the side
    for (const hz of [15, 60, 240])
      for (let n = 0; n < 1000 / 4; n++) {
        const target = { id: 'e', feet: [random() * 4, 0, 1], head: [random() * 4, 1.8, 1], radius: 0.3 };
        const swing = makeSwing(20, 0.05);
        const hits: Code[] = [];
        for (let i = 0; i < hz; i++) hits.push(...swing(blade(i / hz), blade((i + 1) / hz), [target], i));
        expect(hits).toEqual([{ id: 'e', damage: 20 }]);
      }
    const swing = makeSwing(20, 0.05);
    const target = { id: 'e', feet: [0, 0, 1], head: [0, 1.8, 1], radius: 0.3, safeUntil: 5 };
    expect(swing(blade(0.1), blade(0.2), [target], 4)).toEqual([{ id: 'e', dodged: true }]);
    expect(swing(blade(0.1), blade(0.2), [target], 6)).toEqual([]);
    expect(makeSwing(20, 0.05)(blade(0.5), blade(0.6), [target], 9)).toEqual([]); // far away
    expect([0, 100, 300, -50].map((a) => afterArmor(40, a))).toEqual([40, 20, 10, 40]);
    expect(afterArmor(1, 100000)).toBe(1);
    expect(afterArmor(1000)).toBe(1000);
  });

  it('enemies: paths fit the agent and cut no corner, the shortest is found, and nobody waits over 3 s', async () => {
    const { growWalls, findPath, progressWatch } = await code('game/enemy-ai-navigation/agents-that-dont-get-stuck');
    const random = chance(3);
    const length = (path_: Code[]) =>
      path_.slice(1).reduce((n, b, i) => n + Math.hypot(b.x - path_[i].x, b.y - path_[i].y), 0);
    let found = 0;
    for (let n = 0; n < 150; n++) {
      const grid = range(14).map(() => range(14).map(() => random() < 0.28));
      grid[0]![0] = grid[13]![13] = false;
      const way = findPath(grid, { x: 0, y: 0 }, { x: 13, y: 13 });
      // The shortest length by plain repetition over the whole grid.
      const far = grid.map((r) => r.map(() => Infinity));
      far[0]![0] = 0;
      for (let changed = true; changed; ) {
        changed = false;
        for (const y of range(14))
          for (const x of range(14)) {
            if (grid[y]![x]) continue;
            for (const dy of [-1, 0, 1])
              for (const dx of [-1, 0, 1]) {
                if (grid[y + dy]?.[x + dx] !== false || grid[y + dy]![x] || grid[y]![x + dx]) continue;
                const d = far[y + dy]![x + dx]! + Math.hypot(dx, dy);
                if (d < far[y]![x]! - 1e-9) {
                  far[y]![x] = d;
                  changed = true;
                }
              }
          }
      }
      if (far[13]![13] === Infinity) {
        expect(way).toBeNull();
        continue;
      }
      found++;
      expect(length(way)).toBeCloseTo(far[13]![13]!, 6);
      for (const [i, b] of way.slice(1).entries()) {
        const a = way[i];
        expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBe(1);
        expect([grid[b.y]![b.x], grid[a.y]![b.x], grid[b.y]![a.x]]).toEqual([false, false, false]);
      }
    }
    expect(found).toBeGreaterThan(20);
    const wall = range(7).map((y) => range(7).map((x) => x === 3 && y === 3));
    const grown = growWalls(wall, 1);
    expect([grown[3][2], grown[2][2], grown[0][3], grown[1][1]]).toEqual([true, false, true, false]); // the edge counts
    expect(findPath(wall, { x: 3, y: 3 }, { x: 0, y: 0 })).toBeNull();

    const watch = progressWatch();
    const said: string[] = [];
    let when = 0;
    for (let n = 1; n <= 200 && said.length < 3; n++) {
      const now = watch(12, 1 / 60);
      if (now !== 'go') said.push(now);
      when = n / 60;
    }
    expect(said).toEqual(['new-path', 'step-aside', 'give-up']);
    expect(when).toBeLessThan(3);
    const fine = progressWatch();
    for (let n = 0; n < 600; n++) expect(fine(100 - n / 60, 1 / 60)).toBe('go'); // slow, and moving
  });

  it('level design: finds the one-way drop that locks somebody in', async () => {
    const { checkLevel } = await code('game/level-design/lead-the-player-and-prove-the-way');
    const doors = [
      { a: 'hall', b: 'loft' },
      { a: 'hall', b: 'pit', oneWay: true },
      { a: 'pit', b: 'exit', needs: 'red' },
    ];
    const level = { start: 'hall', goal: 'exit', keys: { loft: ['red'] }, doors };
    expect(checkLevel(level)).toEqual({ finishable: true, shortest: 4, traps: ['pit|'] });
    const safe = { ...level, doors: [...doors, { a: 'pit', b: 'hall' }] };
    expect(checkLevel(safe).traps).toEqual([]);
    expect(checkLevel({ ...level, keys: {} })).toMatchObject({ finishable: false, shortest: null });
  });

  it('environments: measures what stands out and which textures are uneven', async () => {
    const { luminance, standsOut, texelDensity, unevenTexels } = await code('game/environment-art/readable-scenes');
    expect(luminance(255, 255, 255)).toBeCloseTo(1, 6);
    expect(luminance(119, 119, 119)).toBeCloseTo(0.184, 2);
    expect(luminance(0, 255, 0)).toBeGreaterThan(luminance(255, 0, 0) * 3);
    const picture = (goal: number) => {
      const px = new Uint8ClampedArray(64 * 36 * 4).fill(60);
      for (let y = 10; y < 20; y++) for (let x = 30; x < 40; x++) px.fill(goal, (y * 64 + x) * 4, (y * 64 + x) * 4 + 3);
      return px;
    };
    const box = { x: 30, y: 10, w: 10, h: 10 };
    expect(standsOut(picture(60), 64, 36, box)).toBeCloseTo(1, 6);
    expect(standsOut(picture(150), 64, 36, box)).toBeGreaterThan(1.5);
    expect(standsOut(picture(150), 64, 36, { x: 0, y: 0, w: 5, h: 5 })).toBeCloseTo(1, 6);
    // By hand: every place of a ring that is brighter on one side counts, on all four sides.
    for (const [x0, y0, x1, y1] of [
      [30, 20, 40, 25],
      [30, 5, 40, 10],
      [25, 10, 30, 20],
      [40, 10, 45, 20],
    ] as const) {
      const px = picture(60);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.fill(255, (y * 64 + x) * 4, (y * 64 + x) * 4 + 3);
      const dark = luminance(60, 60, 60);
      expect(standsOut(px, 64, 36, box)).toBeCloseTo((dark + (50 / 300) * (1 - dark) + 0.05) / (dark + 0.05), 9);
    }
    expect(texelDensity(2048, 1, 16)).toBe(512);
    const models = [
      { name: 'wall', textureSize: 2048, uvShare: 1, area: 16 },
      { name: 'crate', textureSize: 1024, uvShare: 1, area: 4.4 },
      { name: 'cup', textureSize: 1024, uvShare: 1, area: 0.1 },
    ];
    expect(unevenTexels(models)).toEqual(['cup']);
  });

  it('assets: refuses each kind of bad model with its own reason', async () => {
    const { checkModel } = await code('game/asset-pipeline/check-models-at-the-door');
    const model = (over: Code = {}, node: Code = {}, position: Code = {}) => ({
      nodes: [{ name: 'CrateSmall', mesh: 0, ...node }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 2 }, indices: 1, material: 0, ...over }] }],
      accessors: [{ count: 24, min: [0, 0, 0], max: [1, 1, 1], ...position }, { count: 36 }, { count: 24 }],
    });
    expect(checkModel(model())).toEqual([]);
    const reasons = [
      checkModel(model({}, { name: 'cube.001' })),
      checkModel(model({}, { scale: [0.5, 0.5, 0.5] })),
      checkModel(model({}, {}, { max: [100, 100, 100] })),
      checkModel(model({ material: undefined })),
      checkModel(model({ attributes: { POSITION: 0 } })),
      checkModel(model(), { maxTriangles: 11 }),
    ];
    for (const r of reasons) expect(r).toHaveLength(1);
    expect(new Set(reasons.map((r) => String(r[0]).split(':')[1])).size).toBe(6);
    expect(reasons[2]![0]).toContain('100.000 m');
    const lods = (second: number) => ({
      nodes: [
        { name: 'Tree_LOD0', mesh: 0 },
        { name: 'Tree_LOD1', mesh: 1 },
      ],
      meshes: [1, 3].map((i) => ({
        primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 0 }, indices: i, material: 0 }],
      })),
      accessors: [{ count: 9, min: [0, 0, 0], max: [1, 1, 1] }, { count: 3000 }, { count: 0 }, { count: second }],
    });
    expect(checkModel(lods(1500))).toEqual([]);
    expect(checkModel(lods(2700))).toEqual(['Tree_LOD1: hardly simpler than Tree_LOD0']);
  });

  it('animation: with the right pace a planted foot stays, with the wrong one it slides', async () => {
    const { blendBySpeed, footSlide, settle } = await code('game/animation/feet-that-stay-on-the-ground');
    const clips = [
      { name: 'walk', speed: 1.5 },
      { name: 'jog', speed: 3 },
      { name: 'run', speed: 6 },
    ];
    expect(blendBySpeed(clips, 2)).toEqual({ weights: { walk: 1 - 1 / 3, jog: 1 / 3 }, pace: 1 });
    expect(blendBySpeed(clips, 0.75)).toEqual({ weights: { walk: 1 }, pace: 0.5 });
    expect(blendBySpeed(clips, 9)).toEqual({ weights: { run: 1 }, pace: 1.5 });
    expect(blendBySpeed([{ name: 'idle', speed: 0 }, ...clips], 0)).toEqual({ weights: { idle: 1 }, pace: 1 });
    // A foot that goes back at the speed of the clip while the body moves on.
    const walk = (body: number, clip: number) =>
      range(120).map((n) => {
        const t = n / 60;
        const phase = t % 1;
        const local = phase < 0.5 ? -clip * phase : -clip * 0.5 + clip * (phase - 0.5);
        return { x: body * t + local, y: phase < 0.5 ? 0 : 0.1, z: 0 };
      });
    for (const speed of [0.8, 1.5, 2.2, 4, 6.5]) {
      const { weights, pace } = blendBySpeed(clips, speed);
      const made = clips.reduce((n, c) => n + c.speed * (weights[c.name] ?? 0), 0) * pace;
      expect(footSlide(walk(speed, made))).toBeLessThan(0.02);
    }
    expect(footSlide(walk(2, 1.5))).toBeGreaterThan(0.2);
    expect(settle(0, 1, 0.1, 0.1)).toBeCloseTo(0.5, 9);
    expect(settle(settle(0, 1, 0.1, 0.05), 1, 0.1, 0.05)).toBeCloseTo(0.5, 9);
  });

  it('effects: the pool never grows, danger signs stay, and overdraw is brought back to its budget', async () => {
    const { makePool, overdraw, shrinkTo, softEdge } = await code('game/vfx-shaders/effects-on-a-budget');
    const pool = makePool(16);
    const random = chance(8);
    const danger = range(10).map((n) => pool.play(`danger${n}`, Infinity, 0, 5));
    for (let n = 0; n < 200; n++) {
      pool.play('spark', Math.floor(random() * 3), n / 100, 1);
      expect(pool.live.length).toBeLessThanOrEqual(16);
    }
    for (const d of danger) expect(pool.live).toContain(d);
    expect(pool.live.filter((e: Code) => e.name === 'spark').every((e: Code) => e.priority === 2)).toBe(true);
    expect(pool.play('dust', 0, 2.0, 1)).toBeNull(); // all of them matter more
    expect(pool.play('dust', 0, 50, 1)).not.toBeNull(); // everything has ended
    expect(pool.live).toHaveLength(1);
    const full = makePool(1);
    full.play('a', Infinity, 0, 9);
    expect(full.play('b', Infinity, 0, 9)).toBeNull();
    const mixed = makePool(2);
    mixed.play('dust', 0, 0, 9);
    mixed.play('hit', 2, 0, 1);
    mixed.play('smoke', 1, 0, 5);
    expect(mixed.live.map((e: Code) => e.name)).toEqual(['hit', 'smoke']); // what matters less goes, not what ends first
    expect(overdraw([1, 1, 0.5, 7, -2])).toBe(4.5);
    const layers = range(10).map(() => 0.8);
    const f = shrinkTo(layers, 3);
    expect(overdraw(layers.map((l) => l * f * f))).toBeCloseTo(3, 9);
    expect(shrinkTo([0.2], 3)).toBe(1);
    expect([softEdge(5, 5, 0.5), softEdge(5, 4.75, 0.5), softEdge(5, 1, 0.5)]).toEqual([0, 0.5, 1]);
  });

  it('audio: important sounds get a voice, others do not flicker, ducking is even at every frame rate', async () => {
    const { pickVoices, toGain, duck } = await code('game/audio/important-sounds-always-heard');
    const random = chance(4);
    const groups = ['feedback', 'world', 'mood'];
    const asked = range(200).map((n) => ({
      id: `s${n}`,
      group: n % 20 === 0 ? 'must' : groups[n % 3],
      gain: n % 20 === 0 ? 0.01 : random(),
      distance: random() * 40,
    }));
    const voices = pickVoices(asked, 32);
    expect(voices).toHaveLength(32);
    for (const s of asked.filter((a) => a.group === 'must')) expect(voices).toContain(s.id);
    const pair = [
      { id: 'a', group: 'world', gain: 1, distance: 10 },
      { id: 'b', group: 'world', gain: 1, distance: 9.5 },
    ];
    expect(pickVoices(pair, 1)).toEqual(['b']);
    expect(pickVoices(pair, 1, new Set(['a']))).toEqual(['a']);
    const twins = ['b', 'c', 'a'].map((id) => ({ id, group: 'world', gain: 1, distance: 5 }));
    expect(pickVoices(twins, 2)).toEqual(['a', 'b']); // equal ones always in the same order
    expect(toGain(-6)).toBeCloseTo(0.501, 3);
    const after = (fps: number) => range(fps / 5).reduce((g) => duck(g, true, 1 / fps), 1);
    expect(after(30)).toBeCloseTo(after(120), 9);
    expect(20 * Math.log10(after(60))).toBeLessThan(-6); // 0.2 s later speech has its room
    expect(range(300).reduce((g) => duck(g, false, 1 / 60), after(60))).toBeCloseTo(1, 2);
  });

  it('menus: focus goes to the nearest one that way, and what is out of reach is named', async () => {
    const { nextFocus, outOfReach, textPixels } = await code('game/ui-hud/every-menu-by-controller');
    const grid = range(9).map((n) => ({ id: `b${n}`, x: (n % 3) * 100, y: Math.floor(n / 3) * 60, w: 90, h: 50 }));
    expect(['left', 'right', 'up', 'down'].map((d) => nextFocus(grid, 'b4', d))).toEqual(['b3', 'b5', 'b1', 'b7']);
    expect(nextFocus(grid, 'b2', 'right')).toBe('b2');
    // Nearer but aside loses against further and straight ahead, on all four sides.
    const spot = (id: string, x: number, y: number) => ({ id, x, y, w: 10, h: 10 });
    for (const [way, x, y] of [
      ['left', -1, 0],
      ['right', 1, 0],
      ['up', 0, -1],
      ['down', 0, 1],
    ] as const) {
      const aside = (side: number) => spot(`aside${side}`, x * 50 + y * 40 * side, y * 50 + x * 40 * side);
      const items = [
        spot('me', 0, 0),
        aside(1),
        aside(-1),
        spot('ahead', x * 100, y * 100),
        spot('back', -x * 20, -y * 20),
      ];
      expect(nextFocus(items, 'me', way)).toBe('ahead');
      expect(nextFocus(items.slice(0, 2), 'me', way)).toBe('aside1');
    }
    expect(outOfReach(grid, 'b0')).toEqual([]);
    // Steeply aside in all directions: no press leads there.
    const lost = [
      { id: 'top', x: 0, y: 0, w: 10, h: 10 },
      { id: 'other', x: 0, y: 100, w: 10, h: 10 },
    ];
    expect(outOfReach(lost, 'top')).toEqual([]);
    expect(outOfReach([lost[0]!, { ...lost[0]!, id: 'under' }], 'top')).toEqual(['under']); // on the same spot
    expect(textPixels(20, { width: 1920, height: 1080 })).toBe(26);
    expect(textPixels(30, { width: 3840, height: 2160 }, { user: 2 })).toBe(120);
    expect(textPixels(30, { width: 1280, height: 800 })).toBe(20);
  });

  it('economy: the same seed gives the same report, and the report shows a plan that is too flat', async () => {
    const { simulate } = await code('game/progression-economy/simulate-before-shipping');
    const kinds = [
      { name: 'slow', runsPerDay: 2, wins: 0.4, spends: 0.9 },
      { name: 'keen', runsPerDay: 12, wins: 0.8, spends: 0.9 },
      { name: 'collector', runsPerDay: 5, wins: 0.6, spends: 0 },
    ];
    const plan = { base: 50, growth: 1.35, perRun: 20, bonusPerLevel: 2, levels: 20 };
    const report = simulate(plan, kinds);
    expect(simulate(plan, kinds)).toEqual(report);
    expect(report.keen.level).toBeGreaterThan(report.slow.level);
    // By hand: two sure wins of 10 a day pay one level of 20, so five levels take five days.
    const even = { base: 20, growth: 1, perRun: 10, bonusPerLevel: 0, levels: 5 };
    const sure = [{ name: 'sure', runsPerDay: 2, wins: 1, spends: 1 }];
    expect(simulate(even, sure, { players: 3, days: 5 }).sure).toEqual({ level: 5, doneOn: 5, kept: 0 });
    expect(report.collector).toMatchObject({ level: 0, kept: 1, doneOn: Infinity });
    const flat = simulate({ ...plan, growth: 1.02 }, kinds);
    expect(flat.keen.doneOn).toBeLessThan(report.keen.doneOn);
    expect(flat.keen.kept).toBeGreaterThan(0.5); // nothing left to buy
    expect(Math.round(1.15 ** 10)).toBe(4);
    expect(Math.round(1.15 ** 30)).toBe(66);
  });

  it('dungeons: 1,000 seeds in a row can be finished, and a seed never changes', async () => {
    const { makeDungeon, canFinish, seedOf, makeRandom } = await code(
      'game/procedural-generation/dungeons-that-can-be-finished',
    );
    // Another solver, over rooms and keys together, so that this doesn't rest on the guide's own.
    const solve = (d: Code) => {
      const seen = new Set(['0|0']);
      const queue: [number, number][] = [[0, 0]];
      for (const [room, had] of queue) {
        let keys = had;
        for (const k of d.keys) if (k.room === room) keys |= 1 << k.opens;
        if (room === d.goal) return true;
        for (const door of d.doors) {
          if (door.lock !== null && !(keys & (1 << door.lock))) continue;
          const to = door.a === room ? door.b : door.b === room ? door.a : null;
          if (to === null || seen.has(`${to}|${keys}`)) continue;
          seen.add(`${to}|${keys}`);
          queue.push([to, keys]);
        }
      }
      return false;
    };
    let locked = 0;
    const shapes = new Set<string>();
    for (let seed = 0; seed < 1000; seed++) {
      const d = makeDungeon(seed);
      expect(canFinish(d), `seed ${seed}`).toBe(true);
      expect(solve(d), `seed ${seed}`).toBe(true);
      expect(d.keys).toHaveLength(3);
      if (!canFinish({ ...d, keys: [] })) locked++;
      shapes.add(JSON.stringify(d.doors));
    }
    expect(locked).toBe(1000); // the locks mean something
    expect(shapes.size).toBeGreaterThan(990);
    for (const seed of range(30)) expect(makeDungeon(seed, { extra: 0 }).doors).toHaveLength(19); // one door less than rooms: no way round
    expect(JSON.stringify(makeDungeon(7))).toBe(JSON.stringify(makeDungeon(7)));
    expect(seedOf('a')).toBe(3826002220); // FNV-1a, a known value
    const r = makeRandom(1);
    expect(range(3).map(() => r.below(1000))).toEqual(
      [0, 1, 2].map(
        (
          (q) => () =>
            q.below(1000)
        )(makeRandom(1)),
      ),
    );
  });

  it('quests: finds the shortest way to get stuck, and what can never be played', async () => {
    const { checkQuests } = await code('game/narrative-quests/finish-in-any-order');
    const quests = {
      'meet-farmer': { makes: ['farmer-friend'] },
      'steal-horse': { needs: ['farmer-friend'], breaks: ['farmer-friend'], makes: ['horse'] },
      'get-map': { needs: ['farmer-friend'], makes: ['map'] },
      'find-tomb': { needs: ['map'], must: true },
      'ride-dragon': { needs: ['dragon'] },
    };
    const report = checkQuests(quests);
    expect(report.stuckAfter).toEqual(['meet-farmer', 'steal-horse']);
    expect(report.neverPlayable).toEqual(['ride-dragon']);
    const mended = checkQuests({ ...quests, 'buy-map': { needs: ['horse'], makes: ['map'] } });
    expect(mended.stuckAfter).toBeNull();
    expect(checkQuests({ a: { not: ['x'], must: true }, b: { makes: ['x'] } }).stuckAfter).toEqual(['b']);
    const many = Object.fromEntries(range(18).map((n) => [`q${n}`, { makes: [`f${n}`] }]));
    expect(() => checkQuests(many, [], 1000)).toThrow('too many states');
  });

  it('multiplayer: at 150 ms and 5% loss both sides agree, and a cheat gains nothing', async () => {
    const { makeClient, makeServer, makeHistory } = await code('game/multiplayer-netcode/fair-with-high-ping');
    const move = (s: Code, input: Code) => ({ x: Math.min(50, Math.max(-50, s.x + input.dx)) });
    const allowed = (input: Code) => Number.isFinite(input.dx) && Math.abs(input.dx) <= 0.1;
    const random = chance(12);
    const client = makeClient({ x: 0 }, move);
    const server = makeServer({ x: 0 }, move, allowed);
    const wires: { at: number; to: 'server' | 'client'; what: Code }[] = [];
    const delay = () => 75 + random() * 20;
    const ticks = 60 * 60 * 10; // ten minutes
    for (let n = 0; n < ticks + 60; n++) {
      const now = (n * 1000) / 60;
      for (const w of wires.filter((x) => x.at <= now)) {
        wires.splice(wires.indexOf(w), 1);
        if (w.to === 'client') client.correct(w.what);
        else if (random() > 0.05) wires.push({ at: now + delay(), to: 'client', what: server.receive(w.what) });
      }
      const before = client.state.x;
      const dx = n < ticks ? Math.sin(n / 40) * 0.1 : 0;
      const packet = client.act({ dx });
      if (n < ticks) expect(client.state.x).toBeCloseTo(before + dx, 6); // seen in the same frame
      if (random() > 0.05) wires.push({ at: now + delay(), to: 'server', what: structuredClone(packet) });
    }
    expect(client.state.x).toBeCloseTo(server.state.x, 9);
    expect(server.n).toBeGreaterThan(ticks - 1);

    const cheat = makeServer({ x: 0 }, move, allowed);
    cheat.receive([
      { n: 1, input: { dx: 5 } },
      { n: 2, input: { dx: 0.1 } },
    ]);
    cheat.receive([
      { n: 2, input: { dx: 0.1 } },
      { n: 1, input: { dx: 0.1 } },
    ]); // sent again
    expect(cheat.state.x).toBeCloseTo(0.1, 9);
    // An answer that was overtaken by a newer one changes nothing.
    const late = makeClient({ x: 0 }, move);
    late.act({ dx: 0.1 });
    late.act({ dx: 0.1 });
    late.correct({ n: 2, state: { x: 0.2 } });
    late.correct({ n: 1, state: { x: 0.1 } });
    expect(late.state.x).toBeCloseTo(0.2, 9);

    const past = makeHistory(200);
    for (let t = 0; t <= 1000; t += 50) past.add(t, t / 100);
    expect(past.at(925)).toBeCloseTo(9.25, 9);
    expect(past.at(100)).toBeCloseTo(8, 9); // not further back than the limit
    expect(past.at(5000)).toBe(10);
  });

  it('saves: a stop after any file step or a cut at any length leaves a good save', async () => {
    const { makeSaves } = await code('game/save-systems/survive-a-crash');
    const lifts = [(d: Code) => ({ ...d, coins: d.gold }), (d: Code) => ({ ...d, bag: [] })];
    const file = path.join(temp, 'game.sav');
    const clear = () => ['', '.new', '.last'].forEach((s) => rmSync(file + s, { force: true }));
    /** The real disk, where the power goes after `steps` calls. A write that is cut leaves half the text. */
    const failing = (steps: number) => {
      let left = steps;
      const wrap =
        (name: 'openSync' | 'writeFileSync' | 'fsyncSync' | 'closeSync' | 'renameSync') =>
        (...args: Code[]) => {
          if (left <= 0) {
            if (name === 'closeSync') return (disk.closeSync as Code)(...args); // or Windows keeps the file
            if (name === 'writeFileSync' && left === 0) disk.writeFileSync(args[0], String(args[1]).slice(0, 25));
            left--;
            throw new Error('power');
          }
          left--;
          return (disk[name] as Code)(...args);
        };
      return {
        readFileSync: disk.readFileSync,
        openSync: wrap('openSync'),
        writeFileSync: wrap('writeFileSync'),
        fsyncSync: wrap('fsyncSync'),
        closeSync: wrap('closeSync'),
        renameSync: wrap('renameSync'),
      };
    };
    let stopped = 0;
    for (let steps = 0; steps < 7; steps++) {
      clear();
      const saves = makeSaves(file, lifts);
      saves.save({ turn: 1 });
      saves.save({ turn: 2 });
      try {
        makeSaves(file, lifts, failing(steps)).save({ turn: 3 });
      } catch {
        stopped++;
      }
      expect([2, 3], `stopped after ${steps}`).toContain(saves.load().data?.turn);
      saves.save({ turn: 4 }); // and it can be used again
      expect(saves.load()).toEqual({ data: { turn: 4 } });
    }
    expect(stopped).toBe(6);

    clear();
    const saves = makeSaves(file, lifts);
    expect(saves.load()).toEqual({ problem: 'missing' });
    saves.save({ turn: 1 });
    saves.save({ turn: 2, name: 'Mara' });
    const whole = readFileSync(file, 'utf8');
    for (let cut = 0; cut < whole.length; cut++) {
      writeFileSync(file, whole.slice(0, cut));
      expect(saves.load(), `cut at ${cut}`).toEqual({ data: { turn: 1 }, from: 'backup' });
    }
    saves.save({ turn: 3 }); // the broken file didn't replace the good backup
    writeFileSync(file, 'rubbish');
    expect(saves.load().data.turn).toBe(1);

    // Old versions are lifted, a newer one is left alone.
    clear();
    makeSaves(file, []).save({ gold: 7 });
    expect(saves.load()).toEqual({ data: { gold: 7, coins: 7, bag: [] } });
    makeSaves(file, [...lifts, (d: Code) => d]).save({ turn: 9 });
    const newer = readFileSync(file, 'utf8');
    expect(saves.load()).toEqual({ problem: 'newer' });
    expect(() => saves.save({ turn: 1 })).toThrow('newer version');
    expect(readFileSync(file, 'utf8')).toBe(newer);
  });

  it('saves: what cannot be read or comes from a newer game is never replaced', async () => {
    const { makeSaves } = await code('game/save-systems/survive-a-crash');
    const same = (d: Code) => d;
    const dir = mkdtempSync(path.join(temp, 'kept-'));
    const file = path.join(dir, 'game.sav');
    const [old, now, next] = [[], [same], [same, same]].map((lifts) => makeSaves(file, lifts));
    const clear = () => readdirSync(dir).forEach((f) => rmSync(path.join(dir, f), { recursive: true }));
    /** Every file there with its bytes. */
    const bytes = () => Object.fromEntries(readdirSync(dir).map((f) => [f, readFileSync(path.join(dir, f), 'hex')]));
    /** Nothing at all may change, not even by a .new file. */
    const refuses = (saves: Code, why: string | RegExp) => {
      const before = bytes();
      expect(() => saves.save({ turn: 1 })).toThrow(why);
      expect(bytes()).toEqual(before);
    };
    /** The real disk, but reading one of the files (or every one) fails. */
    const unreadable = (code: string, which = '') => ({
      ...disk,
      readFileSync: (f: string, ...rest: Code[]) => {
        if (f.endsWith(which)) throw Object.assign(new Error(`${code}: disk error`), { code });
        return (disk.readFileSync as Code)(f, ...rest);
      },
    });

    // The save of a newer game on a disk that can't be read at the moment, with no backup beside it.
    now.save({ turn: 42 });
    for (const code of ['EIO', 'EACCES', 'EPERM', 'EBUSY']) {
      const stuck = makeSaves(file, [], unreadable(code));
      expect(() => stuck.load()).toThrow(code);
      refuses(stuck, code);
    }
    expect(now.load()).toEqual({ data: { turn: 42 } });

    // Only one of the two can't be read.
    now.save({ turn: 43 });
    const noMain = makeSaves(file, [same], unreadable('EIO', '.sav'));
    expect(() => noMain.load()).toThrow('EIO'); // not quietly the older one
    refuses(noMain, 'EIO');
    const noBackup = makeSaves(file, [same], unreadable('EIO', '.last'));
    expect(noBackup.load()).toEqual({ data: { turn: 43 } });
    refuses(noBackup, 'EIO');
    rmSync(file);
    expect(() => noBackup.load()).toThrow('EIO');
    refuses(noBackup, 'EIO');

    // The same with an error of the real system: a folder has the name of the save.
    clear();
    mkdirSync(file);
    expect(() => now.load()).toThrow(/EISDIR|EACCES|EPERM/);
    expect(() => now.save({ turn: 1 })).toThrow(/EISDIR|EACCES|EPERM/);
    expect(readdirSync(dir)).toEqual(['game.sav']);

    // A newer game stopped between its two renames: only its backup is there.
    for (const main of [null, 'rubbish']) {
      clear();
      next.save({ turn: 7 });
      renameSync(file, `${file}.last`);
      if (main) writeFileSync(file, main);
      expect(old.load()).toEqual({ problem: 'newer' });
      expect(now.load()).toEqual({ problem: 'newer' });
      refuses(old, 'newer version');
      refuses(now, 'newer version');
      expect(next.load()).toEqual({ data: { turn: 7 }, from: 'backup' });
      next.save({ turn: 8 }); // the newer game itself goes on
      expect(next.load()).toEqual({ data: { turn: 8 } });
    }

    // A good save beside a newer backup: it can go on, and the backup stays as it is.
    clear();
    next.save({ turn: 7 });
    const kept = readFileSync(file, 'hex');
    renameSync(file, `${file}.aside`);
    now.save({ turn: 2 });
    renameSync(`${file}.aside`, `${file}.last`);
    now.save({ turn: 3 });
    expect(now.load()).toEqual({ data: { turn: 3 } });
    expect(readFileSync(`${file}.last`, 'hex')).toBe(kept);

    // Controls: no file is a new player, and a stop between the renames of the same version is made good.
    clear();
    expect(now.load()).toEqual({ problem: 'missing' });
    now.save({ turn: 1 });
    expect(readdirSync(dir)).toEqual(['game.sav']);
    renameSync(file, `${file}.last`);
    expect(now.load()).toEqual({ data: { turn: 1 }, from: 'backup' });
    now.save({ turn: 2 });
    expect(now.load()).toEqual({ data: { turn: 2 } });
    refuses({ save: () => now.save(undefined) }, 'nothing to save');
    now.save(null); // empty, but a save
    expect(now.load()).toEqual({ data: null });
    now.save({ turn: 3 });
    writeFileSync(file, 'rubbish');
    expect(now.load()).toEqual({ data: null, from: 'backup' });
  });

  it('performance: sees the stutter behind a good average, the limit, and memory that grows', async () => {
    const { frameReport, limit, growthPerLoad } = await code('game/performance/read-frames-not-averages');
    const frames = [...range(990).map(() => 10), ...range(10).map(() => 120)];
    const report = frameReport(frames, 16.7);
    expect(report.average).toBeCloseTo(11.1, 6);
    expect(report).toMatchObject({ p50: 10, p95: 10, p99: 10, hitches: 10, overBudget: 0.01 });
    expect(
      frameReport(
        range(100).map((n) => n + 1),
        50,
      ),
    ).toMatchObject({ p50: 50, p95: 95, p99: 99, overBudget: 0.5 });
    expect(frameReport([10, 10, 10, 25], 16.7).hitches).toBe(0); // late, but nobody calls it a hitch
    expect(limit({ cpu: 12, gpu: 25 }, 16.7)).toBe('gpu');
    expect(limit({ cpu: 25, gpu: 12 }, 16.7)).toBe('cpu');
    expect(limit({ cpu: 20, gpu: 20.5 }, 16.7)).toBe('both');
    expect(limit({ cpu: 10, gpu: 16 }, 16.7)).toBe('none');
    expect(growthPerLoad([300, 420, 430, 435, 440, 445, 450])).toBeCloseTo(5, 9);
    expect(Math.abs(growthPerLoad([300, 420, 430, 429, 431, 430, 430]))).toBeLessThan(1);
  });

  it('accessibility: captions fit, flashes are counted, weak cues and double buttons are named', async () => {
    const { captions, flashesPerSecond, weakCues, doubleBound } = await code(
      'game/accessibility/options-people-need-most',
    );
    const text = 'The bridge is out, so take the old road along the river and wait for me at the mill before dark.';
    const pages = captions('Mara', text);
    expect(pages.flat().every((r: string) => r.length <= 40)).toBe(true);
    expect(pages.every((p: string[]) => p.length <= 2)).toBe(true);
    expect(pages.flat().join(' ')).toBe(`Mara: ${text}`);
    expect(captions('Al', 'go on now', { width: 9 }).flat()).toEqual(['Al: go on', 'now']); // a full row is still used
    const blink = (perSecond: number, low = 0, high = 1) =>
      range(120).map((n) => (Math.floor((n * perSecond * 2) / 60) % 2 ? high : low));
    expect(flashesPerSecond(blink(2), 60)).toBeLessThanOrEqual(2);
    expect(flashesPerSecond(blink(5), 60)).toBeGreaterThan(3);
    expect(flashesPerSecond([0, 1, 0], 60)).toBe(1); // the first one counts too
    expect(flashesPerSecond(blink(5, 0.5, 0.55), 60)).toBe(0); // too small a change
    expect(flashesPerSecond(blink(5, 0.85, 1), 60)).toBe(0); // both bright
    expect(
      flashesPerSecond(
        range(60).map((n) => n / 60),
        60,
      ),
    ).toBe(0); // one slow rise
    const cues = {
      slam: ['colour'],
      sweep: ['colour', 'shape'],
      call: ['sound', 'speech'],
      fire: ['shape', 'sound', 'colour'],
    };
    expect(weakCues(cues)).toEqual(['slam', 'sweep', 'call']);
    expect(doubleBound({ jump: 'south', dodge: 'east', use: 'south' })).toEqual(['south']);
  });

  it('playtests: the range fits known values and really holds', async () => {
    const { likelyShare, chanceToSee, differs } = await code('game/playtesting/small-rounds-honest-numbers');
    const r = likelyShare(3, 5);
    expect([Math.round(r.low * 100), Math.round(r.high * 100)]).toEqual([23, 88]);
    expect(likelyShare(0, 5).low).toBe(0);
    expect(likelyShare(5, 5).high).toBe(1);
    expect(chanceToSee(0.3, 5)).toBeCloseTo(0.83, 2);
    const random = chance(21);
    let held = 0;
    for (let n = 0; n < 4000; n++) {
      const share = 0.1 + random() * 0.8;
      const { low, high } = likelyShare(range(8).filter(() => random() < share).length, 8);
      if (share >= low && share <= high) held++;
    }
    expect(held / 4000).toBeGreaterThan(0.92);
    expect(differs({ yes: 3, n: 5 }, { yes: 4, n: 5 })).toBe(false);
    expect(differs({ yes: 10, n: 100 }, { yes: 60, n: 100 })).toBe(true);
  });

  it('release: a byte in front renews the whole file, and the gate stops, waits, holds and widens', async () => {
    const { patchShare, nextStep } = await code('game/release/gates-patches-and-ratings');
    const random = chance(2);
    const before = Buffer.from(range(20 * 1024).map(() => Math.floor(random() * 256)));
    const inPlace = Buffer.from(before);
    inPlace[5000] = (inPlace[5000]! + 1) % 256;
    expect(patchShare(before, inPlace, 1024)).toBeCloseTo(1 / 20, 9);
    expect(patchShare(before, Buffer.concat([Buffer.from([1]), before]), 1024)).toBe(1);
    expect(patchShare(before, Buffer.concat([before, Buffer.alloc(1024, 7)]), 1024)).toBeCloseTo(1 / 21, 9);
    expect(patchShare(before, Buffer.alloc(0), 1024)).toBe(0);
    const old = { sessions: 50_000, crashes: 100 };
    expect(nextStep({ sessions: 400, crashes: 40 }, old)).toBe('wait');
    expect(nextStep({ sessions: 600, crashes: 30 }, old)).toBe('stop');
    expect(nextStep({ sessions: 1500, crashes: 2 }, old)).toBe('wait');
    expect(nextStep({ sessions: 1000, crashes: 8 }, old)).toBe('wait'); // bad, but not yet twice the limit
    const shaky = { sessions: 50_000, crashes: 300 };
    expect(nextStep({ sessions: 1000, crashes: 12 }, shaky)).toBe('wait'); // the one before was bad too
    expect(nextStep({ sessions: 1000, crashes: 19 }, shaky)).toBe('stop');
    expect(nextStep({ sessions: 5000, crashes: 10 }, old)).toBe('widen');
    expect(nextStep({ sessions: 5000, crashes: 22 }, old)).toBe('hold');
  });
});

describe('the examples on phones', () => {
  it('touch: a stick follows its own finger only, in every order, and the layout check names what is wrong', async () => {
    const { makeStick, layoutProblems } = await code('mobile-game/touch-controls/thumbs-and-floating-sticks');
    const zone = { x: 0, y: 100, w: 400, h: 300 };
    const stick = makeStick(zone, { radius: 60, dead: 0.15 });
    expect(stick.down(7, 500, 200)).toBe(false); // outside
    expect(stick.down(7, 100, 200)).toBe(true);
    expect(stick.down(8, 120, 200)).toBe(false); // for the buttons
    stick.move(8, 300, 200);
    expect(stick.value()).toEqual({ x: 0, y: 0 });
    stick.move(7, 108, 200);
    expect(stick.value()).toEqual({ x: 0, y: 0 }); // in the dead zone
    stick.move(7, 130, 230);
    const slow = stick.value();
    expect(slow.x).toBeCloseTo(slow.y, 9); // a diagonal stays one
    expect(Math.hypot(slow.x, slow.y)).toBeCloseTo((Math.SQRT1_2 - 0.15) / 0.85, 9);
    stick.move(7, 300, 200);
    expect(stick.value().x).toBeCloseTo(1, 9);
    stick.move(7, 290, 200); // the middle came along, so going back slows at once
    expect(stick.value().x).toBeLessThan(0.85);
    stick.up(8);
    expect(stick.value().x).toBeGreaterThan(0);
    stick.up(7);
    expect(stick.value()).toEqual({ x: 0, y: 0 });
    for (const order of [
      [1, 2, 3],
      [1, 3, 2],
      [2, 1, 3],
      [2, 3, 1],
      [3, 1, 2],
      [3, 2, 1],
    ]) {
      const s = makeStick(zone);
      for (const id of [1, 2, 3]) s.down(id, 50 * id, 200);
      s.move(1, 200, 200);
      for (const id of order) s.up(id);
      expect(s.value()).toEqual({ x: 0, y: 0 });
      expect(s.down(9, 50, 200)).toBe(true);
    }
    const screen = { w: 850, h: 390 };
    const fire = { id: 'fire', x: 740, y: 290, w: 64, h: 64, often: true };
    expect(layoutProblems([fire, { id: 'menu', x: 10, y: 10, w: 30, h: 30 }], screen)).toEqual([]);
    const beside = { ...fire, id: 'use', x: 740 - 64 };
    expect(layoutProblems([fire, beside, { ...fire, id: 'zoom', y: 290 - 64 }], screen)).toEqual([]); // side by side
    expect(
      layoutProblems(
        [
          fire,
          { id: 'jump', x: 780, y: 300, w: 40, h: 64, often: true },
          { id: 'map', x: 400, y: 20, w: 50, h: 50, often: true },
        ],
        screen,
      ),
    ).toEqual(['fire and jump overlap', 'jump: smaller than 44 points', 'map: 547 points from the nearest thumb']);
  });

  it('visits: time away is never negative, endless or counted twice', async () => {
    const { whileAway, welcomeBack } = await code('mobile-game/session-design/short-visits-good-returns');
    const hour = 3600000;
    const rule = { perHour: 60, capHours: 8 };
    expect(whileAway({ seenAt: 0 }, 2.5 * hour, rule)).toEqual({ reward: 150, full: false, seenAt: 2.5 * hour });
    expect(whileAway({ seenAt: 0 }, 900 * hour, rule)).toMatchObject({ reward: 480, full: true });
    expect(whileAway({ seenAt: 0 }, 8 * hour, rule)).toMatchObject({ reward: 480, full: true });
    // Forward, collect, back, collect, forward again.
    let save = { seenAt: 10 * hour };
    let sum = 0;
    for (const now of [18, 10, 11, 18]) {
      const got = whileAway(save, now * hour, rule);
      sum += got.reward;
      save = { seenAt: got.seenAt };
    }
    expect(sum).toBe(480);
    const steps = [
      { title: 'boss', startedAt: 1, minutes: 20, progress: 0.1 },
      { title: 'bridge', startedAt: 2, minutes: 5, progress: 0.6 },
      { title: 'done', startedAt: 3, minutes: 5, progress: 1 },
    ];
    expect(welcomeBack(steps, 5)).toEqual({ title: 'bridge', minutes: 2 });
    expect(welcomeBack([steps[0]], 5)).toEqual({ title: 'boss', minutes: 18 });
    expect(welcomeBack([steps[2]], 5)).toBeNull();
  });

  it('heat: over half an hour a warm phone settles, with few changes and no throttling', async () => {
    const { makeGovernor } = await code('mobile-game/thermal-battery/step-down-before-throttling');
    const levels = [
      { name: 'best', heat: 1.15 },
      { name: 'good', heat: 0.9 },
      { name: 'fair', heat: 0.72 },
      { name: 'low', heat: 0.55 },
    ];
    /** Headroom goes to what the level makes, with a time of four minutes. */
    const play = (governor: Code, minutes: number, room = 0) => {
      let h = 0.3;
      let changes = 0;
      let last = governor.level;
      const all: number[] = [];
      for (let s = 0; s < minutes * 60; s += 10) {
        h += (governor.level.heat + room - h) * (1 - Math.exp(-10 / 240));
        all.push(h);
        governor.step(h, 10);
        if (governor.level !== last) changes++;
        last = governor.level;
      }
      return { changes, most: Math.max(...all), end: all.at(-1)! };
    };
    const warm = play(makeGovernor(levels), 30);
    expect(warm.changes).toBeLessThanOrEqual(6);
    expect(warm.most).toBeLessThan(0.95);
    expect(play(makeGovernor(levels), 30, 0.1).most).toBeLessThan(1); // a hot day
    expect(play(makeGovernor([{ name: 'x', heat: 0.6 }, levels[3]]), 30).changes).toBe(0); // a cool game is left alone
    const g = makeGovernor(levels);
    expect(g.step(NaN, 10).name).toBe('best');
    expect(g.step(0.96, 10).name).toBe('fair');
    expect(g.step(0.99, 10).name).toBe('low');
    for (let n = 0; n < 5; n++) expect(g.step(0.5, 10).name).toBe('low');
    expect(g.step(0.5, 10).name).toBe('fair'); // a minute of calm
    const steps = (room: number, times: number) => range(times).map(() => g.step(room, 10).name);
    steps(0.5, 5);
    expect(g.step(0.8, 10).name).toBe('fair'); // calm is over, so the minute starts again
    expect(steps(0.5, 6)).toEqual([...range(5).map(() => 'fair'), 'good']);
    expect(steps(0.5, 6).at(-1)).toBe('best'); // all the way up
    expect(steps(0.5, 20).every((name) => name === 'best')).toBe(true);
  });

  it('heat: the limits come from the phone, and the status counts when there is no number', async () => {
    const { limitsFrom, makeGovernor, IOS } = await code('mobile-game/thermal-battery/step-down-before-throttling');
    const near = (limits: Record<string, number>) =>
      Object.fromEntries(Object.entries(limits).map(([k, v]) => [k, Math.round(v * 1000) / 1000]));
    expect(near(limitsFrom())).toEqual({ warn: 0.85, hot: 0.95, severe: 1, cool: 0.7 });
    expect(near(limitsFrom({ light: 0.72, moderate: 0.84, severe: 0.96 }))).toEqual({
      warn: 0.72,
      hot: 0.84,
      severe: 0.96,
      cool: 0.57,
    });
    // A maker may leave one out: light still comes before moderate.
    expect(near(limitsFrom({ light: NaN, moderate: 0.78 }))).toMatchObject({ warn: 0.76, hot: 0.78 });
    const levels = ['best', 'good', 'fair', 'low'];
    const own = makeGovernor(levels, limitsFrom({ light: 0.72, moderate: 0.84, severe: 0.96 }));
    expect(own.step(0.74, 10)).toBe('good');
    expect(makeGovernor(levels).step(0.74, 10)).toBe('best');
    expect(makeGovernor(levels).step(1, 10)).toBe('low');
    // No number: the status decides, holds while it lasts, and lets go after a minute of calm.
    const quiet = makeGovernor(levels);
    expect(quiet.step(NaN, 10, 1)).toBe('good');
    for (let n = 0; n < 30; n++) expect(quiet.step(NaN, 10, 1)).toBe('good');
    expect(quiet.step(NaN, 10, 3)).toBe('low');
    for (let n = 0; n < 5; n++) expect(quiet.step(NaN, 10, 0)).toBe('low');
    expect(quiet.step(NaN, 10, 0)).toBe('fair');
    for (let n = 0; n < 30; n++) expect(quiet.step(NaN, 10)).toBe('fair'); // nothing is known: nothing changes
    // A cool number doesn't go above what the status asks for.
    const both = makeGovernor(levels);
    for (let n = 0; n < 30; n++) both.step(0.3, 10, 2);
    expect(both.level).toBe('fair');
    const phone = makeGovernor(levels);
    expect(phone.step(NaN, 10, IOS.serious)).toBe('fair');
    expect([IOS.nominal, IOS.fair, IOS.critical]).toEqual([0, 1, 3]);
  });

  it('quality levels: memory and speed both count, the player wins, a crash goes one down', async () => {
    const { pickLevel, LEVELS } = await code('mobile-game/device-tiers/measure-dont-guess');
    expect(pickLevel({ memoryGb: 8, frameMs: 12 })).toEqual({ level: 'high', why: 'speed' });
    expect(pickLevel({ memoryGb: 3, frameMs: 12 })).toEqual({ level: 'low', why: 'memory' });
    expect(pickLevel({ memoryGb: 8, frameMs: 60 })).toEqual({ level: 'low', why: 'speed' });
    expect(pickLevel({})).toMatchObject({ level: 'middle' }); // unknown
    expect([3.9, 4, 5.9, 6].map((memoryGb) => pickLevel({ memoryGb, frameMs: 5 }).level)).toEqual(
      'low middle middle high'.split(' '),
    );
    expect(pickLevel({ frameMs: 5 }).level).toBe('middle');
    expect(pickLevel({ memoryGb: 8 }).level).toBe('middle');
    expect(pickLevel({ memoryGb: 8, frameMs: 12 }, { crashedAt: 'high' })).toEqual({ level: 'middle', why: 'crash' });
    expect(pickLevel({ memoryGb: 3, frameMs: 12 }, { crashedAt: 'high' }).level).toBe('low');
    expect(pickLevel({ memoryGb: 3 }, { crashedAt: 'low' }).level).toBe('low');
    expect(pickLevel({ memoryGb: 3 }, { chosen: 'high', exception: 'low' })).toEqual({ level: 'high', why: 'player' });
    expect(pickLevel({ memoryGb: 9 }, { chosen: 'ultra', exception: 'low' }).why).toBe('exception');
    let last = 2;
    for (let ms = 5; ms < 80; ms++) {
      const now = LEVELS.indexOf(pickLevel({ memoryGb: 8, frameMs: ms }).level);
      expect(now).toBeLessThanOrEqual(last); // slower is never higher
      last = now;
    }
  });

  it('interruptions: no order of events gives sound in the background or input while held', async () => {
    const { makeSession } = await code('mobile-game/interruptions/a-call-in-the-middle');
    const names = 'background foreground unfocused focused soundLost soundQuieter soundBack continuePressed'.split(' ');
    let orders = 0;
    const walk = (list: string[], depth: number) => {
      if (list.length) {
        orders++;
        for (const online of [false, true]) {
          const s = makeSession({ online });
          let front = true;
          let focus = true;
          let held = false;
          list.forEach((e, i) => {
            const now = s.on(e, i);
            if (e === 'background') front = false;
            if (e === 'foreground') front = true;
            if (e === 'unfocused') focus = false;
            if (e === 'focused') focus = true;
            if (e === 'background' || e === 'unfocused') held = true;
            if (e === 'continuePressed' && front && focus) held = false;
            if (!front && now.volume > 0) throw new Error(`${list}: sound in the background`);
            if (now.takeInput !== (!held && front && focus)) throw new Error(`${list}: input`);
            if (now.simulate !== (online || !held)) throw new Error(`${list}: simulation`);
            if (held && now.saves < 1) throw new Error(`${list}: not saved`);
            if (now.away !== (online && held)) throw new Error(`${list}: away`);
            if (now.showContinue !== (held && front && focus)) throw new Error(`${list}: continue`);
          });
        }
      }
      if (depth) for (const n of names) walk([...list, n], depth - 1);
    };
    walk([], 5);
    expect(orders).toBe(8 + 8 ** 2 + 8 ** 3 + 8 ** 4 + 8 ** 5);
    const call = makeSession({ online: true, seatSeconds: 60 });
    call.on('soundLost', 0);
    expect(call.on('background', 0)).toMatchObject({ away: true, simulate: true, volume: 0, saves: 1 });
    call.on('foreground', 30);
    expect(call.now().showContinue).toBe(true);
    expect(call.on('continuePressed', 30)).toMatchObject({ takeInput: true, volume: 1, seatLost: false });
    call.on('background', 100);
    call.on('foreground', 200);
    expect(call.on('continuePressed', 200)).toMatchObject({ seatLost: true, takeInput: false });
    const late = makeSession({ online: true, seatSeconds: 60 });
    late.on('background', 5000);
    late.on('foreground', 5030);
    expect(late.on('continuePressed', 5030).seatLost).toBe(false); // half a minute, however late it is
    expect(makeSession().on('soundQuieter', 0).volume).toBeCloseTo(0.2, 9);
    expect(makeSession().on('strange', 0).volume).toBe(1);
  });

  it('downloads: everything arrives before it is needed, or is named', async () => {
    const { planDelivery } = await code('mobile-game/app-size-loading/play-while-it-loads');
    const packs = [
      { id: 'speech', mb: 300, minute: 90 },
      { id: 'core', mb: 90, minute: 0 },
      { id: 'level2', mb: 150, minute: 10 },
      { id: 'level1', mb: 60, minute: 1 },
    ];
    const plan = planDelivery(packs, { line: 5, install: 200 });
    // Level 1 would take 96 s and is needed after 60, so it moves into the install.
    expect(plan).toEqual({
      install: ['core', 'level1'],
      follow: ['level2'],
      demand: ['speech'],
      late: [],
      installMb: 150,
      tooBig: false,
    });
    const slow = planDelivery(packs, { line: 1, install: 100 });
    expect(slow.late).toEqual(['level1', 'level2']);
    expect(planDelivery([{ id: 'all', mb: 900, minute: 0 }]).tooBig).toBe(true);
    expect(planDelivery([{ id: 'songs', mb: 10, minute: 30 }])).toMatchObject({ install: [], follow: ['songs'] }); // in time
  });

  it('screens: the core is always seen, the extra has a limit, and buttons stay in the safe area', async () => {
    const { worldView, hang } = await code('mobile-game/screen-fit/every-shape-of-screen');
    const core = { w: 16, h: 9 };
    for (const [w, h] of [
      [2048, 1536],
      [1920, 1080],
      [2340, 1080],
      [2520, 1080],
      [2208, 1840],
      [1000, 1000],
      [1080, 2340],
    ] as const) {
      const v = worldView({ w, h }, core);
      expect(v.w).toBeGreaterThanOrEqual(16 - 1e-9);
      expect(v.h).toBeGreaterThanOrEqual(9 - 1e-9);
      expect(Math.max(v.w / 16, v.h / 9)).toBeLessThanOrEqual(1.25 + 1e-9);
      expect(v.w * v.scale + 2 * v.bars.x).toBeCloseTo(w, 6);
      expect(v.h * v.scale + 2 * v.bars.y).toBeCloseTo(h, 6);
      expect(Math.min(v.bars.x, v.bars.y)).toBeGreaterThanOrEqual(-1e-9);
    }
    expect(worldView({ w: 2520, h: 1080 }, core).w).toBe(20);
    const safe = { x: 100, y: 0, w: 2100, h: 1020 };
    const size = { w: 200, h: 100 };
    expect(hang('bottom-right', size, safe)).toEqual({ x: 1984, y: 904, ...size });
    expect(hang('top-left', size, safe)).toEqual({ x: 116, y: 16, ...size });
    expect(hang('middle', size, safe)).toEqual({ x: 1050, y: 460, ...size });
  });

  it('sales: the odds shown are the odds drawn, pity counts, and an order gives once', async () => {
    const { shownOdds, draw, withPity, giveOnce } = await code(
      'mobile-game/monetization-policy/honest-odds-and-safe-purchases',
    );
    const table = [
      { item: 'common', weight: 80 },
      { item: 'fine', weight: 18 },
      { item: 'rare', weight: 2 },
    ];
    expect(shownOdds(table)).toEqual({ common: 0.8, fine: 0.18, rare: 0.02 });
    const random = chance(77);
    const below = (n: number) => Math.floor(random() * n);
    expect(draw(table, ['rare'], () => 0)).toEqual({ item: 'common', misses: 1 });
    const count: Record<string, number> = { common: 0, fine: 0, rare: 0 };
    for (let n = 0; n < 1_000_000; n++) count[draw(table, ['rare'], below).item]!++;
    for (const [item, share] of Object.entries(shownOdds(table) as Record<string, number>))
      expect(Math.abs(count[item]! / 1e6 / share - 1), item).toBeLessThan(0.02);
    let misses = 0;
    let rare = 0;
    for (let n = 0; n < 1_000_000; n++) {
      const got = draw(table, ['rare'], below, misses, 50);
      expect(got.misses).toBeLessThan(50);
      misses = got.misses;
      if (got.item === 'rare') rare++;
    }
    expect(withPity(0.02, 50)).toBeCloseTo(0.0315, 3);
    expect(Math.abs(rare / 1e6 / withPity(0.02, 50) - 1)).toBeLessThan(0.02);
    const [ledger, bags] = [new Map(), new Map()];
    const order = { id: 'o1', player: 'p1', item: 'boat', verified: true };
    expect(giveOnce(ledger, bags, { ...order, verified: false })).toBe('not-verified');
    expect(range(5).map(() => giveOnce(ledger, bags, order))).toEqual(['given', 'done', 'done', 'done', 'done']);
    expect(giveOnce(ledger, bags, { ...order, player: 'p2' })).toBe('other-player');
    expect([...bags]).toEqual([['p1', ['boat']]]);
  });

  it('live events: 100 broken settings change nothing, and wrong phone clocks do not matter', async () => {
    const { takeConfig, serverClock, eventState } = await code('mobile-game/live-operations/events-you-can-take-back');
    const rules = {
      reward: { type: 'number', min: 0, max: 100, fallback: 10 },
      title: { type: 'string', fallback: 'Event' },
      on: { type: 'boolean', fallback: false },
    };
    const good = { reward: 50, title: 'Storm', on: true };
    const bad = [NaN, Infinity, -1, 101, '50', null, {}, [], true, '100'];
    for (let n = 0; n < 100; n++) {
      const got = takeConfig({ ...good, title: 'New', reward: bad[n % 10] }, good, rules);
      expect(got).toEqual({ values: { reward: 50, title: 'New', on: true }, refused: ['reward'] });
    }
    for (const nothing of [undefined, null, {}])
      expect(takeConfig(nothing, nothing, rules).values).toEqual({ reward: 10, title: 'Event', on: false });
    expect(takeConfig({}, { reward: 999 }, rules).values.reward).toBe(10); // the old one is checked too
    for (const reward of [0, 100]) expect(takeConfig({ reward }, good, rules).values.reward).toBe(reward); // the limits

    let ticks = 5000;
    const clock = serverClock(() => ticks);
    expect(clock.now()).toBeNull();
    clock.learn(4000, 5000, 1_000_000); // one second on the way: half of it back
    expect(clock.now()).toBe(1_000_500);
    clock.learn(4900, 5000, 1_000_600);
    expect(clock.now()).toBe(1_000_650);
    clock.learn(1000, 5000, 7); // a slow answer is worth less
    ticks += 1000;
    expect(clock.now()).toBe(1_001_650);

    const event = { from: 100, to: 200, grace: 20, least: 7 };
    expect([50, 100, 199, 200, 219, 220].map((t) => eventState(event, t, 7))).toEqual(
      'soon open open finishing finishing over'.split(' '),
    );
    expect([eventState(event, 150, 6), eventState(event, 150, 7, true), eventState(event, null, 7)]).toEqual(
      range(3).map(() => 'hidden'),
    );
  });
});

describe('the examples on headsets', () => {
  it('comfort: a turn or teleport moves the head exactly where it should be', async () => {
    const { makeSnapTurn, headInWorld, placeHead, turnRig, canLand, vignette } = await code(
      'vr/comfort-locomotion/turning-teleport-and-vignette',
    );
    const turn = makeSnapTurn();
    expect([0.5, 0.8, 1, 0.5, 0.8, 0.2, -0.9, -1].map(turn)).toEqual([0, 30, 0, 0, 0, 0, -30, 0]);
    const random = chance(6);
    const r = (n: number) => (random() - 0.5) * n;
    for (let n = 0; n < 500; n++) {
      const rig = { x: r(100), z: r(100), yaw: r(720) };
      const head = { x: r(4), z: r(4) };
      const before = headInWorld(rig, head);
      const turned = turnRig(rig, head, 45);
      const after = headInWorld(turned, head);
      expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeLessThan(1e-9);
      expect(((((turned.yaw - rig.yaw) % 360) + 360) % 360).toFixed(6)).toBe('45.000000');
      const there = headInWorld(placeHead(rig, head, { x: 3, z: -8 }), head);
      expect(Math.hypot(there.x - 3, there.z + 8)).toBeLessThan(1e-9);
    }
    expect(headInWorld({ x: 0, z: 0, yaw: 90 }, { x: 0, z: 1 }).x).toBeCloseTo(1, 9); // forward turns to the right
    const sixty = headInWorld({ x: 0, z: 0, yaw: 60 }, { x: 1, z: 0 });
    const ahead = headInWorld({ x: 0, z: 0, yaw: 60 }, { x: 0, z: 1 });
    expect([ahead.x, ahead.z]).toEqual([expect.closeTo(Math.sqrt(0.75), 9), expect.closeTo(0.5, 9)]);
    expect([sixty.x, sixty.z]).toEqual([expect.closeTo(0.5, 9), expect.closeTo(-Math.sqrt(0.75), 9)]);
    const player = { height: 1.8, radius: 0.25 };
    const spot = { normalY: 1, headroom: 2.2, free: 0.5 };
    expect(canLand(spot, player)).toBe(true);
    for (const bad of [{ normalY: 0.8 }, { headroom: 1.85 }, { free: 0.3 }])
      expect(canLand({ ...spot, ...bad }, player)).toBe(false);
    const slope = (degrees: number) => canLand({ ...spot, normalY: Math.cos((degrees * Math.PI) / 180) }, player);
    expect([slope(29), slope(31)]).toEqual([true, false]);
    const after = (fps: number) => range(fps / 6).reduce((v) => vignette(v, 1.4, 1 / fps), 0);
    expect(after(72)).toBeCloseTo(after(120), 9);
    expect(after(72)).toBeGreaterThan(0.8);
    expect(range(300).reduce((v) => vignette(v, 0, 1 / 72), 1)).toBeLessThan(0.01);
    expect(range(300).reduce((v) => vignette(v, 9, 1 / 72, { strength: 0 }), 0)).toBe(0);
  });

  it('hands: ten noisy minutes without a drop, gaps are bridged, throws keep their speed', async () => {
    const { makeGrip, throwSpeed } = await code('vr/hands-interactions/grabs-that-hold');
    const random = chance(31);
    const grip = makeGrip();
    expect(grip(0.6, true, 1 / 72).event).toBeNull();
    expect(grip(0.8, true, 1 / 72)).toEqual({ holding: true, event: 'take' });
    let drops = 0;
    for (let n = 0; n < 72 * 600; n++) {
      // Noise about 0.6, with a single wrong reading now and then.
      const strength = random() < 0.01 ? 0.1 : 0.6 + (random() - 0.5) * 0.4;
      if (grip(strength, true, 1 / 72).event) drops++;
    }
    expect(drops).toBe(0);
    for (let n = 0; n < 20; n++) {
      for (let i = 0; i < 0.3 * 72; i++) expect(grip(0, false, 1 / 72)).toMatchObject({ holding: true, frozen: true });
      expect(grip(0.8, true, 1 / 72)).toEqual({ holding: true, event: null });
    }
    const events = range(72).map(() => grip(0, false, 1 / 72).event);
    expect(events.filter(Boolean)).toEqual(['put-down']);
    grip(0.9, true, 1 / 72);
    expect(
      range(10)
        .map(() => grip(0.1, true, 1 / 72).event)
        .filter(Boolean),
    ).toEqual(['throw']);

    // A steady throw with a millimetre of noise, where the fingers brake at the end.
    const samples = range(30).map((n) => {
      const t = n / 72;
      const x = 3 * Math.min(t, 0.36);
      return { t, x: x + (random() - 0.5) * 0.002, y: 1 + 2 * t, z: 0 };
    });
    const v = throwSpeed(samples);
    expect(Math.abs(v.x - 3)).toBeLessThan(0.15);
    expect(v.y).toBeCloseTo(2, 6);
    expect(throwSpeed([samples[0]])).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('input: names missing actions, double use and actions for one hand only', async () => {
    const { checkBindings } = await code('vr/input-mapping/actions-instead-of-buttons');
    const actions = { take: { set: 'foot', must: true }, turn: { set: 'foot' }, back: { set: 'menu', must: true } };
    const both = (what: string) => ['left', 'right'].map((h) => `/user/hand/${h}/input/${what}`);
    const good = { take: both('squeeze/value'), turn: both('thumbstick/x'), back: both('squeeze/click') };
    expect(checkBindings(actions, { touch: good })).toEqual([]); // the same button in two sets is fine
    expect(
      checkBindings(actions, {
        touch: { ...good, take: ['/user/hand/right/input/trigger/value'] },
        simple: { take: both('select/click'), turn: both('select/value'), fly: [] },
      }),
    ).toEqual([
      'touch: "take" needs the right hand',
      'simple: "fly" is not an action',
      'simple: /user/hand/left/input/select does "take" and "turn"',
      'simple: /user/hand/right/input/select does "take" and "turn"',
      'simple: no way to "back"',
    ]);
  });

  it('panels: sizes fit the published table, and hard ones are named', async () => {
    const { sizeFor, angleOf, hardToUse, steady } = await code('vr/spatial-ui/readable-at-any-distance');
    // The guide's own table: millimetres at 2 m and at 45 cm.
    for (const [degrees, distance, mm] of [
      [0.35, 2, 12.21],
      [0.4, 2, 13.97],
      [0.6, 2, 20.9],
      [0.75, 2, 26.2],
      [0.4, 0.45, 3.14],
      [0.8, 0.45, 6.3],
    ] as const)
      expect(Math.abs(sizeFor(degrees, distance) * 1000 - mm), `${degrees} at ${distance}`).toBeLessThan(0.06);
    expect(angleOf(sizeFor(0.7, 1.3), 1.3)).toBeCloseTo(0.7, 9);
    expect(Math.round(angleOf(0.022, 0.42))).toBe(3);
    const items = [
      { id: 'title', kind: 'text', size: 0.03, near: 1.5, far: 2 },
      { id: 'hint', kind: 'text', size: 0.012, near: 1.5, far: 2 },
      { id: 'ok', kind: 'target', size: 0.05, near: 1, far: 2 },
      { id: 'sign', kind: 'text', size: 0.3, near: 1, far: 5 },
    ];
    expect(hardToUse(items).map((l: string) => l.split(':')[0])).toEqual(['hint', 'ok', 'sign']);
    expect(hardToUse(items)[1]).toContain('make it 105 mm');
    // A trembling hand is calmed, a quick move arrives.
    const random = chance(13);
    let at = { x: 0, y: 0 };
    let most = 0;
    for (let n = 0; n < 500; n++) {
      at = steady(at, { x: (random() - 0.5) * 0.01, y: 0 }, 1 / 72);
      if (n > 50) most = Math.max(most, Math.abs(at.x));
    }
    expect(most).toBeLessThan(0.004);
    expect(range(20).reduce((a: Code) => steady(a, { x: 1, y: 0 }, 1 / 72), at).x).toBeGreaterThan(0.95);
    const across = range(20).reduce((a: Code) => steady(a, { x: 1, y: -1 }, 1 / 72), { x: 0, y: 0.2 });
    expect(across.y).toBeCloseTo(-1, 1);
  });

  it('frames: the budget by refresh rate, misses in a row, and what to cut', async () => {
    const { frameBudget, judgeFrames, overBudget } = await code('vr/standalone-performance/a-budget-for-every-frame');
    expect([72, 90, 120].map((hz) => Number(frameBudget(hz, { room: 0 }).toFixed(1)))).toEqual([13.9, 11.1, 8.3]);
    expect(frameBudget(72)).toBeCloseTo(11.11, 2);
    expect(frameBudget(72, { warp: true })).toBeCloseTo(22.22, 2);
    const fine = range(1000).map(() => 1000 / 72);
    expect(judgeFrames(fine, 72)).toEqual({ missedShare: 0, longest: 0, good: true });
    const twice = fine.map((f, n) => (n === 500 || n === 700 ? f * 1.5 : f));
    expect(judgeFrames(twice, 72)).toMatchObject({ longest: 1, good: true });
    expect(judgeFrames([...fine, 1000 / 18], 72)).toMatchObject({ longest: 3, good: false }); // one long one
    expect(judgeFrames([...fine, 20, 20, 20], 72)).toMatchObject({ longest: 3, good: false }); // three short ones
    const parts = [
      { name: 'crowd', draws: 180, triangles: 400_000 },
      { name: 'hall', draws: 90, triangles: 900_000 },
    ];
    expect(overBudget(parts, { draws: 200, triangles: 1_300_000 })).toEqual([
      { what: 'draws', by: 70, largest: 'crowd' },
    ]);
    expect(overBudget(parts, { draws: 300, triangles: 1_000_000 })).toEqual([
      { what: 'triangles', by: 300_000, largest: 'hall' },
    ]);
  });

  it('AR: an object follows its anchor when the map is corrected, and is put right quietly', async () => {
    const { offsetFrom, placeBy, anchorFor, correct } = await code('vr/augmented-reality/things-that-stay-in-place');
    const random = chance(19);
    const pose = () => ({ x: random() * 5, y: random() * 2, z: random() * 5, yaw: random() * 360 });
    for (let n = 0; n < 200; n++) {
      const [anchor, object] = [pose(), pose()];
      const offset = offsetFrom(anchor, object);
      const same = placeBy(anchor, offset);
      for (const k of ['x', 'y', 'z', 'yaw'] as const) expect(same[k]).toBeCloseTo(object[k], 9);
      // The map turns and moves as a whole: the distance to the anchor stays, and so does the angle.
      const moved = pose();
      const now = placeBy(moved, offset);
      expect(Math.hypot(now.x - moved.x, now.y - moved.y, now.z - moved.z)).toBeCloseTo(
        Math.hypot(object.x - anchor.x, object.y - anchor.y, object.z - anchor.z),
        9,
      );
      expect(now.yaw - moved.yaw).toBeCloseTo(object.yaw - anchor.yaw, 9);
    }
    const anchors = [
      { id: 'near', x: 1, y: 0, z: 0 },
      { id: 'far', x: 6, y: 0, z: 0 },
    ];
    expect(anchorFor(anchors, { x: 0, y: 0, z: 0 }).id).toBe('near');
    expect(anchorFor(anchors, { x: 20, y: 0, z: 0 })).toBeNull();
    expect(anchorFor([], { x: 0, y: 0, z: 0 })).toBeNull();
    expect(anchorFor(anchors, { x: 7, y: 0, z: 0 }).id).toBe('far');
    expect(anchorFor(anchors.toReversed(), { x: 0, y: 0, z: 0 }).id).toBe('near');
    const right = { x: 0.1, y: 0, z: 0, yaw: 0 };
    const zero = { x: 0, y: 0, z: 0, yaw: 0 };
    expect(correct(zero, right, false, 1 / 60)).toEqual({ pose: right, fade: false });
    expect(correct(zero, { ...right, x: 1 }, true, 1 / 60).fade).toBe(true);
    for (const k of ['x', 'y', 'z']) {
      const from = { ...zero, [k]: 7 };
      expect(correct(from, { ...zero, [k]: 7.1 }, true, 1 / 60).fade).toBe(false); // the gap, not the place
      expect(correct(from, { ...zero, [k]: 7.2 }, true, 1 / 60).fade).toBe(true);
    }
    let drawn: Code = zero;
    let frames = 0;
    for (; Math.abs(drawn.x - 0.1) > 1e-6 && frames < 1000; frames++) {
      const next = correct(drawn, right, true, 1 / 60).pose;
      expect(next.x - drawn.x).toBeLessThan(0.0011);
      drawn = next;
    }
    expect(frames).toBeGreaterThan(100); // two seconds for ten centimetres
    expect(frames).toBeLessThan(125);
  });

  it('spatial audio: level without a step, walls fade, danger gets the filter', async () => {
    const { levelAt, throughWalls, filtered } = await code('vr/spatial-audio/sounds-with-a-place');
    expect([0, 1, 2, 4, 25, 90].map((d) => levelAt(d))).toEqual([1, 1, 0.5, 0.25, 0, 0]);
    for (let d = 0; d < 26; d += 0.01) expect(Math.abs(levelAt(d) - levelAt(d + 0.01))).toBeLessThan(0.011);
    const open = { level: 1, cutoff: 20000 };
    let state = open;
    for (let n = 0; n < 72; n++) {
      const next = throughWalls(state, 0, 1 / 72);
      expect(20 * Math.log10(state.level / next.level)).toBeLessThan(3);
      state = next;
    }
    expect(state.level).toBeCloseTo(0.35, 3);
    expect(state.cutoff).toBeGreaterThan(799);
    expect(state.cutoff).toBeLessThan(810);
    expect(throughWalls(open, 1, 1)).toEqual(open);
    const sources = [
      { id: 'wind', gain: 1, distance: 2 },
      { id: 'step', gain: 0.5, distance: 20, danger: true },
      { id: 'bird', gain: 1, distance: 9 },
    ];
    expect(filtered(sources, 2)).toEqual(['step', 'wind']);
  });

  it('play space: nothing swings over the edge of an odd room', async () => {
    const { insideBy, unsafe, pullIn } = await code('vr/play-space-safety/nothing-out-of-reach');
    const at = (x: number, z: number) => ({ x, z });
    const room = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
    const corner = [at(-1.5, -1.5), at(1.5, -1.5), at(1.5, 0), at(0, 0), at(0, 1.5), at(-1.5, 1.5)];
    expect(insideBy(room, at(0, 0))).toBeCloseTo(1, 9);
    expect(insideBy(room, at(0.7, 0))).toBeCloseTo(0.3, 9);
    expect(insideBy(room, at(4, 5))).toBeCloseTo(-5, 9);
    expect(insideBy(corner, at(1, 1))).toBeLessThan(0); // the missing corner of the L
    expect(insideBy(corner, at(-0.75, -0.75))).toBeCloseTo(0.75, 9);
    // Against another way to tell inside from outside: the sum of the angles to the corners.
    const odd = [at(-2, -1), at(0.5, -2), at(2, 0.3), at(0.2, 0.1), at(1, 2), at(-1.5, 1.2)];
    const random = chance(23);
    for (let n = 0; n < 1000; n++) {
      const p = at(random() * 5 - 2.5, random() * 5 - 2.5);
      const sum = odd.reduce((all, a, i) => {
        const b = odd[(i + 1) % odd.length]!;
        const d = Math.atan2(b.z - p.z, b.x - p.x) - Math.atan2(a.z - p.z, a.x - p.x);
        return all + Math.atan2(Math.sin(d), Math.cos(d));
      }, 0);
      const nearest = Math.min(
        ...odd.flatMap((a, i) =>
          range(401).map((k) => {
            const b = odd[(i + 1) % odd.length]!;
            return Math.hypot(a.x + ((b.x - a.x) * k) / 400 - p.x, a.z + ((b.z - a.z) * k) / 400 - p.z);
          }),
        ),
      );
      const got = insideBy(odd, p);
      expect(got > 0).toBe(Math.abs(sum) > 3);
      expect(Math.abs(Math.abs(got) - nearest)).toBeLessThan(0.01);
    }
    const items = [
      { id: 'sword', x: 0.5, z: 0, swing: 0.5 },
      { id: 'cup', x: 0.6, z: 0 },
    ];
    expect(unsafe(room, items)).toEqual(['sword']);
    const pulled = pullIn(room, { id: 'gong', x: 3, z: 0, swing: 0.2 }, at(-0.4, 0));
    expect(insideBy(room, pulled)).toBeGreaterThanOrEqual(0.4);
    expect(pullIn(room, { id: 'bat', x: 3, z: 0, swing: 1.5 }, at(0, 0))).toBeNull();
  });

  it('VR accessibility: says what a seated or one-handed player cannot reach', async () => {
    const { liftFor, outOfReach, captionArrow } = await code('vr/accessibility/seated-one-handed-and-heard');
    expect([1.7, 1.6, 1.2, 0.5].map((e) => Number(liftFor(e).toFixed(2)))).toEqual([0, 0, 0.4, 0.8]);
    const things = [
      { id: 'lever', height: 1.3, forward: 0.4, side: 0.2, hands: 1 },
      { id: 'bow', height: 1.3, forward: 0.3, side: 0, hands: 2 },
      { id: 'shelf', height: 1.85, forward: 0.4, side: 0, hands: 1 },
      { id: 'coin', height: 0.05, forward: 0.3, side: 0.1, hands: 1 },
    ];
    const standing = { eye: 1.6, arm: 0.7, seated: false, hand: 'both' };
    expect(outOfReach(things, standing)).toEqual([{ id: 'coin', why: 'too far' }]); // that is what bending is for
    const seated = { eye: 1.2, arm: 0.7, seated: true, hand: 'left' };
    expect(outOfReach(things, seated).map((o: Code) => o.id)).toEqual(['bow', 'shelf', 'coin']);
    expect(outOfReach(things.slice(0, 3), { ...seated, hand: 'both' }, { lift: liftFor(1.2) })).toEqual([]);
    const low = [{ id: 'chest', height: 0.4, forward: 0.3, side: 0, hands: 1 }];
    expect(outOfReach(low, seated, { armFactor: 2 })).toEqual([{ id: 'chest', why: 'too low' }]);
    expect([0, 90, -90, 350, 190, 170].map((y) => captionArrow(0, y))).toEqual(
      'none right left none left right'.split(' '),
    );
    expect(captionArrow(350, 40)).toBe('right');
  });

  it('social: people too near fade for both, and a packed turn is exact', async () => {
    const { solidity, canMeet, packTurn, unpackTurn } = await code('vr/social-presence/people-near-you');
    expect([0.2, 0.4, 0.6, 0.8, 3].map((d) => Number(solidity(d).toFixed(6)))).toEqual([0, 0, 0.5, 1, 1]);
    expect(solidity(0.1, { friend: true })).toBe(1);
    const [a, b] = [
      { id: 'a', blocked: new Set(['b']) },
      { id: 'b', blocked: new Set() },
    ];
    expect([canMeet(a, b), canMeet(b, a), canMeet(b, { id: 'c', blocked: new Set() })]).toEqual([false, false, true]);
    const random = chance(17);
    let worst = 0;
    for (let n = 0; n < 10_000; n++) {
      const q = range(4).map(() => random() * 2 - 1);
      const size = Math.hypot(...q);
      const unit = q.map((v) => v / size);
      const packed = packTurn(unit);
      expect(packed.length).toBe(6);
      const back = unpackTurn(packed) as number[];
      // From the chord, since the angle of nearly equal turns is lost in the rounding of acos.
      const sign = back.reduce((s, v, i) => s + v * unit[i]!, 0) < 0 ? -1 : 1;
      const chord = Math.hypot(...back.map((v, i) => v * sign - unit[i]!));
      worst = Math.max(worst, (4 * Math.asin(chord / 2) * 180) / Math.PI);
    }
    expect(worst).toBeLessThan(0.01);
    expect(unpackTurn(packTurn([0, 0, 0, 1]))[3]).toBeCloseTo(1, 6);
  });

  it('store rules: draws but takes no input without focus, saves on leaving, closes once', async () => {
    const { makeXrSession } = await code('vr/store-requirements/pause-focus-and-quit');
    let saves = 0;
    const on = makeXrSession({ save: () => saves++ });
    expect(on('ready').calls).toEqual(['begin session']);
    const nothing = { draw: false, input: false, hands: false, simulate: false, sound: false };
    for (const state of ['idle', 'ready', 'synchronized', 'stopping', 'lossPending', 'exiting'])
      expect(makeXrSession({ save: () => {} })(state), state).toMatchObject(nothing);
    expect(on('synchronized')).toMatchObject({ draw: false, simulate: false });
    expect(on('visible')).toMatchObject({ draw: true, input: false, hands: false, simulate: false });
    expect(on('focused')).toMatchObject({ draw: true, input: true, hands: true, simulate: true });
    for (let n = 1; n <= 20; n++) {
      expect(on('visible')).toMatchObject({ draw: true, input: false, hands: false, simulate: false });
      expect(saves).toBe(n);
      on('focused');
    }
    expect(on('stopping').calls).toEqual(['end session']);
    expect(saves).toBe(21);
    expect(on('exiting').calls).toEqual(['close']);
    expect(on('lossPending').calls).toEqual([]);
    expect(() => on('constructor')).toThrow('unknown state');
    const match = makeXrSession({ online: true, save: () => {} });
    match('focused');
    expect(match('visible')).toMatchObject({ simulate: true, input: false });
  });

  it('replays: the same recording gives the same presses at 72, 90 and 120 Hz', async () => {
    const { player, makePokeButton, run } = await code('vr/headset-testing/replay-what-hands-did');
    const button = { x: 0, y: 1.2, z: -0.5 };
    // In and out three times, then a tremble inside, then a push from behind.
    const hand = (t: number) => {
      const z =
        t < 3
          ? -0.47 - 0.05 * Math.sin(Math.PI * (t % 1))
          : t < 4
            ? -0.512 - 0.002 * Math.sin(t * 40)
            : -0.7 + (t - 4) * 0.25;
      return { t, x: t >= 3.9 && t < 4.1 ? 0.2 : 0, y: 1.2, z, grip: 0 };
    };
    const samples = range(500).map((n) => hand(n / 100));
    const counts = [72, 90, 120].map((hz) => run(samples, hz, makePokeButton(button)));
    expect(counts.map((c) => c.length)).toEqual([4, 4, 4]);
    for (const i of range(4)) expect(Math.abs(counts[0]![i] - counts[2]![i])).toBeLessThan(0.03);
    expect(run(samples, 90, makePokeButton({ ...button, x: 0.5 }))).toEqual([]);
    const at = player([
      { t: 0, x: 0, y: 0, z: 0, grip: 0 },
      { t: 1, x: 2, y: 0, z: 0, grip: 1 },
      { t: 1, x: 3, y: 0, z: 0, grip: 1 },
      { t: 2, x: 5, y: 0, z: 0, grip: 0 },
    ]);
    expect([0.5, 1.5, 9, 0.25].map((t) => at(t).x)).toEqual([1, 4, 5, 0.5]);
    const twin = [0, 1].map((x) => ({ t: 1, x, y: 0, z: 0, grip: 0 }));
    expect(player(twin)(1).x).not.toBeNaN(); // two samples of the same moment
  });
});

it('every guide that says "tested" had its code run above', () => {
  expect(entries.filter((e) => e.evidence === 'tested' && !used.has(e.id)).map((e) => e.id)).toEqual([]);
});
