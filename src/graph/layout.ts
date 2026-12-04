// Where each node of the knowledge graph sits: a force layout of our own (no dependency), shaped
// like a brain seen from above. Two hemispheres; each of my sidebar folders is a lobe (its chats,
// their projects, docs and files gather there), and projects outside any folder get lobes of their
// own. Lobes are shared out between the hemispheres so both fill evenly.
//
// It's deterministic (start positions come from each id's hash), and a node already placed starts
// where it was, so a refresh settles instead of reshuffling.
import type { GraphEdge, GraphEdgeKind, GraphNode } from '../../electron/shared/types';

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

    // Lobes, biggest first, shared between the hemispheres so each holds about half; within one,
    // spread front to back.
    const weights = new Map<string, number>();
    keys.forEach((k, i) => {
      if (k) weights.set(k, (weights.get(k) ?? 0) + radiusOf(nodes[i]!) ** 2);
    });
    const order = [...weights].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const sides: Record<-1 | 1, [string, number][]> = { [-1]: [], [1]: [] };
    let left = 0;
    let right = 0;
    for (const [k, w] of order) {
      if (left <= right) {
        sides[-1].push([k, w]);
        left += w;
      } else {
        sides[1].push([k, w]);
        right += w;
      }
    }
    this.lobes = [];
    const lobeIndex = new Map<string, number>();
    for (const side of [-1, 1] as const) {
      const list = sides[side];
      const total = list.reduce((s, [, w]) => s + w, 0) || 1;
      let acc = 0;
      list.forEach(([k, w], i) => {
        // A band of the hemisphere's height in proportion to the lobe's weight; alternate in and
        // out from the middle line so neighbours don't stack in one column.
        const mid = (acc + w / 2) / total;
        acc += w;
        const y = (mid - 0.5) * this.shape.ry * 1.45;
        const inward = list.length > 2 ? (i % 2 ? 0.28 : -0.22) : 0;
        const x = side * (this.shape.gap / 2 + this.shape.rx * (1 + inward * side * side));
        const n = byId(k);
        lobeIndex.set(k, this.lobes.length);
        this.lobes.push({
          key: k,
          label: n?.label ?? k,
          color: k.startsWith('fo:') ? (n?.color ?? null) : (n?.color ?? null),
          x,
          y,
          side,
          weight: w,
        });
      });
    }

    this.nodes = nodes.map((n, i) => {
      const k = keys[i];
      const lobe = k ? (lobeIndex.get(k) ?? -1) : -1;
      const L = lobe >= 0 ? this.lobes[lobe]! : null;
      const project = n.type === 'project' ? n.id : n.project !== undefined ? `p:${n.project}` : null;
      let start = old.get(n.id);
      if (!start) {
        const a = hash(n.id) * Math.PI * 2;
        const d = n.type === 'folder' ? 0 : 20 + hash(`${n.id}#`) * 90;
        const bx = L ? L.x : (hash(`${n.id}x`) - 0.5) * this.shape.rx;
        const by = L ? L.y : (hash(`${n.id}y`) - 0.5) * this.shape.ry;
        start = { x: bx + Math.cos(a) * d, y: by + Math.sin(a) * d };
      }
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
      const k = (PULL[e.kind] ?? 0.7) / Math.min(deg.get(e.from) ?? 1, deg.get(e.to) ?? 1, 6);
      this.links.push({ s, t, kind: e.kind, len, k });
    }
    // A warm start when most of it was already placed: new nodes find their place, the rest hold.
    const known = this.nodes.filter((n) => old.has(n.id)).length;
    this.alpha = known > this.nodes.length / 2 ? 0.35 : 1;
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
    // Projects keep a little apart, so each has room for its own.
    const hubs = N.filter((n) => n.node.type === 'project');
    for (let i = 0; i < hubs.length; i++)
      for (let j = i + 1; j < hubs.length; j++) {
        const p = hubs[i]!;
        const q = hubs[j]!;
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const d = Math.hypot(dx, dy) || 1;
        if (d > 400) continue;
        const f = (14000 * a) / (d * d);
        p.vx -= (dx / d) * f;
        p.vy -= (dy / d) * f;
        q.vx += (dx / d) * f;
        q.vy += (dy / d) * f;
      }
    // Toward its lobe and its project; held inside its hemisphere.
    const S = this.shape;
    for (const n of N) {
      const L = n.lobe >= 0 ? this.lobes[n.lobe]! : null;
      if (L) {
        const pull = n.node.type === 'folder' ? 0.05 : n.node.type === 'project' ? 0.012 : 0.006;
        n.vx += (L.x - n.x) * pull * a;
        n.vy += (L.y - n.y) * pull * a;
      }
      if (n.hub >= 0) {
        const h = N[n.hub]!;
        n.vx += (h.x - n.x) * 0.012 * a;
        n.vy += (h.y - n.y) * 0.012 * a;
      }
      const side: -1 | 1 = L ? L.side : n.x < 0 ? -1 : 1;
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
