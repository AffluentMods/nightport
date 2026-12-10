// Where each node of the knowledge graph sits on the Map, a brain seen from above: two
// hemispheres, and each sidebar folder (or a project outside any folder) gets its own region of
// them, sized by what it holds, the same way the Brain's core does (brainLayout.ts splitRegions).
// Inside a region the project sits at the middle, chats close round it, docs and notes further
// out, changed files anywhere. A light simulation then only settles small overlaps and lets nodes
// be dragged.
//
// It's deterministic: the regions and spots are seeded by ids, so a refresh lands the same way.
import type { GraphEdge, GraphEdgeKind, GraphNode } from '../../electron/shared/types';
import { seeded, splitRegions, type RegionEntry, type Vec3 } from '../brain/brainLayout';

export interface SimNode {
  id: string;
  node: GraphNode;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  /** Pinned while dragged. */
  fx: number | null;
  fy: number | null;
  /** The project hub it gathers round, as an index into nodes (-1: none). */
  hub: number;
  /** Its lobe (an index into Layout.lobes, -1: none). */
  lobe: number;
  /** Its place in its region, which the simulation keeps it near. */
  tx: number;
  ty: number;
}

export interface SimLink {
  s: number;
  t: number;
  kind: GraphEdgeKind;
  len: number;
  k: number;
}

/** A region of the brain: a sidebar folder, or a project that isn't in one. */
export interface Lobe {
  key: string;
  label: string;
  /** The folder's color; null for a project's own lobe. */
  color: string | null;
  x: number;
  y: number;
  /** -1 left hemisphere, 1 right. */
  side: -1 | 1;
  weight: number;
}

/** The brain's outline: two hemispheres, each an egg (wider at the back), with a fissure between. */
export interface BrainShape {
  /** Half the width of one hemisphere. */
  rx: number;
  /** Half its height. */
  ry: number;
  /** The gap between the hemispheres, at the middle. */
  gap: number;
}

const LEN: Record<GraphEdgeKind, number> = {
  in: 80,
  filed: 150,
  of: 30,
  links: 60,
  tagged: 50,
  about: 100,
  changed: 40,
  handoff: 100,
  compare: 70,
  helper: 60,
  taught: 36,
};

/** How strongly a kind of link pulls (a folder is a loose grouping, a chat's notes are tight). */
const PULL: Partial<Record<GraphEdgeKind, number>> = { filed: 0.04, about: 0.25, handoff: 0.2 };

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

/** A node's radius in world units. */
export function radiusOf(n: GraphNode): number {
  switch (n.type) {
    case 'project':
      return Math.min(30, 13 + Math.sqrt(n.size) * 2);
    case 'chat':
      return Math.min(16, 5 + Math.sqrt(n.size) / 13);
    case 'doc':
      return Math.min(10, 4.5 + Math.log10(1 + n.size) * 1.4);
    case 'note':
      return Math.min(9, 3.8 + Math.log10(1 + n.size) * 1.2 + (n.degree ?? 0) * 0.2);
    case 'file':
      return Math.min(7, 3 + Math.sqrt(n.size) * 0.8);
    case 'tag':
      return Math.min(8, 3.2 + Math.sqrt(n.size));
    case 'memory':
      return 4;
    case 'folder':
      return 7;
  }
}

/**
 * How far a point is inside a hemisphere: < 1 inside, > 1 outside. The hemisphere is an egg, a bit
 * fuller at the back (+y) as a brain is.
 */
export function insideHemisphere(shape: BrainShape, side: -1 | 1, x: number, y: number): number {
  const cx = side * (shape.rx + shape.gap / 2);
  const ry = shape.ry;
  const egg = 1 + 0.12 * (y / ry);
  const dx = (x - cx) / (shape.rx * egg);
  const dy = y / ry;
  return dx * dx + dy * dy;
}

export class Layout {
  nodes: SimNode[] = [];
  links: SimLink[] = [];
  lobes: Lobe[] = [];
  index = new Map<string, number>();
  shape: BrainShape = { rx: 300, ry: 380, gap: 26 };
  alpha = 1;
  private readonly cell = 80;

  constructor(nodes: GraphNode[], edges: GraphEdge[], prior?: Map<string, { x: number; y: number }>) {
    this.set(nodes, edges, prior);
  }

  /** New data: keeps the positions of nodes it already had. */
  set(nodes: GraphNode[], edges: GraphEdge[], prior?: Map<string, { x: number; y: number }>): void {
    const old = prior ?? new Map(this.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
    this.index = new Map(nodes.map((n, i) => [n.id, i]));
    const adj = new Map<string, string[]>();
    for (const e of edges) {
      adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]);
      adj.set(e.to, [...(adj.get(e.to) ?? []), e.from]);
    }
    const byId = (id: string) => nodes[this.index.get(id) ?? -1];

    // Each node's lobe: its folder; else its project's folder or the project itself; else that of
    // what it links to.
    const lobeKey = (n: GraphNode | undefined, depth = 0): string | null => {
      if (!n) return null;
      if (n.folder !== undefined) return `fo:${n.folder}`;
      if (n.type === 'project') return n.id;
      if (n.project !== undefined) {
        const p = byId(`p:${n.project}`);
        if (p) return lobeKey(p, depth + 1);
      }
      if (depth > 0) return null;
      for (const o of adj.get(n.id) ?? []) {
        const k = lobeKey(byId(o), depth + 1);
        if (k) return k;
      }
      return null;
    };
    const keys = nodes.map((n) => lobeKey(n));

    // The brain's size follows what it holds.
    const area = nodes.reduce((s, n) => s + Math.PI * (radiusOf(n) + 14) ** 2, 0);
    const rx = Math.max(220, Math.sqrt(area / (2 * Math.PI * 1.3)) * 1.25);
    this.shape = { rx, ry: rx * 1.3, gap: Math.max(20, rx * 0.07) };

    // Points spread evenly through both hemispheres, a little inside the outline.
    const points: Vec3[] = [];
    const rand = seeded('map-points');
    const S = this.shape;
    for (let tries = 0; points.length < 2600 && tries < 20000; tries++) {
      const side: -1 | 1 = rand() < 0.5 ? -1 : 1;
      const x = side * (S.gap / 2 + rand() * S.rx * 2.2);
      const y = (rand() * 2 - 1) * S.ry * 1.15;
      if (insideHemisphere(S, side, x, y) > 0.78 || side * x < S.gap / 2 + 8) continue;
      points.push({ x, y, z: 0 });
    }

    // A region per lobe, biggest first, and one for what belongs to none (memory, loose notes).
    const weights = new Map<string, number>();
    keys.forEach((k, i) => {
      const key = k ?? 'loose';
      weights.set(key, (weights.get(key) ?? 0) + (radiusOf(nodes[i]!) + 14) ** 2);
    });
    const entries: RegionEntry[] = [...weights]
      .filter(([k]) => k !== 'loose')
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .map(([k, w], idx) => ({
        key: k,
        name: byId(k)?.label ?? k,
        weight: w,
        // The biggest starts at the front of the left half.
        prefer: idx === 0 ? (p: Vec3) => -p.y - p.x * 0.3 : undefined,
      }));
    if (weights.has('loose')) entries.push({ key: 'loose', name: 'Notes', weight: weights.get('loose')! });
    const regions = splitRegions(points, entries);

    this.lobes = [];
    const lobeIndex = new Map<string, number>();
    for (const r of regions) {
      if (r.key === 'loose') continue;
      const n = byId(r.key);
      lobeIndex.set(r.key, this.lobes.length);
      this.lobes.push({
        key: r.key,
        label: n?.label ?? r.key,
        color: n?.color ?? null,
        x: r.hub.x,
        y: r.hub.y,
        side: r.hub.x < 0 ? -1 : 1,
        weight: weights.get(r.key) ?? 0,
      });
    }

    // Each region's nodes on its points: the project (or folder) at the middle, chats close round
    // it, docs and notes further out, changed files anywhere; never closer than their sizes allow.
    const spot = new Map<string, { x: number; y: number }>();
    // Placed nodes in a grid of 80-unit cells, so checking a spot looks only at its neighbours.
    const cells = new Map<string, { x: number; y: number; r: number }[]>();
    const cellKey = (x: number, y: number) => `${Math.floor(x / 80)},${Math.floor(y / 80)}`;
    const take = (x: number, y: number, r: number) => {
      const k = cellKey(x, y);
      const list = cells.get(k);
      if (list) list.push({ x, y, r });
      else cells.set(k, [{ x, y, r }]);
    };
    const free = (x: number, y: number, need: number) => {
      const cx = Math.floor(x / 80);
      const cy = Math.floor(y / 80);
      for (let ox = -1; ox <= 1; ox++)
        for (let oy = -1; oy <= 1; oy++)
          for (const t of cells.get(`${cx + ox},${cy + oy}`) ?? [])
            if (Math.hypot(t.x - x, t.y - y) < t.r + need) return false;
      return true;
    };
    const RING: Partial<Record<GraphNode['type'], number>> = {
      chat: 0.45,
      doc: 0.65,
      note: 0.75,
      tag: 0.75,
      memory: 0.6,
    };
    const ORDER: GraphNode['type'][] = ['folder', 'project', 'chat', 'doc', 'note', 'tag', 'memory', 'file'];
    const nearerElsewhere = (own: (typeof regions)[number], p: Vec3) => {
      const mine = Math.hypot(p.x - own.hub.x, p.y - own.hub.y);
      return regions.some((o) => o !== own && Math.hypot(p.x - o.hub.x, p.y - o.hub.y) < mine);
    };
    for (const r of regions) {
      const pick = seeded(`map-region:${r.key}`);
      const mine = nodes
        .filter((_, i) => (keys[i] ?? 'loose') === r.key)
        .sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type) || (a.id < b.id ? -1 : 1));
      let hubTaken = false;
      for (const n of mine) {
        const rad = radiusOf(n);
        if (!hubTaken && (n.type === 'project' || n.type === 'folder') && r.key === n.id) {
          spot.set(n.id, r.hub);
          take(r.hub.x, r.hub.y, rad);
          hubTaken = true;
          continue;
        }
        const ring = RING[n.type];
        let gap = 10;
        let best: Vec3 | null = null;
        for (let attempt = 0; attempt < 6 && !best; attempt++, gap *= 0.6) {
          let bestScore = Infinity;
          for (const p of r.points) {
            if (!free(p.x, p.y, rad + gap)) continue;
            // A chat stays nearer its own project than any other, so it reads as that project's.
            if (n.type === 'chat' && nearerElsewhere(r, p)) continue;
            const score =
              ring === undefined
                ? pick()
                : Math.abs(Math.hypot(p.x - r.hub.x, p.y - r.hub.y) - ring * r.reach) + pick() * 0.25 * r.reach;
            if (score < bestScore) {
              bestScore = score;
              best = p;
            }
          }
        }
        // No free spot: the nearest point to its own middle that is still its own.
        let at = best;
        if (!at) {
          let d = Infinity;
          for (const p of r.points) {
            if (n.type === 'chat' && nearerElsewhere(r, p)) continue;
            const pd = Math.hypot(p.x - r.hub.x, p.y - r.hub.y);
            if (pd > rad && pd < d) {
              d = pd;
              at = p;
            }
          }
        }
        at ??= r.hub;
        spot.set(n.id, at);
        take(at.x, at.y, rad);
      }
    }

    this.nodes = nodes.map((n, i) => {
      const k = keys[i];
      const lobe = k ? (lobeIndex.get(k) ?? -1) : -1;
      const project = n.type === 'project' ? n.id : n.project !== undefined ? `p:${n.project}` : null;
      const at = spot.get(n.id) ?? { x: 0, y: 0 };
      // A node dragged or placed before keeps its place until the simulation brings it home.
      const start = old.get(n.id) ?? at;
      return {
        id: n.id,
        node: n,
        x: start.x,
        y: start.y,
        vx: 0,
        vy: 0,
        r: radiusOf(n),
        fx: null,
        fy: null,
        hub: project && project !== n.id ? (this.index.get(project) ?? -1) : -1,
        lobe,
        tx: at.x,
        ty: at.y,
      };
    });
    const deg = new Map<string, number>();
    for (const e of edges) for (const k of [e.from, e.to]) deg.set(k, (deg.get(k) ?? 0) + 1);
    this.links = [];
    for (const e of edges) {
      const s = this.index.get(e.from);
      const t = this.index.get(e.to);
      if (s === undefined || t === undefined) continue;
      const len = LEN[e.kind] + (this.nodes[s]!.r + this.nodes[t]!.r) * 0.8;
      // Links pull gently: each node already has its place; they only give a drag some give.
      const k = (0.25 * (PULL[e.kind] ?? 0.7)) / Math.min(deg.get(e.from) ?? 1, deg.get(e.to) ?? 1, 6);
      this.links.push({ s, t, kind: e.kind, len, k });
    }
    // A warm start when most of it was already placed: new nodes find their place, the rest hold.
    this.alpha = 0.3;
  }

  /** One step of the simulation. Returns false once it has settled. */
  tick(): boolean {
    if (this.alpha < 0.004) return false;
    const a = this.alpha;
    const N = this.nodes;
    // Links pull toward their length; the lighter end moves more.
    for (const l of this.links) {
      const s = N[l.s]!;
      const t = N[l.t]!;
      let dx = t.x - s.x;
      let dy = t.y - s.y;
      const d = Math.hypot(dx, dy) || 0.01;
      const f = ((d - l.len) / d) * l.k * a;
      dx *= f;
      dy *= f;
      const ws = s.r * s.r;
      const wt = t.r * t.r;
      const bt = ws / (ws + wt);
      t.vx -= dx * bt;
      t.vy -= dy * bt;
      s.vx += dx * (1 - bt);
      s.vy += dy * (1 - bt);
    }
    // Near repulsion and collisions, through a grid.
    const cell = this.cell;
    const grid = new Map<number, number[]>();
    const key = (cx: number, cy: number) => cx * 73856093 + cy * 19349663;
    N.forEach((n, i) => {
      const k = key(Math.floor(n.x / cell), Math.floor(n.y / cell));
      const list = grid.get(k);
      if (list) list.push(i);
      else grid.set(k, [i]);
    });
    for (let i = 0; i < N.length; i++) {
      const n = N[i]!;
      const cx = Math.floor(n.x / cell);
      const cy = Math.floor(n.y / cell);
      for (let ox = -1; ox <= 1; ox++)
        for (let oy = -1; oy <= 1; oy++) {
          const list = grid.get(key(cx + ox, cy + oy));
          if (!list) continue;
          for (const j of list) {
            if (j <= i) continue;
            const m = N[j]!;
            let dx = m.x - n.x;
            let dy = m.y - n.y;
            let d2 = dx * dx + dy * dy;
            if (d2 === 0) {
              dx = (hash(n.id + m.id) - 0.5) * 0.1;
              dy = (hash(m.id + n.id) - 0.5) * 0.1;
              d2 = dx * dx + dy * dy;
            }
            const d = Math.sqrt(d2);
            if (d > cell * 1.5) continue;
            let f = (700 * a) / Math.max(d2, 40);
            const min = n.r + m.r + 5;
            if (d < min) f += ((min - d) / d) * 0.5;
            const wx = (dx / d) * f;
            const wy = (dy / d) * f;
            n.vx -= wx;
            n.vy -= wy;
            m.vx += wx;
            m.vy += wy;
          }
        }
    }
    // Toward its own place in its region; held inside its hemisphere.
    const S = this.shape;
    for (const n of N) {
      n.vx += (n.tx - n.x) * 0.25 * a;
      n.vy += (n.ty - n.y) * 0.25 * a;
      const side: -1 | 1 = n.tx < 0 ? -1 : 1;
      const out = insideHemisphere(S, side, n.x, n.y);
      if (out > 0.86) {
        // Back toward the hemisphere's middle, harder the further out.
        const cx = side * (S.rx + S.gap / 2);
        const push = Math.min(0.2, (out - 0.86) * 0.25);
        n.vx += (cx - n.x) * push;
        n.vy += -n.y * push;
      }
      // Never across the fissure.
      const edge = side * (S.gap / 2 + n.r);
      if (side * n.x < side * edge) n.vx += (edge - n.x) * 0.3;
    }
    for (const n of N) {
      if (n.fx !== null && n.fy !== null) {
        n.x = n.fx;
        n.y = n.fy;
        n.vx = n.vy = 0;
        continue;
      }
      n.vx *= 0.6;
      n.vy *= 0.6;
      const v = Math.hypot(n.vx, n.vy);
      if (v > 40) {
        n.vx *= 40 / v;
        n.vy *= 40 / v;
      }
      n.x += n.vx;
      n.y += n.vy;
    }
    this.alpha *= 0.985;
    return true;
  }

  /** Runs to rest (reduced motion, tests). */
  settle(max = 600): void {
    for (let i = 0; i < max && this.tick(); i++);
  }

  reheat(to = 0.25): void {
    this.alpha = Math.max(this.alpha, to);
  }

  /** Where a lobe's members are now: their middle, for its label. */
  lobeCenter(i: number): { x: number; y: number; n: number } {
    let x = 0;
    let y = 0;
    let n = 0;
    for (const s of this.nodes)
      if (s.lobe === i) {
        x += s.x;
        y += s.y;
        n++;
      }
    return n ? { x: x / n, y: y / n, n } : { x: this.lobes[i]!.x, y: this.lobes[i]!.y, n: 0 };
  }

  bounds(filter?: (n: SimNode) => boolean): { x0: number; y0: number; x1: number; y1: number } | null {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const n of this.nodes) {
      if (filter && !filter(n)) continue;
      x0 = Math.min(x0, n.x - n.r);
      y0 = Math.min(y0, n.y - n.r);
      x1 = Math.max(x1, n.x + n.r);
      y1 = Math.max(y1, n.y + n.r);
    }
    return x0 === Infinity ? null : { x0, y0, x1, y1 };
  }
}
