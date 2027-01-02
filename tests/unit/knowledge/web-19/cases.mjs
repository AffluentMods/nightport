// What the JavaScript of each guide in web-19.json has to do, and mistakes that have to be noticed. Made-up data only.
// tests/unit/knowledge-web-19.test.ts runs this; the pages are used in a browser by tests/qa/kn19-web/check-browser.mjs.
import assert from 'node:assert/strict';

const store = (start = {}) => {
  const kept = new Map(Object.entries(start));
  return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, String(v)) };
};
const broken = {
  getItem: () => '{half',
  setItem() {
    throw new Error('full');
  },
};
/** A seeded random source, so that a failure can be repeated. */
function chance(seed) {
  let s = seed >>> 0;
  return (below) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s >>> 8) % below;
  };
}
function shuffled(list, pick) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const options = (...values) => values.map((value) => ({ value }));
const STEPS = [
  { id: 'for', ask: 'What for?', usual: 'a', changes: 'x', options: options('a', 'b') },
  { id: 'tax', ask: 'Tax?', usual: 'no', changes: 'x', options: options('no', 'yes') },
  { id: 'rate', ask: 'Rate?', usual: 20, changes: 'x', when: (a) => a.tax === 'yes', options: options(20, 10) },
];

function onboarding({ faults, firstRun, samples, hints }) {
  assert.deepEqual(faults(STEPS), []);
  assert.equal(faults([{ id: 'q', ask: 'Who? And why?', usual: 'z', options: options(1, 2, 3, 4, 5, 6) }]).length, 4);
  assert.match(faults([...STEPS, ...STEPS]).join(), /6 questions/);

  const s = store();
  let run = firstRun(STEPS, s);
  assert.deepEqual([run.view().number, run.view().of, run.view().step.id], [1, 2, 'for']);
  run.answer('b');
  run = firstRun(STEPS, s); // the window was closed and opened
  assert.deepEqual([run.view().number, run.view().answers.for], [2, 'b']);
  assert.throws(() => run.answer('maybe'), /not a choice/);
  assert.equal(run.back().step.id, 'for');
  assert.equal(run.view().answers.for, 'b');
  run.answer('b');
  assert.deepEqual([run.answer('yes').step.id, run.view().of, run.view().number], ['rate', 3, 3]);
  const end = run.answer(10);
  assert.deepEqual([end.done, end.step, end.answers], [true, null, { for: 'b', tax: 'yes', rate: 10 }]);
  assert.equal(run.back().step.id, 'rate');
  assert.equal(run.back().step.id, 'tax');
  assert.deepEqual(run.answer('no').answers, { for: 'b', tax: 'no' });
  assert.equal(run.view().done, true);
  const skipped = firstRun(STEPS, store()).skip();
  assert.deepEqual([skipped.done, skipped.answers], [true, { for: 'a', tax: 'no' }]);
  assert.equal(firstRun(STEPS, store({ 'first-run': '{"done":false}' })).view().number, 1); // kept by an older version
  assert.equal(firstRun(STEPS, broken).answer('b').answers.for, 'b');

  let list = samples.add([], [{ id: 1 }, { id: 2 }]);
  assert.equal(samples.real(list), 0);
  list = samples.edit(list, 1, { name: 'mine' });
  assert.deepEqual(samples.clear(list), [{ id: 1, name: 'mine', sample: false }]);
  assert.equal(samples.add([{ id: 9 }], [{ id: 1 }, { id: 2 }]).length, 1);

  const tip = [{ id: 'keys', after: 'menu', until: 'shortcut', text: 'Press Ctrl D' }];
  const h = hints(tip, store());
  const menu = (to, times) => Array.from({ length: times }, () => to.did('menu'));
  assert.deepEqual(menu(h, 5), [null, null, 'Press Ctrl D', 'Press Ctrl D', null]);
  const knows = hints(tip, store());
  knows.did('shortcut');
  assert.deepEqual(menu(knows, 4), [null, null, null, null]);
}

async function states({ look, bar, region }) {
  const rows = [1, 2];
  const have = { rows, total: 2, at: 0 };
  const error = new Error('x');
  const empty = { rows: [], total: 0, at: 0 };
  const going = [{}, { asking: true }, { error }, { error, online: false }, { waiting: 2 }];
  for (const h of [null, empty, { rows, total: 9, at: 0 }, have])
    for (const o of going) {
      const l = look({ have: h, now: 120_000, ...o });
      assert.ok(['shapes', 'later', 'failed', 'rows', 'empty'].includes(l.body));
      assert.equal(l.body === 'rows', !!h?.rows.length); // content is never thrown away
      if (['later', 'failed'].includes(l.body)) assert.ok(l.note);
      assert.equal(l.retry, !!o.error && o.online !== false);
    }
  assert.equal(look({ error, online: false }).body, 'later');
  assert.equal(look({}).body, 'shapes');
  assert.equal(look({ error: { say: 'Gone.', retry: false } }).note, 'Gone.');
  assert.equal(look({ error: { retry: false } }).retry, false);
  assert.equal(look({ have, now: 1000 }).note, '');
  assert.equal(
    look({ have: { ...have, total: 5 }, now: 180_000, error, waiting: 1 }).note,
    '2 of 5. From 3 min ago. Could not refresh. 1 not sent yet.',
  );
  assert.equal(look({ have, now: 7_200_000 }).note, 'From 2 h ago.');
  assert.equal(look({ have, now: -5000, error }).note, 'Could not refresh.'); // a clock that was set back

  assert.equal(bar([{}, {}]), null);
  assert.match(bar([{ waiting: 1 }, { waiting: 1 }], { online: false }), /^No connection\. 2 changes/);
  assert.match(bar([{ error }, { error }]), /does not answer/);
  assert.equal(bar([{ error }, {}]), null);
  assert.equal(bar([{ waiting: 1 }]), 'Sending 1 change.');

  const answers = [];
  const signals = [];
  let drawn = 0;
  const load = (_, signal) => {
    signals.push(signal);
    return new Promise((ok, no) => answers.push({ ok, no }));
  };
  const part = region(load, { onChange: () => drawn++, now: () => 7 });
  const first = part.ask('a');
  const second = part.ask('ab');
  assert.equal(signals[0].aborted, true);
  answers[1].ok({ rows: ['new'] });
  await second;
  const before = drawn;
  answers[0].ok({ rows: ['old'] });
  await first;
  assert.deepEqual(part.state.have, { rows: ['new'], total: 1, at: 7 });
  assert.equal(drawn, before);
  const third = part.ask('abc');
  const fourth = part.ask('abcd');
  answers[2].no(error); // the error of an older request says nothing
  await third;
  assert.deepEqual([part.state.error, part.state.asking], [null, true]);
  answers[3].no(error);
  await fourth;
  assert.deepEqual([part.state.have.rows, part.state.error, part.state.asking], [['new'], error, false]);
  void part.ask('other', { keep: false });
  assert.equal(part.state.have, null);
}

function risky({ planFor, question, holder, clickedAway }) {
  assert.deepEqual(planFor({ canUndo: true, others: 9 }), { way: 'do', undo: true });
  assert.equal(planFor({ canUndo: true, leaves: true }).way, 'ask');
  assert.equal(planFor({ canWait: true, leaves: true }).way, 'hold');
  assert.deepEqual(
    [{}, { others: 1 }, { count: 100 }].map((a) => planFor(a).readFirst),
    [false, true, true],
  );

  const photo = { verb: 'Delete', one: 'photo', lost: 'Gone.' };
  const go = 'Delete 1,200 photos';
  const many = question({ ...photo, count: 1200, others: '4 people see it.' });
  assert.deepEqual(many, { title: `${go}?`, lines: ['Gone.', '4 people see it.'], go, keep: 'Cancel' });
  assert.equal(question({ ...photo, name: 'Mill' }).title, 'Delete "Mill"?');
  assert.equal(question(photo).title, 'Delete this photo?');
  assert.throws(() => question({ verb: 'Delete', one: 'photo' }), /do not ask/);

  const timers = new Map();
  let id = 0;
  const later = (run) => {
    timers.set(++id, run);
    return id;
  };
  const h = holder({ later, never: (t) => timers.delete(t) });
  const did = [];
  const act = (n) =>
    h.hold(
      () => did.push(`real ${n}`),
      () => did.push(`back ${n}`),
    );
  const [one, two] = [act(1), act(2)];
  assert.equal(h.undo(one), true);
  assert.equal(h.undo(one), false);
  assert.equal(timers.size, 1);
  timers.get(2)();
  assert.equal(h.undo(two), false); // too late, and it says so
  act(3);
  h.flush();
  h.flush();
  assert.deepEqual(did, ['back 1', 'real 2', 'real 3']);
  assert.equal(timers.size, 0);

  const say = (kind, n, yes, ms) => Array.from({ length: n }, (_, i) => ({ kind, yes: i >= n - yes, ms }));
  const log = [
    ...say('read', 40, 39, 600),
    ...say('send', 40, 30, 600),
    ...say('slow', 40, 40, 9000),
    ...say('rare', 19, 19, 300),
    ...say('open', 60, 60, 400),
  ];
  const away = clickedAway(log).map((k) => [k.kind, k.asked, k.median]);
  assert.deepEqual(away, [
    ['open', 60, 400],
    ['read', 40, 600],
  ]);
}

const SETTINGS = [
  { id: 'a', group: 'G', label: 'Often', level: 'simple', usual: 1, words: ['schedule'] },
  { id: 'b', group: 'G', label: 'Proxy', level: 'more', usual: false, words: ['company network'] },
  { id: 'c', group: 'G', label: 'Limit', level: 'more', usual: ['x'], words: ['bandwidth'] },
  { id: 'd', group: 'G', label: 'Port', level: 'more', usual: 22, words: ['number'] },
  { id: 'e', group: 'H', label: 'Plain', level: 'simple', usual: '', words: ['w'] },
];
function simple({ layout, faults }) {
  const ids = (g) => g.rows.map((r) => r.id).join('');
  const [g, h] = layout(SETTINGS);
  assert.deepEqual([ids(g), g.button, h.button], ['a', 'More: proxy, limit, 1 other', null]);
  const [changed] = layout(SETTINGS, { values: { b: true, c: ['x'], zombie: 3 } });
  assert.deepEqual([ids(changed), changed.rows[1].changed, changed.button], ['ab', true, 'More: limit, port']);
  const [open] = layout(SETTINGS, { open: ['G'] });
  assert.deepEqual([ids(open), open.button], ['abcd', 'Show fewer']);
  assert.deepEqual(layout(SETTINGS, { query: ' Network company' }).map(ids), ['b']); // search ignores the mode
  assert.deepEqual(layout(SETTINGS, { query: 'network plain' }), []);
  assert.equal(layout(SETTINGS, { values: { b: true, c: [], d: 1 } })[0].button, null);

  assert.deepEqual(faults(SETTINGS), []);
  const one = { group: 'M', label: 'x', level: 'simple', usual: 0, words: ['x'] };
  assert.match(faults(Array.from({ length: 8 }, (_, i) => ({ ...one, id: `m${i}` }))).join(), /8 simple/);
  assert.equal(faults([{ id: 'z', group: 'Z', label: 'z', level: 'expert' }]).length, 4);
}

const COLUMNS = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, label: id, width: 100 }));
function columns({ usual, shown, resize, move, hide, freeze, place, toSave, fromSaved, isChanged }) {
  const ids = (v) =>
    shown(v)
      .map((c) => c.id)
      .join('');
  const width = (v, id) => v.columns.find((c) => c.id === id).width;
  const v = usual(COLUMNS);
  assert.deepEqual(
    [10, 130.6, 5000].map((w) => width(resize(v, 'b', w), 'b')),
    [48, 131, 800],
  );
  assert.equal(resize(v, 'b', Number.NaN), v);
  assert.equal(ids(move(v, 'a', 1)), 'bacde');
  assert.equal(ids(move(v, 'e', -2)), 'abecd');
  assert.equal(ids(move(v, 'b', 99)), 'acdeb');
  assert.equal(move(v, 'a', -1), v);
  const gap = hide(v, 'b');
  assert.equal(ids(move(gap, 'a', 1)), 'cade'); // one step is one column in sight
  assert.equal(ids(hide(move(gap, 'a', 1), 'b', false)).length, 5);

  const cold = freeze(v, 'c');
  assert.deepEqual(
    [cold, hide(cold, 'b'), hide(cold, 'e'), freeze(cold, null)].map((x) => x.frozen),
    [3, 2, 3, 0],
  );
  const one = COLUMNS.slice(1).reduce((n, c) => hide(n, c.id), v);
  assert.equal(hide(one, 'a'), one);

  assert.deepEqual(
    place(cold, 400).columns.map((c) => c.start),
    [0, 100, 200, 300, 400],
  );
  assert.deepEqual(
    [600, 400, 320, 100].map((room) => place(cold, room).frozen),
    [3, 2, 1, 0],
  );
  assert.equal(place(cold, 320).total, 500);
  assert.equal(place(resize(resize(cold, 'a', 300), 'b', 50), 400).frozen, 0);

  const mine = hide(freeze(resize(move(v, 'd', -3), 'b', 222), 'a'), 'e');
  const saved = JSON.parse(JSON.stringify(toSave(mine, COLUMNS)));
  const order = ['d', 'a', 'b', 'c', 'e'];
  assert.deepEqual(saved, { v: 1, order, widths: { b: 222 }, hidden: ['e'], frozen: 'a' });
  assert.deepEqual(fromSaved(saved, COLUMNS), mine);
  assert.equal(isChanged(mine, saved, COLUMNS), false);
  assert.equal(isChanged(resize(mine, 'a', 101), saved, COLUMNS), true);
  // One column is new at the front, one after "b", and "a" went, which was the frozen edge.
  const later = [{ id: 'n0', width: 60 }, COLUMNS[1], { id: 'n', width: 70 }, ...COLUMNS.slice(2)];
  const opened = fromSaved(saved, later);
  assert.deepEqual([ids(opened), opened.frozen, width(opened, 'b'), width(opened, 'n')], ['n0dbnc', 2, 222, 70]);
  for (const bad of [null, 3, {}, { order: 'x' }, { order: ['gone'] }]) assert.deepEqual(fromSaved(bad, COLUMNS), v);
  assert.equal(width(fromSaved({ order: ['a'], widths: { a: 'wide' } }, COLUMNS), 'a'), 48);
  const all = COLUMNS.map((c) => c.id);
  assert.equal(ids(fromSaved({ order: all, hidden: all }, COLUMNS)), 'a');
}

function printing({ plan, pageStyle, whilePrinting }) {
  const c = (id, least, key) => ({ id, least, key });
  assert.deepEqual(plan([c('a', 100), c('b', 86)]), { turn: false, parts: [['a', 'b']] });
  assert.deepEqual(plan([c('a', 100), c('b', 87)]), { turn: true, parts: [['a', 'b']] });
  const wide = plan([c('a', 100), c('k', 73, true), c('b', 100), c('d', 90)]);
  assert.deepEqual(wide, {
    turn: true,
    parts: [
      ['k', 'a', 'b'],
      ['k', 'd'],
    ],
  });
  assert.equal(plan([c('a', 190)], { width: 215.9, height: 279.4 }).turn, false); // Letter
  assert.throws(() => plan([c('k', 200, true), c('a', 100), c('b', 20)]), /a does not fit/);
  const css = pageStyle({ turn: true }, { paper: 'Letter', title: 'The "big" list' });
  assert.match(css, /size: Letter landscape/);
  assert.match(css, /content: "The \\"big\\" list"/);
  assert.match(css, /counter\(page\) " of " counter\(pages\)/);
  const win = new EventTarget();
  const did = [];
  const print = () => ['beforeprint', 'afterprint'].forEach((name) => win.dispatchEvent(new Event(name)));
  const stop = whilePrinting(win, { all: () => did.push('all'), usual: () => did.push('usual') });
  print();
  stop();
  print();
  assert.deepEqual(did, ['all', 'usual']);
}

function sideways({ waysOf, stepOf, fromStart, scrollFromStart, widerBy, isolated, along }) {
  const style = (direction, writingMode = 'horizontal-tb') => ({ direction, writingMode });
  const steps = (...s) =>
    ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].map((k) => stepOf(k, style(...s)).join()).join(' ');
  assert.equal(steps('ltr'), '0,1 0,-1 1,0 -1,0');
  assert.equal(steps('rtl'), '0,-1 0,1 1,0 -1,0');
  assert.equal(steps('ltr', 'vertical-rl'), '-1,0 1,0 0,1 0,-1');
  assert.equal(steps('ltr', 'vertical-lr'), '1,0 -1,0 0,1 0,-1');
  assert.equal(steps('ltr', 'sideways-lr'), '1,0 -1,0 0,-1 0,1');
  assert.deepEqual(waysOf(style('rtl', 'vertical-rl')), { inline: 'up', block: 'left' });
  assert.equal(stepOf('Enter', style('rtl')), null);
  assert.equal(stepOf('ArrowLeftish', style('rtl')), null);
  assert.equal(fromStart({ scrollLeft: -40 }, style('rtl')), 40);
  assert.equal(fromStart({ scrollLeft: 40 }, style('ltr')), 40);
  assert.equal(fromStart({ scrollLeft: 3 }, style('rtl')), 0); // pulled past the start
  assert.equal(fromStart({ scrollTop: 9, scrollLeft: -50 }, style('ltr', 'vertical-rl')), 9);
  const box = {};
  scrollFromStart(box, style('rtl'), 25);
  assert.deepEqual(box, { scrollLeft: -25 });
  const [a, b] = [
    { clientX: 100, clientY: 10 },
    { clientX: 70, clientY: 15 },
  ];
  const wider = [style('ltr'), style('rtl'), style('ltr', 'vertical-rl')].map((s) => widerBy(a, b, s));
  assert.deepEqual(wider, [-30, 30, 5]);
  assert.equal(isolated('a').length, 3);
  const axis = { min: 10, max: 20, width: 200 };
  assert.deepEqual([along(10, axis), along(15, axis), along(10, { ...axis, direction: 'rtl' })], [0, 100, 200]);
  assert.equal(along(5, { min: 5, max: 5, width: 9 }), 0);
}

function shared({ SharedText }) {
  const give = (to, changes) => changes.forEach((c) => to.apply(c));
  const a = new SharedText('ana');
  const base = a.insert(0, 'hello world');
  const b = new SharedText('ben');
  give(b, base.toReversed()); // the worst order
  assert.equal(`${b}`, 'hello world');
  assert.equal(b.waiting, 0);

  // Two words at the same place stay whole, in either order of names.
  for (let n = 0; n < 20; n++) {
    const two = [new SharedText(`p${n}`), new SharedText(`${n % 2 ? 'q' : 'a'}${(n * 7) % 20}`)];
    for (const t of two) give(t, base);
    const made = two.map((t, i) => t.insert(5, [' brave', ' new'][i]));
    two.forEach((t, i) => give(t, made[1 - i]));
    assert.equal(`${two[0]}`, `${two[1]}`);
    assert.ok(['hello brave new world', 'hello new brave world'].includes(`${two[0]}`), `${two[0]}`);
  }

  // One deletes what the other types into.
  const cut = a.remove(0, 6);
  const typed = b.insert(3, 'XY');
  give(b, cut);
  give(a, typed);
  assert.deepEqual([`${a}`, `${b}`], ['XYworld', 'XYworld']);

  // The same as a plain list for one person, whatever they do.
  const pick = chance(7);
  const solo = new SharedText('solo');
  const plain = [];
  for (let i = 0; i < 300; i++) {
    if (pick(3) && plain.length) {
      const [at, n] = [pick(plain.length), 1 + pick(3)];
      solo.remove(at, n);
      plain.splice(at, n);
    }
    const [at, put] = [pick(plain.length + 1), ['x', 'yz', '\u{1F600}abc'][pick(3)]];
    solo.insert(at, put);
    plain.splice(at, 0, ...put);
    assert.equal(`${solo}`, plain.join(''));
  }
  assert.equal(solo.length, plain.length);

  // Three writers, 200 changes, 50 orders, some delivered twice.
  const trio = ['a1', 'b1', 'c1'].map((n) => new SharedText(n));
  const all = [];
  while (all.length < 200) {
    const t = trio[pick(3)];
    all.push(
      ...(pick(4) || !t.length
        ? t.insert(pick(t.length + 1), 'abcdefg'.slice(0, 1 + pick(6)))
        : t.remove(pick(t.length), 1 + pick(4))),
    );
    for (const to of pick(4) ? [] : trio) {
      const some = all.filter(() => pick(2));
      give(to, some);
    }
  }
  const ends = new Set();
  for (let i = 0; i < 50; i++) {
    const copy = new SharedText(`copy${i}`);
    give(copy, JSON.parse(JSON.stringify(shuffled([...all, ...all.slice(0, 40)], pick))));
    assert.equal(copy.waiting, 0);
    ends.add(`${copy}`);
  }
  for (const t of trio) {
    give(t, all);
    ends.add(`${t}`);
  }
  assert.equal(ends.size, 1);
  assert.ok([...ends][0].length > 20);

  // After a break only what is missing goes over.
  const late = new SharedText('late');
  give(late, all.slice(0, 1));
  const need = trio[0].missing(late.have);
  assert.equal(need.length, all.length - 1);
  give(late, need);
  assert.equal(`${late}`, [...ends][0]);

  // A cursor stays behind its letter, and where the letter was.
  const c = new SharedText('cara');
  c.insert(0, 'abcd');
  const held = c.hold(3);
  c.insert(0, 'zz');
  assert.equal(c.find(held), 5);
  c.remove(4, 1);
  assert.equal(c.find(held), 4);
  assert.equal(c.find(c.hold(0)), 0);

  // From a field: the caret tells which of two equal letters is new.
  const f = new SharedText('field');
  f.insert(0, 'aa');
  const first = f.hold(1);
  f.edit('aaa', 1);
  assert.equal(f.find(first), 2); // typed in front of both
  f.edit('aaaa', 4);
  assert.equal(f.find(first), 2); // typed behind them
  f.edit('aXa', 2);
  assert.equal(`${f}`, 'aXa');
  f.edit('', 0);
  assert.equal(f.length, 0);
  assert.throws(() => f.insert(4, 'x'), RangeError);
  assert.throws(() => new SharedText(''), /name/);

  const long = new SharedText('long'); // typed straight on: a deep tree, and no recursion to overflow
  for (let i = 0; i < 20_000; i++)
    long.apply({ on: i ? `w:${i}` : '', side: 'right', char: 'x', writer: 'w', n: i + 1 });
  assert.equal(`${long}`.length, 20_000);
}

function preferences({ resolve, watch, settle }) {
  const none = { dark: false, forced: false, contrast: false, still: false };
  const dark = { ...none, dark: true };
  assert.deepEqual(resolve(none), { theme: 'light', contrast: 'usual', motion: 'full' });
  assert.equal(resolve(dark).theme, 'dark');
  assert.equal(resolve(dark, { theme: 'light' }).theme, 'light');
  assert.equal(resolve(dark, { theme: 'purple' }).theme, 'dark');
  const forced = resolve({ ...none, forced: true }, { theme: 'light' });
  assert.deepEqual(forced, { theme: 'forced', contrast: 'more', motion: 'full' });
  assert.equal(resolve({ ...none, still: true }, { motion: 'full' }).motion, 'less');
  assert.equal(resolve(none, { motion: 'less' }).motion, 'less');

  const lists = {};
  const win = Object.assign(new EventTarget(), {
    matchMedia: (ask) => (lists[ask] ??= Object.assign(new EventTarget(), { matches: false })),
  });
  const turn = (word, matches) => {
    const [, list] = Object.entries(lists).find(([ask]) => ask.includes(word));
    list.matches = matches;
    list.dispatchEvent(new Event('change'));
  };
  const elsewhere = (key) => win.dispatchEvent(Object.assign(new Event('storage'), { key }));
  const s = store({ look: '{"theme":"system"}' });
  const seen = [];
  const w = watch(win, (l) => seen.push(l.theme + (l.motion === 'less' ? '-still' : '')), { store: s });
  turn('dark', true);
  turn('dark', true); // nothing new
  turn('motion', true);
  turn('motion', false);
  w.set({ theme: 'light' });
  turn('dark', false);
  turn('dark', true);
  w.set({ theme: 'system' });
  assert.deepEqual(seen, ['light', 'dark', 'dark-still', 'dark', 'light', 'dark']);
  assert.equal(JSON.parse(s.getItem('look')).theme, 'system');
  s.setItem('look', '{"theme":"light"}');
  elsewhere('other');
  assert.equal(w.get().theme, 'dark');
  elsewhere('look');
  assert.equal(w.get().theme, 'light');
  const count = seen.length;
  w.stop();
  turn('motion', true);
  turn('motion', false);
  assert.equal(seen.length, count);
  const bad = [];
  watch(win, (l) => bad.push(l.theme), { store: broken }).set({ theme: 'light' });
  assert.deepEqual(bad, ['dark', 'light']);

  const ends = [];
  const moving = (endTime) => ({
    effect: { getComputedTiming: () => ({ endTime }) },
    finish: () => ends.push('finish'),
    cancel: () => ends.push('cancel'),
  });
  settle({ getAnimations: () => [moving(300), moving(Number.POSITIVE_INFINITY)] });
  assert.deepEqual(ends, ['finish', 'cancel']);
}

function measured({ luminance, over, contrast, reads, shown, redness, flashes }) {
  const [white, black, red, grey] = [255, 0, null, 127].map((v) => (v === null ? [255, 0, 0] : [v, v, v]));
  assert.equal(shown(contrast(black, white)), '21.00');
  const greys = [0x76, 0x77].map((v) => contrast([v, v, v], white));
  assert.deepEqual(greys.map(shown), ['4.54', '4.47']);
  assert.deepEqual(
    greys.map((r) => reads(r)),
    [true, false],
  );
  assert.equal(shown(4.499), '4.49');
  assert.equal(reads(4.4999), false);
  const large = [{ px: 24 }, { px: 19, bold: true }, { px: 19 }].map((o) => reads(3.1, o));
  assert.deepEqual(large, [true, true, false]);
  assert.deepEqual(over(white, [0, 0, 0, 0.5]), [127.5, 127.5, 127.5]);
  assert.ok(contrast([0, 0, 0, 0.5], white) < 4.5); // the bare colour code would say 21
  assert.ok(contrast(white, [white, [0, 0, 0, 0.5]]) < 4.5);

  // The published place of the sRGB red and of white in the u'v' diagram.
  const far = (c, u, v) => Math.hypot(redness(c).u - u, redness(c).v - v);
  assert.ok(far(red, 0.4507, 0.5229) < 0.001);
  assert.ok(far(white, 0.1978, 0.4683) < 0.001);
  const strong = [red, [255, 120, 120], white, black].map((c) => redness(c).strong);
  assert.deepEqual(strong, [true, false, false, false]);
  assert.ok(Math.abs(luminance(red) - luminance(grey)) < 0.01);

  const film = (a, b, rate) =>
    Array.from({ length: 180 }, (_, i) => [Math.floor((i / 60) * 2 * rate + 1e-9) % 2 ? b : a]);
  const swell = (a, b, rate) =>
    Array.from({ length: 180 }, (_, i) => {
      const share = (1 - Math.cos((i / 60) * 2 * Math.PI * rate)) / 2;
      return [a.map((v, k) => v + (b[k] - v) * share)];
    });
  const count = (frames, spot = 400_000) => flashes(frames, { fps: 60, spot });
  assert.deepEqual(count(film(black, white, 3)), { light: 3, red: 0, safe: true });
  assert.deepEqual(count(film(black, white, 4)), { light: 4, red: 0, safe: false });
  assert.deepEqual(count(film(red, grey, 5)), { light: 0, red: 5, safe: false }); // a light meter sees nothing
  assert.equal(count(film(red, black, 5)).red, 5);
  assert.equal(count(film(white, [235, 235, 235], 9)).safe, true); // both states are brighter than 0.8
  assert.equal(count(film(white, [232, 232, 232], 9)).safe, true); // over a tenth apart, and both still bright
  assert.equal(count(film([120, 120, 120], [135, 135, 135], 9)).safe, true); // under a tenth
  assert.equal(count(film(black, white, 5), 21_824).safe, true);
  assert.equal(count(film(black, white, 5), 21_825).safe, false);
  const three = film(black, white, 5).map(([c]) => [c, c, c, black]);
  assert.equal(count(three, 7_000).safe, true); // three spots of 7,000 are 21,000
  assert.equal(count(three, 7_500).safe, false);
  assert.equal(count(swell(black, white, 4)).light, 4); // a soft swell counts like a hard one
  assert.equal(count(swell(red, white, 4)).red, 4);
  assert.throws(() => flashes(film(black, white, 4), { fps: 4, spot: 9 }), /real number/);
}

/** breaks: [what stands in the guide, the mistake]. Each has to make `run` fail. */
export const cases = {
  'web/onboarding/a-first-run-for-complete-beginners': {
    run: onboarding,
    breaks: [
      ['{ ...start, ...JSON.parse(store.getItem(key)) }', 'JSON.parse(store.getItem(key)) ?? start'],
      ['at: done ? number - 1 : Math.max(0, number - 2)', 'at: Math.max(0, number - 2)'],
      ['!s.when || s.when(all)', 'true'],
      ['{ ...i, ...change, sample: false }', '{ ...i, ...change }'],
      ['|| kept.get().knows[h.id]', ''],
      ['?? 0) >= 2', '?? 0) >= 9'],
    ],
  },
  'web/ui-states/offline-old-and-partly-there': {
    run: states,
    breaks: [
      ['if (mine === newest) set({ have:', 'set({ have:'],
      ['if (mine === newest) set({ asking: false, error });', 'set({ asking: false, error });'],
      ['newest) set({ asking: false, error });', 'newest) set({ asking: false, error, have: null });'],
      ['&& age >= 0', ''],
      ['failed.length > 1 && failed.length === parts.length', 'failed.length'],
      ['!!error && !offline && error.retry !== false', '!!error'],
    ],
  },
  'web/risky-actions/undo-first-then-ask-well': {
    run: risky,
    breaks: [
      ['canUndo && !leaves', 'canUndo'],
      ['held.delete(id);', ''],
      ['never(it.timer);', ''],
      ['it?.back();', 'it?.real();'],
      ['k.median < quick', 'true'],
      ["if (!lost) throw new Error('say what is lost: if nothing is, do not ask');", ''],
    ],
  },
  'web/progressive-disclosure/simple-first-expert-within-reach': {
    run: simple,
    breaks: [
      ["s.level === 'simple' || changed ||", "s.level === 'simple' ||"],
      ['|| wanted.length > 0', ''],
      ['JSON.stringify(a) === JSON.stringify(b)', 'a === b'],
      ['wanted.every', 'wanted.some'],
      ['if (!g.behind.length) return null;', ''],
    ],
  },
  'web/data-grid/columns-people-arrange-themselves': {
    run: columns,
    breaks: [
      ['(to > from ? 1 : 0)', '0'],
      ['- (inFrozen ? 1 : 0)', ''],
      ['if (hidden && shown(view).length === 1) return view;', ''],
      ['start <= room / 2', 'at <= room / 2'],
      ['order.indexOf(before.id) + 1 : 0', 'order.length : order.length'],
      ['if (!shown(view).length) view.columns[0].hidden = false;', ''],
      ['old.indexOf(saved.frozen) + 1', 'old.indexOf(saved.frozen)'],
    ],
  },
  'web/printing/long-tables-on-paper-and-pdf': {
    run: printing,
    breaks: [
      ['across - sum(keys)', 'across'],
      ['[...ids(keys), ...p]', 'p'],
      ['content: ${JSON.stringify(title)}', 'content: "${title}"'],
      ["win.removeEventListener('beforeprint', all);", ''],
      ['if (c.least > room) throw', 'if (false) throw'],
    ],
  },
  'web/data-grid/right-to-left-and-sideways-text': {
    run: sideways,
    breaks: [
      ["direction === 'rtl' ? OTHER[inline] : inline", 'inline'],
      ["'vertical-rl': ['down', 'left']", "'vertical-rl': ['down', 'right']"],
      ['Math.max(0, box[part] * sign)', 'Math.max(0, box[part])'],
      ['? -moved : moved', '? moved : moved'],
      ['? 1 - share : share', '? share : share'],
    ],
  },
  'web/collaboration/two-people-typing-in-one-text': {
    run: shared,
    breaks: [
      ['beside.sort();', ''],
      ['if (!this.#nodes.get(before).right.length) return', 'return'],
      [
        'const order = [...this.#walk()];',
        'const order = [...this.#walk()].filter(([i, n]) => i === before || !n.gone);',
      ],
      ['c.n > have + 1 ||', ''],
      ['if (id === held) return at;', 'if (id === held && !node.gone) return at;'],
      ['now.length - caret)', 'now.length)'],
    ],
  },
  'web/system-preferences/follow-the-system-while-running': {
    run: preferences,
    breaks: [
      ["system.forced ? 'forced' : ", ''],
      ["['light', 'dark'].includes(choice.theme) ? choice.theme : null", 'choice.theme'],
      ['if (JSON.stringify(next) === now) return;', ''],
      ['(choice = read())', 'true'],
      ["system.still || choice.motion === 'less'", "(choice.motion ? choice.motion === 'less' : system.still)"],
      ['endTime === Infinity', 'endTime === 300'],
    ],
  },
  'web/contrast/contrast-and-red-flashes-measured': {
    run: measured,
    breaks: [
      ['Math.floor(ratio * 100', 'Math.round(ratio * 100'],
      ['over(...layers, text)', 'text'],
      ['&& Math.min(a.l, b.l) < 0.8', ''],
      ['if (!now) return void since.push(s);', 'if (!now) return void (since = [s]);'],
      ['t + 1 - 1e-9', 't + 1.1'],
      ['Math.floor(field / spot)', '0'],
      ['r / (r + g + b) >= 0.8', 'r / (r + g + b) >= 0.6'],
    ],
  },
};
