// Where the main window opens. It goes back where it was only if that place is still on a screen
// that is plugged in: the screen whose work area holds the window's centre. A window bigger than
// that screen is shrunk to fit and one hanging off an edge is pulled in. When no screen holds its
// centre (a monitor was unplugged, a laptop left its dock), it opens centred on the main screen at
// the size it had. Pure: no Electron, so it is tested on plain Node and any app can use it.

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A screen as Electron's `screen` gives it: only its work area matters here. */
export interface ScreenLike {
  workArea: Rect;
}

export interface WindowSizes {
  /** The size of a window that was never placed. */
  initial: { width: number; height: number };
  /** The smallest the window may be. */
  min: { width: number; height: number };
}

export interface Placement {
  bounds: Rect;
  maximized: boolean;
  /**
   * saved: as it was. fitted: same screen, pulled in or shrunk. recentred: its screen is gone, so
   * it is on the main one. initial: nothing usable was saved.
   */
  how: 'saved' | 'fitted' | 'recentred' | 'initial';
}

/**
 * Windows puts a few pixels of invisible frame outside a snapped or maximised window's edge, so a
 * window "at the edge" reports itself slightly off screen. That much is not worth moving it for.
 */
const EDGE_SLACK = 16;

const inside = (a: Rect, px: number, py: number) => px >= a.x && px < a.x + a.width && py >= a.y && py < a.y + a.height;

const usable = (r: Rect | null | undefined): r is Rect =>
  !!r &&
  [r.x, r.y, r.width, r.height].every((n) => typeof n === 'number' && Number.isFinite(n)) &&
  r.width > 0 &&
  r.height > 0;

/** A size no bigger than the work area, and no smaller than the minimum where the area allows it. */
function fitSize(size: { width: number; height: number }, area: Rect, min: WindowSizes['min']) {
  return {
    width: Math.round(Math.min(area.width, Math.max(Math.min(min.width, area.width), size.width))),
    height: Math.round(Math.min(area.height, Math.max(Math.min(min.height, area.height), size.height))),
  };
}

function centred(size: { width: number; height: number }, area: Rect): Rect {
  return {
    x: Math.round(area.x + (area.width - size.width) / 2),
    y: Math.round(area.y + (area.height - size.height) / 2),
    ...size,
  };
}

/**
 * Where to open the window: from what was saved, the screens that are there now, and which of
 * them is the main one. Never returns a place that is off every screen.
 */
export function placeWindow(
  saved: (Rect & { maximized?: boolean }) | null,
  screens: readonly ScreenLike[],
  primary: ScreenLike,
  sizes: WindowSizes,
): Placement {
  const main = usable(primary?.workArea) ? primary.workArea : screens.find((s) => usable(s.workArea))?.workArea;
  // No screen we can read at all: the size alone, and the system picks the place.
  if (!main) return { bounds: { x: 0, y: 0, ...sizes.initial }, maximized: false, how: 'initial' };
  if (!usable(saved))
    return { bounds: centred(fitSize(sizes.initial, main, sizes.min), main), maximized: false, how: 'initial' };

  const maximized = saved.maximized === true;
  const cx = saved.x + saved.width / 2;
  const cy = saved.y + saved.height / 2;
  const home = screens.map((s) => s.workArea).find((a) => usable(a) && inside(a, cx, cy));
  if (!home) return { bounds: centred(fitSize(saved, main, sizes.min), main), maximized, how: 'recentred' };

  // As saved, when it is on its screen give or take the invisible frame.
  const fits =
    saved.width >= Math.min(sizes.min.width, home.width) &&
    saved.height >= Math.min(sizes.min.height, home.height) &&
    Math.max(
      home.x - saved.x,
      home.y - saved.y,
      saved.x + saved.width - (home.x + home.width),
      saved.y + saved.height - (home.y + home.height),
    ) <= EDGE_SLACK;
  const size = fitSize(saved, home, sizes.min);
  if (fits)
    return { bounds: { x: saved.x, y: saved.y, width: saved.width, height: saved.height }, maximized, how: 'saved' };
  return {
    bounds: {
      x: Math.round(Math.min(Math.max(saved.x, home.x), home.x + home.width - size.width)),
      y: Math.round(Math.min(Math.max(saved.y, home.y), home.y + home.height - size.height)),
      ...size,
    },
    maximized,
    how: 'fitted',
  };
}

// ---- While somebody drags an edge (Windows, electron/steady-edges.ts) ----
//
// Edges here are real pixels of the whole desktop, as Windows counts them: between screens of different scaling
// only those stay put.

export interface Edges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A screen in both kinds of numbers: `dip` as Electron gives it, `px` its top left corner in real pixels. */
export interface ScaledScreen {
  scale: number;
  dip: Rect;
  px: { x: number; y: number };
}

type Size = { width: number; height: number };

/** The invisible frame Windows keeps left, right and below a window, in pixels, by scaling. */
const FRAMES: readonly (readonly [scale: number, px: number])[] = [
  [1, 8],
  [1.25, 9],
  [1.5, 11],
  [1.75, 12],
  [2, 13],
  [2.25, 14],
  [2.5, 16],
  [3, 18],
];
/** The same in the whole scaled units that Electron counts it in: 11 pixels at 150% are 7. */
export const frameAt = (scale: number): number => {
  const [at, px] = FRAMES.reduce((a, b) => (Math.abs(b[0] - scale) < Math.abs(a[0] - scale) ? b : a));
  return Math.floor(px / at);
};

export const edgesIn = (s: ScaledScreen, r: Rect): Edges => ({
  left: s.px.x + (r.x - s.dip.x) * s.scale,
  top: s.px.y + (r.y - s.dip.y) * s.scale,
  right: s.px.x + (r.x + r.width - s.dip.x) * s.scale,
  bottom: s.px.y + (r.y + r.height - s.dip.y) * s.scale,
});

/**
 * Where the window goes: the edges being dragged (`edge`, as in Electron's will-resize: left, top-right and so on)
 * where they were asked to be, the others where they were `held`. At the smallest size the dragged ones stop.
 */
export function heldEdges(edge: string, held: Edges, asked: Edges, min: Size): Edges {
  const to = { ...held };
  if (edge.includes('left')) to.left = Math.min(asked.left, held.right - min.width);
  if (edge.includes('right')) to.right = Math.max(asked.right, held.left + min.width);
  if (edge.includes('top')) to.top = Math.min(asked.top, held.bottom - min.height);
  if (edge.includes('bottom')) to.bottom = Math.max(asked.bottom, held.top + min.height);
  return to;
}

/** Whether more than a sliver of it is on a screen that is scaled another way. */
export const onOtherScale = (e: Edges, scale: number, screens: readonly ScaledScreen[], sliver = 4): boolean =>
  screens.some(
    (s) =>
      s.scale !== scale &&
      Math.min(e.right, s.px.x + s.dip.width * s.scale) - Math.max(e.left, s.px.x) > sliver &&
      Math.min(e.bottom, s.px.y + s.dip.height * s.scale) - Math.max(e.top, s.px.y) > sliver,
  );

/** One direction of dipRect: a start and a length. `first` and `last` say which end matters more. */
function dipSpan(from: number, to: number, scale: number, min: number, first: number, last: number) {
  const x0 = Math.round(from / scale);
  const n0 = Math.round((to - from) / scale);
  let best = { x: x0, n: Math.max(min, n0) };
  let least = Infinity;
  for (let x = x0 - 2; x <= x0 + 2; x++)
    for (let n = Math.max(min, n0 - 3); n <= Math.max(min, n0) + 3; n++) {
      // As Electron makes pixels of it: the start to the nearest one (a half goes away from 0), the length as all
      // pixels it touches.
      const a = x * scale;
      const start = Math.sign(a) * Math.round(Math.abs(a));
      const end = start + Math.ceil(a + n * scale - 1e-6) - Math.floor(a + 1e-6);
      const off = first * Math.abs(start - from) + last * Math.abs(end - to);
      if (off < least - 1e-9) [best, least] = [{ x, n }, off];
    }
  return best;
}

/**
 * The whole numbers for setBounds that come closest to these edges on this screen. At 150% not every pixel can be
 * named, so the edges that are held come first and a dragged one may be a pixel or two off. `to` is with the
 * invisible frame, which setBounds leaves out: `frame` is how wide it is, as from frameAt, or 0.
 */
export function dipRect(to: Edges, s: ScaledScreen, edge: string, min: Size, frame: number): Rect {
  const weight = (side: string) => (edge.includes(side) ? 1 : 100);
  const across = dipSpan(
    to.left - s.px.x,
    to.right - s.px.x,
    s.scale,
    min.width + 2 * frame,
    weight('left'),
    weight('right'),
  );
  const down = dipSpan(
    to.top - s.px.y,
    to.bottom - s.px.y,
    s.scale,
    min.height + frame,
    weight('top'),
    weight('bottom'),
  );
  return {
    x: s.dip.x + across.x + frame,
    y: s.dip.y + down.x,
    width: across.n - 2 * frame,
    height: down.n - frame,
  };
}

/** A snapped window fills part of one screen. Null when it does; else the part of it that is on the screen. */
export function snappedFit(now: Rect, area: Rect, min: Size): Rect | null {
  const x = Math.max(now.x, area.x);
  const y = Math.max(now.y, area.y);
  const width = Math.min(now.x + now.width, area.x + area.width) - x;
  const height = Math.min(now.y + now.height, area.y + area.height) - y;
  const over = Math.max(now.width - width, now.height - height);
  // Too little left to be that half or quarter: something else is going on, and it is left alone.
  return over <= EDGE_SLACK || width < min.width || height < min.height ? null : { x, y, width, height };
}
