import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepEdgesSteady } from '../../electron/steady-edges';
import { type Edges, frameAt, heldEdges, type Rect, type ScaledScreen, snappedFit } from '../../electron/window-bounds';

// While an edge of a window is dragged, the opposite edge stays where it was, in real pixels: on every screen, at the
// smallest size, and when the window comes to count as being on a screen with another scaling.
//
// The window here is made up, and does what a real one was measured to do: Electron rounds every number, a window
// below its smallest size grows to the right and down, and one that changes scaling has its size multiplied.

const SIDES = ['left', 'top', 'right', 'bottom'] as const;
const EDGES = ['left', 'right', 'top', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right'];
const MIN = { width: 800, height: 440 };

/** A screen in real pixels: where, how big, and its scaling. */
type Px = [x: number, y: number, width: number, height: number, scale: number];
/** The first is the main one. Electron lays the others against it in scaled units. */
function layout([first, ...others]: Px[]): ScaledScreen[] {
  const main = first!;
  const [, , mw, mh, ms] = main;
  const one = ([x, y, w, h, scale]: Px, dx: number, dy: number): ScaledScreen => ({
    scale,
    px: { x, y },
    dip: { x: dx, y: dy, width: Math.round(w / scale), height: Math.round(h / scale) },
  });
  const near = (n: number, size: number, scale: number, mainSize: number) =>
    n + size <= 0 ? -Math.round(size / scale) : n >= mainSize ? Math.round(mainSize / ms) : Math.round(n / ms);
  return [one(main, 0, 0), ...others.map((o) => one(o, near(o[0], o[2], o[4], mw), near(o[1], o[3], o[4], mh)))];
}

const MIXED: Px[] = [
  [0, 0, 3840, 2160, 1.5],
  [-2560, 209, 2560, 1440, 1],
  [3840, 288, 2560, 1440, 1],
];
const MIRROR: Px[] = [
  [0, 0, 2560, 1440, 1],
  [-3840, -209, 3840, 2160, 1.5],
  [2560, -288, 3840, 2160, 1.5],
];
const ABOVE: Px[] = [
  [0, 0, 3840, 2160, 1.5],
  [600, -1440, 2560, 1440, 1],
];

const away = (n: number) => Math.sign(n) * Math.round(Math.abs(n));
const size = (e: Edges) => ({ w: e.right - e.left, h: e.bottom - e.top });

/** Which screen's scaling it has: the one with the most of it, or the one its middle is on. */
type Belongs = 'most' | 'middle';

function fake(screens: ScaledScreen[], at: Edges, { framed = true, belongs = 'most' as Belongs, steady = true } = {}) {
  const px = (s: ScaledScreen): Edges => ({
    left: s.px.x,
    top: s.px.y,
    right: s.px.x + s.dip.width * s.scale,
    bottom: s.px.y + s.dip.height * s.scale,
  });
  const where = (e: Edges, now?: ScaledScreen): ScaledScreen => {
    const share = (s: ScaledScreen) => {
      const p = px(s);
      if (belongs === 'middle') {
        const [x, y] = [(e.left + e.right) / 2, (e.top + e.bottom) / 2];
        return x >= p.left && x < p.right && y >= p.top && y < p.bottom ? 1 : 0;
      }
      return (
        Math.max(0, Math.min(e.right, p.right) - Math.max(e.left, p.left)) *
        Math.max(0, Math.min(e.bottom, p.bottom) - Math.max(e.top, p.top))
      );
    };
    return screens.reduce((a, b) => (share(b) > share(a) ? b : a), now ?? screens[0]!);
  };
  let rect = { ...at };
  let on = where(at);
  let sets = 0;
  let snapped = false;
  const handlers: Record<string, ((...args: never[]) => void)[]> = {};
  const emit = (name: string, ...args: unknown[]) => handlers[name]?.forEach((h) => h(...(args as never[])));
  const inset = () => (framed ? frameAt(on.scale) : 0);

  const toPx = (s: ScaledScreen, r: Rect): Edges => {
    const span = (from: number, n: number) => {
      const a = from * s.scale;
      return [away(a), away(a) + Math.ceil(a + n * s.scale - 1e-6) - Math.floor(a + 1e-6)] as const;
    };
    const [l, rt] = span(r.x - s.dip.x, r.width);
    const [t, b] = span(r.y - s.dip.y, r.height);
    return { left: s.px.x + l, top: s.px.y + t, right: s.px.x + rt, bottom: s.px.y + b };
  };
  const toDip = (e: Edges): Rect => {
    const x = away((e.left - on.px.x) / on.scale);
    const y = away((e.top - on.px.y) / on.scale);
    return {
      x: on.dip.x + x,
      y: on.dip.y + y,
      width: away((e.right - on.px.x) / on.scale) - x,
      height: away((e.bottom - on.px.y) / on.scale) - y,
    };
  };
  /** What Windows does with a new place: never too small, and multiplied when the scaling changes. */
  const apply = (e: Edges) => {
    const least = () => ({
      w: Math.ceil((MIN.width + 2 * inset()) * on.scale),
      h: Math.ceil((MIN.height + inset()) * on.scale),
    });
    const grown = (r: Edges): Edges => ({
      ...r,
      right: Math.max(r.right, r.left + least().w),
      bottom: Math.max(r.bottom, r.top + least().h),
    });
    rect = grown(e);
    const next = where(rect, on);
    if (next.scale !== on.scale) {
      const by = next.scale / on.scale;
      const { w, h } = size(rect);
      on = next;
      rect = grown({ ...rect, right: rect.left + Math.round(w * by), bottom: rect.top + Math.round(h * by) });
    } else on = next;
    emit('resize');
  };
  const win = {
    on: (name: string, h: (...args: never[]) => void) => (handlers[name] ??= []).push(h),
    getBounds: () => {
      const r = toDip(rect);
      return { x: r.x + inset(), y: r.y, width: r.width - 2 * inset(), height: r.height - inset() };
    },
    setBounds: (r: Rect) => {
      sets++;
      const i = inset();
      apply(toPx(on, { x: r.x - i, y: r.y, width: r.width + 2 * i, height: r.height + i }));
    },
    isDestroyed: () => false,
    isSnapped: () => snapped,
    isMaximized: () => false,
    isMinimized: () => false,
  };
  const displays = screens.map((s, id) => ({ id, scaleFactor: s.scale, bounds: s.dip, workArea: s.dip }));
  const screen = {
    getAllDisplays: () => displays,
    getDisplayMatching: () => displays[screens.indexOf(on)],
    dipToScreenPoint: (p: { x: number; y: number }) => {
      const s = screens.find((d) => d.dip.x === p.x && d.dip.y === p.y)!;
      return { ...s.px };
    },
    dipToScreenRect: (_w: unknown, r: Rect) => {
      const e = toPx(on, r);
      return { x: e.left, y: e.top, width: size(e).w, height: size(e).h };
    },
  };
  return {
    start: (platform: NodeJS.Platform = 'win32') => {
      if (steady) keepEdgesSteady(win as never, MIN, screen as never, platform);
    },
    /** One step of the drag: Windows proposes, Electron asks, and what was answered is used. */
    drag: (edge: string, to: Edges): Edges => {
      let prevented = false;
      emit('will-resize', { preventDefault: () => (prevented = true) }, toDip(to), { edge });
      if (!prevented) apply(to);
      return rect;
    },
    emit,
    /** Windows puts it somewhere itself. */
    place: (e: Edges, isSnapped: boolean) => {
      snapped = isSnapped;
      apply(e);
    },
    rect: () => rect,
    scale: () => on.scale,
    sets: () => sets,
    handlers,
  };
}

/** From 300 pixels inwards to far outwards and back, and far past the smallest size. */
const MOVES = [0, 40, 250, 700, 1500, 2600, 3100, 2600, 900, 0, -200, -500, -900, -2500, -400, 0];
const pulled = (at: Edges, edge: string, by: number): Edges => ({
  left: edge.includes('left') ? at.left - by : at.left,
  right: edge.includes('right') ? at.right + by : at.right,
  top: edge.includes('top') ? at.top - by * 0.5 : at.top,
  bottom: edge.includes('bottom') ? at.bottom + by * 0.5 : at.bottom,
});

/** How far a held edge ever got from where it was. */
function worst(w: ReturnType<typeof fake>, at: Edges, edge: string): number {
  let off = 0;
  for (const by of MOVES) {
    const got = w.drag(edge, pulled(at, edge, by));
    for (const side of SIDES) if (!edge.includes(side)) off = Math.max(off, Math.abs(got[side] - at[side]));
  }
  w.emit('resized');
  return off;
}

const LAYOUTS: [name: string, screens: Px[]][] = [
  ['150% between two at 100%', MIXED],
  ['100% between two at 150%', MIRROR],
  ['a screen above', ABOVE],
  ...[1, 1.25, 1.5, 1.75, 2].flatMap((a) =>
    [1, 1.25, 1.5, 1.75, 2].map((b): [string, Px[]] => [
      `${a * 100}% beside ${b * 100}%`,
      [
        [0, 0, 3840, 2160, a],
        [3840, 100, 3840, 2160, b],
      ],
    ]),
  ),
];

describe('dragging an edge', () => {
  for (const [name, px] of LAYOUTS)
    for (const belongs of ['most', 'middle'] as const)
      it(`${name}: the other edges stay put on each screen, by each edge and corner (${belongs})`, () => {
        const screens = layout(px);
        const off: string[] = [];
        for (const framed of [true, false])
          for (const [x, y, sw, sh, scale] of px)
            for (const edge of EDGES)
              for (const nudge of [0, 1, 2, 3]) {
                // A part in the middle of this screen, and its right half, as snapped: the frame hangs over the border.
                const over = framed ? Math.floor(frameAt(scale) * scale) : 0;
                const places: Edges[] = [
                  {
                    left: x + Math.round(sw * 0.2) + nudge,
                    top: y + 200 + nudge,
                    right: x + Math.round(sw * 0.9) - nudge,
                    bottom: y + sh - 150 - nudge,
                  },
                  { left: x + sw / 2 - over, top: y, right: x + sw + over, bottom: y + sh - 72 + over },
                ];
                for (const at of places) {
                  const w = fake(screens, at, { framed, belongs });
                  w.start();
                  const n = worst(w, at, edge);
                  if (n > 1) off.push(`${edge} on ${scale} from ${JSON.stringify(at)} framed ${framed}: ${n}`);
                }
              }
        expect(off).toEqual([]);
      });

  it('without this, the made-up window shows both faults', () => {
    const screens = layout(MIXED);
    const half = { left: 1909, top: 0, right: 3851, bottom: 2100 };
    const small = fake(screens, half, { steady: false });
    small.start();
    const got = small.drag('left', { ...half, left: 3000 });
    expect(got.right).toBeGreaterThan(half.right + 350);
    const onRight = { left: 3840, top: 288, right: 5120, bottom: 1688 };
    const wide = fake(screens, onRight, { steady: false });
    wide.start();
    expect(wide.drag('left', { ...onRight, left: 1000 }).right).toBeGreaterThan(onRight.right + 1000);
  });

  it('the dragged edge follows, to a pixel or two, and stops at the smallest size', () => {
    const at = { left: 1909, top: 0, right: 3851, bottom: 2100 };
    const w = fake(layout(MIXED), at);
    w.start();
    w.drag('left', at);
    for (const left of [1500, 900, -400, -1700, -500, 1200])
      expect(Math.abs(w.drag('left', { ...at, left }).left - left)).toBeLessThanOrEqual(2);
    // 814 scaled units are 1221 pixels, and at 150% not every pixel can be named.
    for (const left of [2700, 3300, 3800, 5000])
      expect(Math.abs(size(w.drag('left', { ...at, left })).w - 1221)).toBeLessThanOrEqual(2);
  });

  it('on one screen and above the smallest size nothing is corrected', () => {
    const at = { left: 300, top: 200, right: 2700, bottom: 1700 };
    for (const edge of EDGES) {
      const w = fake(layout(MIXED), at);
      w.start();
      for (const by of [0, 30, 100, -100, -300]) w.drag(edge, pulled(at, edge, by));
      expect(w.sets()).toBe(0);
    }
  });

  it('at the smallest size it is put there once, not at every step, and a step takes three tries at most', () => {
    const at = { left: 1909, top: 0, right: 3851, bottom: 2100 };
    const w = fake(layout(MIXED), at);
    w.start();
    w.drag('left', at);
    w.drag('left', { ...at, left: 3000 });
    const first = w.sets();
    expect(first).toBeGreaterThan(0);
    for (let left = 3010; left < 3800; left += 10) w.drag('left', { ...at, left });
    expect(w.sets()).toBe(first);
    for (const right of [4000, 5600, 6300, 3900]) {
      const before = w.sets();
      w.drag('right', { ...at, right });
      expect(w.sets() - before).toBeLessThanOrEqual(3);
    }
  });

  it('the next drag starts from where the window is by then', () => {
    const at = { left: 300, top: 200, right: 2700, bottom: 1700 };
    const w = fake(layout(MIXED), at);
    w.start();
    w.drag('left', at);
    w.emit('resized');
    const moved = { left: 400, top: 300, right: 2800, bottom: 1800 };
    w.place(moved, false);
    w.drag('left', moved);
    expect(Math.abs(w.drag('left', { ...moved, left: 2600 }).right - moved.right)).toBeLessThanOrEqual(1);
  });

  it('Mac and Linux are left as they are', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const w = fake(layout(MIXED), { left: 0, top: 0, right: 2000, bottom: 1200 });
      w.start(platform);
      expect(Object.keys(w.handlers)).toEqual([]);
    }
  });
});

describe('snapped to a screen with another scaling', () => {
  afterEach(() => vi.useRealTimers());
  const onRight = { left: 4200, top: 400, right: 5400, bottom: 1300 };
  const half = { left: 1909, top: 0, right: 3851, bottom: 2100 };

  it('it fills that half and no more, in one go', () => {
    vi.useFakeTimers();
    const w = fake(layout(MIXED), onRight);
    w.start();
    w.place(onRight, false);
    w.place(half, true); // comes out half as wide again, over the border
    expect(w.rect().right).toBeGreaterThan(4500);
    vi.advanceTimersByTime(1000);
    expect(w.sets()).toBe(1);
    expect(w.rect().right).toBeLessThanOrEqual(3840 + 16);
    expect(Math.abs(w.rect().left - half.left)).toBeLessThanOrEqual(2);
  });

  it('merely moved there, it is left alone', () => {
    vi.useFakeTimers();
    const w = fake(layout(MIXED), onRight);
    w.start();
    w.place(onRight, false);
    w.place({ left: 1000, top: 300, right: 3000, bottom: 1500 }, false);
    vi.advanceTimersByTime(1000);
    expect(w.sets()).toBe(0);
  });

  it('what fits is not touched, nor what has hardly any of it on the screen', () => {
    const area = { x: 0, y: 0, width: 2560, height: 1400 };
    expect(snappedFit({ x: 1280, y: 0, width: 1287, height: 1407 }, area, MIN)).toBeNull();
    expect(snappedFit({ x: 2400, y: 0, width: 1280, height: 1400 }, area, MIN)).toBeNull();
    expect(snappedFit({ x: 1280, y: 0, width: 1920, height: 2100 }, area, MIN)).toEqual({
      x: 1280,
      y: 0,
      width: 1280,
      height: 1400,
    });
  });
});

it('a corner moves its two edges, and each stops at the smallest size by itself', () => {
  const held = { left: 0, top: 0, right: 1000, bottom: 1000 };
  const asked = { left: 900, top: 200, right: 1000, bottom: 1000 };
  expect(heldEdges('top-left', held, asked, { width: 400, height: 300 })).toEqual({ ...held, left: 600, top: 200 });
});
