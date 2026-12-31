const seeded = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const texts = (page, what) => page.locator(what).allTextContents();
const near = (assert, a, b, most = 1e-9) => assert.ok(Math.abs(a - b) <= most, `${a} and ${b}`);

export const numbers = {
  'data/missing-values/say-why-it-is-empty': {
    code({ REASONS, readCell, summary, whereGapsAre, sentence }, assert) {
      const why = (reason, limit) => ({ why: reason, limit });
      const cells = [{ value: 0 }, { value: 10 }, why('lost'), why('not applicable'), why('below limit', 4)];
      const s = summary(cells, { enough: 0.5, least: 0, most: 100 });
      assert.deepEqual([s.known, s.due, s.coverage, s.sum, s.mean], [2, 4, 0.5, 10, 5]);
      assert.deepEqual(s.bounds, { low: 10, high: 114 });
      assert.equal(summary(cells, { enough: 0.51 }).mean, null);
      assert.equal(summary(cells).bounds, null);
      assert.deepEqual(summary([why('below limit', 4), { value: 1 }]).bounds, { low: 1, high: 5 });
      const none = summary([why('not applicable')]);
      assert.deepEqual([none.coverage, none.sum, none.bounds], [null, null, null]);
      assert.equal(sentence(none, 'l'), 'Nothing to measure here.');
      assert.match(
        sentence(s, 'l'),
        /^Average 5.0 l. 2 of 4 values known \(50%\): 1 lost, 1 not applicable, 1 below limit.$/,
      );
      assert.match(sentence(summary(cells), 'l'), /^Too few values/);
      for (const bad of [null, {}, { value: null }, { value: Number.NaN }, { value: 1, why: 'lost' }, { why: 'NA' }])
        assert.throws(() => readCell(bad), JSON.stringify(bad));
      assert.throws(() => readCell({ why: 'below limit' }));
      const random = seeded(8);
      const kinds = Object.keys(REASONS);
      for (let n = 0; n < 200; n++) {
        const truth = Array.from({ length: 30 }, () => Math.floor(random() * 101));
        let total = 0;
        const seen = truth.map((v) => {
          const reason = random() < 0.4 ? kinds[Math.floor(random() * kinds.length)] : null;
          if (reason === 'not applicable') return why(reason);
          total += v;
          if (reason === 'below limit') return v < 5 ? why(reason, 5) : { value: v };
          return reason ? why(reason) : { value: v };
        });
        const r = summary(seen, { least: 0, most: 100 });
        assert.ok(r.bounds.low <= total && total <= r.bounds.high);
        assert.equal(r.known + Object.values(r.why).reduce((a, b) => a + b, 0), 30);
      }
      const rows = [
        ['old', why('lost')],
        ['old', { value: 1 }],
        ['new', { value: 2 }],
        ['shop', why('not applicable')],
      ];
      const where = whereGapsAre(
        rows,
        (r) => r[0],
        (r) => r[1],
      );
      assert.deepEqual(
        where.groups.map((g) => g.key),
        ['old', 'new'],
      );
      assert.equal(where.spread, 0.5);
    },
    async page(page, check) {
      const says = await texts(page, '.words');
      check(/^Average 318.8 litres. 5 of 5/.test(says[0]), says[0]);
      check(/^Average 156.0 litres. 4 of 5 values known \(80%\): 1 pending/.test(says[1]), says[1]);
      check(/^Too few values/.test(says[2]) && /3 lost/.test(says[2]), says[2]);
      check(/^Too few values.*2 of 3/.test(says[3]), says[3]);
      const marks = await texts(page, 'abbr');
      check(marks.join(' ') === 'p x x x z z <5', `marks ${marks}`);
      check((await texts(page, 'dt')).length === 5, 'the legend names each reason');
      check(/old meter 50%, new meter 90%/.test(await page.locator('#where').textContent()), 'where the gaps are');
    },
  },

  'data/uncertainty/ranges-people-can-use': {
    code({ share, tidy, difference, dots, chance }, assert) {
      const s = share(5, 30);
      assert.deepEqual([Math.round(s.low * 100), Math.round(s.high * 100)], [7, 34]);
      assert.equal(share(0, 20).low, 0);
      assert.ok(share(0, 20).high > 0.1);
      assert.equal(share(20, 20).high, 1);
      assert.equal(share(0, 0), null);
      for (const [k, n] of [
        [5, 4],
        [-1, 4],
        [1.5, 4],
        [Number.NaN, 4],
      ])
        assert.throws(() => share(k, n));
      const random = seeded(17);
      for (const p of [0.03, 0.2, 0.5]) {
        let inside = 0;
        for (let i = 0; i < 2000; i++) {
          let k = 0;
          for (let j = 0; j < 80; j++) if (random() < p) k++;
          const r = share(k, 80);
          if (r.low <= p && p <= r.high) inside++;
        }
        assert.ok(inside >= 1860 && inside <= 1950, `${p}: ${inside / 20}%`);
      }
      assert.deepEqual(tidy({ value: 16.67, low: 13.4, high: 19.9 }), { value: 17, low: 13, high: 20, digits: 0 });
      assert.deepEqual(tidy({ value: 0.16667, low: 0.13, high: 0.2 }), {
        value: 0.17,
        low: 0.13,
        high: 0.2,
        digits: 2,
      });
      assert.equal(tidy({ value: 12_345, low: 11_900, high: 12_800 }).value, 12_300);
      assert.equal(tidy({ value: 5, low: 5, high: 5 }).value, 5);
      assert.throws(() => tidy({ value: 1, low: 0, high: Number.NaN }));
      // Overlapping intervals whose difference is clear.
      const [a, b] = [share(60, 300), share(40, 300)];
      assert.ok(a.low < b.high);
      assert.equal(difference(a, b).clear, true);
      assert.equal(difference(b, a).clear, true);
      assert.equal(difference(share(5, 30), share(24, 300)).clear, false);
      const list = dots((p) => p * 100, { n: 20, width: 10 });
      assert.deepEqual([list.length, Math.max(...list.map((d) => d.row))], [20, 1]);
      assert.deepEqual(
        chance(list, (v) => v > 80),
        { hits: 4, of: 20 },
      );
      assert.throws(() => dots((p) => p, { n: 1, width: 1 }));
      assert.throws(() => dots(() => Infinity, { width: 1 }));
    },
    async page(page, check) {
      const kilns = await page.locator('#kilns').textContent();
      check(/Kiln A: 5 of 30, between 7% and 34%/.test(kilns), kilns);
      check(/B and C differ clearly, A and C cannot be told apart/.test(kilns), 'which ones differ');
      const late = () => page.locator('.dot.late').count();
      const risk = async () => Number((await page.locator('#risk').textContent()).match(/In (\d+) of 20/)[1]);
      check((await late()) === (await risk()), 'the sentence counts the open circles');
      const before = await risk();
      await page.locator('#limit').focus();
      for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
      check((await risk()) > before && (await late()) === (await risk()), 'later means more of them');
    },
  },

  'data/distributions/see-the-shape-first': {
    code({ quantile, binWidth, histogram, cumulative, box, lastPercentile }, assert) {
      assert.deepEqual(
        [0, 0.25, 0.5, 1].map((p) => quantile([1, 2, 3, 4], p)),
        [1, 1.75, 2.5, 4],
      );
      assert.deepEqual([quantile([], 0.5), quantile([1], 2), quantile([7], 0.9)], [null, null, 7]);
      const random = seeded(31);
      for (let n = 0; n < 200; n++) {
        const values = Array.from(
          { length: 1 + Math.floor(random() * 300) },
          () => -Math.log(1 - random() * 0.999) * 10 - 2,
        );
        const auto = binWidth(values);
        assert.ok(histogram(values, auto).length <= 62);
        for (const width of [auto, 0.1, 0.5, 1, 3]) {
          const bins = histogram(values, width);
          assert.equal(
            bins.reduce((t, b) => t + b.count, 0),
            values.length,
          );
          for (const b of bins) assert.ok(Math.abs(b.to - b.from - width) < 1e-9);
        }
        const steps = cumulative(values);
        assert.equal(steps.at(-1).share, 1);
        const sorted = [...values].sort((a, b) => a - b);
        for (const p of [0.5, 0.9, 0.95]) {
          const read = steps.findIndex((s) => s.share >= p);
          const q = quantile(sorted, p);
          assert.ok(q >= (steps[read - 1]?.value ?? -Infinity) && q <= (steps[read + 1]?.value ?? Infinity));
        }
        const b = box(values);
        assert.equal(sorted.filter((v) => v >= b.low && v <= b.high).length + b.outliers.length, values.length);
      }
      assert.deepEqual(
        histogram([0.1, 0.2, 0.3, 0.30001], 0.1).map((b) => b.count),
        [1, 1, 2],
      );
      assert.deepEqual([histogram([], 1), box([]), binWidth([3, 3, 3]), binWidth([])], [[], null, 1, 1]);
      assert.deepEqual(
        cumulative([2, 1, 2]).map((s) => s.value),
        [1, 2],
      );
      assert.deepEqual(box([1, 2, 3, 4, 100]).outliers, [100]);
      assert.throws(() => histogram([1, null], 1));
      assert.throws(() => histogram([1], 0));
      assert.throws(() => box([Number.NaN]));
      assert.deepEqual([lastPercentile(1000), lastPercentile(60), lastPercentile(9)], [99, 83, null]);
    },
    async page(page, check) {
      const words = await texts(page, 'figcaption');
      check(words.length === 2 && words.every((w) => /100 orders, half under 14 min/.test(w)), words.join(' | '));
      const boxes = await page.evaluate(() =>
        [...document.querySelectorAll('svg')].map((s) => {
          const r = s.querySelector('.fill');
          return [Number(r.getAttribute('x')), Number(r.getAttribute('width'))];
        }),
      );
      check(Math.abs(boxes[0][0] - boxes[1][0]) < 8 && Math.abs(boxes[0][1] - boxes[1][1]) < 14, `boxes ${boxes}`);
      const peaks = () =>
        page.evaluate(() => {
          const bars = document.querySelectorAll('svg')[1].querySelectorAll('.bar');
          const h = [...bars].map((r) => Number(r.getAttribute('height')));
          return h.filter((v, i) => v > 70 && v > (h[i - 1] ?? 0) && v >= (h[i + 1] ?? 0)).length;
        });
      check((await peaks()) === 1, 'the width of the rule hides the two crowds');
      const bars = await page.locator('.bar').count();
      await page.locator('#width').focus();
      await page.keyboard.press('ArrowLeft');
      check((await page.locator('.bar').count()) > bars, 'a smaller width gives more bins');
      check((await peaks()) === 2, `and shows ${await peaks()} peaks`);
    },
  },

  'data/charts/log-axes-and-color-steps': {
    code({ logTicks, place, limits, stepOf, around, paint }, assert) {
      assert.deepEqual(logTicks(3, 300), [5, 10, 20, 50, 100, 200]);
      assert.deepEqual(logTicks(0.01, 1000), [0.01, 0.1, 1, 10, 100, 1000]);
      for (const [a, b] of [
        [0, 10],
        [-1, 10],
        [5, 5],
        [1, Infinity],
      ])
        assert.throws(() => logTicks(a, b));
      const log = { kind: 'log', low: 1, high: 10_000 };
      near(assert, place(100, log), 0.5);
      near(assert, place(20, log) - place(10, log), place(2000, log) - place(1000, log));
      assert.equal(place(0, log), null);
      const sym = { kind: 'symlog', low: -1000, high: 1000 };
      near(assert, place(0, sym), 0.5);
      near(assert, place(50, sym) + place(-50, sym), 1);
      assert.equal(place(5, { kind: 'linear', low: 0, high: 10 }), 0.5);
      assert.throws(() => place(5, { kind: 'cube', low: 0, high: 10 }));
      assert.throws(() => place(Number.NaN, log));
      const values = [0, 1, 2, 10, 100, 1000, null];
      assert.deepEqual(limits(values, 2, 'equal'), [500]);
      assert.ok(Math.abs(limits(values, 3, 'log')[0] - 10) < 1e-9);
      assert.deepEqual(limits(values, 2, 'count'), [10]);
      assert.deepEqual(limits([5, 5, 5], 3, 'equal'), []);
      assert.throws(() => limits([1], 3, 'equal'));
      assert.throws(() => limits(values, 3, 'jenks'));
      assert.deepEqual(
        [null, 0, 10, 99].map((v) => stepOf(v, [10, 50])),
        [null, 0, 1, 2],
      );
      assert.deepEqual(around(-5, { middle: 0, reach: 10 }), { t: -0.5, beyond: false });
      assert.deepEqual(around(50, { middle: 0, reach: 10 }), { t: 1, beyond: true });
      assert.throws(() => around(1, { middle: 0, reach: 0 }));
      for (const dark of [false, true])
        for (const side of [1, -1]) {
          const steps = [0, 0.25, 0.5, 0.75, 1].map((t) => paint(t * side, { dark }).light);
          for (let i = 1; i < 5; i++) assert.ok((steps[i] - steps[i - 1]) * (dark ? 1 : -1) >= 0.1);
        }
      assert.throws(() => paint(1.2));
      assert.throws(() => paint(Number.NaN));
    },
    async page(page, check) {
      const kinds = () =>
        page.evaluate(() => {
          const steps = [...document.querySelectorAll('td')].map((c) => c.dataset.step);
          return new Set(steps).size;
        });
      check((await kinds()) >= 4, `log steps use ${await kinds()} colors`);
      await page.getByLabel('Equal width').check();
      const rest = await page.evaluate(
        () => new Set([...document.querySelectorAll('tr:not(:last-child) td')].map((c) => c.dataset.step)).size,
      );
      check(rest === 1, 'with equal width three machines look the same');
      // Text on every color, in one and in two directions, light and dark.
      const least = await page.evaluate(async () => {
        const { paint } = await import('./guide.js');
        const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const lum = (color) => {
          pen.fillStyle = color;
          pen.fillRect(0, 0, 1, 1);
          const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data]
            .map((v) => v / 255)
            .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        let worst = 21;
        for (const dark of [false, true])
          for (let i = -100; i <= 100; i++) {
            const { fill, text } = paint(i / 100, { dark });
            const [a, b] = [lum(fill), lum(text)].sort((x, y) => y - x);
            worst = Math.min(worst, (a + 0.05) / (b + 0.05));
          }
        return worst;
      });
      check(least >= 4.5, `weakest text on a color: ${least.toFixed(2)}`);
    },
  },

  'data/time-axes/days-of-23-and-25-hours': {
    code({ offset, offsetText, instant, dayStart, days, dayOf, hourTicks }, assert) {
      const at = (t) => Date.parse(t);
      assert.equal(offset('Europe/Berlin', at('2026-07-01T00:00Z')), 7_200_000);
      assert.equal(offsetText('Asia/Kolkata', 0), '+05:30');
      assert.equal(offsetText('America/St_Johns', at('2026-01-01T00:00Z')), '-03:30');
      assert.throws(() => offset('Mars/Base', 0));
      assert.throws(() => offset('UTC', Number.NaN));
      const berlin = 'Europe/Berlin';
      assert.deepEqual(instant(berlin, '2026-07-01', '08:00'), { at: at('2026-07-01T06:00Z'), kind: 'once' });
      assert.throws(() => instant(berlin, '2026-10-25', '02:30'), /twice/);
      assert.throws(() => instant(berlin, '2026-03-29', '02:30'), /never/);
      assert.equal(instant(berlin, '2026-10-25', '02:30', 'earlier').at, at('2026-10-25T00:30Z'));
      assert.equal(instant(berlin, '2026-10-25', '02:30', 'later').at, at('2026-10-25T01:30Z'));
      assert.equal(instant(berlin, '2026-03-29', '02:30', 'later').at, at('2026-03-29T01:30Z'));
      assert.equal(instant(berlin, '2026-03-29', '02:30', 'earlier').at, at('2026-03-29T00:30Z'));
      for (const bad of ['2026-02-30', '2026-2-3', 'x']) assert.throws(() => instant(berlin, bad));
      assert.throws(() => instant(berlin, '2026-01-01', '24:00'));
      const zones = {
        [berlin]: [23, 25],
        'America/New_York': [23, 25],
        'Asia/Tokyo': [],
        'Australia/Lord_Howe': [23.5, 24.5],
        'America/Sao_Paulo': [],
      };
      for (const [zone, odd] of Object.entries(zones))
        for (const year of [2024, 2025, 2026]) {
          const [from, to] = [dayStart(zone, `${year}-01-01`), dayStart(zone, `${year + 1}-01-01`)];
          const list = days(zone, from, to);
          assert.equal(list.length, year === 2024 ? 366 : 365);
          assert.equal(
            list.reduce((t, d) => t + d.hours, 0),
            (to - from) / 3_600_000,
          );
          const lengths = list.map((d) => d.hours).filter((h) => h !== 24);
          assert.deepEqual(
            lengths.sort((a, b) => a - b),
            odd,
          );
        }
      // Sao Paulo skipped midnight in 2018. Samoa skipped a whole date in 2011.
      assert.equal(dayStart('America/Sao_Paulo', '2018-11-04'), at('2018-11-04T03:00Z'));
      const samoa = days('Pacific/Apia', at('2011-12-29T12:00Z'), at('2012-01-01T00:00Z'));
      assert.equal(samoa.find((d) => d.day === '2011-12-30').hours, 0);
      assert.equal(dayOf(berlin, at('2026-07-01T22:30Z')), '2026-07-02');
      const long = hourTicks(berlin, dayStart(berlin, '2026-10-25'), dayStart(berlin, '2026-10-26'));
      assert.equal(long.length, 25);
      assert.deepEqual(
        long.slice(2, 4).map((t) => t.label),
        ['02:00 (+02:00)', '02:00 (+01:00)'],
      );
      assert.equal(hourTicks(berlin, dayStart(berlin, '2026-03-29'), dayStart(berlin, '2026-03-30')).length, 23);
      assert.throws(() => hourTicks(berlin, 5, 5));
    },
    async page(page, check) {
      const heads = (await texts(page, 'h2')).join(' | ');
      check(/03-29 has 23 .*07-15 has 24 .*10-25 has 25/.test(heads), heads);
      const bars = await page.evaluate(() =>
        [...document.querySelectorAll('svg')].map((s) => s.querySelectorAll('rect').length),
      );
      check(bars.join() === '23,24,25', `bars ${bars}`);
      const twice = await texts(page, '.tag');
      check(twice.join() === '+02:00,+01:00', `labels ${twice}`);
    },
  },
};
