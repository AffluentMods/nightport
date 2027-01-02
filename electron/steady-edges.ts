// Windows only: while I drag an edge of a window, the opposite edge stays where it was.
//
// Two things pushed it away. Below the smallest size Windows makes the window wider to the right, whichever edge is
// dragged. And when the window comes to count as being on a screen with another scaling, its size is multiplied by
// the difference. So the size Windows is about to use (will-resize) is looked at first. Nearly always it is fine and
// nothing is done. Where it isn't, the window is put in the right place at once, and Electron then tells Windows that
// place in answer to its question: Windows goes on from there, with nothing to correct afterwards.
import type { BrowserWindow, Screen } from 'electron';
import {
  dipRect,
  type Edges,
  edgesIn,
  frameAt,
  heldEdges,
  onOtherScale,
  type Rect,
  type ScaledScreen,
  snappedFit,
} from './window-bounds';

type Win = Pick<
  BrowserWindow,
  'getBounds' | 'setBounds' | 'isDestroyed' | 'isSnapped' | 'isMaximized' | 'isMinimized'
> & {
  on(event: string, listener: (...args: never[]) => void): unknown;
};
type Screens = Pick<Screen, 'getAllDisplays' | 'getDisplayMatching' | 'dipToScreenRect' | 'dipToScreenPoint'>;

/** Coming onto another scaling takes a second try, since the first is multiplied. Never more than this. */
const TRIES = 3;
/** How long after Windows snapped it to a screen with another scaling the result is looked at. */
const SNAP_MS = 150;

export function keepEdgesSteady(
  win: Win,
  min: { width: number; height: number },
  screen: Screens,
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform !== 'win32') return;
  /** All screens, the one the window is on first: of two with the same scaling that is the one to count from. */
  const screens = (): ScaledScreen[] => {
    const here = screen.getDisplayMatching(win.getBounds()).id;
    return screen
      .getAllDisplays()
      .toSorted((a, b) => Number(b.id === here) - Number(a.id === here))
      .map((d) => ({
        scale: d.scaleFactor,
        dip: d.bounds,
        px: screen.dipToScreenPoint({ x: d.bounds.x, y: d.bounds.y }),
      }));
  };
  /** The screen whose scaling the window has now, which near a border needn't be the one most of it is on. */
  const current = (all: readonly ScaledScreen[]): ScaledScreen | undefined =>
    all.find((s) => {
      const r = screen.dipToScreenRect(win as BrowserWindow, s.dip);
      return r.x === s.px.x && r.y === s.px.y && Math.abs(r.width - s.dip.width * s.scale) <= 2;
    });

  /** The drag under way: where the edges were when it began, and whether the window has an invisible frame. */
  let drag: { edge: string; held: Edges; framed: boolean; put: (Rect & { scale: number }) | null } | null = null;

  const over = () => (drag = null);
  win.on('resized', over);
  win.on('will-move', over);
  win.on('will-resize', (e: { preventDefault(): void }, next: Rect, { edge }: { edge: string }) => {
    const all = screens();
    let on = current(all);
    if (!on) return;
    const asked = edgesIn(on, next);
    if (drag?.edge !== edge) {
      const now = edgesIn(on, win.getBounds());
      // One of the two sides is not being dragged, and shows the frame.
      const frame = edge.includes('left') ? asked.right - now.right : now.left - asked.left;
      drag = { edge, held: asked, framed: frame >= 4, put: null };
    }
    const { held, framed } = drag;
    const frameOf = (s: ScaledScreen) => (framed ? frameAt(s.scale) : 0);
    const aim = (s: ScaledScreen) =>
      heldEdges(edge, held, asked, {
        width: Math.ceil((min.width + 2 * frameOf(s)) * s.scale),
        height: Math.ceil((min.height + frameOf(s)) * s.scale),
      });
    const to = aim(on);
    const differs = (['left', 'top', 'right', 'bottom'] as const).some((k) => Math.abs(to[k] - asked[k]) > 2);
    // The invisible frame of a window at a screen's edge lies on the next one: that is no crossing.
    const frame = frameOf(on) * on.scale;
    const seen = { left: to.left + frame, top: to.top, right: to.right - frame, bottom: to.bottom - frame };
    if (!differs && !onOtherScale(seen, on.scale, all)) {
      drag.put = null;
      return;
    }
    e.preventDefault();
    for (let i = 0; i < TRIES && on; i++) {
      const scale: number = on.scale;
      const r = dipRect(aim(on), on, edge, min, frameOf(on));
      const { put } = drag;
      // At the smallest size each step asks for the same again.
      if (
        put &&
        put.scale === scale &&
        put.x === r.x &&
        put.y === r.y &&
        put.width === r.width &&
        put.height === r.height
      )
        return;
      drag.put = { ...r, scale };
      win.setBounds(r);
      on = current(all);
      if (on?.scale === scale) return;
    }
  });

  // Snapped with the keys or the mouse to a screen with another scaling, it may come out multiplied too.
  let scale: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  win.on('resize', () => {
    const now = current(screens())?.scale;
    if (now === scale) return;
    const before = scale;
    scale = now;
    if (before === undefined || drag) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (win.isDestroyed() || drag || !win.isSnapped() || win.isMaximized() || win.isMinimized()) return;
      const at = win.getBounds();
      const fit = snappedFit(at, screen.getDisplayMatching(at).workArea, min);
      if (fit) win.setBounds(fit);
    }, SNAP_MS);
  });
  win.on('closed', () => clearTimeout(timer));
}
