const seeded = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const texts = (page, what) => page.locator(what).allTextContents();
const said = (page) => page.locator('[role=status]').textContent();
const words = (page, id) => page.locator(id).textContent();

export const large = {
  'web/internationalization/numbers-and-dates-people-type': {
    code({ signs, readNumber, dayOrder, readDate }, assert) {
      assert.deepEqual(signs('de-DE'), { decimal: ',', group: '.', groups: [3, 3] });
      assert.deepEqual(signs('en-IN').groups, [2, 3]);
      const read = (t, l) => readNumber(t, l);
      assert.deepEqual(read('1.234', 'de-DE'), { choose: [1234, 1.234] });
      assert.deepEqual(read('1.234', 'en-GB'), { choose: [1.234, 1234] });
      assert.deepEqual(read('-1,234', 'en-US'), { choose: [-1234, -1.234] });
      assert.deepEqual(read('1.234,56', 'de-DE'), { value: 1234.56 });
      assert.deepEqual(read('0,125', 'de-DE'), { value: 0.125 });
      assert.deepEqual(read('12,34,567.5', 'en-IN'), { value: 1234567.5 });
      assert.deepEqual(read('1 234 567,5', 'fr-FR'), { value: 1234567.5 });
      assert.deepEqual(read("1'234.5", 'de-CH'), { value: 1234.5 });
      assert.deepEqual(read('\u0661\u0662\u066b\u0665', 'ar-EG'), { value: 12.5 });
      assert.deepEqual(read('\u2212 7', 'en-GB'), { value: -7 });
      assert.deepEqual(read('  ', 'en-GB'), { value: null });
      assert.ok(Object.is(read('-0', 'en-GB').value, 0));
      for (const [t, l] of [
        ['1.234,56', 'en-GB'],
        ['1,23,456', 'en-GB'],
        ['0,125', 'en-GB'],
        ['12,5', 'en-GB'],
        ['1.2.3', 'en-GB'],
        ['1e5', 'en-GB'],
        ['12a', 'de-DE'],
        ['.', 'en-GB'],
        ['9'.repeat(20), 'en-GB'],
      ])
        assert.ok(read(t, l).error, `${t} in ${l}: ${JSON.stringify(read(t, l))}`);
      const random = seeded(77);
      const locales = 'en-GB en-US de-DE de-AT de-CH fr-FR es-ES pt-PT pl-PL sv-SE en-IN ar-EG'.split(' ');
      for (const locale of locales) {
        const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
        for (let i = 0; i < 1000; i++) {
          const n = Math.round((random() - 0.5) * 10 ** (1 + Math.floor(random() * 9)) * 1000) / 1000;
          const got = readNumber(format.format(n), locale);
          const all = got.choose ?? [got.value];
          assert.ok(all.includes(n + 0), `${locale} ${format.format(n)}: ${JSON.stringify(got)}`);
        }
      }
      assert.deepEqual([dayOrder('en-GB'), dayOrder('en-US'), dayOrder('ja-JP')], ['dmy', 'mdy', 'ymd']);
      assert.deepEqual(readDate('03/04/2027', 'en-GB'), { value: '2027-04-03', sure: false });
      assert.deepEqual(readDate('03/04/2027', 'en-US'), { value: '2027-03-04', sure: false });
      assert.deepEqual(readDate('31.12.2027', 'de-DE'), { value: '2027-12-31', sure: true });
      assert.deepEqual(readDate('2028-02-29', 'en-US'), { value: '2028-02-29', sure: true });
      assert.match(readDate('12/31/2027', 'en-GB').error, /no month 31. Did you mean 2027-12-31/);
      for (const bad of ['29/02/2027', '3/4/27', 'tomorrow', '3/4', '0/1/2027', '2027-13-01'])
        assert.ok(readDate(bad, 'en-GB').error, bad);
      assert.match(readDate('3/4/2027', 'ja-JP').error, /before month/);
    },
    async page(page, check) {
      check((await texts(page, '#amount-says button')).join(' ') === '1.234 1,234.00', 'both readings are offered');
      check(/3 April 2027/.test(await words(page, '#due-says')), 'the date in words');
      await page.locator('#locale').selectOption('de-DE');
      check((await texts(page, '#amount-says button')).join(' ') === '1.234,00 1,234', 'the German order of the two');
      await page.locator('#amount-says button').first().click();
      check((await words(page, '#amount-says')) === 'Understood: 1.234,00', await words(page, '#amount-says'));
      check(await page.evaluate(() => document.activeElement.id === 'amount'), 'and the focus is on the field');
      await page.locator('#locale').selectOption('en-US');
      check(/4 March 2027/.test(await words(page, '#due-says')), 'the American order');
      await page.locator('#due').fill('31/12/2027');
      check(/no month 31/.test(await words(page, '#due-says')), await words(page, '#due-says'));
    },
  },

  'data/live-charts/batch-pause-and-gaps': {
    code({ ring, liveSeries, pieces }, assert) {
      const r = ring(3);
      for (let i = 0; i < 1_000_000; i++) r.push(i);
      assert.deepEqual([r.list(), r.count], [[999_997, 999_998, 999_999], 3]);
      assert.deepEqual(ring(3).list(), []);
      assert.throws(() => ring(0));
      let time = 0;
      let frame = null;
      const drawn = [];
      const s = liveSeries({
        size: 5000,
        every: 500,
        stale: 1000,
        draw: (v) => drawn.push(v),
        plan: (f) => (frame = f),
        now: () => time,
      });
      const run = (ms) => {
        for (let t = 0; t < ms; t += 16) {
          time += 16;
          const f = frame;
          frame = null;
          f?.();
        }
      };
      s.connection(true);
      for (let i = 1; i <= 1000; i++) {
        assert.equal(s.message({ seq: i, at: i, value: i }), true);
        time++;
        if (i % 16 === 0) {
          const f = frame;
          frame = null;
          f?.();
        }
      }
      assert.ok(drawn.length <= 3, `${drawn.length} drawings`);
      run(600);
      assert.equal(drawn.at(-1).points.at(-1).value, 1000);
      assert.equal(s.message({ seq: 1000, at: 1, value: 1 }), false);
      for (const bad of [
        { seq: 1.5, at: 1, value: 1 },
        { seq: 1001, at: 1, value: null },
        { seq: 1001, at: Number.NaN, value: 1 },
      ])
        assert.equal(s.message(bad), false);
      assert.equal(s.resumeFrom(), 1001);
      s.message({ seq: 1006, at: time, value: 7 });
      assert.equal(s.view().missed, 5);
      assert.deepEqual(
        pieces(s.view().points).map((p) => p.length),
        [1000, 1],
      );
      s.pause();
      const still = s.view().points.length;
      s.message({ seq: 1007, at: time, value: 8 });
      s.message({ seq: 1008, at: time, value: 9 });
      assert.deepEqual([s.view().points.length, s.view().waiting, s.view().state], [still, 2, 'paused']);
      s.resume();
      s.resume();
      assert.deepEqual([s.view().points.length, s.view().waiting, s.view().state], [still + 2, 0, 'live']);
      time += 2000;
      assert.equal(s.view().state, 'stale');
      s.connection(false);
      assert.equal(s.view().state, 'offline');
      assert.equal(s.view().points.at(-1).value, null);
      s.tick();
      run(600);
      assert.equal(drawn.at(-1).state, 'offline');
      assert.deepEqual(pieces([{ value: null }, { value: 1 }, { value: null }, { value: null }]), [[{ value: 1 }]]);
    },
    async page(page, check) {
      const lines = () => page.locator('svg path').count();
      const state = (text) => page.locator('#state').filter({ hasText: text }).waitFor({ timeout: 4000 });
      await state('Live.');
      await page.locator('#pause').click();
      await state('Paused.');
      await page.waitForTimeout(500);
      const before = await page.locator('svg').innerHTML();
      await page.waitForTimeout(700);
      check((await page.locator('svg').innerHTML()) === before, 'the picture holds still');
      const waiting = Number((await words(page, '#more')).match(/^\d+/)[0]);
      check(waiting > 5, `${waiting} points wait`);
      await page.locator('#pause').click();
      await state('Live.');
      check(/^0 points waiting, 0 missed/.test(await words(page, '#more')), 'they are all there afterwards');
      await page.locator('#cut').click();
      await state('No connection');
      await page.waitForTimeout(600);
      await page.locator('#cut').click();
      await state('Live.');
      await page.waitForTimeout(900);
      check((await lines()) >= 2, 'the line has a gap');
      check(!/, 0 missed/.test(await words(page, '#more')), await words(page, '#more'));
    },
  },

  'data/charts/fewer-points-same-picture': {
    code({ m4, lttb, everyNth }, assert) {
      const random = seeded(13);
      for (let n = 0; n < 100; n++) {
        let y = 0;
        const points = Array.from({ length: 3000 }, (_, x) => ({
          x,
          y: (y += random() - 0.5) + (random() < 0.002 ? 40 : 0),
        }));
        const few = m4(points, { from: 0, to: 2999, columns: 100 });
        const ends = (list) => [Math.max(...list.map((p) => p.y)), Math.min(...list.map((p) => p.y))];
        assert.deepEqual(ends(few), ends(points));
        assert.ok(few.length <= 400 && few.every((p, i) => !i || p.x > few[i - 1].x));
        assert.deepEqual([few[0], few.at(-1)], [points[0], points[2999]]);
        const t = lttb(points, 200);
        assert.equal(t.length, 200);
        assert.ok(t.every((p, i) => !i || p.x > t[i - 1].x));
        assert.deepEqual([t[0], t.at(-1)], [points[0], points[2999]]);
      }
      const big = Array.from({ length: 1_000_000 }, (_, x) => ({ x, y: (x * 7919) % 1009 }));
      const range = { from: 0, to: 999_999, columns: 800 };
      assert.ok(m4(big, range).length <= 3200);
      const part = m4(big, { from: 500_000.5, to: 500_100.5, columns: 800 });
      assert.deepEqual(
        [part[0].x, part.at(-1).x, part.length],
        [500_000, 500_101, 102],
        'close up all points are there',
      );
      const gap = [0, 1, 2, null, null, 5, 6].map((y, x) => ({ x, y }));
      assert.deepEqual(
        m4(gap, { from: 0, to: 6, columns: 1 }).map((p) => p.y),
        [0, 2, null, 5, 6],
      );
      assert.deepEqual(m4([], range), []);
      assert.throws(() =>
        m4(
          [
            { x: 2, y: 1 },
            { x: 1, y: 1 },
          ],
          range,
        ),
      );
      assert.throws(() => m4([{ x: 1, y: Number.NaN }], range));
      assert.throws(() => m4(gap, { from: 5, to: 5, columns: 1 }));
      assert.throws(() => lttb(gap, 3));
      assert.throws(() => lttb(gap, 2));
      assert.equal(lttb(gap.slice(0, 3), 9).length, 3);
      assert.ok(everyNth(big, 3200).length <= 3200);
    },
    async page(page, check) {
      const text = await texts(page, 'figcaption');
      const high = text.map((t) => Number(t.match(/highest ([\d.]+)/)[1]));
      check(high[0] === high[1] && high[2] < high[0] - 5, `the highest: ${high}`);
      const off = await page.evaluate(() => {
        const read = (id) => {
          const c = document.getElementById(id);
          return c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        };
        const [a, b, c] = ['all', 'm4', 'nth'].map(read);
        const share = (x, y) => {
          let n = 0;
          for (let i = 3; i < x.length; i += 4) if (Math.abs(x[i] - y[i]) > 64) n++;
          return (n / (x.length / 4)) * 100;
        };
        return [share(a, b), share(a, c)];
      });
      console.log(
        `       ${off[0].toFixed(3)}% of the pixels differ with four per column, ${off[1].toFixed(2)}% with every so many`,
      );
      check(off[0] < 1, `${off[0].toFixed(3)}% of the pixels differ`);
    },
  },

  'data/charts/select-a-span-on-the-chart': {
    code({ scale, span, handleKey, zoom, inside }, assert) {
      const s = scale([10, 20], [100, 0]);
      assert.deepEqual([s.to(15), s.from(100), s.from(s.to(12))], [50, 10, 12]);
      assert.throws(() => scale([5, 5], [0, 1]));
      assert.throws(() => scale([0, Number.NaN], [0, 1]));
      const limits = { least: 1, most: 32, step: 1 };
      assert.deepEqual(span(9.6, 3.2, limits), { from: 3, to: 10 });
      assert.deepEqual(span(-5, 99, limits), { from: 1, to: 32 });
      assert.deepEqual([span(4.1, 4.3, limits), span(Number.NaN, 3, limits)], [null, null]);
      const now = { from: 5, to: 6 };
      assert.deepEqual(handleKey(now, 'from', 'ArrowRight', limits), now, 'the handles never cross');
      assert.deepEqual(handleKey(now, 'to', 'ArrowLeft', limits), now);
      assert.deepEqual(handleKey(now, 'to', 'PageUp', limits), { from: 5, to: 16 });
      assert.deepEqual(handleKey(now, 'to', 'End', limits), { from: 5, to: 32 });
      assert.deepEqual(handleKey(now, 'from', 'Home', limits), { from: 1, to: 6 });
      assert.equal(handleKey(now, 'from', 'Tab', limits), null);
      const z = { least: 0, most: 100, closest: 5 };
      const near = zoom([0, 100], 30, 0.5, z);
      assert.deepEqual(near, [15, 65]);
      assert.equal((30 - near[0]) / 50, 0.3, 'the value under the pointer stays there');
      assert.deepEqual(zoom([10, 15], 12, 0.1, z), [10, 15]);
      assert.deepEqual(zoom([80, 100], 99, 9, z), [0, 100]);
      assert.deepEqual(zoom([0, 100], 200, 0.5, z), [0, 100]);
      const random = seeded(3);
      const rows = Array.from({ length: 500 }, () => Math.floor(random() * 31) + 1);
      for (let i = 0; i < 100; i++) {
        const [a, b, c] = [random(), random(), random()].map((v) => 1 + Math.floor(v * 31)).sort((x, y) => x - y);
        const count = (from, to) => inside(rows, { from, to }, (r) => r).length;
        assert.equal(count(a, b) + count(b, c), count(a, c));
      }
      assert.equal(inside(rows, null, (r) => r).length, 500);
    },
    async page(page, check) {
      const all = await said(page);
      const box = await page.locator('#plot').boundingBox();
      const at = (day) => box.x + ((day - 1) / 31) * box.width;
      const drag = async (a, b) => {
        await page.mouse.move(at(a) + 3, box.y + 40);
        await page.mouse.down();
        await page.mouse.move(at((a + b) / 2), box.y + 40);
        await page.mouse.move(at(b), box.y + 200); // outside of the plot
        await page.mouse.up();
      };
      await drag(16, 21);
      const dragged = await said(page);
      check(/, 16 to 20 May$/.test(dragged), dragged);
      await page.mouse.click(at(5), box.y + 40);
      check((await said(page)) === all, 'one press clears it');
      await page.locator('#from').fill('16');
      await page.locator('#to').fill('20');
      await page.locator('#to').press('Tab');
      check((await said(page)) === dragged, 'the fields choose the same');
      await page.locator('#clear').click();
      await page.getByRole('slider', { name: 'First day' }).focus();
      for (const k of ['PageUp', 'PageUp', 'ArrowRight']) await page.keyboard.press(k);
      await page.keyboard.press('Tab');
      for (const k of ['PageDown', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft']) await page.keyboard.press(k);
      check((await said(page)) === dragged, `and so do the keys: ${await said(page)}`);
      await page.setViewportSize({ width: 640, height: 800 });
      await page.waitForTimeout(100);
      check((await said(page)) === dragged, 'a narrow window changes nothing');
    },
  },

  'data/charts/many-marks-on-canvas': {
    code({ sharp, index, towards }, assert) {
      assert.deepEqual(
        [1, 1.5, 2].map((r) => sharp(301, 200, r).width),
        [301, 452, 602],
      );
      assert.throws(() => sharp(0, 10, 1));
      const random = seeded(19);
      const marks = Array.from({ length: 5000 }, () => ({ x: random() * 600 - 50, y: random() * 400 }));
      marks[7] = { x: Number.NaN, y: 1 };
      const grid = index(marks, 24);
      for (let i = 0; i < 1000; i++) {
        const [x, y, reach] = [random() * 600 - 50, random() * 400, [5, 24, 60][i % 3]];
        let best = null;
        let least = reach;
        marks.forEach((m, n) => {
          const d = Math.hypot(m.x - x, m.y - y);
          if (d <= least) [best, least] = [n, d];
        });
        assert.equal(grid.nearest(x, y, reach), best);
      }
      assert.equal(
        grid.density().reduce((s, c) => s + c.count, 0),
        4999,
      );
      assert.equal(
        index([
          { x: 5, y: 5 },
          { x: 5, y: 5 },
        ]).nearest(5, 5),
        1,
        'the last drawn is on top',
      );
      assert.equal(index([]).nearest(5, 5), null);
      const five = [
        [0, 0],
        [10, 1],
        [30, 0],
        [0, -10],
        [0, 500],
      ].map(([x, y]) => ({ x, y }));
      assert.deepEqual(
        ['ArrowRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft'].map((k) => towards(five, 0, k)),
        [1, 3, 4, 0],
      );
      assert.equal(towards(five, 0, 'a'), null);
    },
    async page(page, check) {
      const tip = () => words(page, '#tip');
      const size = await page.evaluate(() => {
        const c = document.querySelector('canvas');
        return [c.width / devicePixelRatio, c.clientWidth];
      });
      check(Math.abs(size[0] - size[1]) < 1, `bitmap and box ${size}`);
      await page.keyboard.press('Tab');
      const seen = [await tip()];
      check(/kg/.test(seen[0]), 'focus shows a first parcel');
      let moved = 0;
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press(['ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowUp'][i % 4]);
        const now = await tip();
        if (now !== seen.at(-1)) moved++;
        seen.push(now);
      }
      check(moved >= 36, `${moved} of 40 arrows led to another dot`);
      const box = await page.locator('#plot').boundingBox();
      await page.mouse.move(box.x + 120, box.y + box.height - 60);
      const ring = await page.locator('#ring').boundingBox();
      const off = Math.hypot(ring.x + ring.width / 2 - box.x - 120, ring.y + ring.height / 2 - box.y - box.height + 60);
      check(off < 13, `the ring is ${off.toFixed(1)} px from the pointer`);
      const cost = await page.evaluate(async () => {
        const { index } = await import('./guide.js');
        const marks = Array.from({ length: 50_000 }, (_, i) => ({ x: (i * 7919) % 700, y: (i * 104_729) % 320 }));
        const grid = index(marks);
        const start = performance.now();
        for (let i = 0; i < 1000; i++) grid.nearest((i * 31) % 700, (i * 17) % 320, 12);
        return (performance.now() - start) / 1000;
      });
      console.log(`       finding one of 50,000 marks takes ${cost.toFixed(4)} ms`);
      check(cost < 1, `${cost} ms`);
    },
  },

  'desktop/large-trees/open-load-and-find': {
    async code({ rows, treeKey, typeahead, find, branches }, assert) {
      const nodes = new Map([
        ['a', { name: 'Apples', kids: ['b', 'c'] }],
        ['b', { name: 'Bramley', kids: [] }],
        ['c', { name: 'Cox', kids: ['d'] }],
        ['d', { name: '\u00c9clair', kids: [] }],
        ['e', { name: 'Eggs', kids: null }],
      ]);
      const roots = ['a', 'e'];
      const open = new Set(['a']);
      const list = rows(nodes, roots, open);
      assert.deepEqual(
        list.map((r) => [r.id, r.level, r.pos, r.size, r.state]),
        [
          ['a', 1, 1, 2, 'open'],
          ['b', 2, 1, 2, 'leaf'],
          ['c', 2, 2, 2, 'closed'],
          ['e', 1, 2, 2, 'closed'],
        ],
      );
      const keys = { ArrowRight: ['a', 'c', 'b', 'e'], ArrowLeft: ['a', 'c', 'b', 'e'] };
      assert.deepEqual(
        keys.ArrowRight.map((id) => treeKey(list, id, 'ArrowRight')),
        [{ go: 'b' }, { open: ['c'] }, null, { open: ['e'] }],
      );
      assert.deepEqual(
        keys.ArrowLeft.map((id) => treeKey(list, id, 'ArrowLeft')),
        [{ close: 'a' }, { go: 'a' }, { go: 'a' }, null],
      );
      assert.deepEqual(
        [
          treeKey(list, 'a', 'End'),
          treeKey(list, 'a', 'Home'),
          treeKey(list, 'e', 'ArrowDown'),
          treeKey(list, 'e', 'ArrowUp'),
        ],
        [{ go: 'e' }, null, null, { go: 'c' }],
      );
      assert.deepEqual(
        [treeKey(list, 'b', '*'), treeKey(list, 'gone', 'ArrowDown'), treeKey([], 'x', 'End')],
        [{ open: ['c'] }, { go: 'a' }, null],
      );
      assert.throws(() => rows(new Map([['x', { name: 'X', kids: ['x'] }]]), ['x'], new Set(['x'])), /twice/);
      assert.throws(() => rows(new Map(), ['x'], open), /no node/);
      let time = 0;
      const type = typeahead({ now: () => time });
      open.add('c');
      const wide = rows(nodes, roots, open);
      assert.equal(type(wide, 'a', 'e'), 'd', 'accents do not matter');
      time = 100;
      assert.equal(type(wide, 'd', 'e'), 'e', 'the same letter goes on');
      time = 2000;
      assert.equal(type(wide, 'a', 'e'), 'd');
      time = 2100;
      assert.equal(type(wide, 'd', 'g'), 'e', 'two letters are one word');
      assert.equal(type(wide, 'a', 'Enter'), null);
      const found = find(nodes, roots, ' cl');
      assert.deepEqual([found.ids, [...found.open], found.more], [['d'], ['a', 'c'], false]);
      assert.deepEqual([find(nodes, roots, '').ids, find(nodes, roots, 'e', 1).more], [[], true]);
      let tries = 0;
      let draws = 0;
      const tools = branches(
        nodes,
        open,
        async () => (tries++ ? [{ id: 'f', name: 'Free range', leaf: true }] : Promise.reject(new Error('no'))),
        () => draws++,
      );
      const state = () => rows(nodes, roots, open, tools.busy).find((r) => r.id === 'e').state;
      const first = tools.open('e');
      assert.equal(state(), 'loading');
      await tools.open('e');
      assert.equal(tries, 1, 'a branch that loads is not asked for again');
      await first;
      assert.equal(state(), 'failed');
      assert.deepEqual(treeKey(rows(nodes, roots, open, tools.busy), 'e', 'ArrowRight'), { open: ['e'] });
      await tools.open('e');
      assert.equal(state(), 'open');
      tools.close('e');
      await tools.open('e');
      assert.deepEqual([tries, state(), draws > 4], [2, 'open', true]);
      const many = new Map([['r', { name: 'R', kids: Array.from({ length: 100_000 }, (_, i) => `k${i}`) }]]);
      for (let i = 0; i < 100_000; i++) many.set(`k${i}`, { name: `K${i}`, kids: [] });
      assert.equal(rows(many, ['r'], new Set(['r'])).length, 100_001);
    },
    async page(page, check) {
      const tree = page.locator('#tree');
      const active = () =>
        page.evaluate(
          () =>
            document.getElementById(document.querySelector('#tree').getAttribute('aria-activedescendant')).textContent,
        );
      const wait = () => page.waitForTimeout(150);
      await tree.focus();
      await page.keyboard.press('ArrowRight');
      await wait();
      await page.keyboard.press('ArrowRight');
      check(/Bolt 1\/1$/.test(await active()), `the first child is active: ${await active()}`);
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowLeft');
      check(/Shelf 1$/.test(await active()), 'left goes to the parent and closes it');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowRight');
      await wait();
      check(/Shelf 3, not loaded/.test(await active()), 'a failed branch says so');
      await page.keyboard.press('ArrowRight');
      await wait();
      check((await page.locator('#s3').getAttribute('aria-expanded')) === 'true', 'the second try works');
      const set = await page.locator('[id="s3-0"]').getAttribute('aria-setsize');
      check(set === '1000', `aria-setsize ${set}`);
      await page.keyboard.press('Home');
      await page.keyboard.press('*');
      await page.waitForTimeout(1500);
      const all = await page.evaluate(() => document.getElementById('space').clientHeight / 28);
      check(all === 100_100, `${all} rows are open`);
      const took = await page.evaluate(() => {
        const start = performance.now();
        document.getElementById('tree').dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
        return performance.now() - start;
      });
      check(/Washer 100\/1000/.test(await active()) && took < 50, `End takes ${took.toFixed(1)} ms`);
      check((await page.locator('.row').count()) <= 60, 'few rows are in the page');
      await page.locator('#find').fill('hinge 77/3');
      check(
        /100 or more|\d+ found/.test(await said(page)) && /Hinge 77\/3/.test(await active()),
        `found ${await active()}`,
      );
    },
  },

  'desktop/large-graphs/start-from-one-node': {
    code({ graph, around, rings, path }, assert) {
      const random = seeded(23);
      const ids = Array.from({ length: 5000 }, (_, i) => `n${i}`);
      const links = ids.slice(1).map((id, i) => [id, ids[Math.floor(random() ** 2 * (i + 1))]]);
      const near = graph(ids, links);
      let slowest = 0;
      for (let i = 0; i < 100; i++) {
        const focus = ids[Math.floor(random() * 5000)];
        const start = performance.now();
        const list = around(near, focus);
        slowest = Math.max(slowest, performance.now() - start);
        const shown = new Set(list.map((n) => n.id));
        assert.ok(list.length <= 24 && list[0].id === focus);
        for (const n of list.slice(1)) assert.ok(shown.has(n.from) && near.get(n.id).has(n.from), 'connected');
        for (const n of list) {
          const drawn = [...near.get(n.id)].filter((x) => shown.has(x)).length;
          assert.equal(n.hidden + drawn, near.get(n.id).size);
        }
        const placed = rings(list, 90);
        assert.equal(placed.length, list.length);
        assert.ok(placed.every((p) => Number.isFinite(p.x) && Math.abs(Math.hypot(p.x, p.y) - p.far * 90) < 1e-6));
      }
      assert.ok(slowest < 500, `${slowest} ms`);
      // Against trying all ways in small graphs.
      for (let i = 0; i < 200; i++) {
        const few = ids.slice(0, 7);
        const some = Array.from({ length: 8 }, () => [few[Math.floor(random() * 7)], few[Math.floor(random() * 7)]]);
        const g = graph(few, some);
        const walk = (at, end, seen) =>
          at === end
            ? 0
            : Math.min(
                Infinity,
                ...[...g.get(at)].filter((n) => !seen.has(n)).map((n) => 1 + walk(n, end, new Set([...seen, n]))),
              );
        const way = path(g, 'n0', 'n6');
        assert.equal(way ? way.length - 1 : Infinity, walk('n0', 'n6', new Set(['n0'])));
        if (way) for (let k = 1; k < way.length; k++) assert.ok(g.get(way[k - 1]).has(way[k]));
      }
      const star = graph(
        ['hub', 'a', 'b', 'c', 'far', 'big', 'x', 'y', 'z'],
        [
          ['hub', 'a'],
          ['hub', 'b'],
          ['b', 'big'],
          ['big', 'x'],
          ['big', 'y'],
          ['big', 'z'],
          ['a', 'far'],
          ['a', 'a'],
          ['a', 'hub'],
        ],
      );
      assert.equal(star.get('a').size, 2);
      assert.deepEqual(
        around(star, 'hub', { most: 4 }).map((n) => n.id),
        ['hub', 'a', 'b', 'big'],
        'an important one further out comes before a small one',
      );
      assert.equal(around(star, 'c').length, 1);
      assert.deepEqual([path(star, 'a', 'c'), path(star, 'a', 'nobody'), path(star, 'a', 'a')], [null, null, ['a']]);
      assert.throws(() => around(star, 'nobody'));
      assert.throws(() => graph(['a'], [['a', 'b']]));
    },
    async page(page, check) {
      const says = () => words(page, '#says');
      check(/^Pump 38 with 15 of 2999/.test(await says()), await says());
      check((await page.locator('svg circle').count()) === 16, '16 parts are drawn');
      const overlap = await page.evaluate(() => {
        const c = [...document.querySelectorAll('circle')].map((e) => [
          Number(e.getAttribute('cx')),
          Number(e.getAttribute('cy')),
        ]);
        return Math.min(...c.flatMap((a, i) => c.slice(i + 1).map((b) => Math.hypot(a[0] - b[0], a[1] - b[1]))));
      });
      check(overlap > 14, `the nearest two circles are ${overlap.toFixed(0)} apart`);
      const third = (await texts(page, 'li button span:first-child'))[2];
      await page.locator('li button').nth(2).focus();
      await page.keyboard.press('Enter');
      check((await says()).startsWith(`${third} with`), 'Enter goes to the neighbour');
      check(await page.evaluate(() => document.activeElement.matches('li button')), 'the keyboard stays in the list');
      await page.locator('#part').fill('seal 2997');
      await page.keyboard.press('Enter');
      const way = await words(page, '#way');
      check(way.startsWith(`Way from ${third}: ${third}, `) && way.endsWith('Seal 2997'), way);
      await page.locator('#part').fill('nothing');
      await page.keyboard.press('Enter');
      check(/There is no part/.test(await says()), 'an unknown name is said');
    },
  },

  'web/accessibility/a-chart-in-words': {
    code({ facts, course, describe, strangeNumbers }, assert) {
      const points = (list) => list.map((y, i) => ({ x: `day ${i + 1}`, y }));
      const make = (list) =>
        describe({ kind: 'Line chart', what: 'Visits', over: 'week 9', points: points(list), format: String });
      const f = facts(points([3, null, 9, 1, 9]));
      assert.deepEqual([f.high.x, f.low.x, f.median, f.ties, f.known], ['day 3', 'day 4', 6, 2, 4]);
      assert.throws(() => facts(points([1, Number.NaN])));
      assert.throws(() => facts([{ x: 'a' }]));
      assert.equal(make([null, null]).text, 'Visits, week 9: no values yet.');
      assert.match(make([5, 5, 5]).text, /All 3 values are 5\./);
      const up = make([1, 2, 3, 5, 8, 13, 21]);
      assert.equal(up.name, 'Line chart: Visits, week 9');
      assert.match(
        up.text,
        /Highest: 21 \(day 7\). Lowest: 1 \(day 1\). Half of the values are 5 or less. .* the line rises\./,
      );
      assert.match(make([9, null, 1]).text, /1 of 3 values are missing: day 2\./);
      assert.deepEqual(
        [course([1, 2]), course([9, 8, 7, 3, 2, 1]), course([100, 101, 100, 99, 100, 100])],
        ['too short', 'falls', 'stays about level'],
      );
      assert.equal(course([5, 5, 5, 5, 5, 5]), 'the same throughout');
      const random = seeded(29);
      let claims = 0;
      for (let i = 0; i < 200; i++)
        if (/rises|falls/.test(course(Array.from({ length: 24 }, () => random() * 100)))) claims++;
      assert.ok(claims < 20, `${claims} of 200`);
      const allowed = points([1, 2, 3, 5, 8, 13, 21]).flatMap((p) => [p.x, p.y]);
      assert.deepEqual(strangeNumbers(up.text, [...allowed, 'week 9']), []);
      assert.deepEqual(strangeNumbers('Up by 40% to 21', allowed), ['40']);
    },
    async page(page, check) {
      const text = () => words(page, '#text');
      check(/Highest: 141 \(August\). Lowest: 12 \(January\)/.test(await text()), await text());
      check(/1 of 12 values are missing: October/.test(await text()), 'the gap is named');
      await page.locator('select').selectOption('2025');
      check(/Highest: 90 \(December\).*the line rises/.test(await text()), await text());
      const name = await page.locator('svg').getAttribute('aria-label');
      check(name === 'Line chart: Boats hired per month, January to December 2025', name);
      await page.locator('summary').click();
      const cells = await texts(page, 'td');
      check(cells.length === 12 && cells.at(-1) === '90', 'the table has the same values');
    },
  },

  'data/exports/a-file-that-matches-the-screen': {
    code({ writeCsv, readCsv, about, fileName }, assert) {
      const random = seeded(41);
      const letters = ['a', '"', ',', '\n', '\r\n', ' ', ';', '\u00fc', '7', '='];
      const cell = () =>
        Array.from({ length: Math.floor(random() * 5) }, () => letters[Math.floor(random() * letters.length)]).join('');
      const columns = ['A', 'B', 'C'].map((title, i) => ({ title, kind: 'text', read: (r) => r[i] }));
      for (let n = 0; n < 1000; n++) {
        const rows = Array.from({ length: Math.floor(random() * 4) }, () => [cell(), cell(), cell()]);
        for (const comma of [',', ';']) {
          const { text } = writeCsv(columns, rows, { reader: 'program', comma });
          assert.deepEqual(readCsv(text, comma), [['A', 'B', 'C'], ...rows], JSON.stringify(rows));
        }
      }
      const one = (value, kind = 'text', reader = 'spreadsheet', comma = ',') =>
        writeCsv([{ title: 'T', kind, read: () => value }], [{}], { reader, comma });
      const signs = [
        '=1',
        '+1',
        '-1',
        '@a',
        '\t=',
        '\r=',
        '\n=',
        '\uff1d1',
        '\uff0b1',
        '\uff0d1',
        '\uff20a',
        '=HYPERLINK("x")',
      ];
      for (const s of signs) {
        assert.equal(one(s).guarded, 1);
        assert.equal(readCsv(one(s).text)[1][0], `\t${s}`);
        assert.equal(readCsv(one(s, 'text', 'program').text)[1][0], s);
      }
      assert.deepEqual([one(-5, 'number').text, one(-5, 'number').guarded], ['T\r\n-5\r\n', 0]);
      assert.equal(one(1234.5, 'number', 'spreadsheet', ';').text, 'T\r\n1234,5\r\n');
      assert.equal(one('007').text, 'T\r\n007\r\n');
      assert.equal(one(0, 'time').text, 'T\r\n1970-01-01T00:00:00.000Z\r\n');
      assert.deepEqual([one(true, 'yesno').text, one(null, 'number').empty], ['T\r\nyes\r\n', 1]);
      for (const [v, kind] of [
        ['5', 'number'],
        [Number.NaN, 'number'],
        ['1.2.27', 'day'],
        ['x', 'time'],
        ['yes', 'yesno'],
        ['x', 'money'],
      ])
        assert.throws(() => one(v, kind));
      assert.throws(() => writeCsv(columns, [], {}), /who reads/);
      assert.throws(() => writeCsv([...columns, columns[0]], [], { reader: 'program' }), /title/);
      assert.deepEqual(readCsv('\ufeffa,b\n1,""\n'), [
        ['a', 'b'],
        ['1', ''],
      ]);
      assert.throws(() => readCsv('"open'));
      const facts = { title: 'T', filter: '', rows: 2, total: 3, at: 0, zone: 'UTC', guarded: 0, empty: 1 };
      assert.equal(
        about(facts),
        'T\nRows: 2 of 3. Filter: none.\nData as of 1970-01-01T00:00:00.000Z. Days are cut in UTC.\nEmpty cells: 1.',
      );
      assert.match(about({ ...facts, guarded: 2 }), /2 texts begin with a tab/);
      assert.throws(() => about({ ...facts, rows: 4 }));
      assert.equal(
        fileName('M\u00fcller & Co: M\u00e4rz', Date.UTC(2027, 2, 31, 9, 5)),
        'muller-co-marz-20270331-0905utc.csv',
      );
      assert.equal(fileName('\u6771\u4eac', 0), 'export-19700101-0000utc.csv');
    },
    async page(page, check) {
      const file = () => page.locator('#file').textContent();
      check(/^"M\u00fcller, J\.",007,2027-03-28,412\.5\r?$/m.test(await file()), 'accents, comma and zeros');
      check(
        (await file()).includes('"\t=HYPERLINK(""https://example.com"",""Bill"")",014,2027-04-05,'),
        'the formula is defused',
      );
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('a').click()]);
      check(/^guests-spring-\d{8}-\d{4}utc\.csv$/.test(download.suggestedFilename()), download.suggestedFilename());
      const { readFileSync } = await import('node:fs');
      const bytes = readFileSync(await download.path());
      check(bytes.subarray(0, 3).toString('hex') === 'efbbbf', 'the mark for UTF-8 is there');
      check(bytes.subarray(3).toString('utf8') === (await file()), 'the file is what the page shows');
      await page.getByLabel('Only unpaid').check();
      check((await page.locator('a').textContent()) === 'Export 2 of 3 rows', 'the button says how many');
      check(/Rows: 2 of 3. Filter: only unpaid/.test(await words(page, '#about')), 'the facts too');
      await page.getByLabel('a program').check();
      check((await file()).includes('"=HYPERLINK('), 'a program gets the bare value');
    },
  },
};
