// Where the Brain's labels go on screen. Pure (no DOM), so it is unit-tested.
//
// Labels are placed most important first (the selected node, projects, chats that need the user,
// chats that are working, then the rest) into the first free of four spots beside their node:
// right, left, above, below. A spot is free when it is on screen and covers no other label and no
// node. A label with no free spot is not shown; hovering its node still names it. Project names
// must show: with no free spot they may cover a node, but never another label.

export interface LabelItem {
  id: string;
  /** The node's centre on screen. */
  x: number;
  y: number;
  /** The label's size. */
  w: number;
  h: number;
  /** Lower goes first. */
  priority: number;
  /** The node's own radius on screen, so the label clears it. */
  r: number;
  /** Shown even when every spot covers a node (never over another label): project names. */
  must?: boolean;
}

/** A node drawn on screen that no label may cover. */
export interface LabelObstacle {
  id: string;
  x: number;
  y: number;
  r: number;
}

export interface PlacedLabel {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  side: 'right' | 'left' | 'above' | 'below';
}

export interface LabelBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const GAP = 6;

const overlaps = (
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** Whether a circle touches a box. */
const touches = (o: LabelObstacle, b: { x: number; y: number; w: number; h: number }) => {
  const nx = Math.max(b.x, Math.min(o.x, b.x + b.w));
  const ny = Math.max(b.y, Math.min(o.y, b.y + b.h));
  return Math.hypot(o.x - nx, o.y - ny) < o.r + 1;
};

/** The four spots beside a node, in the order they are tried. */
export function spotsOf(it: LabelItem): PlacedLabel[] {
  const d = it.r + GAP;
  return [
    { id: it.id, side: 'right', x: it.x + d, y: it.y - it.h / 2, w: it.w, h: it.h },
    { id: it.id, side: 'left', x: it.x - d - it.w, y: it.y - it.h / 2, w: it.w, h: it.h },
    { id: it.id, side: 'above', x: it.x - it.w / 2, y: it.y - d - it.h, w: it.w, h: it.h },
    { id: it.id, side: 'below', x: it.x - it.w / 2, y: it.y + d, w: it.w, h: it.h },
  ];
}

/**
 * Places labels without overlaps. Obstacles are the nodes on screen (a label never covers one,
 * except its own node's centre is never inside its own label either, by the gap). `limit` caps how
 * many are shown so the picture stays calm.
 */
export function placeLabels(
  items: LabelItem[],
  obstacles: LabelObstacle[],
  bounds: LabelBounds,
  limit = Infinity,
  /** Boxes already used on screen (headings drawn first), which no label may cover. */
  taken: { x: number; y: number; w: number; h: number }[] = [],
): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  // The nodes in 64px cells, so a spot is checked only against the nodes near it.
  const CELL = 64;
  const cells = new Map<string, LabelObstacle[]>();
  let reach = 0;
  for (const o of obstacles) {
    reach = Math.max(reach, o.r);
    const k = `${Math.floor(o.x / CELL)},${Math.floor(o.y / CELL)}`;
    const list = cells.get(k);
    if (list) list.push(o);
    else cells.set(k, [o]);
  }
  const blocked = (b: { x: number; y: number; w: number; h: number }) => {
    for (let cx = Math.floor((b.x - reach) / CELL); cx <= Math.floor((b.x + b.w + reach) / CELL); cx++)
      for (let cy = Math.floor((b.y - reach) / CELL); cy <= Math.floor((b.y + b.h + reach) / CELL); cy++)
        for (const o of cells.get(`${cx},${cy}`) ?? []) if (touches(o, b)) return true;
    return false;
  };
  const sorted = [...items].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  for (const it of sorted) {
    if (placed.length >= limit) break;
    for (const s of spotsOf(it)) {
      if (s.x < bounds.left || s.y < bounds.top || s.x + s.w > bounds.right || s.y + s.h > bounds.bottom) continue;
      if (placed.some((p) => overlaps(p, s)) || taken.some((t) => overlaps(t, s))) continue;
      if (blocked(s)) continue;
      placed.push(s);
      break;
    }
    // A name that must show takes the first spot clear of other labels, even over a node.
    if (it.must && !placed.some((p) => p.id === it.id)) {
      const s = spotsOf(it).find(
        (s) =>
          s.x >= bounds.left &&
          s.y >= bounds.top &&
          s.x + s.w <= bounds.right &&
          s.y + s.h <= bounds.bottom &&
          !placed.some((p) => overlaps(p, s)) &&
          !taken.some((t) => overlaps(t, s)),
      );
      if (s) placed.push(s);
    }
  }
  return placed;
}

/** A label's width for its text, without measuring the DOM (the app's 12px UI font). */
export const labelWidth = (text: string, bold = false) => Math.min(190, 16 + text.length * (bold ? 7 : 6.4));
