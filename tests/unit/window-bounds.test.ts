import { describe, expect, it } from 'vitest';
import { placeWindow, type Rect, type ScreenLike } from '../../electron/window-bounds';
import { SPLASH_DELAY_MS, SPLASH_MIN_HOLD_MS, splashWait } from '../../src/bootSplash';

// Where the main window opens: back where it was only if that is still on a screen that is there.

const SIZES = { initial: { width: 1280, height: 820 }, min: { width: 900, height: 600 } };
const screenAt = (x: number, y: number, width: number, height: number): ScreenLike => ({
  workArea: { x, y, width, height },
});
const main = screenAt(0, 0, 1920, 1040);
const right = screenAt(1920, 0, 2560, 1400);
const onSomeScreen = (b: Rect, screens: ScreenLike[]) =>
  screens.some(
    ({ workArea: a }) => b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height,
  );

describe('placing the window', () => {
  it('nothing saved: the first size, centred on the main screen', () => {
    expect(placeWindow(null, [main, right], main, SIZES)).toEqual({
      bounds: { x: 320, y: 110, width: 1280, height: 820 },
      maximized: false,
      how: 'initial',
    });
  });

  it('where it was, on either screen, exactly as saved', () => {
    const a = { x: 100, y: 80, width: 1400, height: 900, maximized: false };
    expect(placeWindow(a, [main, right], main, SIZES)).toEqual({
      bounds: { x: 100, y: 80, width: 1400, height: 900 },
      maximized: false,
      how: 'saved',
    });
    const b = { x: 2400, y: 200, width: 1600, height: 1000, maximized: true };
    expect(placeWindow(b, [main, right], main, SIZES)).toEqual({
      bounds: { x: 2400, y: 200, width: 1600, height: 1000 },
      maximized: true,
      how: 'saved',
    });
  });

  it('its screen was unplugged: same size, centred on the main screen, still maximised if it was', () => {
    const saved = { x: 2400, y: 200, width: 1600, height: 1000, maximized: true };
    const p = placeWindow(saved, [main], main, SIZES);
    expect(p).toEqual({ bounds: { x: 160, y: 20, width: 1600, height: 1000 }, maximized: true, how: 'recentred' });
    expect(onSomeScreen(p.bounds, [main])).toBe(true);
  });

  it('a window from a bigger screen that is gone is shrunk to fit the one that is left', () => {
    const saved = { x: 1920, y: 0, width: 2560, height: 1400, maximized: false };
    const p = placeWindow(saved, [main], main, SIZES);
    expect(p.how).toBe('recentred');
    expect(p.bounds).toEqual({ x: 0, y: 0, width: 1920, height: 1040 });
  });

  it('a screen at negative coordinates (left of the main one) counts as a screen', () => {
    const left = screenAt(-1920, 0, 1920, 1040);
    const saved = { x: -1800, y: 60, width: 1300, height: 800, maximized: false };
    expect(placeWindow(saved, [left, main], main, SIZES).how).toBe('saved');
    // And once it is gone, the window comes back to the main one.
    const p = placeWindow(saved, [main], main, SIZES);
    expect(p.how).toBe('recentred');
    expect(onSomeScreen(p.bounds, [main])).toBe(true);
  });

  it('hanging off an edge with its centre still on screen: pulled in, same size', () => {
    const saved = { x: 1200, y: 300, width: 1000, height: 700, maximized: false };
    expect(placeWindow(saved, [main], main, SIZES)).toEqual({
      bounds: { x: 920, y: 300, width: 1000, height: 700 },
      maximized: false,
      how: 'fitted',
    });
  });

  it('the few pixels a snapped window sits past the edge are left alone', () => {
    const saved = { x: -7, y: 0, width: 974, height: 1047, maximized: false };
    expect(placeWindow(saved, [main], main, SIZES).how).toBe('saved');
  });

  it('a screen whose resolution dropped: the window shrinks to it', () => {
    const small = screenAt(0, 0, 1280, 680);
    const saved = { x: 100, y: 50, width: 1400, height: 900, maximized: false };
    const p = placeWindow(saved, [small], small, SIZES);
    expect(p).toEqual({ bounds: { x: 0, y: 0, width: 1280, height: 680 }, maximized: false, how: 'fitted' });
  });

  it('a screen smaller than the smallest window still gets a window that fits it', () => {
    const tiny = screenAt(0, 0, 800, 500);
    expect(placeWindow(null, [tiny], tiny, SIZES).bounds).toEqual({ x: 0, y: 0, width: 800, height: 500 });
  });

  it('nonsense that was saved is treated as nothing saved', () => {
    for (const bad of [
      { x: Number.NaN, y: 0, width: 1000, height: 700 },
      { x: 0, y: 0, width: 0, height: 700 },
      { x: 0, y: 0, width: 1000, height: -5 },
      { x: Number.POSITIVE_INFINITY, y: 0, width: 1000, height: 700 },
    ])
      expect(placeWindow(bad, [main], main, SIZES).how).toBe('initial');
  });

  it('never returns a place off every screen, whatever was saved', () => {
    const layouts = [[main], [main, right], [screenAt(-2560, -200, 2560, 1400), main], [screenAt(0, 0, 1366, 728)]];
    for (const screens of layouts)
      for (const x of [-9000, -1930, -7, 0, 900, 1915, 4000, 50_000])
        for (const y of [-5000, -7, 0, 500, 1035, 9000])
          for (const [width, height] of [
            [900, 600],
            [1280, 820],
            [3000, 2000],
          ]) {
            const p = placeWindow(
              { x, y, width: width!, height: height!, maximized: false },
              screens,
              screens[0]!,
              SIZES,
            );
            if (p.how !== 'saved') expect(onSomeScreen(p.bounds, screens)).toBe(true);
            else {
              const cx = p.bounds.x + p.bounds.width / 2;
              const cy = p.bounds.y + p.bounds.height / 2;
              expect(
                screens.some(({ workArea: a }) => cx >= a.x && cx < a.x + a.width && cy >= a.y && cy < a.y + a.height),
              ).toBe(true);
            }
          }
  });

  it('with no screen it can read, it gives the first size and lets the system place it', () => {
    const none = { workArea: { x: 0, y: 0, width: 0, height: 0 } };
    expect(placeWindow(null, [], none, SIZES)).toEqual({
      bounds: { x: 0, y: 0, width: 1280, height: 820 },
      maximized: false,
      how: 'initial',
    });
  });
});

describe('the splash', () => {
  it('a start faster than its delay never waits on it', () => {
    expect(splashWait(0)).toBe(0);
    expect(splashWait(SPLASH_DELAY_MS - 1)).toBe(0);
  });

  it('once shown it stays for its minimum hold, then goes at once', () => {
    expect(splashWait(SPLASH_DELAY_MS)).toBe(SPLASH_MIN_HOLD_MS);
    expect(splashWait(SPLASH_DELAY_MS + 100)).toBe(SPLASH_MIN_HOLD_MS - 100);
    expect(splashWait(SPLASH_DELAY_MS + SPLASH_MIN_HOLD_MS)).toBe(0);
    expect(splashWait(60_000)).toBe(0);
    expect(splashWait(Number.NaN)).toBe(0);
  });

  it('its delay and hold are inside the usual rule: 150 to 300ms before, 300 to 500ms at least', () => {
    expect(SPLASH_DELAY_MS).toBeGreaterThanOrEqual(150);
    expect(SPLASH_DELAY_MS).toBeLessThanOrEqual(300);
    expect(SPLASH_MIN_HOLD_MS).toBeGreaterThanOrEqual(300);
    expect(SPLASH_MIN_HOLD_MS).toBeLessThanOrEqual(500);
  });
});
