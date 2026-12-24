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
