// The guides on desktop interfaces and native workflows (electron/knowledge/packs/desktop-advanced.json). Each JavaScript
// example is taken out of the guide as it is written there and run here, so "tested" is about the very text a chat
// reads. Offline, with made-up data; files are written to a temp folder only.
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const PACK = path.join(import.meta.dirname, '../../electron/knowledge/packs/desktop-advanced.json');

interface Entry {
  id: string;
  body: string;
}
const json = <T>(file: string) => JSON.parse(readFileSync(file, 'utf8')) as T;
const entries = json<Entry[]>(PACK);

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const used = new Set<string>();
async function code(id: string): Promise<Record<string, Code>> {
  const entry = entries.find((e) => e.id === `desktop/${id}`);
  if (!entry) throw new Error(`no guide ${id}`);
  used.add(entry.id);
  const js = [...entry.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
  return (await import(
    /* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`
  )) as Record<string, Code>;
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const temp = mkdtempSync(path.join(tmpdir(), 'desktop guides ü '));
afterAll(() => rmSync(temp, { recursive: true, force: true, maxRetries: 5 }));
const folder = () => mkdtempSync(path.join(temp, 'a '));
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('screens', () => {
  // 1920 at 100% on the left (negative), 2880 at 150% in the middle, 1600 at 200% above it.
  const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
  const screens = [
    { id: 'main', scale: 1.5, dip: box(0, 0, 1920, 1200), px: box(0, 0, 2880, 1800), work: box(0, 0, 2880, 1740) },
    {
      id: 'left',
      scale: 1,
      dip: box(-1920, 0, 1920, 1080),
      px: box(-1920, 0, 1920, 1080),
      work: box(-1920, 0, 1920, 1040),
    },
    {
      id: 'top',
      scale: 2,
      dip: box(0, -600, 800, 600),
      px: box(0, -1200, 1600, 1200),
      work: box(0, -1200, 1600, 1200),
    },
  ];

  it('turns points of every screen into the other kind and back', async () => {
    const { screenAt, toPixels, toScaled } = await code('displays/moving-between-scales');
    expect(toPixels(screens, { x: 100, y: 100 })).toEqual({ x: 150, y: 150 });
    expect(toPixels(screens, { x: -100, y: 100 })).toEqual({ x: -100, y: 100 });
    expect(toPixels(screens, { x: 10, y: -10 })).toEqual({ x: 20, y: -20 });
    for (const p of [
      { x: 7, y: 9 },
      { x: -1919, y: 3 },
      { x: 4, y: -599 },
    ]) {
      const px = toPixels(screens, p);
      const back = toScaled(screens, px);
      expect(Math.abs(back.x - p.x) + Math.abs(back.y - p.y)).toBeLessThan(1);
    }
    // One pixel left of the border belongs to the left screen, the border itself to the main one.
    expect([-1, 0, 2879, 9999].map((x) => screenAt(screens, { x, y: 10 }).id)).toEqual([
      'left',
      'main',
      'main',
      'main',
    ]);
    for (const p of [null, {}, { x: NaN, y: 1 }, { x: 1 }]) expect(toPixels(screens, p)).toBeNull();
    expect(screenAt([], { x: 1, y: 1 })).toBeNull();
    expect(
      screenAt([{ id: 'broken', scale: 0, dip: box(0, 0, 9, 9), px: box(0, 0, 9, 9) }], { x: 1, y: 1 }),
    ).toBeNull();
  });

  it('changes a dragged window once at the border and keeps the grabbed spot', async () => {
    const { dragged } = await code('displays/moving-between-scales');
    const grab = { x: 0.25, y: 0.1 };
    const sizes: number[] = [];
    for (let x = -300; x <= 300; x += 7) {
      const r = dragged(screens, { x, y: 500 }, { width: 400, height: 300 }, grab);
      sizes.push(r.width);
      expect(Math.abs(r.x + r.width * grab.x - x)).toBeLessThanOrEqual(1);
      expect(Math.abs(r.y + r.height * grab.y - 500)).toBeLessThanOrEqual(1);
    }
    expect(sizes.filter((s, i) => i > 0 && s !== sizes[i - 1])).toEqual([600]);
    expect(dragged(screens, { x: 1, y: 1 }, { width: 400 }, grab)).toBeNull();
    expect(dragged(screens, { x: 1, y: 1 }, { width: 400, height: 3 }, undefined)).toBeNull();
  });

  it('keeps a popup on the screen of its button', async () => {
    const { popup } = await code('displays/moving-between-scales');
    const size = { width: 200, height: 300 };
    expect(popup(screens, box(100, 100, 60, 40), size)).toEqual({
      ...box(100, 140, 300, 450),
      up: false,
      screen: 'main',
    });
    expect(popup(screens, box(2800, 1600, 60, 40), size)).toEqual({
      ...box(2580, 1150, 300, 450),
      up: true,
      screen: 'main',
    });
    expect(popup(screens, box(-50, 10, 40, 40), size)).toMatchObject({ x: -200, y: 50, width: 200, screen: 'left' });
    // Higher than the screen: cut, not pushed over the edge.
    const tall = popup(screens, box(100, 800, 60, 40), { width: 200, height: 5000 });
    expect(tall).toMatchObject({ up: false, y: 840, height: 900 });
    expect(popup(screens, null, size)).toBeNull();
  });

  it('keeps a popup in the work area, wherever its button went', async () => {
    const { popup } = await code('displays/moving-between-scales');
    // A taskbar of 40 below, and the same screen moved to negative numbers.
    for (const [ox, oy] of [
      [0, 0],
      [-1920, -1080],
    ] as const) {
      const one = { id: 'a', scale: 1, px: box(ox, oy, 1920, 1080), work: box(ox, oy, 1920, 1040) };
      const at = (x: number, y: number, height = 240) => {
        const p = popup([one], box(ox + x, oy + y, 100, 30), { width: 200, height });
        return [p.x - ox, p.y - oy, p.width, p.height, p.up];
      };
      expect(at(300, 100)).toEqual([300, 130, 200, 240, false]); // the usual case
      expect(at(300, 900)).toEqual([300, 660, 200, 240, true]);
      expect(at(300, -120)).toEqual([300, 0, 200, 240, false]); // scrolled out above
      expect(at(300, -10)).toEqual([300, 20, 200, 240, false]); // half out
      expect(at(300, 1500)).toEqual([300, 800, 200, 240, true]); // far below
      expect(at(300, 1050)).toEqual([300, 800, 200, 240, true]); // behind the taskbar
      expect(at(300, 1020)).toEqual([300, 780, 200, 240, true]); // half behind it
      expect(at(-500, 100)).toEqual([0, 130, 200, 240, false]);
      expect(at(5000, 100)).toEqual([1720, 130, 200, 240, false]);
      expect(at(300, -120, 5000)).toEqual([300, 0, 200, 1040, false]); // higher than the screen
      expect(at(300, 1500, 5000)).toEqual([300, 0, 200, 1040, true]);
      for (let y = -300; y <= 1400; y += 7)
        for (const height of [1, 240, 900, 5000]) {
          const [, top, , high] = at(300, y, height) as number[];
          expect([y, height, top! >= 0, top! + high! <= 1040, high! > 0]).toEqual([y, height, true, true, true]);
        }
    }
    // A taskbar at the top.
    const top = { id: 'a', scale: 1, px: box(0, 0, 1920, 1080), work: box(0, 40, 1920, 1040) };
    expect(popup([top], box(300, 0, 100, 30), { width: 200, height: 240 })).toMatchObject({ y: 40, up: false });
    expect(popup(screens, box(1, 1, 5, 5), { width: 3 })).toBeNull();
  });

  it('asks for whole pixels and even lines', async () => {
    const { canvasPixels, thinLine, evenLines, pickIcon } = await code('displays/crisp-lines-at-any-scale');
    expect(canvasPixels({ width: 101, height: 40, ratio: 1.25, reported: { width: 127, height: 50 } })).toEqual({
      width: 127,
      height: 50,
      exact: true,
    });
    expect(canvasPixels({ width: 101, height: 40, ratio: 1.25 })).toEqual({ width: 126, height: 50, exact: false });
    for (const v of [undefined, NaN, 0, null])
      expect(canvasPixels({ width: v, height: v, ratio: v })).toEqual({ width: 1, height: 1, exact: false });
    expect(canvasPixels({ width: 10, height: 10, ratio: 2, reported: { width: 0, height: 0 } }).width).toBe(20);
    for (const r of [1, 1.25, 1.5, 1.75, 2])
      for (const at of [0, 1, 10, 11.3, 100]) {
        const line = thinLine(at, r);
        expect([Number.isInteger(line.start), line.thick]).toEqual([true, 1]);
        expect(Math.abs(line.start + 0.5 - at * r)).toBeLessThanOrEqual(1);
      }
    expect([1, 1.25, 1.5, 2].map((r) => thinLine(10, r, 1).thick)).toEqual([1, 1, 2, 2]);
    const lines = evenLines(20, 10, 1.25);
    expect(new Set(lines.slice(1).map((x: number, i: number) => x - lines[i]))).toEqual(new Set([13]));
    expect(pickIcon([16, 24, 32, 48], 16, 1.5)).toBe(24);
    expect(pickIcon([48, 16, 24], 16, 1.25)).toBe(24);
    expect(pickIcon([16, 24], 32, 2)).toBe(24);
    expect(pickIcon([], 16, 1)).toBeNull();
  });

  it('sets a canvas only when its size changed and falls back to an older observer', async () => {
    const { sharpCanvas } = await code('displays/crisp-lines-at-any-scale');
    let report: Code;
    const asked: unknown[] = [];
    class Observer {
      constructor(cb: Code) {
        report = cb;
      }
      observe(_: unknown, o?: { box: string }) {
        asked.push(o?.box);
        if (o) throw new TypeError('box');
      }
      disconnect() {
        asked.push('off');
      }
    }
    let sets = 0;
    const canvas = {
      w: 300,
      h: 150,
      get width() {
        return this.w;
      },
      set width(v) {
        sets++;
        this.w = v;
      },
      get height() {
        return this.h;
      },
      set height(v) {
        sets++;
        this.h = v;
      },
      getContext: () => 'context',
    };
    const draws: Code[] = [];
    const stop = sharpCanvas(canvas, (...a: unknown[]) => draws.push(a), {
      ResizeObserver: Observer,
      ratio: () => 1.5,
    });
    expect(asked).toEqual(['device-pixel-content-box', undefined]);
    report([{ contentRect: { width: 100, height: 50 } }]);
    report([
      { contentRect: { width: 100, height: 50 }, devicePixelContentBoxSize: [{ inlineSize: 150, blockSize: 75 }] },
    ]);
    expect([canvas.w, canvas.h, sets, draws.length]).toEqual([150, 75, 2, 2]);
    stop();
    expect(asked.at(-1)).toBe('off');
  });
});

describe('title bar', () => {
  it('answers in the right order', async () => {
    const { hitTest } = await code('window-chrome/own-title-bar-keeps-snap');
    const window = { width: 1000, height: 700 };
    const parts = {
      bar: 36,
      buttons: {
        minimise: { x: 862, y: 0, width: 46, height: 36 },
        maximise: { x: 908, y: 0, width: 46, height: 36 },
        close: { x: 954, y: 0, width: 46, height: 36 },
      },
      controls: [{ x: 60, y: 4, width: 200, height: 32 }],
    };
    const at = (x: number, y: number, w: object = window) => hitTest({ x, y }, w, parts);
    expect([at(500, 20), at(100, 20), at(930, 20), at(970, 20), at(500, 300)]).toEqual([
      'caption',
      'client',
      'maximise',
      'close',
      'client',
    ]);
    expect([at(100, 2), at(930, 2), at(2, 300), at(998, 300), at(500, 698)]).toEqual([
      'top',
      'top',
      'left',
      'right',
      'bottom',
    ]);
    expect([at(2, 12), at(12, 2), at(998, 698), at(2, 698), at(990, 3)]).toEqual([
      'topleft',
      'topleft',
      'bottomright',
      'bottomleft',
      'topright',
    ]);
    const big = { ...window, maximized: true };
    expect([at(100, 0, big), at(999, 0, big), at(0, 0, big)]).toEqual(['caption', 'close', 'caption']);
    expect(at(0, 300, { ...window, resizable: false })).toBe('client');
    expect([at(-1, 5), at(1000, 5), at(5, 700)]).toEqual(['nowhere', 'nowhere', 'nowhere']);
  });

  it('leaves room on the side the buttons are on, and knows the zones', async () => {
    const { sides, tooWideFor } = await code('window-chrome/own-title-bar-keeps-snap');
    expect(sides({ x: 0, width: 862 }, 1000)).toEqual({ left: 0, right: 138 });
    expect(sides({ x: 78, width: 922 }, 1000)).toEqual({ left: 78, right: 0 });
    for (const a of [null, {}, { x: 0, width: 0 }, { x: NaN, width: 3 }])
      expect(sides(a, 1000)).toEqual({ left: 0, right: 0 });
    expect(tooWideFor(500, 1920)).toEqual(['quarter']);
    expect(tooWideFor(330, 1920)).toEqual([]);
    expect(tooWideFor(900, 1536)).toEqual(['half', 'third', 'quarter']);
    expect(tooWideFor(undefined, 1920)).toHaveLength(3);
  });
});

describe('pen', () => {
  const event = (o: object) => ({
    pointerId: 1,
    pointerType: 'pen',
    button: 0,
    buttons: 1,
    pressure: 0.5,
    offsetX: 0,
    offsetY: 0,
    timeStamp: 0,
    ...o,
  });
  async function book() {
    const { strokes } = await code('pen-input/strokes-from-a-pen');
    const done: Code[] = [];
    const guesses: number[] = [];
    const s = strokes({ done: (x: Code) => done.push(x), preview: (_: Code, g: Code[]) => guesses.push(g.length) });
    return { s, done, guesses };
  }

  it('keeps every bundled point once and no predicted one', async () => {
    const { s, done, guesses } = await book();
    s.down(event({ offsetX: 1, timeStamp: 1 }));
    const parts = [
      event({ offsetX: 2, timeStamp: 2, pressure: 0.3 }),
      event({ offsetX: 3, timeStamp: 3 }),
      event({ offsetX: 3, timeStamp: 4 }),
    ];
    s.move({
      ...event({ offsetX: 3, timeStamp: 4 }),
      getCoalescedEvents: () => parts,
      getPredictedEvents: () => [event({ offsetX: 99 })],
    });
    s.move(event({ offsetX: 5, timeStamp: 5 })); // a made-up event without a list
    s.move({ ...event({ offsetX: 6, timeStamp: 6 }), getCoalescedEvents: () => [] });
    s.up(event({ offsetX: 7, timeStamp: 7, pressure: 0, buttons: 0 }));
    expect(done).toHaveLength(1);
    expect(done[0].points.map((p: Code) => p.x)).toEqual([1, 2, 3, 5, 6, 7]);
    expect(done[0].points.map((p: Code) => p.pressure)).toEqual([0.5, 0.3, 0.5, 0.5, 0.5, 0.5]);
    expect(done[0]).toMatchObject({ kind: 'pen', erase: false, interrupted: false });
    expect(done[0].id).toBeUndefined();
    expect(guesses).toContain(1);
  });

  it('lets the pen win over the hand, before, during and after', async () => {
    const { s, done } = await book();
    const palm = (o: object) => event({ pointerId: 9, pointerType: 'touch', ...o });
    expect(s.down(palm({ timeStamp: 1 }))).toBe(true);
    expect(s.down(event({ timeStamp: 5 }))).toBe(true); // the palm's stroke goes
    expect(s.down(palm({ pointerId: 10, timeStamp: 6 }))).toBe(false);
    s.move(palm({ timeStamp: 7, offsetX: 50 }));
    s.up(palm({ timeStamp: 8 }));
    s.up(event({ timeStamp: 20 }));
    expect(s.down(palm({ timeStamp: 300 }))).toBe(false);
    s.move(event({ timeStamp: 900, buttons: 0 })); // hovering
    expect(s.down(palm({ timeStamp: 1000 }))).toBe(false);
    expect(s.down(palm({ timeStamp: 1500 }))).toBe(true);
    s.up(palm({ timeStamp: 1600 }));
    expect(done.map((d) => d.kind)).toEqual(['pen', 'touch']);
    expect(done[0].points.every((p: Code) => p.x === 0)).toBe(true);
  });

  it('keeps a cut pen stroke, drops a cut touch, and knows the eraser', async () => {
    const { s, done } = await book();
    s.down(event({ buttons: 32, button: 5 }));
    s.cancel(event({}));
    expect(done).toMatchObject([{ erase: true, interrupted: true }]);
    s.cancel(event({})); // a second one for the same stroke
    // A pen that rested without moving still counts as just seen when it lifts.
    expect(s.down(event({ timeStamp: 1000 }))).toBe(true);
    s.up(event({ timeStamp: 6000 }));
    expect(done.pop().interrupted).toBe(false);
    expect(s.down(event({ pointerId: 7, pointerType: 'touch', timeStamp: 6050 }))).toBe(false);
    s.down(event({ pointerType: 'touch', timeStamp: 9000 }));
    s.cancel(event({ pointerType: 'touch', timeStamp: 9001 }));
    s.down(event({ timeStamp: 9100 }));
    s.stop();
    s.stop();
    expect(done).toHaveLength(2);
    expect(s.down(event({ pointerType: 'mouse', button: 2, buttons: 2, timeStamp: 9999 }))).toBe(false);
  });

  it('maps force through a curve and survives a broken one', async () => {
    const { curve, STRAIGHT, measures, fromTestStrokes } = await code('pen-input/pressure-that-feels-right');
    const f = curve([
      [0, 0],
      [0.2, 0.5],
      [1, 1],
    ]);
    expect([0, 0.1, 0.2, 0.6, 1].map((v) => Math.round(f(v) * 1000) / 1000)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    const late = curve([
      [0.2, 0.1],
      [0.8, 0.9],
    ]);
    expect([late(0), late(1), late(NaN), late(undefined)]).toEqual([0.1, 0.9, 0.1, 0.1]);
    for (const bad of [
      null,
      [],
      [[0, 0]],
      [
        [0, 0],
        [0, 1],
      ],
      [
        [0, 1],
        [1, 0],
      ],
      [
        [0, 0],
        [1, NaN],
      ],
      [
        [0, 0],
        [2, 1],
      ],
      'x',
    ])
      expect([bad, curve(bad)(0.3)]).toEqual([bad, curve(STRAIGHT)(0.3)]);
    expect(measures('mouse', [0.1])).toBe(false);
    expect(measures('pen', [0, 0.5, 0.5])).toBeNull();
    expect(
      measures(
        'pen',
        range(20).map(() => 0.5),
      ),
    ).toBe(false);
    expect(measures('pen', [0.5, 0.31])).toBe(true);
    const seen = range(100).map((i) => 0.1 + (i / 99) * 0.5);
    const { points } = fromTestStrokes([...seen, 0.999, 0.001]);
    const fitted = curve(points);
    expect(points[1][0]).toBeGreaterThan(0.1);
    expect(points.at(-2)[0]).toBeLessThan(0.6);
    expect([fitted(0.05), fitted(0.8)]).toEqual([0, 1]);
    expect(fromTestStrokes(range(100).map(() => 0.4)).problem).toMatch(/equally/);
    expect(fromTestStrokes([0.1, 0.9]).problem).toMatch(/more/);
    expect(fromTestStrokes(range(100).map(() => NaN)).problem).toMatch(/more/);
  });

  it('steadies by time, so that a faster tablet feels the same', async () => {
    const { steady, stretch } = await code('pen-input/pressure-that-feels-right');
    const jump = (step: number) => {
      const s = steady(20);
      s({ x: 0, y: 0, time: 0 });
      let at;
      for (let t = step; t <= 60; t += step) at = s({ x: 100, y: 50, time: t });
      return at;
    };
    expect(jump(2).x).toBeCloseTo(jump(10).x, 6);
    expect(jump(2).x).toBeGreaterThan(90);
    expect(jump(2).y).toBeCloseTo(jump(2).x / 2, 6);
    const off = steady(0);
    off({ x: 0, y: 0, time: 0 });
    expect(off({ x: 7, y: 8, time: 0 })).toEqual({ x: 7, y: 8, time: 0 });
    expect(stretch({ width: 200, height: 125 }, { width: 1600, height: 1000 })).toBe(1);
    expect(stretch({ width: 200, height: 125 }, { width: 3200, height: 1000 })).toBe(2);
  });
});

describe('text input', () => {
  class Field extends EventTarget {
    value = '';
    lang = '';
    selectionStart = 0;
    selectionEnd = 0;
    setSelectionRange(a: number, b: number) {
      [this.selectionStart, this.selectionEnd] = [a, b];
    }
    send(type: string, o: object = {}) {
      const e = Object.assign(new Event(type, { cancelable: true }), o);
      this.dispatchEvent(e);
      return e;
    }
    type(value: string, o: object = {}) {
      this.value = value;
      this.selectionStart = value.length;
      this.send('input', o);
    }
  }

  it('leaves the keys of a composition alone', async () => {
    const { textField } = await code('text-input/composition-comes-first');
    vi.useFakeTimers();
    try {
      const field = new Field();
      const log: string[] = [];
      const off = textField(field, {
        submit: (t: string) => log.push(`send ${t}`),
        cancel: () => log.push('cancel'),
        typing: (t: string, open: boolean) => log.push(`${open ? 'open' : 'done'} ${t}`),
        settled: (t: string) => log.push(`settled ${t}`),
        most: 3,
      });
      field.type('a'); // before any composition
      field.send('keydown', { key: 'b' });
      field.send('keydown', { key: 'Enter' });
      expect(log.splice(0)).toEqual(['done a', 'send a']);
      field.send('compositionstart');
      field.type('にほんご', { isComposing: true });
      expect(field.value).toBe('にほんご'); // longer than allowed, and not touched
      field.send('keydown', { key: 'Enter', isComposing: true });
      field.send('keydown', { key: 'Escape', isComposing: false }); // an engine that doesn't say so
      vi.advanceTimersByTime(1000);
      field.value = '日本';
      field.send('compositionend');
      const late = field.send('keydown', { key: 'Enter', isComposing: false, keyCode: 229 });
      expect(late.defaultPrevented).toBe(false);
      expect(log).toEqual(['open にほんご', 'done 日本']);
      vi.advanceTimersByTime(250);
      expect(log.at(-1)).toBe('settled 日本');
      expect(field.send('keydown', { key: 'Enter' }).defaultPrevented).toBe(true);
      field.send('keydown', { key: 'Enter', shiftKey: true });
      field.send('keydown', { key: 'Escape' });
      expect(log.slice(3)).toEqual(['send 日本', 'cancel']);
      field.type('日本語です');
      expect([field.value, field.selectionStart]).toEqual(['日本語', 3]);
      field.send('compositionstart');
      field.value = 'まい';
      field.send('blur'); // no compositionend from this engine
      expect(log.at(-1)).toBe('done まい');
      field.send('keydown', { key: 'Enter' });
      expect(log.at(-1)).toBe('send まい');
      off();
      field.send('keydown', { key: 'Enter' });
      vi.advanceTimersByTime(1000);
      expect(log.at(-1)).toBe('send まい');
    } finally {
      vi.useRealTimers();
    }
  });

  it('cuts by what people call a character', async () => {
    const { cutTo } = await code('text-input/composition-comes-first');
    const family = '👨‍👩‍👧‍👦';
    expect(cutTo(family.repeat(6), 5)).toBe(family.repeat(5));
    expect(cutTo('e\u0301e\u0301e\u0301', 2)).toBe('e\u0301e\u0301');
    expect([cutTo('abc', 3), cutTo('abc', 0), cutTo('', 2)]).toEqual(['abc', '', '']);
    for (const n of [undefined, NaN, -1, 2.5]) expect(cutTo('abcdef', n)).toBe('abcdef');
  });

  it('changes text by ranges, steps over whole characters and can go back', async () => {
    const { TextModel, connect } = await code('text-input/editor-you-draw-yourself');
    const m = new TextModel('ab👨‍👩‍👧‍👦e\u0301');
    const length = m.text.length;
    m.remove(true);
    expect(m.text).toBe('ab👨‍👩‍👧‍👦');
    const undo = m.remove(true);
    expect([m.text, m.start]).toEqual(['ab', 2]);
    m.replace(undo.from, undo.to, undo.text);
    expect(m.text.length).toBe(length - 2);
    m.select(0);
    m.remove(true);
    m.remove(false);
    expect(m.text.startsWith('b')).toBe(true);
    m.select(m.text.length);
    m.remove(false);
    m.select(5, 0);
    m.remove(true);
    expect(m.start).toBe(0);
    const n = new TextModel('hello');
    const back = n.replace(4, 1, 'XY');
    expect([n.text, n.start]).toEqual(['hXYo', 3]);
    n.replace(back.from, back.to, back.text);
    expect(n.text).toBe('hello');
    n.replace(-5, 99, 'z');
    n.select(NaN, 7);
    expect([n.text, n.start, n.end]).toEqual(['z', 0, 1]);
    expect(connect({}, n, { boxOf: () => null, redraw: () => {}, EditContext: undefined })).toBeNull();
  });

  // Written after the tables of UI Events KeyboardEvent code and the national layouts.
  const key = (k: string, c: string, o: object = {}) => ({
    key: k,
    code: c,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    getModifierState: () => false,
    ...o,
  });
  it('tells the system where the text is, also after scrolling', async () => {
    const { TextModel, connect } = await code('text-input/editor-you-draw-yourself');
    const told: number[] = [];
    class Fake extends EventTarget {
      updateControlBounds() {}
      updateSelectionBounds(box: { y: number }) {
        told.push(box.y);
      }
    }
    const canvas = { getBoundingClientRect: () => ({}) };
    let scrolled = 0;
    const link = connect(canvas, new TextModel('ab'), {
      boxOf: () => ({ y: 500 - scrolled }),
      redraw: () => {},
      EditContext: Fake,
    });
    scrolled = 300;
    link.moved();
    expect(told).toEqual([500, 200]);
  });

  it('reads shortcuts on other layouts and leaves typing alone', async () => {
    const { shortcut } = await code('text-input/shortcuts-on-every-layout');
    const ctrl = { ctrlKey: true };
    const win = (e: object) => shortcut(e, 'windows');
    expect(win(key('z', 'KeyY', ctrl))).toBe('Mod+Z'); // German
    expect(win(key('Z', 'KeyY', { ctrlKey: true, shiftKey: true }))).toBe('Mod+Shift+Z');
    expect(win(key('Z', 'KeyZ', ctrl))).toBe('Mod+Z'); // Caps Lock
    expect(win(key('с', 'KeyC', ctrl))).toBe('Mod+C'); // Russian
    expect(win(key('&', 'Digit1', ctrl))).toBe('Mod+1'); // French
    expect(win(key('1', 'Digit1', { ctrlKey: true, shiftKey: true }))).toBe('Mod+Shift+1');
    expect(win(key('?', 'Minus', { shiftKey: true }))).toBe('?'); // German question mark
    expect(win(key('+', 'BracketRight', ctrl))).toBe('Mod++');
    expect(win(key('+', 'Equal', { ctrlKey: true, shiftKey: true }))).toBe('Mod++');
    expect(win(key('ą', 'KeyA', { ctrlKey: true, altKey: true }))).toBeNull(); // Polish, old driver
    expect(win(key('ą', 'KeyA', { ctrlKey: true, altKey: true, getModifierState: () => true }))).toBeNull();
    expect(win(key('@', 'KeyQ', { ctrlKey: true, altKey: true }))).toBeNull();
    expect(win(key('k', 'KeyK', { ctrlKey: true, altKey: true }))).toBe('Mod+Alt+K');
    expect(win(key('ArrowUp', 'ArrowUp', { altKey: true, shiftKey: true }))).toBe('Alt+Shift+ArrowUp');
    expect(win(key(' ', 'Space', { ctrlKey: true, shiftKey: true }))).toBe('Mod+Shift+Space');
    for (const k of ['Dead', 'Control', 'AltGraph', 'Process', '']) expect(win(key(k, 'KeyE', ctrl))).toBeNull();
    expect(win(key('a', 'KeyA', { ...ctrl, isComposing: true }))).toBeNull();
    expect(win(key('a', 'KeyA', { ...ctrl, keyCode: 229 }))).toBeNull();
    const mac = (e: object) => shortcut(e, 'mac');
    expect(mac(key('@', 'KeyL', { altKey: true }))).toBeNull(); // German Option+L
    expect(mac(key('¬', 'KeyL', { altKey: true, metaKey: true }))).toBe('Mod+Alt+L');
    expect(mac(key('k', 'KeyK', { metaKey: true }))).toBe('Mod+K');
    expect(mac(key('a', 'KeyA', ctrl))).toBe('Ctrl+A');
    expect(shortcut(key('l', 'KeyL', { metaKey: true }), 'linux')).toBe('Super+L');
  });

  it('finds a sign on a digit key, after the digit', async () => {
    const { commandFor } = await code('text-input/shortcuts-on-every-layout');
    const table = { help: 'Mod+/', out: 'Mod+-', in: 'Mod+=', tab: 'Mod+1', off: null };
    const german = (k: string, c: string) => commandFor(key(k, c, { ctrlKey: true, shiftKey: true }), 'windows', table);
    expect([german('/', 'Digit7'), german('=', 'Digit0'), german('!', 'Digit1')]).toEqual(['help', 'in', null]);
    const french = (k: string, c: string, t: object = table) => commandFor(key(k, c, { ctrlKey: true }), 'windows', t);
    expect([french('-', 'Digit6'), french('&', 'Digit1'), french('é', 'Digit2')]).toEqual(['out', 'tab', null]);
    expect(french('-', 'Digit6', { ...table, six: 'Mod+6' })).toBe('six');
    expect(commandFor(key('/', 'Slash', { ctrlKey: true }), 'windows', table)).toBe('help');
    expect(commandFor(key('Dead', 'Digit6', { ctrlKey: true }), 'windows', table)).toBeNull();
  });

  it('checks a table of shortcuts and prints them', async () => {
    const { shortcutProblems, shortcutLabel } = await code('text-input/shortcuts-on-every-layout');
    expect(shortcutProblems({ save: 'Mod+S', next: 'F6', off: null, zoom: 'Mod++' })).toEqual([]);
    const bad = shortcutProblems({ a: 'Mod+S', b: 'Mod+S', c: 'Mod+Alt+E', d: 'Mod+[', e: 'J' });
    expect(bad).toHaveLength(4);
    expect(bad[0]).toBe('b and a both use Mod+S');
    expect(shortcutLabel('Mod+Shift+K', 'windows')).toBe('Ctrl+Shift+K');
    expect(shortcutLabel('Mod+Alt+Shift+K', 'mac')).toBe('⌥⇧⌘K');
    expect([shortcutLabel('Mod++', 'windows'), shortcutLabel('Mod++', 'mac'), shortcutLabel('+', 'mac')]).toEqual([
      'Ctrl++',
      '⌘+',
      '+',
    ]);
  });
});

describe('trees', () => {
  const data: Record<string, string[] | null> = {
    root: ['docs', 'empty', 'late', 'readme'],
    docs: ['guide', 'reports', 'reserve'],
    reports: ['q1', 'q2'],
    empty: [],
    late: null,
  };
  const children = (id: string | null) => (id === null ? data.root! : id in data ? data[id]! : []);
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id).join(' ');

  it('makes a list of the open branches with level, place and count', async () => {
    const { flatten, rowAttributes } = await code('trees/big-tree-few-rows');
    expect(ids(flatten(children, new Set()))).toBe('docs empty late readme');
    const rows = flatten(children, new Set(['docs', 'reports', 'late', 'empty']));
    expect(ids(rows)).toBe('docs guide reports q1 q2 reserve empty late readme');
    expect(rows[4]).toMatchObject({ level: 3, place: 2, of: 2, parent: 'reports', branch: false });
    expect(rows[5]).toMatchObject({ level: 2, place: 3, of: 3 });
    const show = (i: number) => rowAttributes(rows[i], { focused: 'q2', selected: new Set(['late']) });
    expect(show(0)['aria-expanded']).toBe('true');
    expect('aria-busy' in show(0)).toBe(false);
    expect('aria-expanded' in show(4)).toBe(false);
    expect('aria-expanded' in show(6)).toBe(false); // an empty folder
    expect(show(7)).toMatchObject({
      'aria-busy': 'true',
      'aria-expanded': 'true',
      'aria-selected': 'true',
      tabindex: -1,
    });
    expect(show(4).tabindex).toBe(0);
    // A link back to its own parent, and a very deep tree.
    const loop = (id: string | null) => (id === null ? ['a'] : id === 'a' ? ['b'] : ['a']);
    expect(ids(flatten(loop, new Set(['a', 'b'])))).toBe('a b a');
    const deep = flatten((id: number | null) => (id === null ? [0] : id < 30000 ? [id + 1] : []), { has: () => true });
    expect([deep.length, deep.at(-1).level]).toEqual([30001, 30001]);
    expect(flatten(() => null, new Set())).toEqual([]);
  });

  it('draws few rows, and the focused one wherever it is', async () => {
    const { rowsInView, scrollFor } = await code('trees/big-tree-few-rows');
    const view = { top: 50000 * 24, height: 600, row: 24 };
    const rows = rowsInView(100000, { ...view, focused: 10 });
    expect(rows).toHaveLength(39);
    expect([rows[0], rows[1], rows.at(-1)]).toEqual([10, 49994, 50031]);
    expect(rowsInView(100000, { ...view, focused: 99999 }).at(-1)).toBe(99999);
    expect(rowsInView(100000, { ...view, focused: 50003 })).toHaveLength(38);
    for (const focused of [-1, 100000, undefined, null, 1.5])
      expect(rowsInView(100000, { ...view, focused })).toHaveLength(38);
    expect(rowsInView(3, { top: 9999, height: 600, row: 24 })).toEqual([0, 1, 2]);
    expect(rowsInView(5, { top: undefined, height: 48, row: 24, spare: 0 })).toEqual([0, 1, 2]);
    expect([rowsInView(0, view), rowsInView(NaN, view), rowsInView(9, { ...view, row: 0 })]).toEqual([[], [], []]);
    const place = { top: 240, height: 100, row: 24 };
    expect([5, 10, 12, 30].map((i) => scrollFor(i, place))).toEqual([120, 240, 240, 644]);
  });

  const rowsOf = async (open: string[]) => (await code('trees/big-tree-few-rows')).flatten(children, new Set(open));
  it('gives arrows their two jobs', async () => {
    const { treeKey } = await code('trees/arrows-letters-and-ranges');
    const rows = await rowsOf(['docs', 'late']); // docs guide reports reserve empty late readme
    const k = (at: string, name: string, o?: object) => treeKey(rows, at, name, o);
    expect(k('reports', 'ArrowRight')).toEqual({ open: ['reports'] });
    expect(k('docs', 'ArrowRight')).toEqual({ focus: 'guide' });
    expect(k('late', 'ArrowRight')).toEqual({ focus: 'late' }); // still loading: not to its neighbour
    expect(k('guide', 'ArrowRight')).toEqual({ focus: 'guide' });
    expect(k('docs', 'ArrowLeft')).toEqual({ close: ['docs'] });
    expect(k('reports', 'ArrowLeft')).toEqual({ focus: 'docs' });
    expect(k('readme', 'ArrowLeft')).toEqual({ focus: 'readme' });
    expect(k('docs', 'ArrowLeft', { rtl: true })).toEqual({ focus: 'guide' });
    expect(
      [
        k('docs', 'ArrowUp'),
        k('readme', 'ArrowDown'),
        k('guide', 'End'),
        k('guide', 'Home'),
        k('docs', 'PageDown', { page: 3 }),
      ].map((x: Code) => x.focus),
    ).toEqual(['docs', 'readme', 'readme', 'docs', 'reserve']);
    // From the middle of the list, one row each way: docs guide reports reserve empty late readme.
    const step = (at: string, name: string) => k(at, name, { page: 2 }).focus;
    expect(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'].map((n) => step('reserve', n))).toEqual([
      'empty',
      'reports',
      'late',
      'guide',
    ]);
    expect(k('guide', '*')).toEqual({ open: ['reports'] });
    expect(k('guide', 'Enter')).toEqual({ act: 'guide' });
    expect([k('guide', 'x'), k('gone', 'x'), treeKey([], 'a', 'End')]).toEqual([null, null, null]);
    expect(k('gone', 'ArrowDown')).toEqual({ focus: 'docs' });
    // Holding Left always gets out.
    let at = 'q2';
    let open = ['docs', 'reports'];
    for (let i = 0; i < 8; i++) {
      const r = treeKey(await rowsOf(open), at, 'ArrowLeft');
      if (r.focus) at = r.focus;
      if (r.close) open = open.filter((x) => !r.close.includes(x));
    }
    expect([at, open]).toEqual(['docs', []]);
  });

  it('jumps by letters', async () => {
    const { typeAhead } = await code('trees/arrows-letters-and-ranges');
    const names = ['Alpha', 'Reports', 'Reserve', 'Zebra', 'rest', 'Éclair', 'New folder'];
    const rows = names.map((id) => ({ id }));
    const make = () => typeAhead((id: string) => id);
    const type = (from: string, text: string, step = 100) => {
      const t = make();
      let at = from;
      [...text].forEach((c, i) => (at = t(rows, at, c, 1000 + i * step) ?? at));
      return at;
    };
    expect(type('Alpha', 'rep')).toBe('Reports');
    expect(type('Alpha', 'res')).toBe('Reserve');
    expect(type('Alpha', 'rr')).toBe('Reserve');
    expect(type('Alpha', 'rrrr')).toBe('Reports'); // round and round
    expect(type('Reports', 'r', 100)).toBe('Reserve');
    expect(type('Alpha', 'rz', 1000)).toBe('Zebra'); // a new word after the pause
    expect(type('Alpha', 'e\u0301'.normalize('NFC'))).toBe('Éclair');
    expect(type('Alpha', 'new f')).toBe('New folder');
    expect(make()(rows, 'Alpha', 'q', 1)).toBeNull();
    expect(make()([], 'Alpha', 'q', 1)).toBeNull();
    expect(make()(rows, 'gone', 'a', 1)).toBe('Alpha');
  });

  it('chooses ranges, and hides nothing in the selection', async () => {
    const { choose, settle } = await code('trees/arrows-letters-and-ranges');
    const before = await rowsOf(['docs', 'reports']);
    let s = choose(before, { ids: new Set(), anchor: null }, 'guide', 'only');
    s = choose(before, s, 'q2', 'range');
    expect([...s.ids]).toEqual(['guide', 'reports', 'q1', 'q2']);
    s = choose(before, s, 'docs', 'range'); // the anchor stays
    expect([...s.ids]).toEqual(['docs', 'guide']);
    s = choose(before, s, 'q1', 'toggle');
    s = choose(before, s, 'docs', 'toggle');
    expect([...s.ids]).toEqual(['guide', 'q1']);
    expect([...choose(before, { ids: new Set(['q1']), anchor: 'gone' }, 'q2', 'range').ids]).toEqual(['q2']);
    const after = await rowsOf(['docs']);
    const r = settle(before, after, 'q2', { ids: new Set(['q1', 'guide']), anchor: 'q1' });
    expect([r.focused, [...r.selection.ids], r.selection.anchor]).toEqual(['reports', ['guide'], 'reports']);
    expect(settle(before, [], 'q2', { ids: new Set(['q1']), anchor: 'q1' })).toEqual({
      focused: null,
      selection: { ids: new Set(), anchor: null },
    });
    expect(settle(before, after, 'unknown', { ids: new Set(), anchor: null }).focused).toBe('docs');
  });
});

describe('focus', () => {
  it('works out the neighbour before the change', async () => {
    const { neighbour } = await code('focus/where-it-goes-after-a-change');
    const ids = ['a', 'b', 'c', 'd'];
    expect([['a'], ['b'], ['d'], ['b', 'c'], ['c', 'd']].map((gone) => neighbour(ids, gone, gone[0]))).toEqual([
      'b',
      'c',
      'c',
      'd',
      'b',
    ]);
    expect(neighbour(ids, ids, 'b')).toBeNull();
    expect(neighbour(ids, ['a'], 'c')).toBe('c');
    expect(neighbour(ids, ['b'], 'elsewhere')).toBe('c');
    expect(neighbour(ids, [], 'elsewhere')).toBeNull();
    expect(neighbour([], ['a'], 'a')).toBeNull();
  });

  it('walks between areas and knows the way back', async () => {
    const { areas } = await code('focus/f6-between-regions');
    const a = areas(['side', 'tabs', 'main', 'info']);
    const all = () => true;
    expect(['side', 'info', null, 'gone'].map((n) => a.next(n, false, all))).toEqual(['tabs', 'side', 'side', 'side']);
    expect(['side', 'main', null].map((n) => a.next(n, true, all))).toEqual(['info', 'tabs', 'info']);
    expect(a.next('side', false, (id: string) => id === 'side' || id === 'info')).toBe('info');
    expect(a.next('side', false, () => false)).toBeNull();
    a.entered('main', 'line 4');
    a.entered('side', 'folder');
    a.entered('info', 'width');
    a.entered('nowhere', 'x');
    expect([a.lastIn('main'), a.lastIn('tabs')]).toEqual(['line 4', undefined]);
    expect(a.before('info', all, 'main')).toBe('side');
    a.entered('main', 'line 5'); // again: it moves to the end and leaves the others
    a.entered('info', 'width');
    expect(a.before('info', all, 'x')).toBe('main');
    expect(a.before('info', (id: string) => id !== 'main', 'x')).toBe('side');
    expect(a.before('info', (id: string) => id !== 'side', 'main')).toBe('main');
    expect(areas(['x', 'main']).before('x', all, 'main')).toBe('main');
    expect(areas(['main']).before('main', all, 'main')).toBeNull();
    const shown = (id: string) => id !== 'tabs';
    expect([a.toggle('tabs', 'main', shown), a.toggle('info', 'main', shown), a.toggle('info', 'info', shown)]).toEqual(
      ['show', 'go', 'hide'],
    );
  });
});

describe('inspector', () => {
  const items = [
    { id: 1, width: 10, name: 'a', on: true },
    { id: 2, width: 10, name: '', on: false },
    { id: 3, width: 20, name: 'c' },
    { id: 4, name: 'line' },
  ];
  it('tells same, mixed and missing apart', async () => {
    const { shared, MIXED, tick } = await code('inspector/many-items-mixed-values');
    const s = shared(items, ['width', 'name', 'fill', 'on']);
    expect(s).toEqual({
      width: { value: MIXED, count: 3, of: 4 },
      name: { value: MIXED, count: 4, of: 4 },
      on: { value: MIXED, count: 2, of: 4 },
    });
    expect(shared(items.slice(0, 2), ['width']).width.value).toBe(10);
    expect(shared([{ w: 7 }], ['w']).w).toEqual({ value: 7, count: 1, of: 1 });
    expect(shared([{ w: 7 }, { w: 9 }, { w: 9 }], ['w']).w.value).toBe(MIXED);
    expect(shared([{ w: 0.1 + 0.2 }, { w: 0.3 }], ['w']).w.value).toBeCloseTo(0.3);
    expect(shared([{ w: undefined }, null], ['w'])).toEqual({});
    expect(shared([], ['w'])).toEqual({});
    expect([tick(s.on), tick({ value: true }), tick({ value: false }), tick(undefined)]).toEqual([
      'mixed',
      true,
      false,
      false,
    ]);
  });

  it('writes only the items of the edit, all or none, and takes it back', async () => {
    const { edit, takeBack, MIXED } = await code('inspector/many-items-mixed-values');
    const more = edit(items, [1, 3, 4, 99], 'width', { add: 5 });
    expect(more.items.map((i: Code) => i.width)).toEqual([15, 10, 25, undefined]);
    expect(more.undo).toEqual([
      [1, 10],
      [3, 20],
    ]);
    expect(takeBack(more.items, 'width', more.undo)).toEqual(items);
    expect(edit(items, [1, 2], 'width', { set: 10 }).undo).toEqual([]);
    expect(edit(items, [1, 3], 'width', { multiply: 2 }).items[2].width).toBe(40);
    const no = edit(items, [1, 3], 'width', { add: 5 }, (_: string, v: number) => (v <= 20 ? v : null));
    expect(no).toEqual({ items, undo: [], refused: [3] });
    expect(edit(items, [1], 'width', { add: NaN }).refused).toEqual([1]);
    expect(edit(items, [1], 'width', { set: Infinity }).refused).toEqual([1]);
    expect(edit(items, [1], 'name', { add: 5 }).refused).toEqual([1]);
    expect(edit(items, [1], 'name', { set: '' }).items[0].name).toBe('');
    for (const change of [{}, null, { set: 1, add: 1 }, { set: undefined }, { set: MIXED }])
      expect(() => edit(items, [1], 'width', change)).toThrow(TypeError);
  });

  it('ties an edit to the items it began with', async () => {
    const { editing } = await code('inspector/many-items-mixed-values');
    let selected = [1];
    const writes: unknown[] = [];
    const e = editing(
      () => selected,
      (ids: number[], c: unknown) => writes.push([ids, c]),
    );
    e.begin();
    selected = [2, 3];
    e.begin(); // the next letter
    expect(e.active()).toBe(true);
    e.commit('x');
    e.commit('again'); // blur after Enter
    e.begin();
    e.cancel();
    e.commit('no');
    expect(writes).toEqual([[[1], 'x']]);
  });

  it('reads numbers in the notation of the person', async () => {
    const { notation, readNumber, readField } = await code('inspector/number-field-type-drag-undo');
    const read = (t: string, l: string) => readNumber(t, notation(l));
    expect([
      read('1,5', 'de'),
      read('1.234,5', 'de'),
      read('1,234.5', 'en'),
      read('1 234,5', 'fr'),
      read('1\u202f234,5', 'fr'),
    ]).toEqual([1.5, 1234.5, 1234.5, 1234.5, 1234.5]);
    expect([
      read('1,5', 'en'),
      read('1.5', 'de'),
      read('1,23', 'en'),
      read('1,2,3', 'en'),
      read('', 'en'),
      read('.', 'en'),
      read('1e5', 'en'),
    ]).toEqual(range(7).map(() => null));
    expect([read('-3', 'en'), read('\u22123', 'en'), read('+.5', 'en'), read('5.', 'en')]).toEqual([-3, -3, 0.5, 5]);
    const f = (t: string, now = 20, language = 'en') => readField(t, now, { units: { mm: 1, cm: 10 }, language });
    expect(['12', '120/3', '3*4+1', '2+3*4-1', '-2+5', '10-3', '5 - -2'].map((t) => f(t))).toEqual([
      12, 40, 13, 13, 3, 7, 7,
    ]);
    expect(['+=5', '-=5', '*=2', '/=4', '50%', '2.5 cm', '1cm+5mm'].map((t) => f(t))).toEqual([
      25, 15, 40, 5, 10, 25, 15,
    ]);
    expect(f('0.1+0.2')).toBe(0.3);
    expect(f('1,5*2', 20, 'de')).toBe(3);
    for (const t of [
      '',
      ' ',
      '10/0',
      '5 apples',
      '1,5',
      '+',
      '3+',
      '3 4',
      '2**3',
      'constructor',
      '5 constructor',
      '(1+2)',
      '+=',
      '1;2',
      'NaN',
      'Infinity',
    ])
      expect([t, f(t)]).toEqual([t, null]);
  });

  it('drags from the first value, with gears, limits and one step of undo', async () => {
    const { drag } = await code('inspector/number-field-type-drag-undo');
    const run = (o: object = {}, from = 10) => {
      const live: number[] = [];
      const done: number[][] = [];
      return {
        live,
        done,
        d: drag(from, { live: (v: number) => live.push(v), done: (...a: number[]) => done.push(a), ...o }),
      };
    };
    const a = run();
    range(50).forEach(() => a.d.move(4));
    expect(a.d.move(0)).toBe(60);
    range(50).forEach(() => a.d.move(-4));
    expect(a.d.end()).toBe(10);
    expect([a.done, a.live.length]).toEqual([[], 100]);
    const b = run();
    b.d.move(40);
    expect(b.d.move(4, 0.1)).toBe(20.1); // the finer gear goes on from here
    expect(b.d.move(4, 10)).toBe(30.1);
    b.d.end();
    expect(b.done).toHaveLength(1);
    b.d.end();
    expect(b.done).toEqual([[10, 30.1]]);
    expect(b.d.move(400)).toBe(30.1);
    // Another gear alone moves nothing, and a step to the right never goes to the left.
    const g = run({}, 0);
    expect([g.d.move(21), g.d.move(0, 0.1), g.d.move(4, 0.1), g.d.move(1, 1)]).toEqual([5, 5, 5.1, 5.1]);
    const c = run({ least: 0, most: 12 });
    expect([c.d.move(400), c.d.move(NaN), c.d.cancel()]).toEqual([12, 12, 10]);
    expect([c.live, c.done]).toEqual([[12, 10], []]);
    c.d.end();
    expect(c.done).toEqual([]);
    const fine = run({ step: 0.1 }, 0.1);
    expect(fine.d.move(8)).toBe(0.3);
  });
});

describe('menus', () => {
  const words = {
    file: 'File',
    edit: 'Edit',
    view: 'View',
    window: 'Window',
    help: 'Help',
    settings: 'Settings',
    about: 'About',
    quit: 'Quit',
    exit: 'Exit',
    order: 'Order',
  };
  const commands = [
    { id: 'new', label: 'New order', menu: 'file', keys: 'CommandOrControl+N', group: 1 },
    { id: 'save', label: 'Save', menu: 'file', keys: 'CommandOrControl+S', group: 1, enabled: false },
    { id: 'print', label: 'Print', menu: 'file', group: 2, more: true },
    { id: 'find', label: 'Find', menu: 'edit', keys: 'CommandOrControl+F' },
    { id: 'ship', label: 'Ship & bill', menu: 'order' },
    { id: 'docs', label: 'Guide', menu: 'help' },
  ];
  it('puts each thing where its system wants it', async () => {
    const { menuTemplate, menuProblems } = await code('native-menus/one-template-three-systems');
    const ran: string[] = [];
    const make = (p: string) => menuTemplate(p, 'Quay', commands, words, (id: string) => ran.push(id));
    const [mac, win, linux] = ['darwin', 'win32', 'linux'].map(make);
    for (const [bar, p] of [
      [mac, 'darwin'],
      [win, 'win32'],
      [linux, 'linux'],
    ])
      expect(menuProblems(bar, p)).toEqual([]);
    const top = (bar: Code) => bar.map((m: Code) => m.label.replace('&', ''));
    expect(top(mac)).toEqual(['Quay', 'File', 'Edit', 'View', 'Order', 'Window', 'Help']);
    expect(top(win)).toEqual(['File', 'Edit', 'View', 'Order', 'Help']);
    const has = (m: Code, what: string) => m.submenu.some((i: Code) => i.role === what || i.id === what);
    expect([
      has(mac[0], 'about'),
      has(mac[0], 'settings'),
      has(mac[0], 'quit'),
      has(mac[1], 'quit'),
      has(mac.at(-1), 'about'),
    ]).toEqual([true, true, true, false, false]);
    expect([has(win[0], 'settings'), has(win[0], 'quit'), has(win.at(-1), 'about')]).toEqual([true, true, true]);
    const last = (bar: Code) => bar[0].submenu.at(-1).label.replace('&', '');
    expect([last(win), last(linux)]).toEqual(['Exit', 'Quit']);
    expect(win[0].submenu.map((i: Code) => i.type ?? 'item').join(' ')).toBe(
      'item item separator item separator item separator item',
    );
    expect(win[0].submenu[1].enabled).toBe(false);
    expect(win[0].submenu[3].label.replace('&', '')).toBe('Print...');
    win[0].submenu[0].click();
    expect(ran).toEqual(['new']);
    // Roles have English names only, so every item has its own word: Settings with dots on a Mac alone.
    expect(win[1].submenu.map((i: Code) => i.label?.replace('&', '')).filter(Boolean)).toEqual([
      'Undo',
      'Redo',
      'Cut',
      'Copy',
      'Paste',
      'Select all',
      'Find',
    ]);
    const german = menuTemplate('darwin', 'Quay', commands, { ...words, copy: 'Kopieren', quit: 'Beenden' }, () => {});
    const labels = (m: Code) => m.submenu.filter((i: Code) => i.type !== 'separator').map((i: Code) => i.label);
    expect(labels(german[2])).toContain('Kopieren');
    expect([labels(german[0]).at(-1), labels(mac[0])[1]]).toEqual(['Beenden', 'Settings...']);
    for (const m of [...mac, ...win]) if (m.submenu) expect(labels(m)).not.toContain(undefined);
    expect(labels(win[0]).at(-2).replace('&', '')).toBe('Settings');
    // Letters are unique in each menu, and an ampersand in a name is kept.
    for (const m of win) {
      const letters = m.submenu
        .map((i: Code) => /(?<!&)&([^&])/.exec(i.label ?? '')?.[1]?.toLowerCase())
        .filter(Boolean);
      expect(new Set(letters).size).toBe(letters.length);
      expect(letters).toHaveLength(m.submenu.filter((i: Code) => i.label).length);
    }
    expect(win[3].submenu[0].label).toBe('&Ship && bill');
    expect(JSON.stringify(mac)).not.toContain('&S');
  });

  it('gives letters in other alphabets and says what is wrong', async () => {
    const { withLetters, menuProblems } = await code('native-menus/one-template-three-systems');
    expect(
      withLetters([{ label: 'Файл' }, { label: 'Фон' }, { label: 'a' }, { label: 'A' }, { role: 'copy' }]).map(
        (i: Code) => i.label,
      ),
    ).toEqual(['&Файл', 'Ф&он', '&a', 'A', undefined]);
    const line = { type: 'separator' };
    const bad = menuProblems(
      [
        {
          label: 'X',
          submenu: [
            line,
            { label: 'a', accelerator: 'Ctrl+S' },
            line,
            line,
            { label: 'b', accelerator: 'CommandOrControl+S' },
          ],
        },
      ],
      'win32',
    );
    expect(bad).toEqual([
      'X: a line at the edge',
      'X: two lines',
      'CommandOrControl+S: b and a',
      'no copy',
      'no paste',
      'no undo',
      'no quit',
    ]);
    expect(menuProblems([{ label: 'X', submenu: range(26).map((i) => ({ label: `${i}` })) }], 'linux')[0]).toBe(
      'X: 26 items',
    );
  });

  const list = [
    { id: 'open', label: 'Open', group: 1, on: ['one'] },
    { id: 'new', label: 'New folder', group: 1, on: ['ground'] },
    { id: 'copy', label: 'Copy', group: 2, on: ['one', 'many'] },
    {
      id: 'delete',
      label: 'Delete',
      many: 'Delete {n} files',
      group: 3,
      on: ['one', 'many'],
      can: (i: Code[]) => i.every((x) => !x.locked),
    },
    { id: 'share', label: 'Share', group: 3, on: ['one'], can: () => undefined },
  ];
  it('is about what was clicked', async () => {
    const { target, contextMenu } = await code('native-menus/right-click-on-this-thing');
    expect(target('b', ['a', 'b'])).toEqual({ about: 'many', ids: ['a', 'b'], select: null });
    expect(target('c', ['a', 'b'])).toEqual({ about: 'one', ids: ['c'], select: 'c' });
    expect(target('a', ['a'])).toEqual({ about: 'one', ids: ['a'], select: null });
    expect(target(undefined, ['a'])).toEqual({ about: 'ground', ids: [], select: null });
    const ran: unknown[] = [];
    const show = (goal: Code, items: Code[]) => contextMenu(goal, items, list, (...a: unknown[]) => ran.push(a));
    const names = (menu: Code[]) => menu.map((i) => (i.type ? '-' : i.enabled ? i.label : `(${i.label})`)).join(' ');
    const one = show(target('c', []), [{ locked: true }]);
    expect(names(one)).toBe('Open - Copy - (Delete)'); // share said neither yes nor no
    const many = show(target('b', ['a', 'b']), [{}, {}]);
    expect(names(many)).toBe('Copy - Delete 2 files');
    many.at(-1).click();
    expect(ran).toEqual([['delete', ['a', 'b']]]);
    expect(names(show(target(null, []), []))).toBe('New folder');
    expect(contextMenu(target('c', []), [{ locked: true }], [list[3]], () => {})).toEqual([]);
  });

  it('opens at the row for the keyboard and looks again before it acts', async () => {
    const { menuPoint, runOn } = await code('native-menus/right-click-on-this-thing');
    const row = { left: 100, bottom: 240.6, width: 300 };
    expect(menuPoint({ pointerType: 'mouse', button: 2, clientX: 5, clientY: 6 }, row)).toEqual({ x: 5, y: 6 });
    expect(menuPoint({ pointerType: '', button: 0, clientX: 400, clientY: 300 }, row)).toEqual({ x: 116, y: 241 });
    // As Chrome sends them: the Menu key, a long press, and Ctrl+click on a Mac.
    expect(menuPoint({ pointerType: 'mouse', button: -1, clientX: 250, clientY: 228 }, row)).toEqual({
      x: 116,
      y: 241,
    });
    expect(menuPoint({ pointerType: 'touch', button: 0, clientX: 30, clientY: 40 }, row)).toEqual({ x: 30, y: 40 });
    expect(menuPoint({ button: 0, ctrlKey: true, clientX: 30, clientY: 40 }, row)).toEqual({ x: 30, y: 40 });
    expect(menuPoint({ button: 0, clientX: 0, clientY: 0 }, row)).toEqual({ x: 116, y: 241 });
    expect(menuPoint({ button: 0, clientX: 7, clientY: 8 }, null)).toEqual({ x: 7, y: 8 });
    expect(menuPoint({}, null)).toEqual({ x: 0, y: 0 });
    const acted: unknown[] = [];
    const act = async (i: unknown) => void acted.push(i);
    const store: Record<string, Code> = { a: { n: 1 }, b: { n: 2, locked: true } };
    const find = (id: string) => store[id];
    const free = (i: Code[]) => i.every((x) => !x.locked);
    expect(await runOn(['a', 'gone'], find, free, act)).toEqual({ done: 1, gone: 1, refused: false });
    expect(await runOn(['gone'], find, free, act)).toEqual({ done: 0, gone: 1, refused: false });
    expect(await runOn(['a', 'b'], find, free, act)).toEqual({ done: 0, gone: 0, refused: true });
    expect(acted).toEqual([[{ n: 1 }]]);
  });
});

describe('background', () => {
  it('puts the tray icon back, once, and says when there is none', async () => {
    const { trayKeeper } = await code('background/tray-that-can-go-missing');
    const live = new Set<number>();
    const timers: (() => void)[] = [];
    const states: string[] = [];
    let n = 0;
    let answer: () => unknown = () => true;
    let make: () => unknown = () => (live.add(++n), n);
    const keeper = trayKeeper({
      create: () => make(),
      destroy: (i: number) => void live.delete(i),
      confirm: () => answer(),
      changed: (s: string) => states.push(s),
      later: (f: () => void) => timers.push(f),
    });
    await keeper.renew();
    expect(n).toBe(0); // nobody wants it yet
    await keeper.show();
    await Promise.all([keeper.renew(), keeper.renew(), keeper.renew()]);
    expect([live.size, keeper.state()]).toEqual([1, 'up']);
    // The shell is away: icons are refused.
    make = () => {
      throw new Error('no shell');
    };
    await keeper.renew();
    expect([live.size, keeper.state(), timers.length]).toEqual([0, 'missing', 1]);
    make = () => (live.add(++n), n);
    answer = () => null;
    timers.shift()!();
    await tick();
    expect([live.size, keeper.state()]).toEqual([1, 'unsure']);
    // A late icon after hiding is thrown away.
    let give!: (n: number) => void;
    make = () => new Promise((r) => (give = r));
    const slow = keeper.renew();
    keeper.hide();
    give((live.add(77), 77));
    await slow;
    expect([live.size, keeper.state()]).toEqual([0, 'off']);
    // It gives up after some tries, and a timer from before does nothing.
    make = () => null;
    await keeper.show();
    for (let i = 0; i < 9 && timers.length; i++) {
      timers.shift()!();
      await tick();
    }
    expect([keeper.state(), timers.length]).toEqual(['missing', 0]);
    expect(states).toEqual(['up', 'missing', 'unsure', 'off', 'missing']);
  });

  it('hides the window only when there is a way back', async () => {
    const { onClose } = await code('background/tray-that-can-go-missing');
    const base = { setting: 'keep-running', tray: 'up', windows: 1, told: true };
    expect(onClose(base)).toEqual({ act: 'hide' });
    expect(onClose({ ...base, told: false }).say).toMatch(/quit/);
    for (const tray of ['missing', 'off', undefined]) expect(onClose({ ...base, tray }).act).toBe('minimise');
    expect(onClose({ ...base, setting: undefined }).act).toBe('quit');
    expect(onClose({ ...base, windows: 2, tray: 'missing' }).act).toBe('close');
  });

  async function door(o: Code = {}) {
    const { wayOut } = await code('background/close-quit-and-shutdown');
    const docs = o.docs ?? [
      { id: 'a', changed: true },
      { id: 'b', changed: false },
      { id: 'c', changed: true },
    ];
    const log: string[] = [];
    const out = wayOut({
      documents: () => docs,
      ask: async (list: Code[], reason: string) => {
        log.push(`ask ${reason} ${list.map((d) => d.id).join('')}`);
        return o.answer?.() ?? 'save';
      },
      save: async (id: string) => {
        log.push(`save ${id}`);
        if (o.failing === id) throw new Error('disk full');
        docs.find((d: Code) => d.id === id).changed = false;
      },
      draft: async (id: string) => {
        log.push(`draft ${id}`);
        if (o.stuck) await new Promise(() => {});
      },
      stop: async () => void log.push('stop'),
      leave: (r: string) => log.push(`leave ${r}`),
      budget: 20,
      ...o.more,
    });
    return { out, log, docs };
  }

  it('asks once, saves and leaves', async () => {
    const { out, log } = await door();
    const both = [out.request('quit'), out.request('quit'), out.request('update')];
    expect(await Promise.all(both)).toEqual([true, true, true]);
    expect(log).toEqual(['ask quit ac', 'save a', 'save c', 'stop', 'leave quit']);
    const one = await door();
    expect(await one.out.request('window', ['a'])).toBe(true);
    expect(await one.out.request('window', ['b'])).toBe(true);
    expect(one.log).toEqual(['ask window a', 'save a']);
    await expect(one.out.request('because')).rejects.toThrow(/unknown reason/);
    const none = await door();
    expect(await none.out.request('window')).toBe(true); // no ids: nothing is closed by guess
    expect(none.log).toEqual([]);
  });

  it('stays when it is cancelled, when saving fails and when someone types on', async () => {
    for (const answer of ['cancel', undefined, null, '', true]) {
      const { out, log } = await door({ more: { ask: async () => answer } });
      expect([answer, await out.request('quit'), log]).toEqual([answer, false, []]);
    }
    const again = await door({ answer: () => 'cancel' });
    await again.out.request('quit');
    await again.out.request('quit');
    expect(again.log).toEqual(['ask quit ac', 'ask quit ac']);
    const full = await door({ failing: 'a' });
    expect(await full.out.request('quit')).toMatchObject({ failed: 'a', error: { message: 'disk full' } });
    expect(full.log).toEqual(['ask quit ac', 'save a']);
    let typed = 0;
    const docs = [{ id: 'a', changed: true }];
    const busy = await door({ docs, more: { save: async () => void (docs[0]!.changed = typed++ === 0) } });
    expect(await busy.out.request('quit')).toBe(true);
    expect(busy.log.filter((l) => l.startsWith('ask'))).toHaveLength(2);
    const drop = await door({ answer: () => 'discard' });
    expect(await drop.out.request('quit')).toBe(true);
    expect(drop.log).toEqual(['ask quit ac', 'stop', 'leave quit']);
  });

  it('never asks the system, and leaves in time also when a draft hangs', async () => {
    const { out, log } = await door({ stuck: true });
    expect(await Promise.all([out.request('session'), out.request('session'), out.request('quit')])).toEqual([
      true,
      true,
      true,
    ]);
    expect(log).toEqual(['draft a', 'draft c', 'leave session']);
    // The question was open when the system came.
    let answer!: (a: string) => void;
    const open = await door({ more: { ask: () => new Promise((r) => (answer = r)) } });
    const person = open.out.request('quit');
    await open.out.request('session');
    answer('save');
    expect(await person).toBe(false);
    expect(open.log).toEqual(['draft a', 'draft c', 'leave session']);
  });

  it('tells sleep from a set clock', async () => {
    const { gap, due, lastDaily } = await code('background/sleep-wake-and-clock');
    const g = (wall: unknown, steady: unknown) => gap({ wall: 1000, steady: 0 }, { wall, steady }, 60000).kind;
    const h = 3600000;
    expect(g(61000, 60000)).toBe('fine');
    expect(g(1000 + 8 * h, 8 * h)).toBe('slept');
    expect(gap({ wall: 0, steady: 0 }, { wall: 8 * h + 60000, steady: 60000 }, 60000)).toEqual({
      kind: 'slept-or-clock-forward',
      away: 8 * h,
    });
    expect(g(1000 - 2 * h, 60000)).toBe('clock-back');
    for (const v of [undefined, NaN, null]) expect(g(v, 60000)).toBe('unknown');
    expect(g(61000, -5)).toBe('unknown');
    expect(due({ every: 10, last: 90 }, 99)).toBe(false);
    expect(due({ every: 10, last: 90 }, 100)).toBe(true);
    expect([due({ every: 10, last: null }, 5), due({ every: 10, last: NaN }, 5)]).toEqual([true, true]);
    expect(due({ every: 10, last: 100000 }, 5)).toBe(true); // from a wrong clock
    expect([
      due({ every: undefined, last: 1 }, 9e9),
      due({ every: 0, last: 1 }, 9),
      due({ every: 5, last: 1 }, NaN),
    ]).toEqual([false, false, false]);
    expect(lastDaily(new Date(2026, 11, 30, 8, 59), 9, 0)).toEqual(new Date(2026, 11, 29, 9, 0));
    expect(lastDaily(new Date(2026, 11, 30, 9, 0), 9, 0)).toEqual(new Date(2026, 11, 30, 9, 0));
    expect(lastDaily(new Date(2026, 0, 1, 3, 0), 9, 0)).toEqual(new Date(2025, 11, 31, 9, 0));
  });

  it('catches up once after waking', async () => {
    const { afterWake } = await code('background/sleep-wake-and-clock');
    const setup = (o: object = {}) => {
      const log: string[] = [];
      const jobs: Code[] = [
        { name: 'sync', every: 600, last: 0, run: async () => void log.push('sync') },
        { name: 'fresh', every: 600, last: 9999, run: async () => void log.push('fresh') },
        { name: 'bad', every: 600, last: 0, run: async () => Promise.reject(new Error('no')) },
        { name: 'news', every: 600, last: undefined, run: async () => void log.push('news') },
      ];
      let up = 2;
      const wake = afterWake({
        ready: async () => up-- <= 0,
        jobs: () => jobs,
        wall: () => 10000,
        pause: async (ms: number) => void log.push(`wait ${ms}`),
        random: () => 0.5,
        ...o,
      });
      return { wake, log, jobs };
    };
    const a = setup();
    const [x, y] = await Promise.all([a.wake(), a.wake()]);
    expect(x).toBe(y);
    expect(x).toEqual({ online: true, ran: ['sync', 'news'], failed: ['bad'] });
    expect(a.log).toEqual(['wait 10000', 'wait 1000', 'wait 2000', 'sync', 'news']);
    expect(a.jobs.map((j) => j.last)).toEqual([10000, 9999, 0, 10000]);
    expect((await a.wake()).ran).toEqual([]);
    const off = setup({ ready: () => Promise.reject(new Error('offline')) });
    expect(await off.wake()).toEqual({ online: false, ran: [] });
    expect(off.log).toHaveLength(6);
  });
});

describe('file types', () => {
  const types = [
    { ext: 'trail', name: 'Trail "map" & co', mime: 'application/vnd.acme.trail', own: true, icon: 1 },
    { ext: 'csv', name: 'Table', mime: 'text/csv', own: false },
  ];
  const app = { id: 'Acme.Trail', exe: 'C\u003a\\Program Files\\Acme\\trail.exe', name: 'Trail' };

  it('refuses types that are dangerous or unclear', async () => {
    const { typeProblems } = await code('file-types/register-and-leave-cleanly');
    expect(typeProblems(types)).toEqual([]);
    const one = (o: object) => typeProblems([{ ...types[0], ...o }]).length;
    expect([
      one({ ext: '.trail' }),
      one({ ext: 'a\\b' }),
      one({ ext: undefined }),
      one({ mime: 'x' }),
      one({ mime: undefined }),
      one({ name: ' ' }),
      one({ own: undefined }),
      one({ ext: 'exe' }),
      one({ ext: 'my_trail' }),
    ]).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);
    expect(typeProblems([types[0], types[0]])).toEqual(['trail twice']);
    expect(typeProblems([null]).length).toBeGreaterThan(2);
  });

  it('offers itself for shared types and is the default of its own', async () => {
    const { windowsEntries, windowsRemoval, defaultsPage } = await code('file-types/register-and-leave-cleanly');
    const list: string[][] = windowsEntries(app, types);
    const get = (key: string, name: string) =>
      list.find((e) => e[0] === `Software\\Classes\\${key}` && e[1] === name)?.[2];
    expect(get('.trail', '')).toBe('Acme.Trail.trail');
    expect(get('.csv', '')).toBeUndefined();
    expect(get('.csv\\OpenWithProgids', 'Acme.Trail.csv')).toBe('');
    expect(get('Acme.Trail.csv\\shell\\open\\command', '')).toBe(`"${app.exe}" "%1"`);
    expect(new Set(list.map((e) => `${e[0]}|${e[1]}`)).size).toBe(list.length);
    // Written to a made-up registry with another program's entries, then removed.
    const registry = new Map([
      ['Software\\Classes\\.csv|', 'Other.csv'],
      ['Software\\Classes\\.csv\\OpenWithProgids|Other.csv', ''],
    ]);
    const before = new Map(registry);
    for (const [k, n, d] of list) registry.set(`${k}|${n}`, d!);
    registry.set('Software\\Classes\\.trail|', 'Newer.trail'); // someone else took it over
    const read = (k: string, n: string) => registry.get(`${k}|${n}`);
    for (const [k, n] of windowsRemoval(list, read)) registry.delete(`${k}|${n}`);
    expect([...registry]).toEqual([...before, ['Software\\Classes\\.trail|', 'Newer.trail']]);
    expect(windowsRemoval(list, () => undefined)).toEqual([]);
    // The default of an extension stays, also when it is still ours.
    const all = (k: string, n: string) => list.find((e) => e[0] === k && e[1] === n)?.[2];
    const gone: string[][] = windowsRemoval(list, all);
    expect(list.filter(([k, n]) => !gone.some((g) => g[0] === k && g[1] === n))).toEqual([
      ['Software\\Classes\\.trail', '', 'Acme.Trail.trail'],
    ]);
    // A newer version in another folder uses the same names: removing the old one takes nothing from it.
    const newer: string[][] = windowsEntries({ ...app, exe: 'D\u003a\\trail2.exe' }, types);
    expect(windowsRemoval(list, (k: string, n: string) => newer.find((e) => e[0] === k && e[1] === n)?.[2])).toEqual(
      [],
    );
    // A ProgID has at most 39 characters, and letters, digits and points only.
    const long = (n: number) => () => windowsEntries({ ...app, id: `Acme.${'T'.repeat(n)}` }, [types[0]]);
    expect(long(28)()).toHaveLength(10);
    expect(long(29)).toThrow('longer');
    expect(() => windowsEntries({ ...app, id: 'Acme.My_Trail' }, types)).toThrow();
    for (const bad of [
      { ...app, id: 'Acme Trail' },
      { ...app, id: 'a\\b.c' },
      { ...app, exe: 'x" y' },
    ])
      expect(() => windowsEntries(bad, types)).toThrow();
    expect(defaultsPage('Acme & Co', false)).toBe('ms-settings:defaultapps?registeredAppUser=Acme%20%26%20Co');
    expect(defaultsPage('A', true)).toContain('registeredAppMachine=A');
  });

  it('writes the Linux files without describing what is there already', async () => {
    const { linuxFiles } = await code('file-types/register-and-leave-cleanly');
    const linux = { id: 'com.acme.trail', name: 'Trail', exec: '/opt/acme trail/trail' };
    const files = linuxFiles(linux, types);
    expect(Object.keys(files)).toEqual(['applications/com.acme.trail.desktop', 'mime/packages/com.acme.trail.xml']);
    expect(files['applications/com.acme.trail.desktop']).toContain('Exec="/opt/acme trail/trail" %F\n');
    expect(files['applications/com.acme.trail.desktop']).toContain('MimeType=application/vnd.acme.trail;text/csv;\n');
    const xml = files['mime/packages/com.acme.trail.xml'];
    expect(xml).toContain('Trail &#34;map&#34; &#38; co');
    expect(xml).not.toContain('csv');
    expect(Object.keys(linuxFiles(linux, [types[1]]))).toHaveLength(1);
    for (const exec of ['a"b', 'a\nb', 'a$HOME', 'a`x`', 'a%U'])
      expect(() => linuxFiles({ ...linux, exec }, types)).toThrow();
  });
});

describe('files in other places', () => {
  it('fetches nothing by itself', async () => {
    const { placeOf, mayRead } = await code('file-types/cloud-and-network-files');
    const local = 'D\u003a\\x.txt';
    expect([0x20, 0x400020, 0x40000, 0x1020].map((a) => placeOf(local, a))).toEqual([
      'here',
      'elsewhere',
      'elsewhere',
      'elsewhere',
    ]);
    expect([
      placeOf('\\\\nas\\x.txt', 0x20),
      placeOf('//nas/x', undefined),
      placeOf('\\\\?\\UNC\\nas\\x', 0x20),
    ]).toEqual(['network', 'network', 'network']);
    expect([
      placeOf('\\\\?\\D\u003a\\x', 0x20),
      placeOf(local, undefined),
      placeOf(local, NaN),
      placeOf('\\\\nas\\x', 0x400000),
    ]).toEqual(['here', 'unknown', 'unknown', 'elsewhere']);
    const table = ['here', 'network', 'unknown', 'elsewhere'].map((p) =>
      ['opened', 'preview', 'search'].map((w) => mayRead(p, w)),
    );
    expect(table).toEqual([
      ['yes', 'yes', 'yes'],
      ['with-progress', 'yes', 'no'],
      ['with-progress', 'no', 'no'],
      ['with-progress', 'no', 'no'],
    ]);
  });

  it('saves, notices others and keeps both', async () => {
    const { openDocument, saveDocument, look } = await code('file-types/cloud-and-network-files');
    const dir = folder();
    const file = path.join(dir, 'plan ü.txt');
    writeFileSync(file, 'one');
    const { data, base } = await openDocument(file);
    expect(String(data)).toBe('one');
    const first = await saveDocument(file, 'two', base);
    expect([first.why, readFileSync(file, 'utf8')]).toEqual(['saved', 'two']);
    expect(await look(file, first.base)).toBe('same');
    utimesSync(file, new Date(), new Date(Date.now() + 5000)); // a sync program set the time
    expect(await look(file, first.base)).toBe('same');
    writeFileSync(file, 'THEIRS');
    const both = await saveDocument(file, 'mine', first.base);
    expect([both.why, path.basename(both.saved), readFileSync(both.saved, 'utf8'), readFileSync(file, 'utf8')]).toEqual(
      ['both', 'plan ü (your changes).txt', 'mine', 'THEIRS'],
    );
    expect(path.basename((await saveDocument(file, 'mine 2', first.base)).saved)).toBe('plan ü (your changes 2).txt');
    expect(await saveDocument(file, 'x', first.base, { onConflict: async () => 'cancel' })).toMatchObject({
      saved: null,
      why: 'cancelled',
    });
    expect((await saveDocument(file, 'x', first.base, { onConflict: async () => undefined })).why).toBe('both');
    expect(readFileSync(file, 'utf8')).toBe('THEIRS');
    await saveDocument(file, 'mine', first.base, { onConflict: async () => 'mine' });
    expect(readFileSync(file, 'utf8')).toBe('mine');
    rmSync(file);
    expect(await look(file, first.base)).toBe('gone');
    expect((await saveDocument(file, 'back', first.base)).why).toBe('saved');
    // A letter that takes two bytes: the noted size is that of the file.
    expect(await look(file, (await saveDocument(file, 'ü', null)).base)).toBe('same');
    expect(readdirSync(dir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('tries again while the file is held, and then saves beside it', async () => {
    const { saveDocument, look } = await code('file-types/cloud-and-network-files');
    const { rename } = await import('node:fs/promises');
    const dir = folder();
    const file = path.join(dir, 'a.txt');
    writeFileSync(file, 'old');
    const waits: number[] = [];
    const held = (times: number, errorCode = 'EBUSY') => {
      let n = 0;
      return async (a: string, b: string) => {
        if (n++ < times) throw Object.assign(new Error('held'), { code: errorCode });
        return rename(a, b);
      };
    };
    const pause = async (ms: number) => void waits.push(ms);
    expect((await saveDocument(file, 'new', null, { move: held(3), pause })).why).toBe('saved');
    expect(waits).toEqual([200, 400, 800]);
    const r = await saveDocument(file, 'newer', null, { move: held(99, 'EPERM'), pause });
    expect([r.why, readFileSync(r.saved, 'utf8'), readFileSync(file, 'utf8')]).toEqual(['held', 'newer', 'new']);
    await expect(saveDocument(file, 'x', null, { move: held(1, 'ENOSPC'), pause })).rejects.toThrow('held');
    expect(readdirSync(dir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    const denied = path.join(dir, 'a.txt', 'below'); // not "gone": something else is wrong
    if (process.platform !== 'win32') await expect(look(denied, { size: 1, time: 1, sum: '' })).rejects.toThrow();
  });
});

describe('preferences', () => {
  const check = (v: Code) => {
    if (typeof v?.size !== 'number') throw new Error('no size');
    return v;
  };
  const options = { defaults: { size: 14 }, check, wait: 1 };
  const make = async (file: string, o: object = {}) =>
    (await code('preferences/save-that-survives-a-crash')).preferences(file, { ...options, ...o });

  it('starts new, saves many changes in few writes and reads them again', async () => {
    const file = path.join(folder(), 'deep', 'settings.json');
    const p = await make(file);
    expect(await p.load()).toMatchObject({ from: 'defaults', first: true });
    range(200).forEach((i) => p.set({ size: i }));
    p.set({ theme: 'dark' });
    expect(await p.flush()).toBe(true);
    expect(json(file)).toEqual({ size: 199, theme: 'dark' });
    // A change while the write is running is written too.
    p.set({ size: 1 });
    const running = p.flush();
    p.set({ size: 2 });
    await running;
    await p.flush();
    expect(json(file)).toMatchObject({ size: 2 });
    const q = await make(file);
    expect(await q.load()).toEqual({ from: 'file' });
    expect(q.get()).toEqual({ size: 2, theme: 'dark' });
    expect(options.defaults).toEqual({ size: 14 });
  });

  it('takes the last good copy when the file is damaged', async () => {
    const whole = '{"size":20}';
    for (const damage of [whole.slice(0, 5), '', '\0'.repeat(11), '{"size":"big"}', 'null', '[]']) {
      const file = path.join(folder(), 'settings.json');
      writeFileSync(file, whole);
      const p = await make(file);
      await p.load();
      await p.started();
      writeFileSync(file, damage);
      const q = await make(file);
      expect([damage, (await q.load()).from, q.get().size]).toEqual([damage, 'copy', 20]);
      expect(readFileSync(`${file}.broken`, 'utf8')).toBe(damage);
      expect(await q.flush()).toBe(true);
      expect(json(file)).toEqual({ size: 20 });
    }
    const file = path.join(folder(), 'settings.json');
    writeFileSync(file, 'x');
    const r = await make(file);
    expect(await r.load()).toMatchObject({ from: 'defaults', first: false });
  });

  it('flushes with nothing to save, and still saves what comes later', async () => {
    const file = path.join(folder(), 'settings.json');
    const p = await make(file);
    await p.load();
    expect([await p.flush(), await p.flush(), existsSync(file)]).toEqual([true, true, false]);
    p.set({ size: 7 });
    expect(await p.flush()).toBe(true);
    expect(json<{ size: number }>(file).size).toBe(7);
    p.set({ size: 8 });
    expect([await Promise.all([p.flush(), p.flush()]), json<{ size: number }>(file).size]).toEqual([[true, true], 8]);
  });

  it('never saves defaults over a file it could not read', async () => {
    // A folder in the place of the file: reading fails, and not with "missing".
    const { mkdirSync } = await import('node:fs');
    const file = path.join(folder(), 'settings.json');
    mkdirSync(file);
    writeFileSync(path.join(file, 'inside'), '1');
    const p = await make(file);
    expect(await p.load()).toMatchObject({ from: 'defaults', saving: false });
    p.set({ size: 3 });
    expect(await p.flush()).toBe(false);
    expect(readdirSync(file)).toEqual(['inside']);
    // Before load() nothing may be written either.
    const other = path.join(folder(), 'settings.json');
    const q = await make(other);
    q.set({ size: 3 });
    expect([await q.flush(), existsSync(other)]).toEqual([false, false]);
  });

  it('keeps a change that could not be written and tells of it', async () => {
    const { mkdirSync } = await import('node:fs');
    const file = path.join(folder(), 'settings.json');
    const errors: Error[] = [];
    const p = await make(file, { onError: (e: Error) => errors.push(e) });
    await p.load();
    mkdirSync(file); // the swap fails while a folder is there
    writeFileSync(path.join(file, 'x'), '');
    p.set({ size: 5 });
    await expect(p.flush()).rejects.toThrow();
    p.set({ size: 6 });
    await vi.waitFor(() => expect(errors.length).toBeGreaterThan(0), 5000);
    expect(readdirSync(path.dirname(file))).toEqual(['settings.json']); // no temp file is left
    rmSync(file, { recursive: true });
    expect(await p.flush()).toBe(true);
    expect(json(file)).toEqual({ size: 6 });
  });

  it('clears what a crash left, and writes through a link', async () => {
    const { writeWhole } = await code('preferences/save-that-survives-a-crash');
    const dir = folder();
    const file = path.join(dir, 'settings.json');
    writeFileSync(file, '{"size":1}');
    // What the writer itself leaves when it is killed, for the file and for its copy.
    writeFileSync(`${file}.${randomUUID()}.tmp`, 'half');
    writeFileSync(`${file}.good.${randomUUID()}.tmp`, 'half');
    const id = randomUUID();
    const others = [
      'other.tmp',
      'settings.json.export.tmp',
      'settings.json.123.tmp',
      'settings.json.good.tmp',
      `settings.json.${id}.tmp.bak`,
      `settings.json.${id}`,
      `settings.json.${id.slice(1)}.tmp`,
      `settings.json.old.${id}.tmp`,
      `settings.json${id}.tmp`,
      `settings.jsonc.${id}.tmp`,
      `my.settings.json.${id}.tmp`,
    ];
    for (const n of others) writeFileSync(path.join(dir, n), 'not mine');
    const p = await make(file);
    await p.load();
    await p.started();
    expect(readdirSync(dir).sort()).toEqual([...others, 'settings.json', 'settings.json.good'].sort());
    for (const n of others) expect(readFileSync(path.join(dir, n), 'utf8')).toBe('not mine');
    const link = path.join(dir, 'link.json');
    let linked = true;
    try {
      symlinkSync(file, link);
    } catch {
      linked = false; // Windows without the right to make links
    }
    if (linked) {
      await writeWhole(link, '{"size":9}');
      expect(json(file)).toEqual({ size: 9 });
      // The writer works in the folder of the real file, so that is where its leavings are.
      const away = folder();
      const alias = path.join(away, 'alias.json');
      symlinkSync(file, alias);
      const left = `${file}.${randomUUID()}.tmp`;
      writeFileSync(left, 'half');
      const q = await make(alias);
      await q.load();
      await q.started();
      expect([existsSync(left), readdirSync(away).sort()]).toEqual([false, ['alias.json', 'alias.json.good']]);
    }
    if (process.platform !== 'win32') {
      const { statSync } = await import('node:fs');
      expect(statSync(file).mode & 0o077).toBe(0);
      chmodSync(dir, 0o700);
    }
  });

  const fields = {
    size: { value: 14, ok: (v: unknown) => typeof v === 'number' && v >= 8 && v <= 40 },
    theme: { value: 'system', ok: (v: unknown) => ['system', 'light', 'dark'].includes(v as string) },
    tabs: { value: ['home'], ok: (v: Code) => v.every((x: unknown) => typeof x === 'string') },
  };
  const steps = {
    1: ({ fontPoints, ...d }: Code) => ({
      ...d,
      ...(fontPoints === undefined ? {} : { size: Math.round((fontPoints * 4) / 3) }),
    }),
    2: ({ dark, ...d }: Code) => ({ ...d, ...(dark === undefined ? {} : { theme: dark ? 'dark' : 'light' }) }),
  };
  it('upgrades in steps, once', async () => {
    const { upgrade } = await code('preferences/older-and-newer-settings');
    const old = { fontPoints: 12, dark: true, mine: 1 };
    const { data, from } = upgrade(old, steps, 3);
    expect([data, from]).toEqual([{ size: 16, theme: 'dark', mine: 1, format: 3 }, 1]);
    expect(upgrade(data, steps, 3).data).toEqual(data);
    expect(old).toEqual({ fontPoints: 12, dark: true, mine: 1 });
    expect(upgrade({ format: 9, x: 1 }, steps, 3)).toEqual({ data: { format: 9, x: 1 }, from: 9, newer: true });
    for (const bad of [
      null,
      undefined,
      [],
      'x',
      { format: 0 },
      { format: '2' },
      { format: NaN },
      { format: 1.5 },
      { format: null },
    ])
      expect(() => upgrade(bad, steps, 3)).toThrow(TypeError);
    expect(() => upgrade({ format: 1 }, { 1: steps[1] }, 3)).toThrow('no step from 2');
    expect(() => upgrade({ format: 1 }, { 1: () => null }, 2)).toThrow('gave no settings');
  });

  it('judges each value alone and keeps what it does not know', async () => {
    const { values, settings } = await code('preferences/older-and-newer-settings');
    const data = { format: 3, size: 900, theme: 'dark', tabs: 5, plugin: { a: 1 } };
    const r = values(data, fields);
    expect(r.use).toEqual({ size: 14, theme: 'dark', tabs: ['home'] });
    expect(r.wrong).toEqual([
      { name: 'size', had: 900 },
      { name: 'tabs', had: 5 },
    ]);
    expect(r.unknown).toEqual({ plugin: { a: 1 } });
    r.use.tabs.push('x');
    expect(fields.tabs.value).toEqual(['home']);
    const written: Code[] = [];
    const s = settings(data, { fields, steps, format: 3, write: (d: Code) => written.push(d) });
    expect(s.set('theme', 'light')).toBe(true);
    expect(written.at(-1)).toEqual({ plugin: { a: 1 }, size: 900, tabs: 5, theme: 'light', format: 3 });
    expect(s.set('size', 14)).toBe(true); // chosen, though it is the default
    expect([s.isChosen('size'), written.at(-1).size]).toEqual([true, 14]);
    expect([s.set('size', 'x'), s.set('nothing', 1), s.set('toString', 1)]).toEqual([false, false, false]);
    s.reset('size');
    expect(['size' in written.at(-1), s.get('size'), written.length]).toEqual([false, 14, 3]);
    expect(() => s.get('toString')).toThrow('no setting');
  });

  it('does not write into a file from a newer version', async () => {
    const { settings } = await code('preferences/older-and-newer-settings');
    const written: Code[] = [];
    const write = (d: Code) => written.push(d);
    const s = settings({ format: 4, theme: 'dark', size: { px: 3 } }, { fields, steps, format: 3, write });
    expect([s.newer, s.get('theme'), s.get('size')]).toEqual([true, 'dark', 14]);
    expect([s.set('theme', 'light'), s.reset('theme'), written]).toEqual([false, false, []]);
    const fresh = settings(null, { fields, steps, format: 3, write });
    fresh.set('theme', 'dark');
    expect(written).toEqual([{ theme: 'dark', format: 3 }]);
  });
});

describe('updates', () => {
  const day = 86400000;
  const base = {
    now: 100 * day,
    version: '1.3.0',
    current: '1.2.9',
    ready: true,
    since: 95 * day,
    serious: false,
    busy: [],
    unsaved: false,
    idle: 0,
    windows: 1,
  };
  it('compares versions as numbers', async () => {
    const { compare } = await code('upgrade-ux/restart-at-a-good-moment');
    const order = [
      '1.0.0-alpha',
      '1.0.0-alpha.1',
      '1.0.0-alpha.beta',
      '1.0.0-beta',
      '1.0.0-beta.2',
      '1.0.0-beta.11',
      '1.0.0-rc.1',
      '1.0.0',
      '1.9.2',
      '1.10.0',
      '2.0.0',
    ];
    for (const [i, a] of order.entries())
      for (const [j, b] of order.entries()) expect([a, b, compare(a, b)]).toEqual([a, b, Math.sign(i - j)]);
    expect(compare('v1.2.3+build', '1.2.3')).toBe(0);
    for (const v of [undefined, null, '', '1.2', 'latest', '1.2.3 ']) expect(compare(v, '1.0.0')).toBeNull();
  });

  it('climbs the ladder and never interrupts', async () => {
    const { updateStep } = await code('upgrade-ux/restart-at-a-good-moment');
    const step = (o: object = {}) => updateStep({ ...base, ...o });
    expect(step({ since: 98 * day }).show).toBe('mark');
    expect(step().show).toBe('line');
    expect(step({ since: 80 * day }).show).toBe('message');
    expect(step({ serious: true, since: 100 * day }).show).toBe('message');
    expect(step({ later: { version: '1.3.0', at: base.now - day / 2 } }).show).toBe('mark');
    expect(step({ later: { version: '1.2.95', at: base.now - 1 } }).show).toBe('line');
    expect(step({ later: { version: '1.3.0', at: base.now + 9 * day } }).show).toBe('line'); // said by a wrong clock
    expect(step({ serious: true, later: { version: '1.3.0', at: base.now - day / 2 } }).show).toBe('message');
    const busy = [{ busy: ['call'] }, { unsaved: true }, { busy: undefined }, { unsaved: undefined }, { busy: null }];
    for (const o of busy)
      expect(step({ ...o, serious: true, windows: 0, idle: day })).toEqual({ show: 'mark', restart: false });
    expect(step({ windows: 0, idle: day }).restart).toBe(true);
    for (const o of [{ windows: 1 }, { windows: undefined }, { idle: undefined }, { idle: 60000 }])
      expect(step({ windows: 0, idle: day, ...o }).restart).toBe(false);
    for (const o of [
      { ready: false },
      { ready: undefined },
      { version: '1.2.9' },
      { version: '1.2.1' },
      { version: undefined },
      { current: 'dev' },
    ])
      expect(step({ ...o, windows: 0, idle: day, serious: true })).toEqual({ show: 'nothing', restart: false });
    expect(step({ since: undefined, windows: 0, idle: day })).toEqual({ show: 'mark', restart: false });
  });

  it('shows news once and only to people who were there', async () => {
    const { whatsNew } = await code('upgrade-ux/restart-at-a-good-moment');
    const notes = [
      { version: '1.1.0', important: true },
      { version: '1.2.0', important: true },
      { version: '1.2.1', important: false },
      { version: '1.3.0', important: true },
      { version: '1.4.0', important: true },
      { version: 'x', important: true },
    ];
    const seen = (a: unknown, b: string) => whatsNew(a, b, notes).map((n: Code) => n.version);
    expect(seen('1.1.0', '1.3.0')).toEqual(['1.3.0', '1.2.0']);
    expect([
      seen(null, '1.3.0'),
      seen(undefined, '1.3.0'),
      seen('1.3.0', '1.3.0'),
      seen('1.4.0', '1.3.0'),
      seen('?', '1.3.0'),
    ]).toEqual([[], [], [], [], []]);
  });

  it('does not open what crashed the last start', async () => {
    const { restore } = await code('upgrade-ux/restart-at-a-good-moment');
    let disk: Code = null;
    const store = { read: async () => disk, write: async (v: Code) => void (disk = structuredClone(v)) };
    const crash = Symbol('crash');
    const part = (id: string, open = async () => {}) => ({ id, open });
    const start = (deadly: boolean) => {
      const never = new Promise<never>(() => {});
      return Promise.race([
        restore(
          [
            part('a'),
            part('b', async () => (deadly ? never : undefined)),
            part('c'),
            part('d', async () => Promise.reject(new Error('moved'))),
          ],
          store,
        ),
        new Promise((r) => setTimeout(() => r(crash), 30)),
      ]);
    };
    expect(await start(true)).toBe(crash);
    expect(disk).toEqual({ opening: 'b', skip: [] });
    expect(await start(true)).toEqual({ opened: ['a', 'c'], left: ['b'], failed: ['d'] });
    expect(disk).toEqual({ skip: ['b'] });
    disk = null;
    expect(await start(false)).toEqual({ opened: ['a', 'b', 'c'], left: [], failed: ['d'] });
  });
});

// The exact limits: found by putting small mistakes into the examples and looking which ones nobody noticed.
describe('at the very edge', () => {
  it('screens and canvases', async () => {
    const { canvasPixels } = await code('displays/crisp-lines-at-any-scale');
    expect(canvasPixels({ width: 0, height: 0, ratio: 3 })).toEqual({ width: 1, height: 1, exact: false });
    expect(canvasPixels({ width: 10, height: 20, ratio: NaN })).toEqual({ width: 10, height: 20, exact: false });
    const { screenAt, popup } = await code('displays/moving-between-scales');
    const px = { x: 0, y: 0, width: 1000, height: 800 };
    expect(screenAt([{ id: 'flat', scale: 1, px: { ...px, height: 0 } }], { x: 1, y: 1 })).toBeNull();
    expect(screenAt([{ id: 'line', scale: 1, px: { ...px, height: 1 } }], { x: 1, y: 1 }).id).toBe('line');
    // As much room above as below: below wins.
    const button = { x: 10, y: 380, width: 40, height: 40 };
    const above = { x: 10, y: 500, width: 40, height: 40 };
    expect(popup([{ id: 'a', scale: 1, px }], above, { width: 100, height: 260 }).up).toBe(false); // it just fits
    expect(popup([{ id: 'a', scale: 1, px }], button, { width: 100, height: 600 })).toMatchObject({
      up: false,
      height: 380,
    });
  });

  it('title bar', async () => {
    const { hitTest } = await code('window-chrome/own-title-bar-keeps-snap');
    const at = (x: number, y: number) => hitTest({ x, y }, { width: 1000, height: 700 }, { bar: 36 });
    const { sides } = await code('window-chrome/own-title-bar-keeps-snap');
    expect(sides({ x: 0, width: 1 }, 100)).toEqual({ left: 0, right: 99 });
    expect(sides({ x: 5, width: 0 }, 100)).toEqual({ left: 0, right: 0 });
    expect([at(12, 300), at(500, 12), at(500, 35), at(500, 36)]).toEqual(['client', 'caption', 'caption', 'client']);
  });

  it('pen', async () => {
    const { strokes } = await code('pen-input/strokes-from-a-pen');
    const lines: [number, number][][] = [];
    const s = strokes({ done: (d: Code) => lines.push(d.points.map((p: Code) => [p.x, p.y])) });
    const e = (x: number, y: number, timeStamp: number) => ({
      pointerId: 1,
      pointerType: 'pen',
      button: 0,
      buttons: 1,
      pressure: 0.5,
      offsetX: x,
      offsetY: y,
      timeStamp,
    });
    for (const [x, y] of [
      [5, 5],
      [5, 9],
      [9, 5],
    ] as const) {
      s.down(e(5, 5, 1));
      s.up(e(x, y, 2));
    }
    expect(lines).toEqual([
      [[5, 5]],
      [
        [5, 5],
        [5, 9],
      ],
      [
        [5, 5],
        [9, 5],
      ],
    ]);
    const { curve, STRAIGHT, fromTestStrokes } = await code('pen-input/pressure-that-feels-right');
    expect([0, 0.25, 1].map(curve(STRAIGHT))).toEqual([0, 0.25, 1]);
    const rising = range(100).map((i) => 0.1 + i / 200);
    const mixed = rising.map((_, i) => rising[(i * 37) % 100]);
    expect(fromTestStrokes(mixed)).toEqual(fromTestStrokes(rising));
    // Most lines equally light and a few firm ones: no curve can rise from that.
    expect(fromTestStrokes([...range(60).map(() => 0.2), ...range(10).map(() => 0.9)]).problem).toBeTruthy();
  });

  it('keys, letters and rows', async () => {
    const { forInputMethod } = await code('text-input/composition-comes-first');
    expect([forInputMethod({ isComposing: true, key: 'a' }), forInputMethod({ key: 'a', keyCode: 65 })]).toEqual([
      true,
      false,
    ]);
    const { typeAhead, choose } = await code('trees/arrows-letters-and-ranges');
    const rows = ['dock', 'door', 'cat'].map((id) => ({ id, parent: null }));
    const type = typeAhead((id: string) => id);
    type(rows, 'gone', 'd', 0);
    expect(type(rows, 'gone', 'o', 10)).toBe('dock');
    expect([...choose(rows, { ids: new Set(), anchor: 'dock' }, 'door', 'range').ids]).toEqual(['dock', 'door']);
    expect([...choose(rows, { ids: new Set(), anchor: 'cat' }, 'dock', 'range').ids]).toHaveLength(3);
    const { rowsInView } = await code('trees/big-tree-few-rows');
    expect(rowsInView(1, { top: 0, height: 100, row: 20 })).toEqual([0]);
    for (const [total, row] of [
      [0, 20],
      [-1, 20],
      [5, 0],
      [5, NaN],
    ])
      expect(rowsInView(total, { top: 0, height: 100, row })).toEqual([]);
    expect(rowsInView(5, { top: undefined, height: 1, row: 1, spare: 0 })).toEqual([0, 1]);
    expect(rowsInView(1000, { top: 5000, height: 100, row: 20, focused: 0 })[0]).toBe(0);
  });

  it('drags and menus', async () => {
    const { drag } = await code('inspector/number-field-type-drag-undo');
    const seen: number[] = [];
    const how = { live: (v: number) => seen.push(v) };
    drag(5, how).cancel();
    expect(seen).toEqual([]);
    const d = drag(5, how);
    d.move(8);
    d.end();
    d.cancel(); // Escape after the button was let go
    d.move(400); // and the mouse goes on
    expect(seen).toEqual([7]);
    const { readField } = await code('inspector/number-field-type-drag-undo');
    expect(['7', '7*2', '1+2*3-4'].map((x) => readField(x, 0, { language: 'en' }))).toEqual([7, 14, 3]);
    const { menuProblems } = await code('native-menus/one-template-three-systems');
    const many = (n: number) =>
      menuProblems([{ label: 'M', submenu: range(n).map((i) => ({ label: `${i}` })) }], 'linux');
    expect([25, 26].map((n) => many(n).filter((p: string) => p.includes('items')).length)).toEqual([0, 1]);
    const { menuPoint } = await code('native-menus/right-click-on-this-thing');
    const mouse = { button: 2, pointerType: 'mouse' };
    const row = { left: 50, bottom: 60, width: 10 };
    expect([
      menuPoint({ ...mouse, clientX: 1, clientY: 0 }, row),
      menuPoint({ ...mouse, clientX: 0, clientY: 1 }, row),
    ]).toEqual([
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ]);
  });

  it('clocks, the tray and leaving', async () => {
    const { gap } = await code('background/sleep-wake-and-clock');
    const look = (wall: number, steady: number) => gap({ wall: 0, steady: 0 }, { wall, steady }, 60000);
    expect(look(65000, 65000)).toEqual({ kind: 'fine', away: 0 });
    expect(look(65001, 65001)).toEqual({ kind: 'slept', away: 65001 });
    expect(look(-9000, 60000)).toEqual({ kind: 'clock-back', away: 0 });
    for (const strange of [look(60000, -1), look(NaN, 1)]) expect(strange).toEqual({ kind: 'unknown', away: 0 });

    const { trayKeeper } = await code('background/tray-that-can-go-missing');
    const waits: unknown[] = [];
    const keeper = trayKeeper({
      create: () => Promise.reject(new Error('no shell')),
      destroy: () => {},
      later: (again: () => void, ms: unknown) => (waits.push(ms), again()),
      waits: [1, 2],
    });
    await keeper.show();
    for (const _ of range(20)) await tick();
    expect([waits, keeper.state()]).toEqual([[1, 2], 'missing']);

    // The system ends the session while the question is open, or while the answer is carried out.
    const { wayOut } = await code('background/close-quit-and-shutdown');
    for (const slow of ['ask', 'save']) {
      let go = () => {};
      const hold = new Promise<void>((r) => (go = r));
      const left: string[] = [];
      const out = wayOut({
        documents: () => [{ id: 'a', name: 'A', changed: true }],
        ask: async () => (slow === 'ask' && (await hold), slow === 'ask' ? 'discard' : 'save'),
        save: () => hold,
        draft: async () => {},
        leave: (why: string) => left.push(why),
      });
      const asked = out.request('quit');
      await tick();
      const system = out.request('session');
      go();
      expect([await asked, await system, left]).toEqual([false, true, ['session']]);
    }
  });

  it('files', async () => {
    const { windowsEntries, linuxFiles } = await code('file-types/register-and-leave-cleanly');
    const types = [{ ext: 'trail', name: 'Trail map', mime: 'application/vnd.acme.trail', own: true }];
    const icon = (more: object) =>
      windowsEntries({ id: 'Acme.Trails', exe: 'C:\\Apps\\t.exe', name: 'Trails' }, [{ ...types[0], ...more }]).find(
        ([key]: string[]) => key!.endsWith('DefaultIcon'),
      )[2];
    expect([icon({}), icon({ icon: 3 })]).toEqual(['"C:\\Apps\\t.exe",0', '"C:\\Apps\\t.exe",3']);
    const linux: Record<string, string> = linuxFiles({ id: 'trails', name: 'Trails', exec: '/opt/trails' }, types);
    expect(linux['applications/trails.desktop']).toContain('\nTerminal=false\n');
    const { openDocument, look } = await code('file-types/cloud-and-network-files');
    const file = path.join(folder(), 'a.txt');
    writeFileSync(file, 'one');
    const { base } = await openDocument(file);
    writeFileSync(file, 'two'); // as long as before
    utimesSync(file, new Date(5000), new Date(5000));
    expect(await look(file, base)).toBe('changed');
  });

  it('settings and updates', async () => {
    const { mkdirSync } = await import('node:fs');
    const { preferences } = await code('preferences/save-that-survives-a-crash');
    const how = { defaults: { size: 1 }, check: (v: Code) => v, wait: 1e6 };
    // The file is damaged and its good copy can't be read: nothing is written, since the copy may come back.
    const file = path.join(folder(), 'settings.json');
    writeFileSync(file, '{"size":');
    mkdirSync(`${file}.good`);
    const p = preferences(file, how);
    expect(await p.load()).toMatchObject({ from: 'defaults', saving: false });
    p.set({ size: 2 });
    expect([await p.flush(), existsSync(file)]).toEqual([false, false]);
    // No copy at all: it goes on with the defaults and saves.
    const second = path.join(folder(), 'settings.json');
    writeFileSync(second, 'x');
    const q = preferences(second, how);
    expect(await q.load()).toMatchObject({ from: 'defaults', first: false });
    q.set({ size: 2 });
    expect([await q.flush(), json(second)]).toEqual([true, { size: 2 }]);

    const { compare, updateStep } = await code('upgrade-ux/restart-at-a-good-moment');
    expect([compare('1.2.3', '1.2.4'), compare('1.2.10', '1.2.9'), compare('v1.2.3', '1.2.3')]).toEqual([-1, 1, 0]);
    const day = 86400000;
    const s = { version: '2.0.0', current: '1.0.0', ready: true, busy: [], unsaved: false, idle: 0, windows: 1 };
    const show = (now: number, more: object = {}) => updateStep({ ...s, now, since: 0, ...more }).show;
    expect([3 * day - 1, 3 * day, 14 * day, 14 * day + 1].map((n) => show(n))).toEqual([
      'mark',
      'line',
      'line',
      'message',
    ]);
    const later = (at: number) => ({ later: { version: '2.0.0', at } });
    expect([4 * day, 3 * day + 1, 3 * day, 5 * day].map((at) => show(4 * day, later(at)))).toEqual([
      'mark',
      'mark',
      'line',
      'line',
    ]);
  });

  it('jobs, icons, limits and points', async () => {
    const { due, gap } = await code('background/sleep-wake-and-clock');
    expect([due({ every: 1, last: 0 }, 1), due({ every: 0, last: 0 }, 9), due({ every: 10, last: 5 }, 14)]).toEqual([
      true,
      false,
      false,
    ]);
    expect([60000, 60001].map((n) => due({ every: 1e9, last: 1000 + n }, 1000))).toEqual([false, true]);
    expect(gap({ wall: 0, steady: 0 }, { wall: 65000, steady: 60000 }, 60000).kind).toBe('fine');
    const { canvasPixels, evenLines } = await code('displays/crisp-lines-at-any-scale');
    expect(canvasPixels({ width: 10, height: 10, ratio: 2, reported: { width: 21 } })).toMatchObject({
      width: 20,
      height: 20,
    });
    expect(evenLines(3, 8, undefined)).toEqual([0, 8, 16]);
    const { screenAt } = await code('displays/moving-between-scales');
    const two = [0, 101].map((x) => ({ id: x, scale: 1, px: { x, y: 0, width: 100, height: 100 } }));
    expect([99, 101].map((x) => screenAt(two, { x, y: 5 }).id)).toEqual([0, 101]);
    const { fromTestStrokes } = await code('pen-input/pressure-that-feels-right');
    const firm = fromTestStrokes([...range(60).map((i) => 0.2 + i / 100), ...range(10).map(() => 1)]).points;
    expect(firm.at(-1)).toEqual([1, 1]);
    expect(firm.filter((p: number[]) => p[0] === 1)).toHaveLength(1);
    expect(fromTestStrokes(range(60).map((i) => 0.2 + i / 100)).points.at(-1)).toEqual([1, 1]);
    expect([49, 50].map((n) => 'problem' in fromTestStrokes(range(n).map((i) => 0.1 + i / 100)))).toEqual([
      true,
      false,
    ]);
    const { cutTo } = await code('text-input/composition-comes-first');
    expect(cutTo('e\u0301e\u0301', 2)).toBe('e\u0301e\u0301');
    const { rowsInView } = await code('trees/big-tree-few-rows');
    expect(rowsInView(100, { top: 0, height: undefined, row: 20, spare: 2 })).toEqual([0, 1, 2, 3, 4]);
    const last = rowsInView(1000, { top: 0, height: 100, row: 20 }).at(-1);
    expect(rowsInView(1000, { top: 0, height: 100, row: 20, focused: last })).toHaveLength(last + 1);
    const { neighbour } = await code('focus/where-it-goes-after-a-change');
    expect([neighbour(['a', 'b'], ['a'], 'a'), neighbour(['a', 'b'], ['a'], 'gone')]).toEqual(['b', 'b']);
    expect([neighbour(['a', 'b'], ['b'], 'a'), neighbour(['a', 'b', 'c'], ['a', 'c'], 'a')]).toEqual(['a', 'b']);
    const { shortcut } = await code('text-input/shortcuts-on-every-layout');
    // AZERTY: the 1 key writes "&". With Ctrl it is still the 1 key.
    expect(shortcut({ key: '&', code: 'Digit1', ctrlKey: true }, 'windows')).toBe('Mod+1');
    expect(shortcut({ key: '&', code: 'Digit1' }, 'windows')).not.toBe('1');
    // A Russian keyboard: the comma key writes a letter, and the shortcut on that key still works.
    const russian = (key: string, at: string) => shortcut({ key, code: at, ctrlKey: true }, 'windows');
    expect([russian('\u0431', 'Comma'), russian('\u0436', 'Semicolon')]).toEqual(['Mod+,', 'Mod+\u0436']);
  });
});

it('ran the code of every guide', () => {
  expect([...used].sort()).toEqual(entries.map((e) => e.id).sort());
});
