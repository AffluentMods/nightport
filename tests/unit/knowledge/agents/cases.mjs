// What the added code in the three guides has to do. Each case gets the functions as they stand in the guide's text.
// check.mjs runs them on replacements.json; after the hand-in, the two unit tests run them on the packs.
import assert from 'node:assert/strict';

const same = assert.deepEqual;

export const CASES = {
  async 'ai/retrieval/chunk-rank-cite'({ chunk, fuse, pickFloor, passagesFor, mayShow }) {
    // A skipped level doesn't make neighbours parents, and a # inside a block of code is no heading.
    const doc = ['# A', 'a', '### C', 'c', '### D', 'd', '```sh', '# install', 'x', '```', 'end', '## E', 'e'].join(
      '\n',
    );
    const parts = chunk({ id: 'd', text: doc });
    same(
      parts.map((p) => p.trail),
      ['A', 'A > C', 'A > D', 'A > E'],
    );
    assert.match(parts[2].text, /# install\nx\n```\nend$/);

    // Only the mark that opened a block closes it, also inside a list.
    const inner = ['# A', '  ```', '~~~', '# no', '  ```', '# B', 'b'].join('\n');
    same(
      chunk({ id: 'd', text: inner }).map((p) => p.trail),
      ['A', 'B'],
    );

    // The merged score is about places only: a good list and a hopeless one come out alike.
    same(
      fuse([
        ['good', 'b'],
        ['good', 'c'],
      ]).indexOf('good'),
      fuse([
        ['junk', 'b'],
        ['junk', 'c'],
      ]).indexOf('junk'),
    );
    // The share that can hide behind "none in n" with 95% certainty, as the guide states it.
    const hidden = (n) => Math.round((1 - 0.05 ** (1 / n)) * 100);
    same([hidden(20), hidden(60)], [14, 5]);

    const row = (score, fits) => ({ score, fits });
    const twenty = (at, fits) => Array.from({ length: 20 }, (_, i) => row(at + i / 100, fits));
    // Without an answer 0.10 to 0.29, with one 0.25 to 0.44. One of 20 may pass, so the floor is 0.29.
    const rows = [...twenty(0.1, false), ...twenty(0.25, true)];
    const got = pickFloor(rows);
    same([got.floor, got.misfitsThrough], [0.29, 0.05]);
    assert.ok(Math.abs(got.fitsStopped - 0.2) < 1e-9);
    same(pickFloor([...rows].reverse()), got);
    same(pickFloor(rows, { letThrough: 0 }).misfitsThrough, 0);
    // A score that can't tell them apart lets nobody through, and says what that costs.
    same(
      pickFloor([...twenty(0.5, false), ...twenty(0.1, true)], {
        letThrough: 0,
      }),
      {
        floor: Infinity,
        misfitsThrough: 0,
        fitsStopped: 1,
      },
    );
    assert.throws(() => pickFloor(rows.slice(1)), /needs 20/);
    assert.throws(() => pickFloor(rows.slice(0, 39)), /needs 20/);
    for (const bad of [row(NaN, true), row(undefined, false), row('0.9', true), { score: 0.5 }])
      assert.throws(() => pickFloor([...rows, bad]), /bad row/);

    same(pickFloor(rows, { letThrough: 1 }).misfitsThrough, 1);
    for (const letThrough of [true, false, '0.05', null, -0.1, -Infinity, Infinity])
      assert.throws(() => pickFloor(rows, { letThrough }), /of each kind/);
    for (const least of [true, '1', null, 0, -1, 1.5, Infinity, 2 ** 53])
      assert.throws(() => pickFloor(rows, { least }), /of each kind/);
    assert.throws(() => pickFloor([row(0.9, true), row(0.1, false)], { least: 1, letThrough: true }), /of each kind/);
    for (const bad of [{ letThrough: 1.5 }, { letThrough: NaN }, { least: NaN }, { least: 21 }])
      assert.throws(() => pickFloor(rows, bad), /of each kind/);
    assert.throws(() => pickFloor(twenty(0.1, true), { least: 0 }), /needs 0/); // one kind missing
    same(pickFloor([row(0.1, false), row(0.9, true)], { least: 1 }).floor, 0.9);

    const pages = {
      refund: [
        { id: 'a', text: 'Within 30 days.', score: 0.8 },
        { id: 'b', text: 'x', score: 0.2 },
      ],
    };
    const asked = [];
    const go = (question, again, floor = 0.5, most) =>
      passagesFor(question, {
        search: async (t) => (asked.push(t), pages[t] ?? [{ id: 'z', text: 'other', score: 0.1 }]),
        rewrite: async () => again,
        floor,
        most,
      });
    same(await go('refund', 'never'), {
      do: 'check the facts',
      passages: [pages.refund[0]],
      tried: ['refund'],
    });
    same(asked, ['refund']);
    same((await go('money back', 'refund')).tried, ['money back', 'refund']);
    same((await go('refund', '', 0.8)).passages.length, 1); // on the floor counts as fitting
    same((await go('refund', '', 0, 1)).passages.length, 1);
    asked.length = 0;
    same(await go('moon', 'planet'), {
      do: 'say it is not there',
      passages: [],
      tried: ['moon', 'planet'],
    });
    same(asked.length, 2);
    for (const nothingNew of ['moon', '', ' ', 7, null]) same((await go('moon', nothingNew)).tried, ['moon']);
    const pass = (hits, more) => passagesFor('Q', { search: async () => hits, rewrite: () => '', floor: 0.5, ...more });
    const hit = { id: 'a', text: 'unrelated', score: 0.9 };
    for (const floor of [undefined, NaN, null, '10', '0', [], -Infinity])
      await assert.rejects(pass([hit], { floor }), /bad input/);
    for (const most of [0, -1, 1.5, NaN, '5', null]) await assert.rejects(pass([hit], { most }), /bad input/);
    for (const q of ['', '  ', undefined, 7])
      await assert.rejects(passagesFor(q, { search: async () => [hit], rewrite: () => '', floor: 0 }), /bad input/);
    // Text as a score, no id, or the same id twice: the search is broken, and nothing of it is used.
    for (const score of ['2', undefined, null, NaN, Infinity])
      await assert.rejects(pass([{ ...hit, score }]), /bad hits/);
    for (const id of [undefined, null, '', ' ', 3]) await assert.rejects(pass([{ ...hit, id }]), /bad hits/);
    for (const text of [undefined, '', 5]) await assert.rejects(pass([{ ...hit, text }]), /bad hits/);
    await assert.rejects(pass([hit, { ...hit, text: 'other' }]), /bad hits/);
    await assert.rejects(pass([hit, { id: 'b', text: 'x', score: '0' }]), /bad hits/); // also when it is under the floor
    same((await pass([hit])).passages, [hit]);
    same((await pass([{ ...hit, score: -2 }], { floor: -3 })).passages.length, 1);
    same((await pass([hit], { floor: Infinity })).do, 'say it is not there'); // the floor that stops all, on purpose
    const many = Array.from({ length: 9 }, (_, i) => ({
      id: `${i}`,
      text: 'x',
      score: 1,
    }));
    const all = {
      search: async () => many,
      rewrite: async () => '',
      floor: 0.5,
    };
    same((await passagesFor('q', all)).passages.length, 5);
    const down = async () => {
      throw new Error('index is down');
    };
    await assert.rejects(passagesFor('q', { search: down, rewrite: down, floor: 0.5 }), /index is down/);

    const shown = (...citations) => mayShow({ citations }, pages.refund);
    const good = { id: 'a', quote: '30 days' };
    same([shown(good), shown(), shown(good, { id: 'a', quote: '60 days' })], [true, false, false]);
    same(shown(good, { id: 'a', quote: ' ' }), false);
    same(
      [shown({ id: 'a', quote: ' ' }), shown({ id: 'a' }), shown({ id: 'q', quote: '30 days' })],
      [false, false, false],
    );
    // Both ids missing is not a match, and neither is an id that two passages share.
    const nameless = [{ text: 'unrelated', score: 2 }];
    same(mayShow({ citations: [{ quote: 'unrelated' }] }, nameless), false);
    same(mayShow({ citations: [{ id: 'a', quote: 'unrelated' }] }, [hit]), true);
    same(mayShow({ citations: [{ id: 'a', quote: 'unrelated' }] }, [hit, { ...hit }]), false);
    same(mayShow({ citations: [good] }, []), false);
    // A missing quote isn't the word "undefined" or "null" in the passage.
    const page = [{ id: 'a', text: 'find() gives undefined or null, true', score: 1 }];
    for (const quote of [undefined, null, true]) same(mayShow({ citations: [{ id: 'a', quote }] }, page), false);
    same(mayShow({ citations: [{ id: 'a', quote: 'undefined or null' }] }, page), true);
    // A letter or two is in every text. Four characters are the least, blanks at the ends not counted.
    same(
      ['30 d', 'W', 'in', '30 ', ' 30 '].map((quote) => shown({ id: 'a', quote })),
      [true, false, false, false, false],
    );
  },

  async 'ai/parallel-agents/one-worktree-is-not-enough'({ startTry, afterTry, lane }) {
    const task = { id: 'api', files: ['api/', 'lock.json'] };
    const failed = (error, changed = ['api/a.ts']) => ({ ok: false, error, changed });
    const good = { ok: true, changed: ['api/a.ts', 'lock.json'] };
    const some = (usd, tokens) => ({ usd, tokens });
    const next = (tries, most) => afterTry(task, tries, { left: some(10, 1000), cap: some(1, 100), most });

    same(next([good]), 'merge');
    same(next([failed('x'), good]), 'merge');
    // Green and in somebody else's file is not ready to merge.
    same(next([{ ...good, changed: ['api/a.ts', 'web/b.ts'] }]), 'stop: it changed web/b.ts');
    same(next([{ ...good, changed: ['apis/a.ts'] }]), 'stop: it changed apis/a.ts');
    same(next([{ ok: true }]), 'stop: it changed ?');
    same(next([]), 'stop: it changed ?');
    // Green with nothing changed is no work to merge, and a failure that says nothing gives a new try nothing to go on.
    same(next([{ ok: true, changed: [] }]), 'stop: nothing changed');
    for (const error of [undefined, null, '', ' ']) same(next([failed(error)]), 'stop: no error text');
    // A blank path hides nothing that stands behind it, and .. leads out of the folder.
    same(next([{ ...good, changed: ['', 'package.json', ''] }]), 'stop: it changed ,package.json,');
    same(next([{ ...good, changed: ['api/a.ts', ''] }]), 'stop: it changed ');
    same(next([{ ...good, changed: ['api/../web/b.ts'] }]), 'stop: it changed api/../web/b.ts');
    same(next([{ ...good, ok: 'false', error: 'x' }]), 'retry'); // only a real true is a pass

    same(next([failed('2 tests failed')]), 'retry');
    same(next([failed('14 tests failed'), failed('2 tests failed')]), 'retry'); // that is progress
    same(
      next([failed('/a/x.ts:12:3 bad after 31 ms'), failed('/a/x.ts:90:1 bad after 1.5 s')]),
      'stop: the same error twice',
    );
    same(next([failed('/a/index.ts: not found'), failed('/b/index.ts: not found')]), 'retry'); // another file, another mistake
    same(next([failed('a'), failed('b'), failed('a')], 9), 'stop: the same error twice');
    same(next([failed('a'), failed('b'), failed('c')]), 'stop: 3 tries');
    same(next([failed('a'), failed('b')], 2), 'stop: 2 tries');

    const taken = [
      'listen EADDRINUSE: address already in use :::3000',
      'Bind for 0.0.0.0:3000 failed: port is already allocated',
      'OSError: [Errno 98] Address already in use',
      'SqliteError: database is locked',
      "Unable to create '/w/.git/index.lock': File exists.",
    ];
    for (const t of taken) {
      same(next([failed(t)]), 'repair the lane, then retry');
      same(next([failed(t), failed(t)]), 'stop: the same error twice'); // the repair didn't hold
    }

    same(next([failed('a')], NaN), 'stop: 1 tries');

    // The next cap has to fit what is left, whatever the tries before it cost.
    const plan = (left, cap) => afterTry(task, [failed('test', [])], { left, cap });
    same(plan(some(5, 100), some(5, 100)), 'retry');
    const no = 'stop: cap not covered';
    same([plan(some(4.99, 100), some(5, 100)), plan(some(5, 99), some(5, 100))], [no, no]);
    same([afterTry(task, [failed('test', [])], 0), afterTry(task, [failed('test', [])])], [no, no]);
    same(plan(some(0, 0), some(0, 0)), 'retry'); // free, and written down as free
    same(plan(some(0, 100), some(0, 100)), 'retry'); // a local model: no money, but tokens
    const wrong = [undefined, null, '1', NaN, -1, Infinity];
    for (const x of wrong) {
      same([plan(some(5, 100), some(x, 1)), plan(some(5, 100), some(1, x))], [no, no]);
      same([plan(some(x, 100), some(0, 0)), plan(some(5, x), some(0, 0))], [no, no]);
      assert.throws(() => startTry(some(5, 100), some(x, 1)), /not covered/);
    }

    // The cap is held for each call, before it is sent.
    const left = some(10, 1000);
    const first = startTry(left, some(4, 400));
    same(left, some(6, 600));
    let sent = 0;
    const costs = (usd, tokens) => async (limit) => (sent++, { value: limit.tokens, usd, tokens });
    same(await first.call(some(3, 300), costs(1, 100)), 300); // the limit reaches the call, and the rest comes back
    await assert.rejects(first.call(some(3.01, 10), costs(1, 1)), /over the cap/);
    await assert.rejects(first.call(some(1, 301), costs(1, 1)), /over the cap/);
    for (const x of wrong) await assert.rejects(first.call(some(1, x), costs(1, 1)), /over the cap/);
    same(sent, 1);
    first.close();
    first.close();
    same(left, some(9, 900));
    await assert.rejects(first.call(some(0, 0), costs(0, 0)), /over the cap/);
    // Calls at the same time can't share the same money.
    const second = startTry(left, some(2, 200));
    const both = await Promise.allSettled([1, 2, 3].map(() => second.call(some(1, 100), costs(1, 100))));
    same(
      both.map((b) => b.status),
      ['fulfilled', 'fulfilled', 'rejected'],
    );
    second.close();
    same(left, some(7, 700));
    // A call that fails or hides its bill costs the most it could, and a dead try all of its cap.
    const third = startTry(left, some(3, 300));
    await assert.rejects(
      third.call(some(1, 100), async () => Promise.reject(new Error('cut off'))),
      /cut off/,
    );
    for (const x of [undefined, '0', -5]) await third.call(some(0.5, 50), costs(x, 1));
    third.close();
    same(left, some(4.5, 450));
    startTry(left, some(4, 400)); // never closed
    same(left, some(0.5, 50));
    same(plan(left, some(1, 10)), no);
    // A bill above the promise is counted in full.
    const fourth = startTry(left, some(0.5, 50));
    await fourth.call(some(0.25, 25), costs(0.75, 75));
    await assert.rejects(fourth.call(some(0, 0), costs(0, 0)), /over the cap/);
    fourth.close();
    same(left, some(-0.25, -25));

    // A try closed while a call still runs: the call's bill then comes out of what is left.
    for (const [bill, rest] of [
      [some(0.25, 25), some(4.75, 475)],
      [some(2, 200), some(3, 300)],
      [some(undefined, 1), some(4.5, 450)],
    ]) {
      const all = some(5, 500);
      const early = startTry(all, some(1, 100));
      const running = early.call(some(0.5, 50), costs(bill.usd, bill.tokens));
      early.close();
      await running;
      same(all, rest);
    }

    // 1,000 tasks with any errors and costs: at most 3 tries, and never more than there was.
    for (let run = 0; run < 1000; run++) {
      const purse = some(6, 600);
      const cap = some(1 + (run % 4), 100 * (1 + (run % 3)));
      const tries = [];
      let says = 'retry';
      while (/retry$/.test(says)) {
        const go = startTry(purse, cap);
        await go.call(cap, costs((cap.usd * (run % 5)) / 4, (cap.tokens * (run % 3)) / 2));
        if (run % 7) go.close();
        tries.push(failed(`error ${'abcdef'[(run * 7 + tries.length * 5) % 6]}`));
        says = afterTry(task, tries, { left: purse, cap });
      }
      assert.ok(tries.length <= 3 && purse.usd >= 0 && purse.tokens >= 0);
    }
    // The last lane under Linux' own range of ports.
    const top = (n) => lane(n, 'x', { services: Array.from({ length: 20 }, (_, i) => `s${i}`) }).env.S19_PORT;
    assert.ok(Number(top(637)) < 32768 && Number(top(638)) >= 32768 - 20);
  },

  async 'custom/supply-chain/which-shipped-version-has-it'({ inRange, answer, audit }) {
    const SHA = `sha256:${'a'.repeat(64)}`;
    const OTHER = `sha256:${'b'.repeat(64)}`;
    // A sold app, unpacked: log brings zip and codec. The texts are made up, and stand for the whole licence files.
    const MIT = 'Permission is hereby granted ... Copyright A';
    const APACHE = 'Apache License Version 2.0 ...';
    const GPL = 'GNU GENERAL PUBLIC LICENSE Version 3 ...';
    const build = { version: '7', digest: SHA, files: ['app.exe', 'log.dll', 'zip.dll', 'codec.dll'] };
    const part = (name, text, ships, needs = []) => ({
      name,
      version: '2.1',
      files: [`${name}.dll`],
      needs,
      text,
      ships,
    });
    const own = { name: 'app', version: '7', files: ['app.exe'], needs: ['log'], text: 'Ours', ships: [] };
    const parts = [
      own,
      part('log', MIT, ['notice'], ['zip', 'codec']),
      part('zip', APACHE, ['text', 'NOTICE']),
      part('codec', MIT, ['notice']),
    ];
    const rule = (text, answer, ...owes) => ({ text, answer, owes, by: 'R. Reader' });
    const rulings = [
      rule('Ours', 'yes'), // it owes nothing, and an empty list says so
      rule(MIT, 'yes', 'notice'),
      rule(APACHE, 'yes', 'text', 'NOTICE'),
      rule(GPL, 'no'),
    ];
    const list = { digest: SHA, scanned: SHA, parts };
    const change = (i, more) => ({ ...list, parts: parts.map((p, n) => (n === i ? { ...p, ...more } : p)) });
    const clean = [{ release: '7', status: 'not in it' }];
    const see = (l = list, b = build, found = clean, r = rulings) => audit(b, l, found, r);

    same(see(), []); // the control: everything known, allowed and shipped with what it owes
    // The example in the guide.
    const sold = {
      ...list,
      parts: [own, parts[1], { ...parts[2], ships: ['text'] }, { ...parts[3], text: undefined }],
    };
    same(see(sold), ['hold: zip owes NOTICE', 'review: licence of codec']);
    same(see(change(3, { text: GPL })), ['hold: codec is not allowed']);
    // Whoever may share the source can allow it, and then the source has to be there.
    const open = [...rulings.slice(0, 3), rule(GPL, 'yes', 'text', 'source')];
    same(see(change(3, { text: GPL, ships: ['text'] }), build, clean, open), ['hold: codec owes source']);
    same(see(change(3, { text: GPL, ships: ['text', 'source'] }), build, clean, open), []);
    // Unknown texts, among them a label in place of the text.
    for (const text of [undefined, null, '', ' ', 'MIT', 'NOASSERTION', 'constructor', `${MIT} and more`])
      same(see(change(1, { text })), ['review: licence of log']);
    for (const bad of [{ by: ' ' }, { by: undefined }, { answer: 'Yes' }, { answer: undefined }])
      same(see(list, build, clean, [{ ...rulings[0], ...bad }, ...rulings.slice(1)]), ['review: licence of app']);
    same(see(list, build, clean, [...rulings, rule('Ours', 'no')]), ['review: licence of app']); // two people, two answers
    same(see(change(0, { text: ' ' }), build, clean, [...rulings, rule(' ', 'yes')]), ['review: licence of app']);
    // A list is an array of texts that aren't blank. Only an empty array says "nothing".
    const noList = [undefined, null, '', 'notice', 'app.exe', 0, {}, [''], [' '], [undefined], ['notice', '']];
    for (const owes of noList)
      same(see(list, build, clean, [{ ...rulings[0], owes }, ...rulings.slice(1)]), ['review: licence of app']);
    const extra = (more) =>
      see({ ...list, parts: [...parts, { ...part('more', MIT, ['notice']), files: ['app.exe'], ...more }] });
    for (const x of noList)
      for (const field of ['files', 'needs', 'ships']) same(extra({ [field]: x }), ['review: entry of more']);
    for (const files of [[], ['gone.dll'], ['app.exe', 'gone.dll']]) same(extra({ files }), ['review: entry of more']);
    for (const name of ['', ' ', undefined, 7]) same(extra({ name }), [`review: entry of ${name}`]);
    same(extra({ needs: ['zip'] }), []);
    same(extra({ ships: [] }), ['hold: more owes notice']); // an empty list is a real answer: nothing is there
    same(see(change(3, { files: 'my codec.dll' })), [
      'review: codec.dll is in no part', // part of a name is no match
      'review: entry of codec',
    ]);
    for (const files of ['app.exe', [' '], [...build.files, '']])
      assert.equal(see(list, { ...build, files })[0], 'hold: other list or scan');
    same(see({ ...list, parts: [...parts, { ...part('more', MIT, ['notice']), files: ['app.exe'] }] }), []); // built in
    // The call of the review, once as it was and once with a real digest.
    const small = (digest, name, owes) =>
      audit(
        { version: '1', digest, files: ['app'] },
        { digest, scanned: digest, parts: [{ name, files: ['app'], needs: [], text: 'MIT', ships: [] }] },
        [{ release: '1', status: 'not in it' }],
        [{ text: 'MIT', by: 'reviewer', answer: 'yes', owes }],
      );
    same(small('abc', 'a', ''), ['hold: other list or scan', 'review: licence of a']);
    same(small(SHA, 'a', ''), ['review: licence of a']);
    same(small(SHA, ' ', []), ['review: entry of  ']);
    same(small(SHA, 'a', []), []);
    // What a scan says about this release has to hold together.
    for (const why of [undefined, '', 'we think so', 'component_not_present'])
      same(see(list, build, [{ release: '7', status: 'not affected', why }]), ['hold: not affected in 7']);
    // What is in the artifact and in no part, and what a part brings along and nobody listed.
    same(see(list, { ...build, files: [...build.files, 'extra.dll'] }), ['review: extra.dll is in no part']);
    same(see({ ...list, parts: parts.slice(0, 3) }), ['review: codec.dll is in no part', 'review: log needs codec']);

    const other = ['hold: other list or scan'];
    for (const digest of [
      '',
      ' ',
      undefined,
      null,
      5,
      'unknown',
      'sha256:',
      'sha256:aa',
      `${SHA} `,
      `x${SHA}`,
      'a'.repeat(64),
    ])
      // equal on all three sides, and still no digest
      same(see({ ...list, digest, scanned: digest }, { ...build, digest }), other);
    for (const digest of [`sha1:${'0'.repeat(40)}`, `sha512:${'0f'.repeat(64)}`])
      same(see({ ...list, digest, scanned: digest }, { ...build, digest }), []);
    for (const more of [{ digest: OTHER }, { scanned: OTHER }, { scanned: undefined }])
      same(see({ ...list, ...more }), other);
    same([see(list, { ...build, version: ' ' }, []), see(list, build, [])], [other, other]);
    same(see(list, { ...build, files: [] })[0], other[0]);
    same(see(list, { ...build, version: ' ' }, [{ ...clean[0], release: ' ' }]), other);
    same(see({ ...list, parts: [] }, { ...build, files: ['a'] }), [...other, 'review: a is in no part']);

    // Advisories. VEX and licences don't answer for each other.
    const advisory = { id: 'ADV-1', name: 'log', events: [{ introduced: '2.0' }, { fixed: '2.3' }] };
    const found = (vex, version = '7') => answer(advisory, [{ version, users: 1, parts }], vex);
    const say = (status, more) => [{ id: 'ADV-1', release: '7', status, ...more }];
    const never = say('not_affected', { justification: 'vulnerable_code_not_in_execute_path' });
    same(see(list, build, found(never)), []);
    same(see(change(1, { text: GPL }), build, found(never)), ['hold: log is not allowed']);
    same(see(list, build, found()), ['hold: under investigation in 7']);
    same(see(list, build, found(say('affected'))), ['hold: affected in 7']);
    same(see(list, build, found(never, '6')), ['hold: under investigation in 6']);
    same(see(list, { ...build, version: '8' }, found(never)), ['hold: not affected in 7']);
    same(see(list, build, found(say('not_affected', { justification: 'component_not_present' }))).length, 1);
    // A backport keeps its number, and counts as fixed when the patch is named.
    same(see(list, build, found(say('fixed', { patch: 'log-2.1-fix.patch' }))), []);
    for (const patch of [undefined, '', ' ', true])
      same(found(say('fixed', { patch }))[0].status, 'under investigation');
    // The update closes the hole and brings a text nobody has judged.
    const updated = change(1, { version: '2.3', text: 'New terms' });
    const rows = answer(advisory, [{ version: '7', users: 1, parts: updated.parts }]);
    same([rows[0].status, see(updated, build, rows)], ['not in it', ['review: licence of log']]);
    assert.throws(() => see(list, build, null));

    // A version the numbers can't order is never "not in it".
    const range = [{ introduced: '1.0' }, { fixed: '2.17.1' }];
    const has = (version, events = range) => inRange(version, events);
    same(
      ['0.9', '1.0', '2.17.0', '2.17.1', '3'].map((v) => has(v)),
      [false, true, true, false, false],
    );
    for (const odd of ['1.0.1f', 'v1.20.0', '', ' ', '2.17.1-rc1', '9.x', undefined]) same(has(odd), true);
    same([has('9', []), has('9', [{ fixed: '1.0.1g' }]), has('9', [{ limit: '1' }])], [true, true, true]);
    same(
      [
        has('2', [{ last_affected: '2' }, { introduced: '0' }]),
        has('3', [{ introduced: '0' }, { last_affected: '2' }]),
      ],
      [true, false],
    );
    const holds = (name, version) =>
      answer({ ...advisory, name }, [{ version: '7', users: 1, parts: [{ name: 'Log', version }] }])[0].status;
    same(
      [holds('lOG', '2.1'), holds('log', 'v9'), holds('log', '9'), holds('logs', '2.1')],
      ['under investigation', 'under investigation', 'not in it', 'not in it'],
    );
    // Ranges that overlap can't be read in one row; ranges after each other can.
    const twice = [{ introduced: '0' }, { fixed: '3' }, { introduced: '1' }, { fixed: '2' }];
    same(has('2.5', twice), true);
    const row = [{ introduced: '0' }, { fixed: '2' }, { introduced: '3' }, { fixed: '4' }];
    same(
      ['1', '2', '3', '4'].map((v) => has(v, row)),
      [true, false, true, false],
    );
    // Half a range, one that ends before it starts, and a bound that is no number.
    for (const events of [
      [{ fixed: '2' }],
      [{ last_affected: '2' }],
      [{ introduced: '5' }, { fixed: '2' }],
      [{ introduced: '0', fixed: '' }],
      [{ introduced: '0' }, { last_affected: '2.x' }],
    ])
      same(has('3', events), true);
    same([has('3', [{ introduced: '0', fixed: '2' }]), has('1', [{ introduced: '0', fixed: '2' }])], [false, true]);
    same([holds(' log ', '2.1'), holds('log', undefined)], ['under investigation', 'under investigation']);
    const unnamed = (name) =>
      answer(advisory, [{ version: '7', users: 1, parts: [{ name, version: '2.1' }] }])[0].status;
    same(
      [unnamed(' '), unnamed(undefined), unnamed(' LOG '), unnamed('zip')],
      [...Array(3).fill('under investigation'), 'not in it'],
    );
    for (const name of ['', ' ', undefined])
      same(answer({ ...advisory, name }, [{ version: '7', users: 1, parts }])[0].status, 'under investigation');
    // Without an id nobody knows which hole the statement is about. The last statement counts.
    for (const id of ['', ' ', undefined])
      same(
        answer({ ...advisory, id }, [{ version: '7', users: 1, parts }], [{ ...never[0], id }])[0].status,
        'under investigation',
      );
    same(
      [found([...say('affected'), ...never])[0].status, found([...never, ...say('affected')])[0].status],
      ['not affected', 'affected'],
    );
    // A shorter number is the same one with zeros.
    const from = (introduced, version) => has(version, [{ introduced }]);
    same([from('1.0', '1'), from('1', '1.0.0'), from('1.0.1', '1'), from('1', '1.0.1')], [true, true, false, true]);
    same(
      [has('1.0.0', [{ introduced: '0' }, { fixed: '1' }]), has('1', [{ introduced: '0' }, { fixed: '1.0.0' }])],
      [false, false],
    );
    // An empty list has not been looked into.
    const blank = answer(advisory, [{ version: '7', users: 1, parts: [] }]);
    same([blank[0].status, see(list, build, blank)], ['no list', ['hold: no list in 7']]);
  },
};
