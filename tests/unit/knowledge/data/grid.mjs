const seeded = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const active = (page) => page.evaluate(() => document.activeElement.textContent || document.activeElement.value);
const said = (page) => page.locator('[role=status]').textContent();
const table = (page) =>
  page.evaluate(() => [...document.querySelectorAll('tbody tr')].map((r) => [...r.cells].map((c) => c.textContent)));

export const grid = {
  'web/data-grid/table-or-grid-keys': {
    code({ pickRole, move, keepRow }, assert) {
      assert.equal(pickRole({}), 'table');
      assert.equal(pickRole({ selectCells: true }), 'grid');
      assert.equal(pickRole({ editCells: true, nested: true }), 'treegrid');
      const size = { rows: 5, cols: 4 };
      const keys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'];
      for (const row of [0, 4])
        for (const col of [0, 3])
          for (const key of keys)
            for (const more of [{}, { ctrl: true }, { rtl: true }, { ctrl: true, rtl: true }]) {
              const to = move({ row, col }, key, { ...size, ...more });
              assert.ok(to.row >= 0 && to.row < 5 && to.col >= 0 && to.col < 4);
            }
      assert.deepEqual(move({ row: 2, col: 2 }, 'ArrowRight', { ...size, rtl: true }), { row: 2, col: 1 });
      assert.deepEqual(move({ row: 2, col: 2 }, 'End', { ...size, ctrl: true }), { row: 4, col: 3 });
      assert.deepEqual(move({ row: 2, col: 2 }, 'PageUp', size), { row: 0, col: 2 });
      for (const key of ['a', 'Tab', 'toString', 'Escape']) assert.equal(move({ row: 0, col: 0 }, key, size), null);
      assert.equal(move({ row: 0, col: 0 }, 'ArrowDown', { rows: 0, cols: 4 }), null);
      const ids = ['a', 'b', 'c', 'd'];
      assert.equal(keepRow(ids, ['d', 'b'], 'b'), 'b');
      assert.equal(keepRow(ids, ['a', 'c', 'd'], 'b'), 'c');
      assert.equal(keepRow(ids, ['a', 'b', 'c'], 'd'), 'c');
      assert.equal(keepRow(ids, ['a', 'd'], 'b'), 'd');
      assert.equal(keepRow(['a'], [], 'a'), null);
      assert.equal(keepRow(ids, ['c', 'd'], null), 'c');
    },
    async page(page, check) {
      const stops = () => page.locator('td[tabindex="0"]').count();
      await page.keyboard.press('Tab');
      check((await active(page)) === 'Runner bean', 'one press of Tab enters the grid');
      for (const key of ['ArrowDown', 'End']) await page.keyboard.press(key);
      check((await active(page)) === '12', 'down and End reach the packets of the second row');
      await page.keyboard.press('Tab');
      check((await active(page)) === 'Delete row', 'the next press of Tab leaves it');
      for (const [left, focused] of [
        [3, '7'],
        [2, '63'],
        [1, '40'],
      ]) {
        await page.locator('#drop').click();
        check(
          (await active(page)) === focused && (await stops()) === 1,
          `with ${left} rows the neighbour has the focus`,
        );
      }
      await page.locator('#drop').click();
      check(
        (await stops()) === 0 && (await active(page)) === 'Delete row',
        'an empty grid gives the focus to the button',
      );
    },
  },

  'web/data-grid/rows-and-columns-on-demand': {
    code({ sizes, visible, squeeze }, assert) {
      const random = seeded(7);
      const rows = sizes(100_000, 28);
      const own = new Array(100_000).fill(28);
      for (let i = 0; i < 10_000; i++) {
        const [at, px] = [Math.floor(random() * 100_000), Math.round(random() * 1200) / 10];
        assert.ok(Math.abs(rows.set(at, px) - (px - own[at])) < 1e-9);
        own[at] = px;
      }
      let sum = 0;
      for (let i = 0; i < own.length; i++) {
        if (i % 97 === 0) assert.ok(Math.abs(rows.offset(i) - sum) < 0.001, `offset of ${i}`);
        if (i % 97 === 0 && own[i] > 0.2) assert.equal(rows.at(sum + 0.1), i);
        sum += own[i];
      }
      assert.ok(Math.abs(rows.total - sum) < 0.001);
      assert.equal(rows.at(-50), 0);
      assert.equal(rows.at(1e12), 99_999);
      for (const bad of [Number.NaN, -1, Infinity]) assert.equal(rows.set(5, bad), 0);
      assert.equal(rows.set(100_000, 10), 0);
      assert.equal(rows.size(5), own[5]);
      const few = sizes(10, 20);
      assert.deepEqual(visible(few, 40, 40, { extra: 1 }), [1, 2, 3, 4]);
      assert.deepEqual(visible(few, 160, 100, { extra: 1, keep: [0, 99, -1] }), [0, 7, 8, 9]);
      assert.deepEqual(visible(sizes(0, 20), 0, 100), []);
      assert.throws(() => sizes(3, 0));
      assert.throws(() => sizes(2.5, 20));
      const plain = squeeze(5000, 400, 1e6);
      assert.deepEqual([plain.height, plain.ratio], [5000, 1]);
      const long = squeeze(56_000_000, 400, 15_000_000);
      assert.equal(long.height, 15_000_000);
      assert.ok(Math.abs(long.toData(15_000_000 - 400) - (56_000_000 - 400)) < 1);
      assert.ok(Math.abs(long.toScroll(long.toData(1234)) - 1234) < 1e-6);
      assert.equal(squeeze(100, 400, 1e6).ratio, 1);
    },
    async page(page, check) {
      const state = () =>
        page.evaluate(() => {
          const cells = [...document.querySelectorAll('[role=rowheader]')].map((c) => Number(c.textContent));
          const box = document.getElementById('box').getBoundingClientRect();
          const inside = [...document.querySelectorAll('[role=rowheader]')].filter((c) => {
            const r = c.getBoundingClientRect();
            return r.top >= box.top + 28 && r.bottom <= box.bottom;
          });
          return {
            drawn: document.querySelectorAll('.cell').length,
            first: Number(inside[0]?.textContent),
            last: Number(inside.at(-1)?.textContent),
            most: cells.at(-1),
            index: [...document.querySelectorAll('[role=row]')].at(-1).ariaRowIndex,
            count: document.getElementById('box').getAttribute('aria-rowcount'),
          };
        });
      const limit = await page.evaluate(() => {
        const d = document.createElement('div');
        d.style.cssText = 'position:absolute;height:1e9px;width:1px';
        document.body.append(d);
        const h = d.getBoundingClientRect().height;
        d.remove();
        return h;
      });
      console.log(`       this browser draws at most ${limit} px of height`);
      check(Math.abs(limit - 33_554_400) < 100, `the height limit is ${limit}`);
      await page.locator('#box').hover();
      const before = await state();
      check(before.first === 1 && before.drawn < 1000, `starts at 1 with ${before.drawn} cells`);
      await page.mouse.wheel(0, 28);
      await page.waitForTimeout(80);
      const one = await state();
      check(one.first === 2, `one small wheel step shows row ${one.first} first`);
      await page.locator('#go').fill('1234567');
      await page.locator('#go').press('Enter');
      await page.waitForTimeout(80);
      check((await state()).first === 1_234_567, 'goes to the row that was asked for');
      await page.locator('#box').focus();
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(80);
      check((await state()).first === 1_234_568, 'one arrow is one row, far down too');
      await page.keyboard.press('End');
      await page.waitForTimeout(80);
      const end = await state();
      check(end.last === 2_000_000 && end.index === end.count, `the last row is ${end.last}, index ${end.index}`);
      await page.evaluate(() => (document.getElementById('box').scrollLeft = 99999));
      await page.waitForTimeout(80);
      const right = await page.locator('[role=columnheader]').allTextContents();
      check(right[0] === 'Row' && right.at(-1) === 'Probe 59' && right.length < 20, `columns ${right.length}`);
    },
  },

  'web/data-grid/edit-a-cell': {
    code({ step, readCell, commit }, assert) {
      const move = { mode: 'move' };
      const edit = { mode: 'edit', text: 'new' };
      assert.deepEqual(step(move, { key: 'F2' }, 'old'), { state: { mode: 'edit', text: 'old' }, act: 'open' });
      assert.deepEqual(step(move, { key: '7' }, 'old').state, { mode: 'edit', text: '7' });
      assert.equal(step(move, { key: 'c', ctrl: true }, 'old').act, null);
      assert.equal(step(move, { key: 'ArrowDown' }, 'old').act, null);
      assert.equal(step(move, { key: 'Delete' }, 'old').act, 'clear');
      assert.deepEqual(step(edit, { key: 'Enter' }, 'old'), { state: move, act: { commit: 'new', then: 'down' } });
      assert.equal(step(edit, { key: 'Enter', shift: true }).act.then, 'up');
      assert.equal(step(edit, { key: 'Tab' }).act.then, 'right');
      assert.equal(step(edit, { key: 'Blur' }).act.then, 'stay');
      assert.equal(step(edit, { key: 'Escape' }).act, 'cancel');
      assert.deepEqual(step(edit, { key: 'Enter', composing: true }), { state: edit, act: null });
      assert.deepEqual(step(edit, { key: 'Process' }), { state: edit, act: null });
      const whole = { kind: 'whole', needed: true, least: 0, most: 999 };
      for (const text of ['', '  ', '12o', '1.5', '-1', '1000', '1e3', '0x10', 'NaN', '9'.repeat(30)])
        assert.ok(readCell(whole, text).error, `"${text}" is refused`);
      assert.deepEqual(readCell(whole, ' 0 '), { value: 0 });
      assert.ok(Object.is(readCell(whole, '-0').value, 0));
      assert.deepEqual(readCell(whole, '999'), { value: 999 });
      assert.deepEqual(readCell({ kind: 'whole' }, ''), { value: null });
      const choice = { kind: 'choice', choices: ['Box', 'Piece'] };
      assert.deepEqual(readCell(choice, 'box'), { value: 'Box' });
      assert.ok(readCell(choice, 'crate').error);
      assert.deepEqual(readCell({ kind: 'text' }, 'e\u0301'), { value: '\u00e9' });
      assert.ok(readCell({ kind: 'text', longest: 3 }, 'four').error);
      assert.throws(() => readCell({ kind: 'date' }, 'x'));
      const cell = { row: 'r', col: 'c', value: 5 };
      assert.deepEqual(commit(whole, cell, '5'), { same: true });
      assert.deepEqual(commit(whole, cell, '6'), { change: { row: 'r', col: 'c', before: 5, after: 6 } });
      assert.ok(commit({ ...whole, readonly: true }, cell, '6').error);
      assert.ok(commit(whole, cell, 'x').error);
    },
    async page(page, check) {
      const error = () => page.locator('#error').textContent();
      await page.locator('td').nth(4).click();
      await page.locator('td').nth(4).focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      check((await active(page)) === 'Twine', 'one tab stop');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.type('12o');
      await page.keyboard.press('Enter');
      check(/whole number/.test(await error()), 'wrong text is refused');
      check((await active(page)) === '12o', 'and stays in the field');
      await page.keyboard.press('Escape');
      check((await active(page)) === '4' && (await error()) === '', 'Escape brings back the old value');
      await page.keyboard.type('31');
      await page.evaluate(() => {
        const key = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
        document.activeElement.dispatchEvent(key);
      });
      check((await page.locator('input').count()) === 1, 'Enter of an input method does not close the cell');
      await page.keyboard.press('Enter');
      check((await active(page)) === '12' && (await table(page))[0][1] === '31', 'Enter saves and goes down');
      await page.keyboard.press('F2');
      await page.keyboard.press('Tab');
      check((await active(page)) === 'box', 'Tab saves and goes right');
      await page.locator('td').nth(0).dblclick();
      await page.keyboard.press('End');
      await page.keyboard.type(' roll');
      await page.locator('h1').click();
      check((await table(page))[0][0] === 'Twine roll', 'leaving with the mouse saves');
    },
  },

  'web/data-grid/ranges-and-clipboard': {
    code({ rect, readTsv, writeTsv, planPaste }, assert) {
      assert.deepEqual(rect({ row: 3, col: 0 }, { row: 1, col: 2 }), {
        top: 1,
        bottom: 3,
        left: 0,
        right: 2,
        rows: 3,
        cols: 3,
      });
      assert.deepEqual(readTsv('a\tb\r\n1\t2\r\n'), [
        ['a', 'b'],
        ['1', '2'],
      ]);
      assert.deepEqual(readTsv('"two\nlines"\t"say ""hi"""\nx\t'), [
        ['two\nlines', 'say "hi"'],
        ['x', ''],
      ]);
      assert.deepEqual(readTsv('"\t5\n"a" b\tc'), [
        ['"', '5'],
        ['"a" b', 'c'],
      ]);
      assert.deepEqual(readTsv(''), [['']]);
      assert.deepEqual(readTsv('""\tx'), [['', 'x']]);
      const random = seeded(3);
      const letters = ['a', '"', '\t', '\n', ' ', 'b', '7', '\u00e9'];
      for (let n = 0; n < 1000; n++) {
        const [r, c] = [1 + Math.floor(random() * 4), 1 + Math.floor(random() * 4)];
        const block = Array.from({ length: r }, () =>
          Array.from({ length: c }, () =>
            Array.from({ length: Math.floor(random() * 5) }, () => letters[Math.floor(random() * 8)]).join(''),
          ),
        );
        if (c === 1 && block.at(-1)[0] === '') continue; // an empty last line is the end of the text
        assert.deepEqual(readTsv(writeTsv(block)), block, JSON.stringify(block));
      }
      assert.equal(writeTsv([[null, 5]]), '\t5');
      const text = (t) => ({ value: t });
      const number = (t) => (/^\d+$/.test(t) ? { value: Number(t) } : { error: 'no number' });
      const columns = [
        { id: 'n', read: text },
        { id: 'q', read: number },
        { id: 'sum', readonly: true, read: number },
      ];
      const shown = ['r1', 'r3', 'r4', 'r9'];
      const at = (row, col, row2 = row, col2 = col) => rect({ row, col }, { row: row2, col: col2 });
      const two = planPaste(
        [
          ['x', '1'],
          ['y', '2'],
        ],
        at(1, 0),
        shown,
        columns,
      );
      assert.deepEqual(
        two.changes.map((c) => `${c.row}${c.col}${c.value}`),
        ['r3nx', 'r3q1', 'r4ny', 'r4q2'],
      );
      assert.equal(planPaste([['8']], at(0, 1, 3, 1), shown, columns).changes.length, 4);
      assert.equal(planPaste([['8'], ['9']], at(0, 1, 2, 1), shown, columns).changes.length, 2);
      assert.equal(planPaste([['8'], ['9']], at(0, 1, 3, 1), shown, columns).changes.length, 4);
      const wrong = planPaste([['1'], ['x'], ['3']], at(0, 1), shown, columns);
      assert.deepEqual([wrong.ok, wrong.changes, wrong.problems], [false, [], ['q, row 2: no number']]);
      assert.equal(planPaste([['a', '1', '1']], at(0, 0), shown, columns).ok, false);
      assert.match(planPaste([['1'], ['2'], ['3']], at(2, 1), shown, columns).problems[0], /^1 rows/);
      assert.match(planPaste([['1', '2']], at(0, 2), shown, columns).problems[0], /^1 columns/);
      assert.equal(planPaste([], at(0, 0), shown, columns).ok, false);
      assert.equal(planPaste([['a', '1'], ['b']], at(0, 0), shown, columns).ok, false);
    },
    async page(page, check) {
      const paste = (text) =>
        page.evaluate((t) => {
          const clipboardData = new DataTransfer();
          clipboardData.setData('text/plain', t);
          document.activeElement.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
          );
        }, text);
      await page.locator('td').nth(0).click();
      await page.keyboard.press('Shift+ArrowDown');
      await page.keyboard.press('Shift+ArrowRight');
      check((await page.locator('[aria-selected=true]').count()) === 4, '4 cells are selected');
      const copied = await page.evaluate(() => {
        const clipboardData = new DataTransfer();
        document.activeElement.dispatchEvent(
          new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }),
        );
        return clipboardData.getData('text/plain');
      });
      check(copied === 'Beet\t3\nChard\t2', `copied ${JSON.stringify(copied)}`);
      const before = JSON.stringify(await table(page));
      await paste('Leek\t4\nKale\tmany');
      check(JSON.stringify(await table(page)) === before, 'one wrong cell changes nothing');
      check(/Rows, row 2/.test(await page.locator('#bad').textContent()), 'and is named');
      await paste('"Leek\nlate"\t4\r\nKale\t6\r\n');
      const now = await table(page);
      check(now[0][0] === 'Leek\nlate' && now[1][1] === '6' && now[2][0] === 'Onion', 'two lines stay in one cell');
    },
  },

  'web/data-grid/undo-beside-other-people': {
    code({ sharedHistory, report }, assert) {
      const rows = new Map([
        ['a', { x: 1, y: null }],
        ['b', { x: 2 }],
        ['c', { x: 3 }],
      ]);
      const table = { has: (r) => rows.has(r), get: (r, c) => rows.get(r)[c], set: (r, c, v) => (rows.get(r)[c] = v) };
      const h = sharedHistory(table);
      assert.equal(h.undo(), null);
      assert.equal(h.redo(), null);
      assert.equal(
        h.run('nothing', [
          { row: 'a', col: 'x', value: 1 },
          { row: 'a', col: 'y', value: undefined },
        ]),
        null,
      );
      h.run(
        'all to 9',
        ['a', 'b', 'c'].map((row) => ({ row, col: 'x', value: 9 })),
      );
      table.set('b', 'x', 50);
      const undone = h.undo();
      assert.deepEqual(
        ['a', 'b', 'c'].map((r) => rows.get(r).x),
        [1, 50, 3],
      );
      assert.equal(
        report('Undone', undone),
        'Undone: all to 9, in 2 of 3 cells. 1 were edited by others and stay as they are.',
      );
      assert.equal(h.next().redo, 'all to 9');
      h.redo();
      assert.deepEqual(
        ['a', 'b', 'c'].map((r) => rows.get(r).x),
        [9, 50, 9],
      );
      h.undo();
      rows.delete('c');
      h.redo();
      assert.equal(rows.size, 2);
      h.run('twice', [
        { row: 'a', col: 'x', value: 5 },
        { row: 'a', col: 'x', value: 6 },
      ]);
      assert.equal(rows.get('a').x, 6);
      assert.equal(h.next().redo, null);
      table.set('a', 'x', 7);
      const none = h.undo();
      assert.match(report('Undone', none), /^twice was not changed back: all 1/);
      assert.equal(h.next().redo, null);
      assert.throws(() =>
        h.run('gone', [
          { row: 'a', col: 'x', value: 1 },
          { row: 'zz', col: 'x', value: 1 },
        ]),
      );
      assert.equal(rows.get('a').x, 7);
      assert.equal(report('Undone', { title: 't', written: [1], kept: [] }), 'Undone: t.');

      // Two people at random: a value the other one wrote is never replaced by an undo or redo.
      const random = seeded(11);
      const cells = new Map(Array.from({ length: 12 }, (_, i) => [i, { v: `start${i}`, by: 'none' }]));
      let who = 'me';
      const both = {
        has: (r) => cells.has(r),
        get: (r) => cells.get(r).v,
        set: (r, _, v) => cells.set(r, { v, by: who }),
      };
      const mine = sharedHistory(both, { most: 30 });
      let lost = 0;
      for (let n = 0; n < 1000; n++) {
        const pick = random();
        const some = Array.from({ length: 1 + Math.floor(random() * 5) }, () => Math.floor(random() * 12));
        if (pick < 0.3) {
          who = 'other';
          for (const r of some) both.set(r, 'v', `other${n}`);
          who = 'me';
        } else if (pick < 0.6)
          mine.run(
            `e${n}`,
            some.map((row) => ({ row, col: 'v', value: `me${n}` })),
          );
        else {
          const before = new Map(cells);
          if (pick < 0.85) mine.undo();
          else mine.redo();
          for (const [r, c] of before) if (c.by === 'other' && cells.get(r).v !== c.v) lost++;
        }
      }
      assert.equal(lost, 0);
    },
    async page(page, check) {
      const prices = async () => (await page.locator('td:nth-child(2)').allTextContents()).join(' ');
      await page.locator('#raise').click();
      await page.locator('#other').click();
      await page.locator('#undo').click();
      check((await prices()) === '700 420 380', `after undo: ${await prices()}`);
      check(/2 of 3 cells/.test(await said(page)), await said(page));
      await page.locator('#redo').click();
      check((await prices()) === '700 430 390', `after redo: ${await prices()}`);
      check(await page.locator('#redo').isDisabled(), 'nothing left to do again');
    },
  },
};
