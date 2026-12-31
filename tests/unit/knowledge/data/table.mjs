const seeded = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const said = (page) => page.locator('[role=status]').textContent();
const texts = (page, what) => page.locator(what).allTextContents();

/** A server that checks versions, and can lose a request (it never arrives) or an answer (it was written). */
function shaky(values) {
  const server = { version: 1, values: { ...values }, lose: null, seen: [] };
  server.send = async ({ version, edits }) => {
    const lose = server.lose;
    server.seen.push({ version, edits: { ...edits } });
    if (lose === 'request') throw new Error('timeout');
    if (version !== server.version) return { kind: 'conflict', version: server.version, values: { ...server.values } };
    Object.assign(server.values, edits);
    server.version++;
    if (lose === 'answer') throw new Error('timeout');
    return { kind: 'saved', version: server.version, values: { ...server.values } };
  };
  server.colleague = (edits) => (Object.assign(server.values, edits), server.version++);
  return server;
}

/** What a later wish becomes after an answer got lost: written or not, with and without a restart. */
async function lostAnswers(saveQueue, assert) {
  const settle = async (q) => {
    for (let i = 0; i < 5 && q.view('r').state !== 'saved' && q.view('r').state !== 'decide'; i++) await q.flush('r');
    return q.view('r').state;
  };
  for (const lose of ['request', 'answer'])
    for (const restart of ['no', 'after the loss', 'after the edit', 'while sending']) {
      const name = `lost ${lose}, restart ${restart}`;
      const start = async (server, first = { x: 2 }) => {
        let q = saveQueue(server.send);
        const again = () => {
          const kept = JSON.parse(JSON.stringify(q.drafts()));
          assert.equal(kept.length, 1, `${name}: there is a draft`);
          q = saveQueue(server.send);
          q.restore(kept[0]);
        };
        q.load('r', 1, server.values);
        for (const [f, v] of Object.entries(first)) q.edit('r', f, v);
        server.lose = lose;
        const way = q.flush('r');
        if (restart === 'while sending') again();
        await way;
        server.lose = null;
        if (restart === 'after the loss') again();
        return {
          get q() {
            return q;
          },
          wish: (f, v) => (q.edit('r', f, v), restart === 'after the edit' && again()),
        };
      };

      // The old value typed back: it has to reach the server before anything is called saved.
      let server = shaky({ x: 1, y: 1 });
      let one = await start(server);
      one.wish('x', 1);
      assert.notEqual(one.q.view('r').state, 'saved', name);
      assert.deepEqual(one.q.open(), ['r'], name);
      assert.equal(one.q.drafts().length, 1, name);
      assert.equal(one.q.view('r').values.x, 1, name);
      assert.equal(await settle(one.q), 'saved', `${name}: no question about our own write`);
      assert.deepEqual(server.values, { x: 1, y: 1 }, name);
      assert.deepEqual([one.q.open(), one.q.drafts()], [[], []], name);

      // A third value, and another field.
      server = shaky({ x: 1, y: 1 });
      one = await start(server, { x: 2, y: 2 });
      one.wish('x', 3);
      assert.equal(await settle(one.q), 'saved', name);
      assert.deepEqual(server.values, { x: 3, y: 2 }, name);

      // Nothing more typed: the repeat settles it.
      server = shaky({ x: 1, y: 1 });
      one = await start(server);
      if (restart !== 'after the edit') {
        assert.equal(await settle(one.q), 'saved', name);
        assert.deepEqual(server.values, { x: 2, y: 1 }, name);
      }

      // Two losses in a row, with a new wish after each.
      server = shaky({ x: 1, y: 1 });
      one = await start(server);
      one.wish('x', 3);
      server.lose = lose === 'answer' ? 'request' : 'answer';
      await one.q.flush('r');
      one.wish('x', 1);
      server.lose = null;
      assert.equal(await settle(one.q), 'saved', name);
      assert.equal(server.values.x, 1, name);

      // A colleague changed another field meanwhile: no question, nobody loses anything.
      server = shaky({ x: 1, y: 1 });
      one = await start(server);
      server.colleague({ y: 9 });
      one.wish('x', 1);
      assert.equal(await settle(one.q), 'saved', name);
      assert.deepEqual(server.values, { x: 1, y: 9 }, name);

      // A colleague changed the same field: a real conflict, which also survives a restart. Both picks work.
      for (const [pick, end] of [
        ['mine', 3],
        ['theirs', 9],
      ]) {
        server = shaky({ x: 1, y: 1 });
        one = await start(server);
        server.colleague({ x: 9 });
        one.wish('x', 3);
        assert.equal(await settle(one.q), 'decide', name);
        const kept = JSON.parse(JSON.stringify(one.q.drafts()));
        const q = saveQueue(server.send);
        q.restore(kept[0]);
        assert.deepEqual(
          [await q.flush('r'), server.values.x],
          ['decide', 9],
          `${name}: nothing is sent before the decision`,
        );
        assert.equal(q.view('r').clashes[0].theirs, 9, name);
        q.decide('r', 'x', pick);
        assert.equal(await settle(q), 'saved', name);
        assert.equal(server.values.x, end, name);
      }

      // The late first request arrives after the newer one: its version is old, so it changes nothing.
      server = shaky({ x: 1, y: 1 });
      one = await start(server);
      one.wish('x', 1);
      await settle(one.q);
      assert.equal((await server.send({ version: 1, edits: { x: 2 } })).kind, 'conflict', name);
      assert.equal(server.values.x, 1, name);
    }

  // Refused after a lost answer: going back to the old value still has to be sent.
  let mood = 'lost';
  const q = saveQueue(async () => {
    if (mood === 'lost') throw new Error('timeout');
    return { kind: 'refused', reason: 'Too long.' };
  });
  q.load('r', 1, { x: 1 });
  q.edit('r', 'x', 2);
  await q.flush('r');
  mood = 'refuse';
  q.edit('r', 'x', 3);
  assert.equal(await q.flush('r'), 'refused');
  q.edit('r', 'x', 1);
  assert.equal(q.view('r').state, 'waiting');
  assert.throws(() => q.restore({ id: 'r', version: 1, base: {}, edits: {} }));

  // The old value typed back while the request is still on its way, and then its answer gets lost.
  for (const lose of ['request', 'answer']) {
    const server = shaky({ x: 1 });
    const r = saveQueue(server.send);
    r.load('r', 1, server.values);
    r.edit('r', 'x', 2);
    server.lose = lose;
    const way = r.flush('r');
    r.edit('r', 'x', 1);
    assert.equal(await way, 'waiting');
    server.lose = null;
    assert.equal(await settle(r), 'saved');
    assert.equal(server.values.x, 1);
  }

  // The server tidies what it stores: that is no conflict with a letter typed meanwhile.
  let answer;
  const tidy = saveQueue(() => new Promise((r) => (answer = r)));
  tidy.load('r', 1, { x: '' });
  tidy.edit('r', 'x', 'a ');
  const way = tidy.flush('r');
  tidy.edit('r', 'x', 'a b');
  answer({ kind: 'saved', version: 2, values: { x: 'a' } });
  assert.equal(await way, 'unsaved');
  assert.equal(tidy.view('r').values.x, 'a b');
}

export const table = {
  'web/data-grid/save-queue-and-conflicts': {
    async code({ merge, pause, saveQueue }, assert) {
      const m = merge({ a: 1, b: 1, c: 1, d: 1 }, { a: 2, b: 2, c: 2 }, { a: 1, b: 2, c: 3, d: 9 });
      assert.deepEqual(m.values, { a: 1, b: 2, c: 3, d: 9 });
      assert.deepEqual(m.edits, { a: 2, c: 2 });
      assert.deepEqual(m.clashes, [{ field: 'c', was: 1, mine: 2, theirs: 3 }]);
      assert.deepEqual(
        [0, 1, 5].map((n) => pause(n, () => 1)),
        [1000, 2000, 32_000],
      );
      assert.equal(
        pause(900, () => 0),
        30_000,
      );

      const server = { version: 1, values: { phone: 'p0', town: 't0' }, seen: new Map(), writes: 0 };
      let mood = 'fine';
      const send = async ({ version, edits, key }) => {
        if (mood === 'lost before') throw new Error('no network');
        if (!server.seen.has(key)) {
          if (version !== server.version)
            return { kind: 'conflict', version: server.version, values: { ...server.values } };
          Object.assign(server.values, edits);
          server.version++;
          server.writes++;
          server.seen.set(key, { kind: 'saved', version: server.version, values: { ...server.values } });
        }
        if (mood === 'lost after') return { kind: 'retry' };
        return server.seen.get(key);
      };
      let keys = 0;
      const q = saveQueue(send, { newKey: () => `k${keys++}` });
      q.load('s', 1, server.values);
      assert.equal(await q.flush('s'), 'saved');
      assert.throws(() => q.edit('nobody', 'a', 1));
      assert.throws(() => q.load('s', 1, {}));
      q.edit('s', 'phone', 'p1');
      assert.deepEqual(q.open(), ['s']);
      mood = 'lost before';
      assert.equal(await q.flush('s'), 'waiting');
      mood = 'lost after';
      assert.equal(await q.flush('s'), 'waiting');
      assert.equal(server.values.phone, 'p1');
      mood = 'fine';
      assert.equal(await q.flush('s'), 'saved');
      assert.equal(server.writes, 1, 'the repeat did not count twice');
      // Another field changed by somebody else: no question.
      server.version++;
      server.values.town = 't-other';
      q.edit('s', 'phone', 'p2');
      assert.equal(await q.flush('s'), 'unsaved');
      assert.equal(await q.flush('s'), 'saved');
      assert.deepEqual(server.values, { phone: 'p2', town: 't-other' });
      // The same field: one question, and both answers lead to the value that was picked.
      for (const [pick, result] of [
        ['theirs', 'A'],
        ['mine', 'B'],
      ]) {
        server.version++;
        server.values.town = 'A';
        q.edit('s', 'town', 'B');
        assert.equal(await q.flush('s'), 'decide');
        assert.equal(await q.flush('s'), 'decide', 'nothing is sent before the decision');
        assert.equal(q.view('s').clashes.length, 1);
        assert.throws(() => q.decide('s', 'phone', 'mine'));
        assert.throws(() => q.decide('s', 'town', 'both'));
        q.decide('s', 'town', pick);
        await q.flush('s');
        assert.equal(q.view('s').state, 'saved');
        assert.equal(server.values.town, result);
        server.values.town = 'before';
        server.version++;
        q.edit('s', 'phone', `x${pick}`);
        await q.flush('s');
        await q.flush('s');
      }
      // Typing while a request is on its way.
      let answer;
      const slow = saveQueue(() => new Promise((r) => (answer = r)));
      slow.load('s', 1, { a: '' });
      slow.edit('s', 'a', 'x');
      const way = slow.flush('s');
      assert.equal(await slow.flush('s'), 'saving');
      slow.edit('s', 'a', 'xy');
      answer({ kind: 'saved', version: 2, values: { a: 'x' } });
      assert.equal(await way, 'unsaved');
      assert.equal(slow.view('s').values.a, 'xy');
      assert.deepEqual(slow.drafts(), [
        { id: 's', version: 2, base: { a: 'x' }, edits: { a: 'xy' }, unsure: [], clashes: [] },
      ]);
      slow.edit('s', 'a', 'x');
      assert.deepEqual([slow.view('s').state, slow.open()], ['saved', []]);
      // Back to the old value while the new one travels: the old one has to be sent.
      slow.edit('s', 'a', 'z');
      const second = slow.flush('s');
      slow.edit('s', 'a', 'x');
      answer({ kind: 'saved', version: 3, values: { a: 'z' } });
      assert.equal(await second, 'unsaved');
      assert.equal(slow.view('s').values.a, 'x');
      const no = saveQueue(async () => ({ kind: 'refused', reason: 'Too long.' }));
      no.load('s', 1, { a: 1 });
      no.edit('s', 'a', 2);
      assert.equal(await no.flush('s'), 'refused');
      assert.equal(no.view('s').refused, 'Too long.');
      no.edit('s', 'a', 1);
      assert.equal(no.view('s').state, 'saved');
      await lostAnswers(saveQueue, assert);
    },
    async page(page, check) {
      const wait = (text) => page.locator('#state').filter({ hasText: text }).waitFor({ timeout: 2000 });
      await page.locator('#off').check();
      await page.locator('#phone').fill('555 0199');
      await page.locator('#phone').press('Tab');
      await wait('Not known to be saved');
      await page.locator('#off').uncheck();
      await page.locator('#send').click();
      await wait('Saved.');
      check((await page.locator('#phone').inputValue()) === '555 0199', 'the edit made offline is there');
      await page.locator('#other').click();
      await page.locator('#town').fill('Bexley');
      await page.locator('#town').press('Tab');
      await wait('decision');
      check(/Elmstead.*Bexley/.test(await page.locator('#clash').textContent()), 'both values are shown');
      await page.getByRole('button', { name: 'Take "Elmstead"' }).click();
      await wait('Saved.');
      check((await page.locator('#town').inputValue()) === 'Elmstead', 'their value was taken');
      const holds = () => page.locator('#holds').textContent();
      const type = async (text) => {
        await page.locator('#phone').fill(text);
        await page.locator('#phone').press('Tab');
      };
      await page.locator('#lost').check();
      await type('555 0111');
      await wait('Not known to be saved');
      check(/555 0111/.test(await holds()), 'the server has the value, the page can not know');
      await page.locator('#off').check();
      await type('555 0199');
      await wait('Not known to be saved');
      check(
        /555 0111/.test(await holds()),
        'the old value typed back is not called saved while the server has another',
      );
      await page.locator('#off').uncheck();
      await page.locator('#lost').uncheck();
      await page.locator('#send').click();
      await wait('Saved.');
      check(
        /555 0199/.test(await holds()) && !(await page.locator('#clash button').count()),
        `no question, and ${await holds()}`,
      );
    },
  },

  'web/data-grid/filters-that-explain-themselves': {
    code({ OPERATORS, problems, judge, filter, inWords, toLink, fromLink }, assert) {
      const columns = {
        name: { title: 'Name', kind: 'text' },
        price: { title: 'Price', kind: 'number' },
        day: { title: 'Day', kind: 'day' },
        region: { title: 'Region', kind: 'choice' },
      };
      const random = seeded(5);
      const pick = (list) => list[Math.floor(random() * list.length)];
      const rows = Array.from({ length: 1000 }, (_, id) => ({
        id,
        name: pick(['Spade', 'rake', '', 'M\u00f6wer']),
        price: pick([null, 0, 50, 100, 150, Number.NaN]),
        day: pick([null, '2027-01-01', '2027-03-31', '2027-04-01']),
        region: pick(['North', 'South', undefined]),
      }));
      const value = {
        text: () => pick(['a', 'SPADE', 'm\u00f6']),
        number: () => pick([0, 50, 100]),
        day: () => pick(['2027-01-01', '2027-03-31']),
        choice: () => pick(['North', 'South']),
      };
      const make = (depth) => {
        if (depth > 2 || random() < 0.4) {
          const field = pick(Object.keys(columns));
          const { kind } = columns[field];
          const is = pick(Object.keys(OPERATORS).filter((o) => OPERATORS[o].kinds.includes(kind)));
          const n = OPERATORS[is].count === 'list' ? 2 : OPERATORS[is].count;
          const values = Array.from({ length: n }, () => value[kind]()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
          return n ? { field, is, values } : { field, is };
        }
        const k = pick(['all', 'any', 'not']);
        const list = () => Array.from({ length: Math.floor(random() * 4) }, () => make(depth + 1));
        return { [k]: k === 'not' ? make(depth + 1) : list() };
      };
      for (let n = 0; n < 200; n++) {
        const tree = make(0);
        assert.deepEqual(problems(tree, columns), []);
        const yes = filter(rows, tree, columns);
        const no = filter(rows, { not: tree }, columns);
        assert.equal(yes.match.length + yes.unknown.length + yes.rest, 1000);
        assert.deepEqual(yes.unknown, no.unknown);
        assert.equal(no.match.length, yes.rest);
        assert.deepEqual(fromLink(toLink(tree), columns), tree);
        assert.ok(inWords(tree, columns).length > 3);
      }
      const above = { field: 'price', is: 'above', values: [100] };
      const region = (v) => ({ field: 'region', is: 'is', values: [v] });
      const row = { price: null, region: 'South' };
      assert.equal(judge(above, row, columns), null);
      assert.equal(judge({ all: [above, region('North')] }, row, columns), false);
      assert.equal(judge({ any: [above, region('South')] }, row, columns), true);
      assert.equal(judge({ field: 'name', is: 'is', values: ['SPADE'] }, { name: 'spade' }, columns), true);
      assert.equal(
        inWords({ all: [region('North'), { not: above }] }, columns),
        'Region is North and not (Price is above 100)',
      );
      assert.equal(
        inWords({ all: [above, { any: [above, region('North')] }] }, columns),
        'Price is above 100 and (Price is above 100 or Region is North)',
      );
      for (const bad of [
        null,
        [],
        {},
        5,
        { all: 1 },
        { all: [], any: [] },
        { field: 'price' },
        { field: 'toString', is: 'is', values: ['x'] },
        { field: 'price', is: 'contains', values: ['1'] },
        { field: 'price', is: 'above', values: ['100'] },
        { field: 'price', is: 'above', values: [null] },
        { field: 'price', is: 'between', values: [5, 1] },
        { field: 'price', is: 'constructor', values: [1] },
        { field: 'day', is: 'above', values: [['2027-01-01']] },
        { field: 'region', is: 'oneOf', values: [] },
        { field: 'name', is: 'is', values: [''] },
        { not: { not: { not: { not: { not: { not: above } } } } } },
      ]) {
        assert.ok(problems(bad, columns).length, JSON.stringify(bad));
        assert.throws(() => filter(rows, bad, columns));
        assert.equal(fromLink(toLink(bad), columns), null);
      }
      assert.equal(fromLink('filter=%7Bbroken', columns), null);
      assert.equal(fromLink('', columns), null);
    },
    async page(page, check) {
      check(/^2 match, 2 do not. 2 can't/.test(await said(page)), await said(page));
      await page.locator('#not').check();
      check(/^2 match, 2 do not. 2 can't/.test(await said(page)), 'the opposite leaves the same two out');
      check((await page.locator('#words').textContent()) === 'not (Price is above 100)', 'in words');
      await page.locator('#region').selectOption('North');
      check((await texts(page, 'tbody th')).join() === 'Spade', 'one tool is left');
      await page.reload();
      check((await texts(page, 'tbody th')).join() === 'Spade', 'the link keeps the filter');
      await page.locator('#unknown').check();
      check((await texts(page, 'tbody th')).join() === 'Spade,Chipper', 'the one without a price can be shown');
    },
  },

  'web/data-grid/facet-counts': {
    code({ facetCounts, facetList }, assert) {
      const random = seeded(9);
      const pick = (list) => list[Math.floor(random() * list.length)];
      const values = {
        color: ['red', 'blue', 'green'],
        size: ['S', 'M', 'L'],
        extra: ['garage', 'garden', 'pool'],
      };
      const facets = {
        color: { read: (r) => r.color, mode: 'any' },
        size: { read: (r) => r.size, mode: 'any' },
        extra: { read: (r) => r.extra, mode: 'all' },
      };
      const rows = Array.from({ length: 400 }, (_, id) => ({
        id,
        color: pick([...values.color, null]),
        size: pick(values.size),
        extra: values.extra.filter(() => random() < 0.5),
      }));
      for (let n = 0; n < 100; n++) {
        const chosen = Object.fromEntries(
          Object.keys(values).map((f) => [f, new Set(values[f].filter(() => random() < 0.3))]),
        );
        const now = facetCounts(rows, facets, chosen);
        for (const f of Object.keys(values))
          for (const v of values[f]) {
            if (chosen[f].has(v)) continue;
            const next = facetCounts(rows, facets, { ...chosen, [f]: new Set([...chosen[f], v]) });
            // "any": the rows of this value among the new matches. "all": all new matches.
            const got = f === 'extra' ? next.match.length : next.match.filter((r) => r[f] === v).length;
            assert.equal(got, now.counts[f].get(v) ?? 0);
          }
      }
      const none = facetCounts(rows, facets, {});
      assert.equal([...none.counts.color.values()].reduce((a, b) => a + b, 0) + none.without.color, 400);
      assert.throws(() => facetCounts(rows, facets, { shape: new Set(['x']) }));
      const list = facetList(['a', 'b', 'c10', 'c2'], new Map([['b', 5]]), new Set(['gone', 'c10']), 2);
      assert.deepEqual(
        list.shown.map((e) => e.value),
        ['b', 'a', 'c10', 'gone'],
      );
      assert.equal(list.hidden, 1);
    },
    async page(page, check) {
      const numbers = async () => (await texts(page, 'label span:last-child')).join(' ');
      const names = (await texts(page, 'label span:nth-child(2)')).join(' ');
      check(names === 'Oak Pine Ash Beech L M S', `the entries: ${names}`);
      check((await numbers()) === '3 3 2 1 3 3 3', `at first ${await numbers()}`);
      await page.getByLabel(/Oak/).check();
      check((await numbers()) === '3 3 2 1 0 2 1', `with Oak ${await numbers()}`);
      check((await said(page)) === '3 boards', await said(page));
      check((await texts(page, 'label span:nth-child(2)')).join(' ') === names, 'the entries keep their places');
      await page.getByLabel(/Beech/).check();
      check((await said(page)) === '4 boards', 'or within one facet');
      await page.keyboard.press('Space');
      check((await said(page)) === '3 boards', 'the keyboard keeps its place');
    },
  },

  'web/data-grid/sort-that-holds': {
    code({ comparer, sorted, clickHeader, pageAfter }, assert) {
      const random = seeded(21);
      const pick = (list) => list[Math.floor(random() * list.length)];
      const row = (id) => ({
        id,
        town: pick(['Ashford', '\u00c4lmhult', 'Zell', 'item 10', 'item 2', '', null]),
        price: pick([null, 5, 9, 10, Number.NaN]),
      });
      const rows = Array.from({ length: 1000 }, (_, i) => row(i * 2));
      const rules = { locale: 'en', kinds: { town: 'text' } };
      const order = [
        { col: 'town', down: true },
        { col: 'price', down: false },
      ];
      const compare = comparer(order, rules);
      const right = sorted(rows, compare).map((r) => r.id);
      for (let n = 0; n < 100; n++) {
        const mixed = rows
          .map((r) => [random(), r])
          .sort((a, b) => a[0] - b[0])
          .map((x) => x[1]);
        assert.deepEqual(
          sorted(mixed, compare).map((r) => r.id),
          right,
        );
      }
      const none = (p) => p == null || Number.isNaN(p);
      for (const down of [true, false]) {
        const prices = sorted(rows, comparer([{ col: 'price', down }], rules)).map((r) => r.price);
        const first = prices.findIndex(none);
        assert.ok(first > 0 && prices.slice(first).every(none));
        assert.equal(prices[0], down ? 10 : 5);
      }
      const names = (locale) =>
        sorted(
          ['z', '\u00e4', 'a', 'item 10', 'item 2'].map((town, id) => ({ id, town })),
          comparer([{ col: 'town' }], { ...rules, locale }),
        )
          .map((r) => r.town)
          .join();
      assert.equal(names('de'), 'a,\u00e4,item 2,item 10,z');
      assert.equal(names('sv'), 'a,item 2,item 10,z,\u00e4');
      assert.throws(() => comparer(order, {}));
      const mixed = [
        { id: 1, price: 5 },
        { id: 2, price: '9' },
      ];
      assert.throws(() => sorted(mixed, comparer([{ col: 'price' }], rules)));
      let o = clickHeader([], 'a');
      assert.deepEqual(o, [{ col: 'a', down: false }]);
      o = clickHeader(o, 'b', { add: true });
      o = clickHeader(o, 'a', { add: true });
      assert.deepEqual(o, [
        { col: 'a', down: true },
        { col: 'b', down: false },
      ]);
      assert.deepEqual(clickHeader(o, 'a', { add: true }), [{ col: 'b', down: false }]);
      assert.deepEqual(clickHeader(o, 'a'), []);
      // Paging while rows are added.
      const live = [...rows];
      const seen = [];
      let last = null;
      for (let page = pageAfter(live, compare, last, 40); page.length; page = pageAfter(live, compare, last, 40)) {
        seen.push(...page.map((r) => r.id));
        last = page.at(-1);
        if (live.length < 1050) for (let k = 0; k < 5; k++) live.push(row(live.length * 2 + 1));
      }
      assert.equal(new Set(seen).size, seen.length);
      assert.ok(rows.every((r) => seen.includes(r.id)));
    },
    async page(page, check) {
      const names = async () => (await texts(page, 'tbody th')).join();
      check((await names()) === 'arch,\u00c4ste rack,Bench,Table 2,Table 10,Zinc tub', await names());
      await page.getByRole('button', { name: 'Price' }).click();
      check((await names()).endsWith('Bench'), 'the one without a price is last');
      await page.getByRole('button', { name: 'Price' }).click();
      check(
        (await names()).startsWith('Table 10') && (await names()).endsWith('Bench'),
        'also from the highest to the lowest',
      );
      check((await page.locator('th[aria-sort]').count()) === 1, 'one header says how it is sorted');
      await page.getByRole('button', { name: 'Name' }).click({ modifiers: ['Shift'] });
      check(/Price descending, then Name ascending/.test(await said(page)), await said(page));
      check((await names()) === 'Table 10,arch,Table 2,\u00c4ste rack,Zinc tub,Bench', await names());
    },
  },

  'data/grouping/totals-that-add-up': {
    code({ sum, ratio, distinct, group, percents }, assert) {
      const random = seeded(4);
      const pick = (list) => list[Math.floor(random() * list.length)];
      const measures = { n: sum('n'), rate: ratio('sold', 'n'), who: distinct('who') };
      const make = () => ({
        a: pick(['x', 'y', null]),
        b: pick([1, 2, 3]),
        n: pick([0, 5, 9, null]),
        sold: pick([1, 2, null]),
        who: pick(['p', 'q', 'r', null]),
      });
      for (let t = 0; t < 100; t++) {
        const rows = Array.from({ length: 60 }, make);
        const ab = group(rows, ['a', 'b'], measures).values;
        assert.deepEqual(ab, group(rows, ['b', 'a'], measures).values);
        assert.deepEqual(ab, group(rows, [], measures).values);
      }
      const shops = [
        { s: 'A', n: 10, sold: 9 },
        { s: 'B', n: 100, sold: 10 },
      ];
      const g = group(shops, ['s'], measures);
      assert.equal(Math.round(g.values.rate * 100), 17);
      assert.deepEqual(
        g.groups.map((x) => x.values.rate),
        [0.9, 0.1],
      );
      const nothing = group([{ s: 'A', n: null, sold: 3 }], ['s'], measures);
      assert.deepEqual([nothing.values.n, nothing.values.rate, nothing.parts.n.missing], [null, null, 1]);
      assert.equal(group([], ['s'], measures).values.n, null);
      for (let t = 0; t < 100; t++) {
        const list = Array.from({ length: 1 + Math.floor(random() * 9) }, () => Math.floor(random() * 50) + (t % 2));
        const all = list.reduce((a, b) => a + b, 0);
        for (const digits of [0, 1]) {
          const p = percents(list, digits);
          if (!all) continue;
          assert.ok(Math.abs(p.reduce((a, b) => a + b, 0) - 100) < 1e-9);
          assert.ok(p.every((v, i) => Math.abs(v - (list[i] / all) * 100) < 1));
        }
      }
      assert.deepEqual(percents([1, 1, 1]), [34, 33, 33]);
      assert.deepEqual(percents([0, 0]), [null, null]);
      assert.deepEqual(percents([1e308, 1e308]), [50, 50]);
      assert.deepEqual(percents([Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE, 0], 1), [33.4, 33.3, 33.3, 0]);
      assert.deepEqual(percents([1.5e308, 0.5e308, 1]), [75, 25, 0]);
      assert.deepEqual(percents([5e-324, 5e-324]), [50, 50]);
      for (const bad of [[1, -1], [1, Number.NaN], ['1'], [1, Infinity]]) assert.throws(() => percents(bad));
      const huge = [
        { s: 'A', n: 1e308, sold: 1e308 },
        { s: 'B', n: 1e308, sold: 1e308 },
      ];
      for (const by of [[], ['s']])
        for (const m of [{ n: sum('n') }, { r: ratio('sold', 'n') }])
          assert.throws(() => group(huge, by, m), /too large/);
    },
    async page(page, check) {
      const total = (await texts(page, 'tfoot td')).join();
      check(total === '200,30,15%,3', `total ${total}`);
      const south = page.getByRole('button', { name: /South/ });
      await south.click();
      check((await south.getAttribute('aria-expanded')) === 'false', 'the group says that it is closed');
      check(!(await page.getByText('Station').isVisible()), 'its shops are hidden');
      check((await texts(page, 'tfoot td')).join() === total, 'the total stays');
      const station = (await texts(page, 'tbody:nth-of-type(2) tr:last-child td')).join();
      check(station === '40,6,15%,1', `an empty cell is left out of both parts: ${station}`);
    },
  },

  'web/accessible-tables/headers-caption-and-narrow-screens': {
    code({ tableHtml, fitting }, assert) {
      const columns = [
        { id: 'n', title: 'Name', name: true, least: 90 },
        { id: 'a', title: 'A', unit: 'mm', group: 'G', least: 50, rank: 2 },
        { id: 'b', title: 'B<', group: 'G', least: 80, rank: 1 },
        { id: 'c', title: 'C', least: 10, rank: 3 },
      ];
      const html = tableHtml({
        id: 't',
        caption: 'One & two',
        columns,
        rows: [{ n: '<b>x</b>', a: 0, b: null, c: 'y' }],
      });
      for (const part of [
        '<caption id="t">One &amp; two</caption>',
        '<colgroup span="1"></colgroup><colgroup span="2"></colgroup><colgroup span="1">',
        '<th scope="colgroup" colspan="2">G</th>',
        '<th scope="row">&lt;b&gt;x&lt;/b&gt;</th><td>0</td>',
        '<td><span class="empty">not known</span></td>',
      ])
        assert.ok(html.includes(part), part);
      assert.equal((html.match(/rowspan="2"/g) ?? []).length, 2);
      const ok = { id: 't', caption: 'c', columns, rows: [] };
      for (const bad of [
        { id: 'a b' },
        { caption: ' ' },
        { columns: columns.slice(1) },
        { columns: [...columns, { id: 'd', title: 'D', group: 'G' }] },
      ])
        assert.throws(() => tableHtml({ ...ok, ...bad }));
      const ids = (room) =>
        fitting(columns, room)
          .shown.map((c) => c.id)
          .join('');
      assert.deepEqual([ids(50), ids(180), ids(220), ids(500)], ['n', 'nb', 'nab', 'nabc']);
      assert.equal(ids(150), 'n', 'a less important column does not jump the queue');
    },
    async page(page, check) {
      const orphans = () =>
        page.evaluate(() => {
          const t = document.querySelector('table');
          const cols = [...t.tHead.rows]
            .flatMap((r) => [...r.cells])
            .filter((c) => /^col/.test(c.scope) && c.textContent.trim());
          return [...t.tBodies[0].rows].flatMap((r) =>
            [...r.querySelectorAll('td')].filter((td) => {
              const x = td.getBoundingClientRect();
              const over = cols.some((h) => {
                const b = h.getBoundingClientRect();
                return b.left < x.right - 1 && b.right > x.left + 1;
              });
              return !over || r.querySelectorAll('th[scope=row]').length !== 1;
            }),
          ).length;
        });
      const wide = () => page.locator('tbody tr:first-child > *').count();
      check((await orphans()) === 0, 'every cell has a header above and one beside it');
      check((await page.locator('button').isHidden()) && (await wide()) === 6, 'all columns on a wide screen');
      await page.setViewportSize({ width: 320, height: 640 });
      await page.locator('button').waitFor();
      const heads = await page.evaluate(() =>
        [...document.querySelectorAll('thead [scope=col]')].map((h) => h.textContent).join(),
      );
      check(heads === 'Station,June (mm),July (mm)' || heads === 'Station,July (mm)', `on a phone: ${heads}`);
      await page.locator('button').click();
      check((await wide()) === 6, 'the rest on demand');
      check(
        (await page.evaluate(() => document.documentElement.scrollWidth)) <= 320,
        'the page is as wide as the phone',
      );
      await page.locator('.scroll').focus();
      for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(300);
      check((await page.locator('.scroll').evaluate((e) => e.scrollLeft)) > 50, 'the box scrolls with the keys');
      check((await orphans()) === 0, 'headers still match');
    },
  },
};
