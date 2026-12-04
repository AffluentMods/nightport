// The City as an illustration: Nightport's logo come to life. Pure data, no DOM.
//
// - A project is a building on the waterfront. A project that has gone quiet stands just the same;
//   its windows are dark.
// - A chat is a block of floors in its project's building, oldest at the bottom: the more was said
//   in it, the more floors it has. Blocks step in as they rise, so a big project is a real tower.
// - A chat's lit windows say how recently it spoke (a fresh chat is bright, an old one has a light
//   or two, a very old one is dark). Their color is its model.
// - Memory is the sky: one star for every note the models can read.
//
// Deterministic: the same chats always draw the same city.
import type { CityWork, CityWorkChat } from '../../electron/shared/types';

/**
 * Window widths, biggest first. The biggest that lets the whole skyline fit the pane is used, down
 * to 10; past that the windows stay readable and the waterfront pans instead.
 */
export const SIZES = [
  { cellW: 12, winW: 6 },
  { cellW: 11, winW: 5 },
  { cellW: 10, winW: 5 },
  { cellW: 9, winW: 4 },
  { cellW: 7, winW: 3 },
  { cellW: 6, winW: 3 },
] as const;
const SMALLEST_TO_FIT = 10;

/** A window's cell and the window in it. Floors are taller than they are wide when the sky has room. */
export interface Size {
  cellW: number;
  cellH: number;
  winW: number;
  winH: number;
}

/** Where the skyline starts: the lighthouse and open water come first, as in the logo. */
export const LEFT_ZONE = 270;
export const RIGHT_MARGIN = 48;
/** The most floors one stack holds before a project grows a second wing. */
export const MAX_ROWS = 24;
const WALL = 7;
export const LOBBY = 10;
const HALF_LIFE = 10 * 86_400_000;

/** Floors for a chat: 3 for a new one, 5 at 5,000 words, 8 at 50,000, 10 at most. */
export function floorsOf(words: number): number {
  return Math.max(3, Math.min(10, 3 + Math.round(2.3 * Math.log10(1 + Math.max(0, words) / 500))));
}

/** 1 for a chat that spoke just now, halving every ten days. */
export function recency(lastAt: number, now: number): number {
  return Math.pow(0.5, Math.max(0, now - lastAt) / HALF_LIFE);
}

/** Share of a chat's windows that are lit: none once it has been quiet for about two months. */
export function litShare(lastAt: number, now: number): number {
  const r = recency(lastAt, now);
  return r < 0.02 ? 0 : 0.07 + 0.38 * r;
}

/** Window columns for a project: wider the more chats it holds (a long single chat is wider too). */
export function columnsOf(chats: number, words: number): number {
  if (chats >= 8) return 6;
  if (chats >= 4) return 5;
  if (chats >= 2 || words >= 5000) return 4;
  return 3;
}

export type Roof = 'cap' | 'slant' | 'penthouse' | 'antenna';

export interface SceneBlock {
  chat: CityWorkChat;
  /** In the scene, y down; (x, y) is its top left. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Every window it has, top-left corners, in the order they light up. */
  slots: [number, number][];
  /** How many are lit when it's idle. */
  lit: number;
}

export interface SceneBuilding {
  projectId: number;
  name: string;
  x: number;
  w: number;
  /** Its highest point (roof included). */
  top: number;
  /** Where its walls end and its roof begins, per wing: x, y (top of the wall), width. */
  wings: { x: number; y: number; w: number }[];
  blocks: SceneBlock[];
  roof: Roof;
  /** Which of the three facade blues. */
  tone: 0 | 1 | 2;
  lastAt: number;
  words: number;
}

export interface Scene {
  size: Size;
  buildings: SceneBuilding[];
  /** The whole scene's width; wider than the pane, it pans. */
  width: number;
  height: number;
  /** The waterline: buildings stand on it. */
  horizon: number;
  /** One per note in memory: x and y as shares of the pane, and whether it still waits for my OK. */
  stars: { x: number; y: number; r: number; waiting: boolean }[];
}

/** A small seeded generator (mulberry32): the same seed, the same city. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Plan {
  projectId: number;
  name: string;
  chats: CityWorkChat[];
  cols: number;
  /** Stacks of chats, each a list bottom to top; one unless the project is huge. */
  wings: CityWorkChat[][];
  rows: number;
  lastAt: number;
  words: number;
}

function plan(work: CityWork): Plan[] {
  const names = new Map(work.projects.map((p) => [p.id, p.name]));
  const groups = new Map<number, CityWorkChat[]>();
  for (const c of work.chats) groups.set(c.projectId, [...(groups.get(c.projectId) ?? []), c]);
  return [...groups.entries()].map(([projectId, list]) => {
    const chats = [...list].sort((a, b) => a.createdAt - b.createdAt || a.id - b.id);
    const words = chats.reduce((n, c) => n + c.words, 0);
    const total = chats.reduce((n, c) => n + floorsOf(c.words), 0);
    // A huge project grows wings: its chats in order, split into stacks of about equal height.
    const count = Math.max(1, Math.ceil(total / MAX_ROWS));
    const wings: CityWorkChat[][] = Array.from({ length: count }, () => []);
    let acc = 0;
    for (const c of chats) {
      wings[Math.min(count - 1, Math.floor((acc / total) * count))]!.push(c);
      acc += floorsOf(c.words);
    }
    const stacks = wings.filter((w) => w.length);
    return {
      projectId,
      name: names.get(projectId) ?? `Project ${projectId}`,
      chats,
      cols: columnsOf(chats.length, words),
      wings: stacks,
      rows: Math.max(...stacks.map((w) => w.reduce((n, c) => n + floorsOf(c.words), 0))),
      lastAt: Math.max(...chats.map((c) => c.lastAt)),
      words,
    };
  });
}

/**
 * The order along the waterfront: the biggest buildings toward the middle, small ones toward the
 * ends, with enough chance in it to look like a city and not a sorted chart.
 */
function waterfrontOrder(plans: Plan[]): Plan[] {
  const tallest = Math.max(1, ...plans.map((p) => p.rows));
  return plans
    .map((p) => {
      const rand = seeded(p.projectId * 7919 + 13);
      const side = rand() < 0.5 ? -1 : 1;
      const away = 1 - p.rows / tallest;
      return { p, score: side * (0.15 + away) + (rand() - 0.5) * 0.5 };
    })
    .sort((a, b) => a.score - b.score || a.p.projectId - b.p.projectId)
    .map((x) => x.p);
}

/** Stands the buildings along the waterfront at one window size. */
function place(plans: Plan[], size: Size, horizon: number, now: number): { buildings: SceneBuilding[]; end: number } {
  const { cellW, cellH, winW, winH } = size;
  const heights = plans.map((p) => p.rows * cellH).sort((a, b) => b - a);
  const landmark = heights[Math.min(1, heights.length - 1)] ?? 0;
  let x = LEFT_ZONE;
  const buildings: SceneBuilding[] = plans.map((p) => {
    const rand = seeded(p.projectId * 104_729 + 7);
    x += Math.round(5 + rand() * 9);
    const wingW = p.cols * cellW + WALL * 2;
    // Wings side by side, the tallest in the middle.
    const order = [...p.wings]
      .map((chats, i) => ({ chats, i, rows: chats.reduce((n, c) => n + floorsOf(c.words), 0) }))
      .sort((a, b) => b.rows - a.rows);
    const placed: typeof order = [];
    order.forEach((w, k) => (k % 2 ? placed.unshift(w) : placed.push(w)));
    const blocks: SceneBlock[] = [];
    const wings: SceneBuilding['wings'] = [];
    placed.forEach((wing, wi) => {
      const wx = x + wi * (wingW - 1);
      let y = horizon - LOBBY;
      wing.chats.forEach((chat, i) => {
        const rows = floorsOf(chat.words);
        // Step in a little every second block, never past a third of the width.
        const inset = Math.min(Math.floor(i / 2) * Math.round(cellW / 3), Math.floor(wingW / 6));
        const w = wingW - inset * 2;
        const h = rows * cellH;
        y -= h;
        const cols = Math.max(1, Math.floor((w - WALL * 2 + (cellW - winW)) / cellW));
        const left = wx + inset + Math.round((w - (cols * cellW - (cellW - winW))) / 2);
        const slots: [number, number][] = [];
        for (let r = 0; r < rows; r++)
          for (let c = 0; c < cols; c++) slots.push([left + c * cellW, y + r * cellH + Math.round((cellH - winH) / 2)]);
        // Shuffle, so the windows that are lit look lived in rather than filled in from a corner.
        const pick = seeded(chat.id * 2_654_435 + 11);
        for (let k = slots.length - 1; k > 0; k--) {
          const j = Math.floor(pick() * (k + 1));
          [slots[k], slots[j]] = [slots[j]!, slots[k]!];
        }
        const share = litShare(chat.lastAt, now);
        blocks.push({
          chat,
          x: wx + inset,
          y,
          w,
          h,
          slots,
          lit: share === 0 ? 0 : Math.max(1, Math.round(slots.length * share)),
        });
      });
      const last = blocks[blocks.length - 1]!;
      wings.push({ x: last.x, y, w: last.w });
    });
    const w = placed.length * (wingW - 1) + 1;
    const wallTop = Math.min(...wings.map((g) => g.y));
    const tall = p.rows * cellH;
    const roll = rand();
    const roof: Roof =
      tall >= landmark && p.rows > 12 ? 'antenna' : roll < 0.4 ? 'cap' : roll < 0.7 ? 'slant' : 'penthouse';
    const extra = roof === 'antenna' ? 44 : roof === 'cap' ? 5 : 14;
    const b: SceneBuilding = {
      projectId: p.projectId,
      name: p.name,
      x,
      w,
      top: wallTop - extra,
      wings,
      blocks,
      roof,
      tone: Math.floor(rand() * 3) as 0 | 1 | 2,
      lastAt: p.lastAt,
      words: p.words,
    };
    x += w;
    return b;
  });
  return { buildings, end: buildings.length ? x + RIGHT_MARGIN : LEFT_ZONE + RIGHT_MARGIN };
}

export function buildScene(
  work: CityWork,
  pane: { width: number; height: number },
  now: number,
  /** Where the waterline and the moon are, as shares of the pane's height and width. */
  at: { horizon?: number; moon?: number } = {},
): Scene {
  const height = Math.max(240, Math.round(pane.height));
  const horizon = Math.round(height * (at.horizon ?? 0.74));
  const moon = at.moon ?? 0.3;
  const plans = waterfrontOrder(plan(work));
  // The tallest building may take most of the sky, never all of it (its antenna needs room too).
  const room = horizon * 0.82 - LOBBY - 50;
  const tallest = Math.max(1, ...plans.map((p) => p.rows));
  // A floor is as tall as the sky allows, between a squat 0.85 and a slender 1.7 of its width; the
  // window keeps its own shape.
  const sized = (w: { cellW: number; winW: number }): Size => {
    const cellH = Math.max(Math.round(w.cellW * 0.85), Math.min(Math.round(w.cellW * 1.7), Math.floor(room / tallest)));
    return { ...w, cellH, winH: Math.max(3, Math.min(cellH - (w.cellW - w.winW) + 1, Math.round(w.winW * 1.6))) };
  };
  const fitsSky = SIZES.map(sized).filter((z) => tallest * z.cellH <= room);
  const candidates = fitsSky.length ? fitsSky : [sized(SIZES[SIZES.length - 1]!)];
  // The biggest windows that show the whole waterfront at once; if none does, the biggest, and it pans.
  let size = candidates[0]!;
  let { buildings, end } = place(plans, size, horizon, now);
  for (const z of candidates) {
    if (z.cellW < SMALLEST_TO_FIT) break;
    const tried = place(plans, z, horizon, now);
    if (tried.end <= pane.width) {
      size = z;
      ({ buildings, end } = tried);
      break;
    }
  }

  // A short skyline sits in the middle of the water that's left; a long one pans.
  const spare = Math.round(pane.width) - end;
  if (spare > 0 && buildings.length) {
    const shift = Math.round(spare / 2);
    for (const b of buildings) {
      b.x += shift;
      for (const g of b.wings) g.x += shift;
      for (const blk of b.blocks) {
        blk.x += shift;
        for (const s of blk.slots) s[0] += shift;
      }
    }
  }
  const width = Math.max(Math.round(pane.width), end);

  // Memory: a star per note, the same sky every time. Notes waiting for my OK are amber.
  const total = Math.min(140, work.memory.approved + work.memory.pending);
  const sky = seeded(20_261_119);
  const stars: Scene['stars'] = [];
  for (let i = 0; i < total; i++) {
    let sx = 0;
    let sy = 0;
    for (let tries = 0; tries < 6; tries++) {
      sx = 0.03 + sky() * 0.94;
      sy = 0.04 + sky() * 0.4;
      // Leave the moon alone.
      if (Math.hypot(sx - moon, (sy - 0.17) * 1.6) > 0.07) break;
    }
    stars.push({ x: sx, y: sy, r: 0.9 + sky() * 0.9, waiting: i >= Math.min(140, work.memory.approved) });
  }
  return { size, buildings, width, height, horizon, stars };
}

/** A project name, shortened to fit a label. */
export function shortName(name: string, max = 20): string {
  return name.length > max ? `${name.slice(0, max - 1).trimEnd()}…` : name;
}

/**
 * Where each building's name goes under the pier: in the first of two rows where it doesn't run
 * into the name before it. A name with no room is left out (hovering the building shows it).
 */
export function labelRows(buildings: readonly SceneBuilding[], charW = 6.7): Map<number, { row: 0 | 1; text: string }> {
  const out = new Map<number, { row: 0 | 1; text: string }>();
  const ends = [-Infinity, -Infinity];
  for (const b of buildings) {
    const text = shortName(b.name);
    const half = (text.length * charW) / 2 + 7;
    const mid = b.x + b.w / 2;
    const row = ends[0]! <= mid - half ? 0 : ends[1]! <= mid - half ? 1 : null;
    if (row === null) continue;
    ends[row] = mid + half;
    out.set(b.projectId, { row, text });
  }
  return out;
}
