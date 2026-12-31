// Windows that lost their screen: the examples of two desktop guides, taken out of the guide text and run with made-up
// screens and windows. Here it reads replacements.json beside it; copied to tests/unit it reads the packs.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface Entry {
  id: string;
  body: string;
}
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Entry[];
const staged = path.join(import.meta.dirname, 'replacements.json');
const packs = path.join(import.meta.dirname, '../../electron/knowledge/packs');
const entries = existsSync(staged)
  ? json(staged)
  : ['client.json', 'desktop-advanced.json'].flatMap((f) => json(path.join(packs, f)));

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
async function code(id: string, names = ''): Promise<Record<string, Code>> {
  const body = entries.find((e) => e.id === id)!.body;
  const js = [...body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
  const all = names ? `${js}\nexport { ${names} };` : js;
  return (await import(
    /* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(all).toString('base64')}`
  )) as Record<string, Code>;
}
const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

const laptop = { id: 1, workArea: box(0, 0, 1024, 720) };
const right = { id: 2, workArea: box(1024, 0, 2560, 1400) };
const left = { id: 3, workArea: box(-1920, 0, 1920, 1040) };
const inside = (b: Code, a: Code) =>
  b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height;

describe('restore-bounds: the place at a start', () => {
  const load = () => code('desktop/window-lifecycle/restore-bounds', 'fit, place, reachable');
  const saved = { bounds: box(1200, 100, 1200, 900), screen: 2, area: right.workArea, maximized: false };

  it('keeps a window whose screen is there, on both sides of zero', async () => {
    const { place } = await load();
    expect(place(saved, [laptop, right], 1)).toEqual(saved.bounds);
    const onLeft = { bounds: box(-1800, 50, 900, 600), screen: 3, area: left.workArea };
    expect(place(onLeft, [laptop, left], 1)).toEqual(onLeft.bounds);
  });

  it('follows its screen when the screens are arranged anew', async () => {
    const { place } = await load();
    const moved = { id: 2, workArea: box(-2560, 200, 2560, 1400) };
    // 176 from the left edge of that screen before and after, though the old numbers now lie on no screen.
    expect(place(saved, [laptop, moved], 1)).toEqual(box(-2560 + 176, 300, 1200, 900));
    // Measured from the work area, so a bar that moved to the top takes the window along.
    const bar = { id: 2, workArea: box(1024, 40, 2560, 1360) };
    expect(place({ ...saved, area: box(1024, 10, 2560, 1390) }, [laptop, bar], 1).y).toBe(130);
    // The same screen with a lower resolution: pulled in, whole.
    const small = { id: 2, workArea: box(1024, 0, 1280, 700) };
    expect(place(saved, [laptop, small], 1)).toEqual(box(1104, 0, 1200, 700));
  });

  it('centres on the primary screen when the old one is gone', async () => {
    const { place } = await load();
    expect(place(saved, [laptop], 1)).toEqual(laptop.workArea); // larger than the laptop: cut to it
    const small = { ...saved, bounds: box(3000, 900, 500, 400) };
    expect(place(small, [laptop], 1)).toEqual(box(262, 160, 500, 400));
    expect(place(small, [left, laptop], 1)).toEqual(box(262, 160, 500, 400)); // primary, not the first
    expect(place(small, [left, laptop], 99).x).toBeLessThan(0); // unknown primary: any that is there
  });

  it('takes the screen under the larger part when the ids are new', async () => {
    const { place } = await load();
    const again = { id: 77, workArea: right.workArea };
    expect(place(saved, [laptop, again], 1)).toEqual(saved.bounds);
    const straddles = { bounds: box(900, 10, 800, 500), screen: 55, area: box(0, 0, 9, 9) };
    expect(place(straddles, [laptop, again], 1)).toEqual(box(1024, 10, 800, 500));
    expect(place({ bounds: saved.bounds }, [again, laptop], 1)).toEqual(saved.bounds); // an older file without a screen
  });

  it('gives a usable window for broken files and none without a screen', async () => {
    const { place } = await load();
    for (const bad of [
      null,
      undefined,
      {},
      { bounds: null },
      { bounds: box(NaN, 0, 5, 5) },
      { bounds: box(0, 0, 0, 9) },
    ])
      expect(place(bad, [laptop], 1)).toEqual(box(112, 0, 800, 720));
    expect(place(saved, [], 1)).toBeNull();
    expect(place(saved, [{ id: 1, workArea: box(0, 0, 0, 0) }], 1)).toBeNull();
    expect(place(saved, [{ id: 1, workArea: undefined }, right], 1)).toEqual(saved.bounds);
  });

  it('never leaves any part outside, wherever the saved place was', async () => {
    const { place } = await load();
    for (const screens of [[laptop], [laptop, right], [left, laptop, right]])
      for (let x = -6000; x <= 6000; x += 437)
        for (let y = -3000; y <= 3000; y += 311)
          for (const [w, h] of [
            [200, 150],
            [1200, 900],
            [9000, 9000],
          ] as const) {
            const b = place({ bounds: box(x, y, w, h), screen: 2, area: right.workArea }, screens, 1);
            expect(screens.some((s) => inside(b, s.workArea))).toBe(true);
          }
  });

  it('asks whether the title bar can be caught, not whether a corner is visible', async () => {
    const { reachable } = await load();
    const at = (x: number, y: number, w = 600, h = 400) => reachable(box(x, y, w, h), [laptop, right]);
    expect(at(100, 100)).toBe(true);
    expect(at(100, -300)).toBe(false); // the lower part is in view, the bar is not
    expect(at(100, -10)).toBe(true);
    expect(at(-500, 100)).toBe(true); // 100 units still there
    expect(at(-501, 100)).toBe(false);
    expect(at(100, 704)).toBe(true);
    expect(at(100, 705)).toBe(false); // behind the taskbar
    expect(at(700, 100)).toBe(true); // across two screens
    expect(reachable(box(0, 0, 60, 60), [laptop])).toBe(true); // narrower than 100
    expect(reachable(box(0, 0, 600, 400), [])).toBe(false);
    expect(reachable(box(0, 0, 600, 400), [{ id: 1 }])).toBe(false);
  });
});

describe('restore-bounds: screens that come and go while the app runs', () => {
  function desk(screens: Code[]) {
    const s = { screens, jobs: new Map<number, { at: number; run: () => void }>(), now: 0, id: 0, saved: [] as Code[] };
    return Object.assign(s, {
      later: (run: () => void, ms: number) => (s.jobs.set(++s.id, { at: s.now + ms, run }), s.id),
      stop: (id: number) => void s.jobs.delete(id),
      pass(ms: number) {
        const end = s.now + ms;
        for (;;) {
          const [id, job] = [...s.jobs].sort((a, b) => a[1].at - b[1].at)[0] ?? [];
          if (!job || job.at > end) break;
          s.now = job.at;
          s.jobs.delete(id!);
          job.run();
        }
        s.now = end;
      },
    });
  }
  function win(bounds: Code) {
    return {
      bounds,
      state: 'normal',
      sets: 0,
      getNormalBounds() {
        return { ...this.bounds };
      },
      setBounds(b: Code) {
        this.sets++;
        this.bounds = { ...b };
      },
      isMinimized() {
        return this.state === 'minimized';
      },
      isMaximized() {
        return this.state === 'maximized';
      },
      isFullScreen() {
        return this.state === 'full';
      },
    };
  }
  const home = { bounds: box(1200, 100, 700, 500), screen: 2, area: right.workArea, maximized: false };
  async function start(screens: Code[] = [laptop, right], saved: Code = home, at: Code = saved.bounds) {
    const { windowKeeper } = await code('desktop/window-lifecycle/restore-bounds', 'windowKeeper');
    const d = desk(screens);
    const w = win(at);
    const keeper = windowKeeper({
      displays: () => d.screens,
      primary: () => 1,
      save: (_: Code, p: Code) => d.saved.push(p),
      later: d.later,
      stop: d.stop,
    });
    keeper.add(w, saved);
    return { d, w, keeper };
  }
  const onLaptop = box(162, 110, 700, 500);

  it('brings the window over once and home again, and saves neither', async () => {
    const { d, w, keeper } = await start();
    d.screens = [laptop];
    for (let i = 0; i < 4; i++) {
      keeper.screensChanged(); // removed, metrics, metrics: one dock, several events
      d.pass(300);
      expect(w.sets).toBe(0);
    }
    d.pass(1000);
    expect([w.bounds, w.sets]).toEqual([onLaptop, 1]);
    keeper.touched(w); // the event of that very move
    d.pass(1000);
    expect(d.saved.map((s) => s.bounds)).toEqual([home.bounds]); // still the person's place
    d.screens = [laptop, right];
    keeper.screensChanged();
    d.pass(1000);
    expect(w.bounds).toEqual(home.bounds);
  });

  it('knows the moves of the system from those of a person', async () => {
    const { d, w, keeper } = await start();
    // The system moves the window first and tells about the screen afterwards.
    w.bounds = box(50, 50, 700, 500);
    keeper.touched(w);
    d.screens = [laptop];
    keeper.screensChanged();
    d.pass(3000);
    expect([w.sets, d.saved]).toEqual([0, []]); // it can be reached, so it stays
    // Now the person moves it: this is the new home, and the returning screen leaves it alone.
    w.bounds = box(200, 60, 700, 500);
    keeper.touched(w);
    d.pass(1000);
    expect(d.saved.at(-1)).toMatchObject({ bounds: w.bounds, screen: 1 });
    d.screens = [laptop, right];
    keeper.screensChanged();
    d.pass(1000);
    expect([w.bounds.x, w.sets]).toEqual([200, 0]);
  });

  it('leaves minimized windows to the system and looks when they come back', async () => {
    const { d, w, keeper } = await start();
    w.state = 'minimized';
    d.screens = [laptop];
    keeper.screensChanged();
    d.pass(1000);
    expect(w.sets).toBe(0);
    w.state = 'normal';
    keeper.check(w);
    expect(w.bounds).toEqual(onLaptop);
    // The other way: the monitor is back before the window is.
    const b = await start();
    b.w.state = 'minimized';
    b.d.screens = [laptop];
    b.keeper.screensChanged();
    b.d.pass(1000);
    b.d.screens = [laptop, right];
    b.keeper.screensChanged();
    b.d.pass(1000);
    b.w.state = 'normal';
    b.keeper.check(b.w);
    expect([b.w.sets, b.w.bounds]).toEqual([0, home.bounds]);
  });

  it('sends a window home that was maximized while its monitor came back', async () => {
    const { d, w, keeper } = await start();
    w.state = 'maximized';
    w.bounds = box(30, 30, 700, 500); // the system moved its normal place too
    d.screens = [laptop];
    keeper.screensChanged();
    d.pass(1000);
    d.screens = [laptop, right];
    keeper.screensChanged();
    d.pass(1000);
    expect(w.sets).toBe(0);
    w.state = 'normal';
    keeper.check(w);
    expect(w.bounds).toEqual(home.bounds);
  });

  it('keeps the desk layout through a day without the monitor', async () => {
    // Started on the laptop alone: placed there, home still at the desk.
    const { d, w, keeper } = await start([laptop], home, onLaptop);
    keeper.touched(w);
    d.pass(1000);
    w.state = 'maximized';
    keeper.touched(w);
    d.pass(1000);
    expect(d.saved.at(-1)).toEqual({ ...home, maximized: true });
    w.state = 'normal';
    d.screens = [laptop, right];
    keeper.screensChanged();
    d.pass(1000);
    expect(w.bounds).toEqual(home.bounds);
  });

  it('does not take a quick restore after a move for a forced place', async () => {
    const { d, w, keeper } = await start();
    w.bounds = box(1500, 200, 700, 500);
    keeper.touched(w);
    keeper.check(w);
    d.pass(1000);
    expect(d.saved.at(-1).bounds).toEqual(w.bounds);
    expect(w.sets).toBe(0);
  });

  it('leaves a window half over the edge, copes with no screen, and forgets a closed one', async () => {
    const half = { ...home, bounds: box(3400, 100, 700, 500) };
    const { d, w, keeper } = await start([laptop, right], half);
    keeper.screensChanged();
    d.pass(1000);
    expect(w.sets).toBe(0);
    d.screens = [];
    keeper.screensChanged();
    d.pass(1000);
    expect(w.sets).toBe(0);
    keeper.touched(w);
    d.pass(1000);
    expect(d.saved.every((s) => s.bounds.x === 3400 && s.screen === 2)).toBe(true); // its home, nothing else
    keeper.touched(w);
    keeper.remove(w);
    expect(d.jobs.size).toBe(0);
    d.screens = [laptop];
    keeper.screensChanged();
    d.pass(1000);
    expect(w.sets).toBe(0);
  });

  it('holds still until the screens are quiet, and saves no move made meanwhile', async () => {
    const { d, w, keeper } = await start();
    w.bounds = box(1300, 40, 700, 500);
    keeper.touched(w);
    d.screens = [laptop, right];
    d.pass(499);
    keeper.screensChanged();
    d.pass(500);
    expect(d.saved).toEqual([]);
    d.screens = [laptop];
    keeper.check(w); // restored in the middle of it
    expect(w.sets).toBe(0);
    d.pass(500);
    expect(w.sets).toBe(1);
  });

  it('saves one place for a long drag, and none for a minimized or full screen window', async () => {
    const { d, w, keeper } = await start();
    for (let i = 0; i < 20; i++) {
      w.bounds = box(1300 + i * 10, 40, 700, 500);
      keeper.touched(w);
      d.pass(100);
    }
    d.pass(1000);
    expect(d.saved.map((s) => s.bounds.x)).toEqual([1490]);
    for (const state of ['minimized', 'full']) {
      w.state = state;
      w.bounds = box(1100, 5, 700, 500);
      keeper.touched(w);
      d.pass(1000);
    }
    expect(d.saved).toHaveLength(1);
  });

  it('sets a place again when the first try was scaled for the old screen', async () => {
    const { d, w, keeper } = await start();
    w.setBounds = function (b: Code) {
      this.sets++;
      this.bounds =
        this.sets % 2 ? { ...b, width: Math.round(b.width / 1.5), height: Math.round(b.height / 1.5) } : { ...b };
    };
    d.screens = [laptop];
    keeper.screensChanged();
    d.pass(1000);
    expect([w.bounds, w.sets]).toEqual([onLaptop, 2]);
    d.screens = [laptop, right];
    keeper.screensChanged();
    d.pass(1000);
    expect(w.bounds).toEqual(home.bounds);
  });

  it('does not let a window grow by the rounding of each start', async () => {
    let saved: Code = home;
    for (let i = 0; i < 5; i++) {
      const b = saved.bounds;
      const { d, w, keeper } = await start([laptop, right], saved, { ...b, width: b.width + 3, height: b.height + 3 });
      keeper.touched(w);
      d.pass(1000);
      saved = d.saved.at(-1);
      expect(w.sets).toBe(0);
    }
    expect(saved).toEqual(home);
    const { d, w, keeper } = await start([laptop, right], home, { ...home.bounds, x: home.bounds.x + 5 });
    keeper.touched(w);
    d.pass(1000);
    w.bounds = { ...home.bounds, x: home.bounds.x + 10 }; // more than rounding: a wish
    keeper.touched(w);
    d.pass(1000);
    expect(d.saved.at(-1).bounds.x).toBe(home.bounds.x + 10);
  });

  it('waits for its own screen and not for any other', async () => {
    const { d, w, keeper } = await start();
    d.screens = [laptop];
    keeper.screensChanged();
    d.pass(1000);
    d.screens = [laptop, left];
    keeper.screensChanged();
    d.pass(1000);
    expect([w.bounds, w.sets]).toEqual([onLaptop, 1]);
    d.screens = [laptop, left, right];
    keeper.screensChanged();
    d.pass(1000);
    expect(w.bounds).toEqual(home.bounds);
    // At home it is no longer a forced place: a move to where it stood before counts as a wish.
    w.bounds = onLaptop;
    keeper.touched(w);
    d.pass(1000);
    expect(d.saved.at(-1)).toMatchObject({ bounds: onLaptop, screen: 1 });
  });

  it('takes a first start without a saved place', async () => {
    const { d, w, keeper } = await start([laptop, right], {}, box(1100, 20, 700, 500));
    keeper.touched(w);
    d.pass(1000);
    expect(d.saved).toEqual([{ bounds: w.bounds, screen: 2, area: right.workArea, maximized: false }]);
    const b = await start([laptop, right], null, box(1100, 20, 700, 500));
    b.d.screens = [laptop];
    b.keeper.screensChanged();
    b.d.pass(1000);
    expect(inside(b.w.bounds, laptop.workArea)).toBe(true);
    b.keeper.screensChanged();
    b.d.pass(1000);
    expect(b.w.sets).toBe(1);
  });
});

describe('moving-between-scales: a lost window in pixels', () => {
  const main = { id: 'main', scale: 1.5, px: box(0, 0, 2880, 1800), work: box(0, 0, 2880, 1740) };
  const side = { id: 'side', scale: 1, px: box(-1920, 0, 1920, 1080), work: box(-1920, 40, 1920, 1040) };
  const saved = { screen: 'side', x: 100, y: 50, width: 800, height: 600 };

  it('uses the scale of the screen it lands on', async () => {
    const { bringBack } = await code('desktop/displays/moving-between-scales');
    expect(bringBack([main, side], saved, 'main')).toEqual({ ...box(-1820, 90, 800, 600), screen: 'side' });
    expect(bringBack([main], saved, 'main')).toEqual({ ...box(150, 75, 1200, 900), screen: 'main' });
    expect(bringBack([side, main], { ...saved, screen: 'gone' }, 'main').screen).toBe('main');
    expect(bringBack([side], { ...saved, screen: 'gone' }, 'main').screen).toBe('side');
  });

  it('keeps all of it in the work area and refuses what it cannot use', async () => {
    const { bringBack } = await code('desktop/displays/moving-between-scales');
    for (const s of [main, side])
      for (const x of [-5000, -1, 0, 900, 5000])
        for (const y of [-5000, 0, 700, 5000])
          for (const size of [120, 900, 9000]) {
            const b = bringBack([s], { screen: 'x', x, y, width: size, height: size }, 'main');
            expect(inside(b, s.work)).toBe(true);
          }
    expect(bringBack([{ ...main, work: undefined }], { ...saved, y: 9999 }, 'main').y).toBe(900);
    for (const bad of [null, {}, { ...saved, x: NaN }, { ...saved, width: 0 }])
      expect(bringBack([main], bad, 'main')).toBeNull();
    for (const s of [[], [{ ...main, scale: 0 }], [{ ...main, px: null }]])
      expect(bringBack(s, saved, 'main')).toBeNull();
  });
});
