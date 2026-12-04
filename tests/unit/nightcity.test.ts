import { describe, expect, it } from 'vitest';
import type { CityWork, CityWorkChat, ProviderId } from '../../electron/shared/types';
import {
  LEFT_ZONE,
  LOBBY,
  MAX_ROWS,
  buildScene,
  columnsOf,
  floorsOf,
  labelRows,
  litShare,
  shortName,
} from '../../src/nightcity/scene';

// The City as an illustration: every project a building on the waterfront, every chat a block of
// floors in it, lit by how recently it spoke.

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 19);
const PANE = { width: 1330, height: 890 };

function work(extra: CityWorkChat[] = [], notes = { approved: 13, pending: 2, global: 13 }): CityWork {
  let id = 0;
  const mk = (projectId: number, words: number, provider: ProviderId, daysAgo: number): CityWorkChat => ({
    id: ++id,
    projectId,
    title: `Chat ${id}`,
    provider,
    model: null,
    createdAt: NOW - (daysAgo + 1) * DAY,
    lastAt: NOW - daysAgo * DAY,
    words,
    messages: 10,
    tokens: 0,
    starred: false,
    groupId: null,
    role: null,
    memories: 0,
  });
  const chats = [
    mk(1, 42000, 'claude', 40),
    mk(1, 88000, 'claude', 30),
    mk(1, 9000, 'codex', 22),
    mk(1, 15000, 'claude', 12),
    mk(1, 26000, 'claude', 3),
    mk(1, 6500, 'claude', 0),
    mk(2, 12000, 'claude', 18),
    mk(2, 7000, 'codex', 9),
    mk(3, 31000, 'claude', 26),
    ...Array.from({ length: 11 }, (_, i) =>
      mk(4 + i, 300 + i * 2500, (['claude', 'gemini', 'ollama'] as const)[i % 3]!, i * 9),
    ),
    ...extra,
  ];
  return {
    projects: Array.from({ length: 20 }, (_, i) => ({ id: i + 1, name: `Project ${i + 1}` })),
    chats,
    links: [],
    memory: notes,
  };
}

describe('the City scene', () => {
  const w = work();
  const scene = buildScene(w, PANE, NOW);

  it('gives a chat more floors the more was said, within bounds', () => {
    expect(floorsOf(0)).toBe(3);
    expect(floorsOf(5000)).toBeGreaterThan(floorsOf(300));
    expect(floorsOf(50_000)).toBeGreaterThan(floorsOf(5000));
    expect(floorsOf(50_000_000)).toBe(10);
    expect(columnsOf(1, 300)).toBeLessThan(columnsOf(1, 9000));
    expect(columnsOf(9, 0)).toBeGreaterThan(columnsOf(4, 0));
  });

  it('lights a fresh chat brightly, an old one barely, and one quiet for two months not at all', () => {
    expect(litShare(NOW, NOW)).toBeCloseTo(0.45);
    expect(litShare(NOW - 30 * DAY, NOW)).toBeGreaterThan(0.07);
    expect(litShare(NOW - 30 * DAY, NOW)).toBeLessThan(litShare(NOW - 3 * DAY, NOW));
    expect(litShare(NOW - 70 * DAY, NOW)).toBe(0);
    const block = (id: number) => scene.buildings.flatMap((b) => b.blocks).find((k) => k.chat.id === id)!;
    expect(block(6).lit).toBeGreaterThan(block(1).lit);
    // Chat 20 last spoke 90 days ago: dark.
    expect(block(20).lit).toBe(0);
    expect(block(6).lit).toBeLessThanOrEqual(block(6).slots.length);
  });

  it('stands one building per project, with a block for every chat, oldest at the bottom', () => {
    expect(scene.buildings).toHaveLength(14);
    expect(scene.buildings.flatMap((b) => b.blocks)).toHaveLength(w.chats.length);
    const two = scene.buildings.find((b) => b.projectId === 2)!;
    expect(two.blocks.map((k) => k.chat.id)).toEqual([7, 8]);
    expect(two.blocks[0]!.y).toBeGreaterThan(two.blocks[1]!.y);
    // Blocks sit on each other, on the ground floor, on the waterline.
    expect(two.blocks[0]!.y + two.blocks[0]!.h).toBe(scene.horizon - LOBBY);
    expect(two.blocks[1]!.y + two.blocks[1]!.h).toBe(two.blocks[0]!.y);
  });

  it('keeps every window inside its block, and no two buildings touching', () => {
    for (const b of scene.buildings)
      for (const k of b.blocks)
        for (const [x, y] of k.slots) {
          expect(x).toBeGreaterThanOrEqual(k.x);
          expect(x + scene.size.winW).toBeLessThanOrEqual(k.x + k.w);
          expect(y).toBeGreaterThanOrEqual(k.y);
          expect(y + scene.size.winH).toBeLessThanOrEqual(k.y + k.h);
        }
    const sorted = [...scene.buildings].sort((a, b) => a.x - b.x);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i]!.x).toBeGreaterThan(sorted[i - 1]!.x + sorted[i - 1]!.w);
    expect(sorted[0]!.x).toBeGreaterThanOrEqual(LEFT_ZONE);
  });

  it('fits the whole waterfront in the pane when it can, under the sky', () => {
    expect(scene.width).toBe(PANE.width);
    for (const b of scene.buildings) {
      expect(b.x + b.w).toBeLessThanOrEqual(PANE.width);
      expect(b.top).toBeGreaterThan(0);
    }
    expect(scene.size.cellW).toBeGreaterThanOrEqual(10);
  });

  it('pans instead of shrinking the windows past reading when there are many projects', () => {
    let id = 1000;
    const many = Array.from({ length: 60 }, (_, i) => ({
      ...w.chats[9]!,
      id: ++id,
      projectId: 100 + i,
      words: 2000 + i * 300,
    }));
    const wide = buildScene(work(many), PANE, NOW);
    expect(wide.buildings).toHaveLength(74);
    expect(wide.width).toBeGreaterThan(PANE.width);
    expect(wide.size.cellW).toBeGreaterThanOrEqual(10);
  });

  it('grows a huge project sideways into wings instead of past the sky', () => {
    let id = 2000;
    const long = Array.from({ length: 30 }, (_, i) => ({
      ...w.chats[0]!,
      id: ++id,
      projectId: 50,
      createdAt: NOW - (60 - i) * DAY,
    }));
    const s = buildScene(work(long), PANE, NOW);
    const big = s.buildings.find((b) => b.projectId === 50)!;
    expect(big.wings.length).toBeGreaterThan(1);
    expect(big.blocks).toHaveLength(30);
    for (const g of big.wings) expect(s.horizon - LOBBY - g.y).toBeLessThanOrEqual((MAX_ROWS + 10) * s.size.cellH);
    expect(big.top).toBeGreaterThan(0);
  });

  it('is the same city every time', () => {
    const again = buildScene(work(), PANE, NOW);
    expect(again.buildings.map((b) => [b.projectId, b.x, b.top, b.roof, b.tone])).toEqual(
      scene.buildings.map((b) => [b.projectId, b.x, b.top, b.roof, b.tone]),
    );
    expect(again.stars).toEqual(scene.stars);
  });

  it('puts a star in the sky for every note in memory, amber for the ones waiting', () => {
    expect(scene.stars).toHaveLength(15);
    expect(scene.stars.filter((s) => s.waiting)).toHaveLength(2);
    expect(buildScene(work([], { approved: 500, pending: 0, global: 0 }), PANE, NOW).stars).toHaveLength(140);
  });

  it('names buildings on the water in two rows, never one name over another', () => {
    const rows = labelRows(scene.buildings);
    expect(rows.size).toBeGreaterThan(10);
    const placed = [...scene.buildings]
      .sort((a, b) => a.x - b.x)
      .filter((b) => rows.has(b.projectId))
      .map((b) => ({
        mid: b.x + b.w / 2,
        half: (rows.get(b.projectId)!.text.length * 6.7) / 2,
        row: rows.get(b.projectId)!.row,
      }));
    for (const row of [0, 1]) {
      const inRow = placed.filter((p) => p.row === row);
      for (let i = 1; i < inRow.length; i++)
        expect(inRow[i]!.mid - inRow[i]!.half).toBeGreaterThan(inRow[i - 1]!.mid + inRow[i - 1]!.half);
    }
    expect(shortName('A very long project name indeed')).toHaveLength(20);
  });

  it('draws only the lighthouse and the water for a city with no chats yet', () => {
    const empty = buildScene(
      { projects: [], chats: [], links: [], memory: { approved: 0, pending: 0, global: 0 } },
      PANE,
      NOW,
    );
    expect(empty.buildings).toEqual([]);
    expect(empty.stars).toEqual([]);
    expect(empty.width).toBe(PANE.width);
  });
});
