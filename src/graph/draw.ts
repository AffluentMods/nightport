// Draws the knowledge graph as a flat map: two hemispheres outlined in a hairline, each lobe tinted
// softly in its folder's color, signals running along the links (fast from a chat that's working).
// Shapes say what a node is (hexagon project, circle chat, diamond doc, square file, dot note);
// colors say where it lives (its folder) and, for a chat's core, which model it is.
import type { GraphEdgeKind, GraphNode, GraphNodeType } from '../../electron/shared/types';
import { FOLDER_COLORS } from '../../electron/shared/types';
import { placeLabels, type LabelItem, type LabelObstacle } from '../brain/labelPlace';
import { hash, insideHemisphere, type Layout, type SimNode } from './layout';

export const MODEL_COLORS: Record<string, string> = {
  claude: '#ffa25c',
  'claude-api': '#ff7f8e',
  codex: '#3fe3ad',
  gemini: '#5cb2ff',
  ollama: '#c5b2ff',
};

/** For the legend and anything without a lobe. */
export const TYPE_COLORS: Record<GraphNodeType, string> = {
  project: '#a9b4ff',
  chat: '#ffa25c',
  doc: '#5fd8c6',
  note: '#c6cff0',
  file: '#8592ad',
  memory: '#ffd166',
  tag: '#ff7ac2',
  folder: '#9aa0b8',
};

export const TYPE_NAMES: Record<GraphNodeType, string> = {
  project: 'Projects',
  chat: 'Chats',
  doc: 'Project docs',
  note: 'Vault notes',
  file: 'Changed files',
  memory: 'Memory',
  tag: 'Tags',
  folder: 'Folders',
};

/** Outlines and quiet marks: a neutral grey, like the rest of the app. */
export const HUD = '#8a8a8a';
/** The map's ground. */
const FIELD = '#1c1c1c';
const RESEARCH = '#f0b86e';

export const EDGE_COLORS: Partial<Record<GraphEdgeKind, string>> = {
  handoff: '#ffd166',
  compare: '#5cb2ff',
  helper: '#c5b2ff',
  taught: '#ffd166',
  tagged: '#ff7ac2',
};

/** Parse the numeric id from a project node (`p:2` -> 2), or return null. */
function projectIndexOf(n: GraphNode): number | null {
  if (typeof n.project === 'number' && Number.isFinite(n.project)) return n.project;
  if (n.type === 'project') {
    const m = /^p:(\d+)$/.exec(n.id);
    if (m) return Number(m[1]);
  }
  return null;
}

/** Where a node lives: its folder's color, else a distinct color for its project, else its kind's. */
export function lobeColorOf(n: GraphNode): string {
  if (n.color) return n.color;
  if (n.type === 'memory' || n.type === 'tag') return TYPE_COLORS[n.type];
  if (n.type === 'note' && (n.kind === 'research' || n.kind === 'claude-ai')) return RESEARCH;
  const pid = projectIndexOf(n);
  if (pid !== null) {
    const slot = (((pid - 1) % FOLDER_COLORS.length) + FOLDER_COLORS.length) % FOLDER_COLORS.length;
    return FOLDER_COLORS[slot]!;
  }
  const p = n.type === 'project' ? n.id : null;
  return p ? FOLDER_COLORS[Math.floor(hash(p) * FOLDER_COLORS.length)]! : TYPE_COLORS[n.type];
}

/** A node's own color: a chat's model, everything else its lobe's. */
export function colorOf(n: GraphNode): string {
  if (n.type === 'chat') return MODEL_COLORS[n.provider ?? ''] ?? TYPE_COLORS.chat;
  return lobeColorOf(n);
}

export interface Camera {
  x: number;
  y: number;
  k: number;
}

export interface DrawState {
  watched?: Map<string, Set<string>>;
  hidden: Set<GraphNodeType>;
  hover: string | null;
  selected: string | null;
  /** Nodes lit by the selection or hover (the node and its links). */
  lit: Set<string> | null;
  /** Search matches: everything else dims. */
  matches: Set<string> | null;
  busy: Set<number>;
  waiting: Set<number>;
  motion: boolean;
}

const sprites = new Map<string, HTMLCanvasElement>();

/** A soft round glow in a color, drawn once and reused. */
function glow(color: string, soft = false): HTMLCanvasElement {
  const key = `${color}${soft ? 's' : ''}`;
  const hit = sprites.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  if (soft) {
    grad.addColorStop(0, `${color}55`);
    grad.addColorStop(0.5, `${color}22`);
  } else {
    grad.addColorStop(0, `${color}cc`);
    grad.addColorStop(0.25, `${color}55`);
  }
  grad.addColorStop(1, `${color}00`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  sprites.set(key, c);
  return c;
}

const UI = '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';

/** A node's outline, by kind. */
function shapePath(ctx: CanvasRenderingContext2D, type: GraphNodeType, x: number, y: number, r: number): void {
  ctx.beginPath();
  switch (type) {
    case 'project':
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i + Math.PI / 6;
        if (i) ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
        else ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      }
      ctx.closePath();
      return;
    case 'doc':
      ctx.moveTo(x, y - r * 1.15);
      ctx.lineTo(x + r * 1.15, y);
      ctx.lineTo(x, y + r * 1.15);
      ctx.lineTo(x - r * 1.15, y);
      ctx.closePath();
      return;
    case 'file':
      ctx.rect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8);
      return;
    case 'tag':
      ctx.moveTo(x, y - r * 1.2);
      ctx.lineTo(x + r * 1.05, y + r * 0.7);
      ctx.lineTo(x - r * 1.05, y + r * 0.7);
      ctx.closePath();
      return;
    case 'memory':
      for (let i = 0; i < 8; i++) {
        const rr = i % 2 ? r * 0.5 : r * 1.25;
        const a = (Math.PI / 4) * i - Math.PI / 2;
        if (i) ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
        else ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      ctx.closePath();
      return;
    default:
      ctx.arc(x, y, r, 0, Math.PI * 2);
  }
}

export class GraphPainter {
  private ctx: CanvasRenderingContext2D;
  width = 0;
  height = 0;
  dpr = 1;
  cam: Camera = { x: 0, y: 0, k: 1 };

  constructor(readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
  }

  resize(w: number, h: number): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = w;
    this.height = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
  }

  toScreen(x: number, y: number): [number, number] {
    return [(x - this.cam.x) * this.cam.k + this.width / 2, (y - this.cam.y) * this.cam.k + this.height / 2];
  }

  toWorld(sx: number, sy: number): [number, number] {
    return [(sx - this.width / 2) / this.cam.k + this.cam.x, (sy - this.height / 2) / this.cam.k + this.cam.y];
  }

  /** The node under a point on screen, smallest first when they overlap. */
  hit(layout: Layout, sx: number, sy: number, hidden: Set<GraphNodeType>): SimNode | null {
    const [wx, wy] = this.toWorld(sx, sy);
    let best: SimNode | null = null;
    let bestD = Infinity;
    const slop = 4 / this.cam.k;
    for (const n of layout.nodes) {
      if (hidden.has(n.node.type)) continue;
      const d = Math.hypot(n.x - wx, n.y - wy) - n.r;
      if (d < slop && d < bestD) {
        best = n;
        bestD = d;
      }
    }
    return best;
  }

  /** One hemisphere's outline, as a path. */
  private hemisphere(layout: Layout, side: -1 | 1): void {
    const { rx, ry, gap } = layout.shape;
    const cx = side * (rx + gap / 2);
    const ctx = this.ctx;
    ctx.beginPath();
    for (let i = 0; i <= 96; i++) {
      const t = (i / 96) * Math.PI * 2;
      const y = Math.sin(t) * ry * 0.97;
      const egg = 1 + 0.12 * (y / ry);
      // Flatter along the fissure, as the inside of a hemisphere is.
      const c = Math.cos(t);
      const inner = Math.sign(c) === -side ? 0.82 + 0.18 * Math.abs(Math.sin(t)) : 1;
      const x = cx + c * rx * egg * 0.97 * inner;
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.closePath();
  }

  draw(layout: Layout, s: DrawState, t: number): void {
    const { ctx, dpr, width: W, height: H, cam } = this;
    const motion = s.motion;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    // The field: one flat dark grey, the app's own.
    ctx.fillStyle = FIELD;
    ctx.fillRect(0, 0, W, H);

    const world = () =>
      ctx.setTransform(dpr * cam.k, 0, 0, dpr * cam.k, dpr * (W / 2 - cam.x * cam.k), dpr * (H / 2 - cam.y * cam.k));
    world();
    const px = 1 / cam.k;
    const [vx0, vy0] = this.toWorld(-80, -80);
    const [vx1, vy1] = this.toWorld(W + 80, H + 80);

    // The brain: each hemisphere filled faintly, with a hairline outline.
    for (const side of [-1, 1] as const) {
      this.hemisphere(layout, side);
      ctx.fillStyle = 'rgba(255,255,255,0.025)';
      ctx.fill();
      ctx.strokeStyle = HUD;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 1 * px;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    const focus = s.lit ?? s.matches;
    const shown = (n: SimNode) => !s.hidden.has(n.node.type);
    const isLit = (n: SimNode) => !focus || focus.has(n.id);
    const onScreen = (n: SimNode) => n.x + n.r > vx0 && n.x - n.r < vx1 && n.y + n.r > vy0 && n.y - n.r < vy1;

    // The lobes: every member lights its folder's color around it, adding up to a region.
    ctx.globalCompositeOperation = 'lighter';
    for (const n of layout.nodes) {
      if (!shown(n) || n.lobe < 0 || n.node.type === 'tag' || n.node.type === 'memory') continue;
      const c = lobeColorOf(n.node);
      const g = n.node.type === 'project' ? 120 : 70;
      ctx.globalAlpha = focus && !focus.has(n.id) ? 0.08 : 0.2;
      ctx.drawImage(glow(c, true), n.x - g, n.y - g, g * 2, g * 2);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    // Links: faint lines in the color of where they start; the lit ones bright.
    const busyNodes = new Set<number>();
    layout.nodes.forEach((n, i) => {
      if (n.node.chatId !== undefined && s.busy.has(n.node.chatId)) busyNodes.add(i);
    });
    ctx.lineCap = 'round';
    for (const l of layout.links) {
      const a = layout.nodes[l.s]!;
      const b = layout.nodes[l.t]!;
      if (!shown(a) || !shown(b)) continue;
      if (!onScreen(a) && !onScreen(b)) continue;
      const lit = focus ? focus.has(a.id) && focus.has(b.id) : false;
      const special = EDGE_COLORS[l.kind];
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = special ?? lobeColorOf(a.node);
      ctx.globalAlpha = lit ? 0.85 : focus ? 0.05 : special ? 0.45 : 0.2;
      ctx.lineWidth = (lit ? 1.8 : 1) * px;
      if (l.kind === 'handoff' || l.kind === 'compare' || l.kind === 'helper') {
        ctx.setLineDash([6 * px, 6 * px]);
        ctx.lineDashOffset = motion ? (-t / 50) * px : 0;
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;

    // Signals: sparks running along links, many and fast from a working chat, a few idling elsewhere.
    if (motion) {
      ctx.globalCompositeOperation = 'lighter';
      for (let li = 0; li < layout.links.length; li++) {
        const l = layout.links[li]!;
        const a = layout.nodes[l.s]!;
        const b = layout.nodes[l.t]!;
        if (!shown(a) || !shown(b) || (!onScreen(a) && !onScreen(b))) continue;
        const hot = busyNodes.has(l.s) || busyNodes.has(l.t);
        const h = hash(`${a.id}>${b.id}`);
        if (!hot && h > 0.22) continue;
        const sparks = hot ? 3 : 1;
        const period = hot ? 900 : 4200 + h * 3000;
        const from = busyNodes.has(l.t) && !busyNodes.has(l.s) ? b : a;
        const to = from === a ? b : a;
        for (let k = 0; k < sparks; k++) {
          const p = (((t / period + h + k / sparks) % 1) + 1) % 1;
          const x = from.x + (to.x - from.x) * p;
          const y = from.y + (to.y - from.y) * p;
          const c = hot ? colorOf(from.node) : lobeColorOf(from.node);
          const r = (hot ? 9 : 6) * Math.max(px, 0.5);
          ctx.globalAlpha = focus && !(focus.has(a.id) && focus.has(b.id)) ? 0.2 : 0.9 * Math.sin(p * Math.PI);
          ctx.drawImage(glow(c), x - r, y - r, r * 2, r * 2);
        }
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    // Nodes.
    const order = layout.nodes.filter((n) => shown(n) && onScreen(n));
    order.sort((a, b) => Number(isLit(a)) - Number(isLit(b)) || a.r - b.r);
    for (const n of order) {
      const lit = isLit(n);
      const fade = lit ? 1 : 0.2;
      const own = colorOf(n.node);
      const lobe = lobeColorOf(n.node);
      const recent = n.node.time ? Math.max(0, 1 - (Date.now() - n.node.time) / (14 * 864e5)) : 0;
      // Glow: brighter for what changed lately.
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fade * (0.08 + 0.3 * Math.max(recent, n.node.type === 'project' ? 0.5 : 0.2));
      const gr = n.r * (n.node.type === 'project' ? 2.4 : 2);
      ctx.drawImage(glow(own), n.x - gr, n.y - gr, gr * 2, gr * 2);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = fade;
      if (n.node.type === 'folder') {
        // A lobe's core: a hollow ring with a cross, like a waypoint.
        shapePath(ctx, 'folder', n.x, n.y, n.r);
        ctx.strokeStyle = lobe;
        ctx.lineWidth = 1.6 * px;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(n.x - n.r * 1.7, n.y);
        ctx.lineTo(n.x + n.r * 1.7, n.y);
        ctx.moveTo(n.x, n.y - n.r * 1.7);
        ctx.lineTo(n.x, n.y + n.r * 1.7);
        ctx.stroke();
      } else if (n.node.type === 'project') {
        shapePath(ctx, 'project', n.x, n.y, n.r);
        const body = ctx.createRadialGradient(n.x, n.y - n.r * 0.3, n.r * 0.1, n.x, n.y, n.r);
        body.addColorStop(0, '#ffffff');
        body.addColorStop(0.35, lobe);
        body.addColorStop(1, '#0a1230');
        ctx.fillStyle = body;
        ctx.fill();
        ctx.strokeStyle = lobe;
        ctx.lineWidth = 1.6 * px;
        ctx.stroke();
        shapePath(ctx, 'project', n.x, n.y, n.r + 6 * Math.max(px, 0.6));
        ctx.globalAlpha = fade * 0.5;
        ctx.lineWidth = 1 * px;
        ctx.stroke();
      } else {
        shapePath(ctx, n.node.type, n.x, n.y, n.r);
        ctx.fillStyle = own;
        ctx.fill();
        // A chat's ring is its folder's color, so the model and the place both show.
        if (n.node.type === 'chat') {
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r + 2.2 * Math.max(px, 0.4), 0, Math.PI * 2);
          ctx.strokeStyle = lobe;
          ctx.lineWidth = 2 * Math.max(px, 0.45);
          ctx.stroke();
        } else {
          ctx.strokeStyle = 'rgba(1,3,9,0.6)';
          ctx.lineWidth = px;
          ctx.stroke();
        }
      }
      const chatId = n.node.chatId;
      if (s.watched?.has(n.node.id)) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r + 5 * px, 0, Math.PI * 2);
        ctx.strokeStyle = '#63b88c';
        ctx.globalAlpha = 0.85;
        ctx.lineWidth = 2 * px;
        ctx.stroke();
      }
      if (n.node.type === 'chat' && chatId !== undefined) {
        if (s.busy.has(chatId))
          for (let k = 0; k < 2; k++) {
            const p = motion ? (t / 1400 + k / 2) % 1 : 0.5;
            ctx.beginPath();
            ctx.arc(n.x, n.y, n.r + (4 + p * 22) * Math.max(px, 0.5), 0, Math.PI * 2);
            ctx.strokeStyle = own;
            ctx.globalAlpha = fade * (1 - p);
            ctx.lineWidth = 2 * px;
            ctx.stroke();
          }
        if (s.waiting.has(chatId)) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r + 5 * Math.max(px, 0.5), 0, Math.PI * 2);
          ctx.strokeStyle = '#ffd166';
          ctx.globalAlpha = fade * (motion ? 0.55 + 0.45 * Math.sin(t / 220) : 1);
          ctx.lineWidth = 2.4 * px;
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    // Screen space from here: the reticle, labels and readouts stay crisp at any zoom.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // The selection: one ring round it.
    const sel = s.selected ? layout.nodes[layout.index.get(s.selected) ?? -1] : undefined;
    if (sel && shown(sel)) {
      const [sx, sy] = this.toScreen(sel.x, sel.y);
      ctx.strokeStyle = '#ededed';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sx, sy, sel.r * cam.k + 6, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Labels: lobes in their color, projects always, the rest when there's room or when lit.
    const placed: [number, number, number, number][] = [];
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    if (!focus)
      layout.lobes.forEach((L, i) => {
        if (!L.color) return;
        const c = layout.lobeCenter(i);
        if (!c.n) return;
        // The lobe's name over it, with a dot in its color.
        let top = Infinity;
        for (const n of layout.nodes) if (n.lobe === i) top = Math.min(top, n.y - n.r);
        const [sx] = this.toScreen(c.x, c.y);
        const [, sy] = this.toScreen(c.x, top);
        const size = 13;
        ctx.font = `600 ${size}px ${UI}`;
        const text = L.label;
        const tw = ctx.measureText(text).width + 12;
        const y = Math.max(size + 6, sy - 30);
        const x0 = sx - tw / 2;
        ctx.fillStyle = L.color;
        ctx.beginPath();
        ctx.arc(x0 + 3.5, y, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = FIELD;
        ctx.lineWidth = 3.5;
        ctx.strokeText(text, x0 + 12, y);
        ctx.fillStyle = '#ededed';
        ctx.fillText(text, x0 + 12, y);
        placed.push([x0, y - size / 2 - 5, x0 + tw, y + size / 2 + 5]);
      });
    ctx.globalAlpha = 1;
    // Which dots get a name, most important first: the selected or hovered one, projects, the
    // lit ones when something is focused, chats, then notes when there's room. Docs and files only
    // up close: a dozen README.md labels say nothing from afar.
    const wants = (n: SimNode) => {
      if (n.id === s.selected || n.id === s.hover) return 0;
      if (n.node.type === 'project') return 1;
      if (focus?.has(n.id)) return 2;
      if (focus) return -1;
      if (n.node.type === 'folder') return -1;
      if (n.node.type === 'chat') return 3;
      if (n.node.type === 'doc' || n.node.type === 'file') return cam.k > 2 ? 5 : -1;
      if (n.r * cam.k > 5 || cam.k > 1.2) return 4;
      return -1;
    };
    const textOf = (n: SimNode) => (n.node.label.length > 42 ? `${n.node.label.slice(0, 41)}…` : n.node.label);
    const fontOf = (n: SimNode) => (n.node.type === 'project' ? `600 12.5px ${UI}` : `12px ${UI}`);
    const items: LabelItem[] = [];
    const obstacles: LabelObstacle[] = [];
    for (const n of order) {
      const [sx, sy] = this.toScreen(n.x, n.y);
      obstacles.push({ id: n.id, x: sx, y: sy, r: n.r * cam.k });
      const w = wants(n);
      if (w < 0) continue;
      ctx.font = fontOf(n);
      items.push({
        id: n.id,
        x: sx,
        y: sy,
        r: n.r * cam.k,
        w: ctx.measureText(textOf(n)).width + 6,
        h: 18,
        priority: w,
      });
    }
    const placedLabels = placeLabels(
      items,
      obstacles,
      { left: 4, top: 4, right: this.width - 4, bottom: this.height - 4 },
      80,
      placed.map(([x0, y0, x1, y1]) => ({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 })),
    );
    for (const l of placedLabels) {
      const n = layout.nodes[layout.index.get(l.id) ?? -1];
      if (!n) continue;
      const big = n.node.type === 'project';
      ctx.font = fontOf(n);
      const tx = l.x + 3;
      const ty = l.y + l.h / 2;
      ctx.globalAlpha = wants(n) <= 2 ? 1 : 0.85;
      ctx.strokeStyle = FIELD;
      ctx.lineWidth = 3.5;
      ctx.strokeText(textOf(n), tx, ty);
      ctx.fillStyle = big ? '#ededed' : '#b5b5b5';
      ctx.fillText(textOf(n), tx, ty);
    }
    ctx.globalAlpha = 1;

    ctx.globalAlpha = 1;
  }
}

/** For tests: whether a point is inside either hemisphere. */
export const inBrain = (layout: Layout, x: number, y: number) =>
  insideHemisphere(layout.shape, -1, x, y) <= 1 || insideHemisphere(layout.shape, 1, x, y) <= 1;
