// What the examples on layout, input and text have to do. check.mjs takes the code out of the pack and hands it in.
import assert from 'node:assert/strict';
import { bad, chance, range } from './check-tools.mjs';

export const layout = {
  'foldables/fold-and-hinge-layout': ({ planForFold, placeDialog }) => {
    const win = { width: 840, height: 600 };
    const fold = (left, right, more) => ({
      bounds: { left, top: 0, right, bottom: 600 },
      orientation: 'VERTICAL',
      state: 'HALF_OPENED',
      ...more,
    });
    assert.equal(planForFold(win, null).panes.length, 1);
    const book = planForFold(win, fold(410, 430));
    assert.equal(book.posture, 'book');
    assert.deepEqual(
      book.panes.map((p) => [p.left, p.right]),
      [
        [0, 410],
        [430, 840],
      ],
    );
    const flat = planForFold(win, fold(420, 420, { state: 'FLAT', isSeparating: false }));
    assert.equal(flat.posture, 'flat');
    assert.equal(flat.avoid.left, 420);
    assert.equal(planForFold(win, fold(410, 430, { state: 'FLAT', isSeparating: true })).panes.length, 2);
    const lying = {
      bounds: { left: 0, top: 300, right: 840, bottom: 300 },
      orientation: 'HORIZONTAL',
      state: 'HALF_OPENED',
    };
    assert.equal(planForFold(win, lying).posture, 'tabletop');
    const under = placeDialog(planForFold(win, lying), { width: 200, height: 400 }, { x: 400, y: 500 });
    assert.deepEqual(under, { left: 320, top: 300, right: 520, bottom: 600, scrolls: true });
    const short = { ...lying, bounds: { ...lying.bounds, right: 500 } };
    assert.equal(planForFold(win, short).posture, 'flat');
    assert.deepEqual(
      planForFold(win, fold(100, 120)).panes.map((p) => p.left),
      [120],
    );
    assert.equal(planForFold(win, fold(840, 860)).posture, 'flat');
    const d = placeDialog(book, { width: 300, height: 900 }, { x: 100, y: 100 });
    assert.ok(d.right <= 410 && d.scrolls);
    assert.ok(placeDialog(book, { width: 900, height: 100 }).left >= 430);
    for (const b of bad) {
      assert.throws(() => planForFold({ width: b, height: 600 }, null));
      assert.throws(() =>
        planForFold(win, { orientation: 'VERTICAL', bounds: { left: b, top: 0, right: 1, bottom: 600 } }),
      );
      assert.throws(() => placeDialog(book, { width: b, height: 1 }));
    }
  },

  'foldables/keep-your-place-when-folding': ({ placeOf, scrollFor, placeKeeper, panesToShow }) => {
    const rows = (h) => range(50).map((i) => ({ id: i, top: i * h, height: h }));
    const place = placeOf(rows(100), 1250);
    assert.deepEqual([place.id, place.part], [12, 0.5]);
    assert.equal(scrollFor(rows(60), place, 600), 750);
    assert.equal(scrollFor(rows(100), place, 600), 1250);
    assert.equal(
      scrollFor(
        rows(60).filter((r) => r.id !== 12),
        place,
        600,
      ),
      780,
    );
    assert.equal(scrollFor(rows(100), placeOf(rows(100), 99999), 600), 4400);
    assert.equal(placeOf([], 0), null);
    assert.equal(scrollFor([], place, 600), 0);
    const keep = placeKeeper();
    keep.scrolled(rows(100), 1250);
    keep.beforeLayout();
    keep.scrolled(rows(60), 0);
    keep.afterLayout();
    assert.equal(keep.get().id, 12);
    keep.scrolled(rows(60), 600);
    assert.equal(keep.get().id, 10);
    assert.deepEqual(panesToShow({ columns: 2, openId: null }), ['list', 'pick-one']);
    assert.deepEqual(panesToShow({ columns: 1, openId: 0, touched: 'detail' }), ['detail']);
    assert.deepEqual(panesToShow({ columns: 1, openId: 4, touched: 'list' }), ['list']);
    assert.deepEqual(panesToShow({ openId: null }), ['list']);
    for (const b of bad) {
      assert.throws(() => placeOf(rows(100), b));
      assert.throws(() => scrollFor(rows(100), place, b));
    }
  },

  'tablets/resizable-windows-and-orientation-locks': ({ orientationLock, layoutFor }) => {
    const base = { device: 36, target: 36, smallestWidth: 800 };
    const kept = (more) => orientationLock({ ...base, ...more }).kept;
    assert.equal(kept({}), false);
    assert.equal(kept({ smallestWidth: 599 }), true);
    assert.equal(kept({ smallestWidth: 600 }), false);
    assert.equal(kept({ device: 35 }), true);
    assert.equal(kept({ target: 35 }), true);
    assert.equal(kept({ game: true }), true);
    assert.equal(kept({ optedOut: true }), true);
    assert.equal(kept({ optedOut: true, target: 37 }), false);
    assert.equal(kept({ userRestoresIt: true, target: 37 }), true);
    const phone = { wide: 'compact', column: 328, panes: 1, navigation: 'bottom', headerScrolls: false };
    assert.deepEqual(layoutFor(360, 800), phone);
    assert.equal(layoutFor(1300, 400).headerScrolls, true);
    const kinds = [599, 600, 839, 840, 1199, 1200].map((w) => layoutFor(w, 800).wide);
    assert.deepEqual(kinds, ['compact', 'medium', 'medium', 'expanded', 'expanded', 'large']);
    assert.equal(layoutFor(900, 800).column, 640);
    for (const b of bad) {
      for (const k of Object.keys(base)) assert.throws(() => kept({ [k]: b }));
      assert.throws(() => layoutFor(b, 800));
    }
  },

  'tablets/pointer-keyboard-and-focus': ({ shortcutTable, focusAfterRemove }) => {
    let saved = 0;
    const save = { keys: 'Mod+S', does: () => saved++, label: 'Save', group: 'File' };
    const t = shortcutTable([save, { keys: 'Delete', does: () => (saved += 100), label: 'Delete' }], 'android');
    const key = (k, more) => ({ type: 'down', key: k, ...more });
    assert.equal(t.press(key('s', { ctrl: true })), true);
    assert.equal(t.press({ ...key('s', { ctrl: true }), type: 'up' }), false);
    assert.equal(t.press(key('s', { ctrl: true, repeat: true })), false);
    assert.equal(t.press(key('s', { ctrl: true, shift: true })), false);
    assert.equal(t.press(key('Delete'), { inText: true }), false);
    assert.equal(saved, 1);
    const sheet = { File: [{ keys: 'Ctrl+S', label: 'Save' }], General: [{ keys: 'Delete', label: 'Delete' }] };
    assert.deepEqual(t.sheet(), sheet);
    assert.equal(shortcutTable([save], 'ipados').press(key('s', { meta: true })), true);
    assert.throws(() => shortcutTable([save, { ...save, keys: 'Ctrl+S' }], 'android'), /taken/);
    assert.throws(() => shortcutTable([{ ...save, keys: 'Mod+Tab' }], 'ipados'), /system/);
    assert.throws(() => shortcutTable([{ keys: 'A' }], 'android'));
    assert.throws(() => shortcutTable([{ keys: 'A', does: () => {} }], 'android'));
    assert.throws(() => shortcutTable([{ keys: 'A', label: 'All' }], 'android'));
    assert.equal(t.press(key('Delete')), true);
    assert.throws(() => shortcutTable([], undefined));
    assert.equal(focusAfterRemove([1, 2, 3], 2), 3);
    assert.equal(focusAfterRemove([1, 2], 2), 1);
    assert.equal(focusAfterRemove([1], 1), null);
    assert.equal(focusAfterRemove([1], 9), null);
  },

  'tablets/drop-between-apps': async ({ canTake, takeDrop, sayDrop }) => {
    const accept = ['image/*'];
    assert.equal(canTake(['text/plain', 'image/png'], accept), true);
    assert.equal(canTake(['imagex/png'], accept), false);
    for (const b of [...bad, [undefined]]) assert.equal(canTake(b, accept), false);
    const log = [];
    const store = {
      begin: async () => log.push('begin') && [],
      write: async (h, c) => void h.push(c),
      commit: async (h) => log.push('commit') && h.join(''),
      discard: async () => void log.push('discard'),
    };
    let released = 0;
    const item = (name, type, ...chunks) => ({
      name,
      type,
      open: async function* () {
        yield* chunks;
      },
    });
    const broken = item('c.png', 'image/png');
    broken.open = async function* () {
      yield 'a';
      throw new Error('gone');
    };
    const list = [
      item('a.png', 'image/png', 'ab', 'cd'),
      item('b.txt', 'text/plain', 'x'),
      broken,
      item('d.png', 'image/png', 'x'.repeat(11)),
      item('e.png', 'image/png'),
      item('f.png', 'image/png', 'f'),
    ];
    const options = { accept, maxItems: 5, maxBytes: 10, store, release: async () => void released++ };
    const r = await takeDrop(list, options);
    assert.deepEqual(r.kept, ['abcd']);
    const why = ['not a kind this page can hold', 'gone', 'too large', 'empty', 'too many at once'];
    assert.deepEqual(
      r.refused.map((x) => x.why),
      why,
    );
    assert.equal(released, 1);
    assert.equal(log.filter((l) => l === 'begin').length, log.filter((l) => l !== 'begin').length);
    for (const b of bad) await assert.rejects(takeDrop(list, { ...options, maxBytes: b }), /limits/);
    assert.equal(released, 4);
    assert.equal(sayDrop({ kept: [1], refused: [] }), '1 added');
    assert.match(sayDrop(r), /^1 added, 5 not\. b\.txt: .* and more$/);
  },

  'stylus/ink-and-palm': ({ inkCanvas }) => {
    const e = (id, tool, t, x = t) => ({ id, tool, t, samples: [{ x, y: 1, pressure: 0.5, t }] });
    const c = inkCanvas({ fingerDraws: true });
    assert.equal(c.down(e(1, 'finger', 0)), 'draw'); // the palm comes first
    assert.equal(c.down(e(2, 'pen', 10)), 'draw');
    assert.equal(c.down(e(3, 'finger', 20)), 'ignore');
    c.move(e(1, 'finger', 25));
    c.move(e(2, 'pen', 30));
    assert.equal(c.up(e(1, 'finger', 35)), null);
    assert.equal(c.up(e(2, 'pen', 40)).points.length, 2);
    assert.equal(c.strokes.length, 1);
    assert.equal(c.down(e(4, 'finger', 400)), 'ignore');
    c.up(e(4, 'finger', 401));
    c.up(e(3, 'finger', 402));
    assert.equal(c.down(e(5, 'finger', 5000)), 'draw');
    assert.equal(c.down(e(6, 'finger', 5010)), 'pan'); // two fingers move the page
    assert.equal(c.up(e(5, 'finger', 5020)), null);
    c.up(e(6, 'finger', 5030));
    c.down(e(7, 'pen', 6000));
    assert.equal(c.up(e(7, 'pen', 6010), { canceled: true }), null);
    c.down({
      ...e(8, 'eraser', 7000),
      samples: [
        { x: NaN, y: 1 },
        { x: 1, y: 1 },
      ],
    });
    const s = c.up(e(8, 'eraser', 7010));
    assert.deepEqual([s.kind, s.points.length, s.points[0].pressure], ['erase', 1, 0.5]);
    c.down({
      ...e(10, 'pen', 7100),
      samples: [
        { x: 1, y: 1, pressure: 7 },
        { x: 2, y: 1, pressure: 0.2 },
      ],
    });
    assert.deepEqual(
      c.up(e(10, 'pen', 7110)).points.map((p) => p.pressure),
      [1, 0.2],
    );
    c.down(e(9, 'pen', 8000));
    c.cancelAll();
    assert.equal(c.showing().length, 3);
    assert.equal(inkCanvas().down(e(1, 'finger', 0)), 'pan');
  },

  'stylus/strokes-saved-undone-and-erased': ({ cutStroke, openPage }) => {
    const line = range(11).map((i) => ({ x: i * 10, y: 0 }));
    const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} and ${b}`);
    const two = cutStroke(line, 50, 0, 5);
    assert.equal(two.length, 2);
    near(two[0].at(-1).x, 45);
    near(two[1][0].x, 55);
    assert.equal(cutStroke(line, 50, 20, 5), null);
    assert.deepEqual(cutStroke(line, 50, 0, 500), []);
    assert.equal(
      cutStroke(
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        50,
        0,
        5,
      ).length,
      2,
    ); // between two far points
    assert.deepEqual(cutStroke([{ x: 1, y: 1 }], 1, 1, 2), []);
    for (const b of bad)
      for (const a of [
        [b, 0, 5],
        [0, b, 5],
        [0, 0, b],
      ])
        assert.throws(() => cutStroke(line, ...a));

    let text = '';
    const page = openPage('', (l) => (text += l));
    const picture = (p) => JSON.stringify([...p.page].sort((a, b) => a[0] - b[0]));
    const seen = [picture(page)];
    page.draw(line);
    seen.push(picture(page));
    assert.equal(
      page.erase(
        [
          { x: 50, y: 0 },
          { x: 20, y: 0 },
        ],
        5,
      ),
      true,
    );
    assert.equal(page.page.size, 3);
    seen.push(picture(page));
    assert.equal(page.erase([{ x: 50, y: 90 }], 5), false);
    assert.equal(picture(openPage(text)), seen[2]);
    page.undo();
    assert.equal(picture(page), seen[1]);
    page.redo();
    assert.equal(picture(page), seen[2]);
    page.undo();
    page.undo();
    assert.equal(page.undo(), false);
    assert.equal(picture(page), seen[0]);
    assert.equal(picture(openPage(text)), seen[0]);
    const later = openPage(text);
    later.redo();
    later.draw(line);
    assert.equal(later.page.size, 2); // a new line never takes the number of an old one
    const slope = cutStroke(
      [
        { x: 0, y: 0 },
        { x: 60, y: 80 },
      ],
      30,
      40,
      5,
    );
    near(Math.hypot(slope[0].at(-1).x, slope[0].at(-1).y), 45);
    assert.deepEqual(
      cutStroke(
        [
          { x: 1, y: 1 },
          { x: 1, y: 1 },
        ],
        1,
        1,
        2,
      ),
      [],
    );
    // The file may end anywhere: what is read is always one of the pages that existed.
    const states = new Set(seen);
    for (let n = 0; n <= text.length; n++) {
      const p = openPage(text.slice(0, n));
      assert.ok(states.has(picture(p)) && p.good <= n);
    }
    assert.equal(openPage(`${text}garbage\n${text}`).good, text.length);
  },

  'accessibility-switches/switch-and-keyboard-scanning': ({ stops, scanProblems, secondsFor }) => {
    const row = (name, more) => ({ name, tap: true, ...more });
    const letter = row('Letter 1', { actions: ['Delete', 'Archive'] });
    const good = { children: [row('Back'), letter, row('Letter 2'), row('Old', { hidden: true })] };
    assert.equal(stops(good).length, 3);
    assert.deepEqual(scanProblems(good), []);
    const card = row('Card', { children: [row('Heart')] });
    const swiped = { name: 'Item', gestures: ['swipe', 'drag'] };
    const p = scanProblems({ children: [row(''), card, swiped, row('X', { actions: ['A', 'A'] })] });
    assert.deepEqual(
      p.map((x) => x.weight),
      [3, 3, 3, 2, 1],
    );
    assert.match(p[2].what, /dragged/);
    const button = row('Move up', { replaces: 'drag' });
    assert.deepEqual(scanProblems({ children: [{ name: 'Item', gestures: ['drag'], children: [button] }] }), []);
    assert.equal(scanProblems({ children: [{ name: 'Item', gestures: ['swipe'], children: [button] }] }).length, 1);
    assert.equal(secondsFor(good, ['Letter 2', 'Letter 1']), 3 + 3);
    assert.equal(secondsFor(good, ['Letter 2']), 3);
    assert.equal(secondsFor(good, ['Letter 1 > Archive']), 5);
    assert.equal(secondsFor(good, ['Letter 2', 'Back'], { step: 2 }), 10);
    assert.equal(secondsFor(good, ['Nowhere']), Infinity);
    assert.equal(secondsFor(good, ['Back > Delete']), Infinity);
    for (const b of [null, NaN, 0]) assert.throws(() => secondsFor(good, ['Back'], { step: b }));
  },

  'accessibility-switches/voice-control-names-and-timeouts': ({ nameFits, speechProblems, stayFor, sessionClock }) => {
    assert.equal(nameFits('Send', 'Send message'), 'ok');
    assert.equal(nameFits('Send', 'Message: send'), 'late');
    assert.equal(nameFits('Send', 'Submit'), 'missing');
    assert.equal(nameFits('Send', 'Sender'), 'missing');
    assert.equal(nameFits('', 'Search'), 'ok');
    for (const b of [undefined, null, '', '!']) assert.equal(nameFits('Send', b), 'no name');
    assert.equal(nameFits('Größe ändern', 'größe ändern'), 'ok');
    assert.equal(nameFits('Save as', 'Save'), 'missing');
    assert.equal(speechProblems([{ visible: 'Go' }])[0].control, 'Go');
    assert.equal(stayFor({ asked: -1 }), 4000);
    const edit = { visible: 'Edit', name: 'Edit' };
    const p = speechProblems([edit, edit, { visible: 'Go' }]);
    assert.deepEqual(
      p.map((x) => x.problem),
      ['no name', '2 controls have this name'],
    );
    assert.equal(stayFor({ hasAction: true }), null);
    assert.equal(stayFor({ hasAction: true, otherWay: true, asked: 30_000 }), 30_000);
    assert.equal(stayFor({ asked: 100 }), 4000);
    for (const b of bad) assert.equal(stayFor({ asked: b }), 4000);
    let t = 0;
    const s = sessionClock({ length: 600_000, now: () => t });
    assert.equal(s.state(), 'running');
    t = 480_000;
    assert.equal(s.state(), 'warn');
    assert.equal(s.extend(), true);
    assert.equal(s.state(), 'running');
    t = 1_080_000;
    assert.equal(s.state(), 'ended');
    assert.equal(s.extend(), false);
    for (const b of bad) assert.throws(() => sessionClock({ length: b, now: () => 0 }));
    assert.throws(() => sessionClock({ length: 60_000, warnBefore: 5000, now: () => 0 }));
  },

  'text-scaling/nonlinear-sizes-and-reflow': ({ curve, rowPlan, cutTexts }) => {
    const c = curve([
      [8, 16],
      [14, 26],
      [30, 40],
      [100, 100],
    ]);
    assert.equal(c.toDp(14), 26);
    assert.equal(c.toDp(22), 33);
    for (const v of [8, 11, 20, 64, 100, 130]) assert.ok(Math.abs(c.toSp(c.toDp(v)) - v) < 1e-9);
    assert.ok(c.toDp(30) / 30 < c.toDp(14) / 14); // large text grows less
    for (const b of bad) {
      assert.throws(() => c.toDp(b));
      assert.throws(() =>
        curve([
          [b, 1],
          [2, 2],
        ]),
      );
      assert.throws(() => rowPlan([b], 100));
      assert.throws(() => rowPlan([10], b));
    }
    assert.throws(() => curve([[1, 1]]));
    assert.deepEqual(rowPlan([100, 84], 200), { set: 'row', lines: [1, 1] });
    assert.deepEqual(rowPlan([100, 85], 200), { set: 'stack', lines: [1, 1] });
    assert.deepEqual(rowPlan([450, 85], 200, { longest: 150 }), { set: 'stack', lines: [3, 1] });
    assert.equal(rowPlan([450], 200, { longest: 210 }).set, 'scroll');
    const t = { name: 'a', needHeight: 40, height: 20, needWidth: 10, width: 10 };
    const wide = { ...t, name: 'c', height: 40, singleLine: true, needWidth: 12 };
    assert.deepEqual(cutTexts([t, { ...t, name: 'b', canExpand: true }, wide]), ['a', 'c']);
  },

  'right-to-left/mirror-and-mixed-text': (m) => {
    const { isolate, fill, plain, machineDigits, mirrorX, swipeMeans, flipIcon } = m;
    assert.equal(isolate('abc'), '\u2068abc\u2069');
    assert.equal(isolate('photo\u202Egnp.exe'), '\u2068photognp.exe\u2069'); // the trick name shows its true ending
    assert.equal(isolate(undefined), '');
    assert.equal(plain(fill('{who} sent {what}', { who: 'Dana', what: 0 })), 'Dana sent 0');
    for (const b of [undefined, null]) assert.throws(() => fill('{who}', { who: b }));
    assert.throws(() => fill('{toString}', {}));
    assert.equal(machineDigits('\u0661\u0662\u06F3 4'), '123 4');
    assert.equal(mirrorX(10, 30, 100, true), 60);
    assert.equal(mirrorX(mirrorX(10, 30, 100, true), 30, 100, true), 10);
    assert.equal(mirrorX(10, 30, 100, false), 10);
    assert.equal(swipeMeans(60, true), 'next');
    assert.equal(swipeMeans(60, false), 'previous');
    assert.equal(swipeMeans(-60, false), 'next');
    assert.equal(swipeMeans(10, true), null);
    assert.deepEqual([flipIcon('back'), flipIcon('clock')], [true, false]);
    assert.throws(() => flipIcon('new-one'));
    for (const b of bad) {
      assert.throws(() => mirrorX(b, 1, 1, true));
      assert.equal(swipeMeans(b, true), null);
    }
  },

  'keyboard-insets/field-stays-visible': ({ bottomSpace, scrollForCaret, showHeader }) => {
    assert.equal(bottomSpace({ keyboard: 300, bars: 24 }), 300); // the larger one, not the sum
    assert.equal(bottomSpace({ keyboard: 300, bars: 24, floating: true }), 24);
    const base = { scroll: 0, viewHeight: 800, contentHeight: 2000, space: 300, caret: { top: 700, bottom: 720 } };
    assert.equal(scrollForCaret(base), 232);
    assert.equal(scrollForCaret({ ...base, scroll: 232 }), 232); // it stays where it is
    assert.equal(scrollForCaret({ ...base, field: { top: 680, bottom: 760 } }), 272);
    assert.equal(scrollForCaret({ ...base, field: { top: 100, bottom: 760 } }), 232); // too tall: only the line
    assert.equal(scrollForCaret({ ...base, scroll: 900 }), 688);
    assert.equal(scrollForCaret({ ...base, space: 900, scroll: 50 }), 50);
    assert.equal(scrollForCaret({ ...base, space: 770 }), 690); // no room for air around the line
    const c = chance(7);
    for (const _ of range(2000)) {
      const top = c(1900);
      const room = 60 + c(700);
      const caret = { top, bottom: top + 24 };
      const to = scrollForCaret({ ...base, scroll: c(1500), space: 800 - room, caret });
      assert.ok(to >= 0 && top >= to && top + 24 <= to + room, 'the line can be seen');
    }
    assert.equal(showHeader({ viewHeight: 400, space: 250, header: 56 }), true);
    assert.equal(showHeader({ viewHeight: 340, space: 250, header: 56 }), false);
    for (const b of [null, NaN]) {
      assert.throws(() => bottomSpace({ keyboard: b }));
      assert.throws(() => scrollForCaret({ ...base, space: b }));
    }
  },

  'keyboard-insets/right-keyboard-autofill-and-codes': ({ cleanField, codeMessage, codeFor, formProblems }) => {
    assert.deepEqual(cleanField('code', ' 012-345 '), { value: '012345' });
    assert.deepEqual(cleanField('code', '\u0661\u0662\u0663456'), { value: '123456' });
    assert.deepEqual(cleanField('card', '4111 1111 1111 1111'), { value: '4111111111111111' });
    assert.ok(cleanField('card', '4111 1111 1111 1112').problem);
    assert.ok(cleanField('card', '5555 5555 5555 4444').value); // digits that go past nine when doubled
    assert.deepEqual(cleanField('code', '\u06F1\u06F2\u06F3456'), { value: '123456' });
    const mail = ['dana', 'example.com'].join('@');
    assert.deepEqual(cleanField('email', ` ${mail} `), { value: mail });
    assert.deepEqual(cleanField('password', ' a b '), { value: ' a b ' });
    for (const kind of ['code', 'card', 'email', 'password'])
      for (const b of [undefined, null, '']) assert.ok(cleanField(kind, b).problem);
    assert.throws(() => cleanField('other', 'x'));
    const m = codeMessage('123456', 'example.com', 'Demo');
    assert.equal(codeFor(m, 'example.com'), '123456');
    assert.equal(codeFor(m, 'example.com.evil.test'), null);
    assert.throws(() => codeMessage(123, 'example.com', 'Demo'));
    assert.throws(() => codeMessage('123456', 'https://example.com', 'Demo'));
    assert.deepEqual(formProblems([{ name: 'Mail', holds: 'email', hint: 'email' }]), []);
    const poor = {
      name: 'Code',
      holds: 'code',
      boxes: 6,
      corrects: true,
      pasteBlocked: true,
      keyboard: 'signed-number',
    };
    assert.equal(formProblems([poor]).length, 5);
  },
};
