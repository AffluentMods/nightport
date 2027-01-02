// The guides on what a phone can do besides its screens (electron/knowledge/packs/mobile-19.json). Each JavaScript
// example is taken out of the guide as it is written there and run here. Made-up data only: no phone, no store, no
// network. In the folder mobile-19, check-kotlin.mjs compiles the Kotlin and check-dart.mjs runs the Flutter screen.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import * as React from 'react';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bundledKnowledge } from '../../../electron/knowledge/catalog';
import { READ_MAX_CHARS, searchKnowledge } from '../../../electron/knowledge/retrieve';
import { checkEntry } from '../../../electron/knowledge/schema';

const ROOT = path.join(import.meta.dirname, '../../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const LAB = path.join(ROOT, 'tests/qa/kn19-mobile');

// The everyday words of these guides, for as long as they aren't in asked.ts. The public source has no tests/qa.
vi.mock('../../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = path.join(import.meta.dirname, '../../qa/kn19-mobile/asked.json');
  const words = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>) : {};
  return { ASKED: { ...words, ...ASKED } };
});

interface Entry {
  id: string;
  title: string;
  summary: string;
  when: string;
  keywords: string[];
  body: string;
  sources: string[];
  reviewed: string;
  evidence: string;
}
const readPack = (file: string) => JSON.parse(readFileSync(path.join(PACKS, file), 'utf8')) as Entry[];
const entries = readPack('mobile-19.json');

const WIDGETS = 'mobile/home-widgets/fresh-without-running';
const SCREENS = 'mobile/watch-car-tv/one-job-per-screen';
const SCAN = 'mobile/camera-scanning/the-systems-scanner-first';
const BLUETOOTH = 'mobile/bluetooth-devices/find-once-then-reconnect';
const LOCATION = 'mobile/background-location/climb-only-as-far-as-needed';
const HEALTH = 'mobile/health-data/read-changes-not-days';
const MEDIA = 'mobile/protected-media/licence-cast-and-capture';
const FLUTTER = 'mobile/flutter-platform/widget-package-or-own-channel';
const REACT = 'mobile/react-native-platform/insets-back-and-drafts';
const SWIFT = 'mobile/swift-examples/a-screen-that-keeps-its-work';
const PANES = 'mobile/swift-examples/two-panes-swiftui-and-compose';

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const blocks = (e: Entry, language: string) =>
  [...e.body.matchAll(new RegExp(`^\`\`\`${language}\\n([\\s\\S]*?)^\`\`\`$`, 'gm'))].map((m) => m[1]!);
const used = new Set<string>();
async function code(id: string): Promise<Record<string, Any>> {
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`no guide ${id}`);
  used.add(id);
  const text = Buffer.from(blocks(entry, 'js').join('\n')).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${text}`)) as Record<string, Any>;
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
/** A seeded random source of the test's own: a number from 0 up to, not including, `below`. */
function chance(seed: number) {
  let s = seed >>> 0;
  return (below: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s / 2 ** 32) * below;
  };
}
const turns = async (n = 10) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('the pack', () => {
  it('has guides in the agreed format', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const say = (what: string) => bad.push(`${e.id}: ${what}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      const { problems } = checkEntry(e, e.id);
      if (problems.length) say(JSON.stringify(problems));
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 2 || e.sources.some((s) => !s.startsWith('https://'))) say('sources');
      const plain = e.body.replace(/^```[\s\S]*?^```$/gm, '');
      const heads = [...plain.matchAll(/^## (.+)$/gm)].map((h) => h[1]!);
      const wanted = 'Decision,Alternatives,Worked example,Failure modes,Checks,Limits, read 2026-12-31';
      if (heads.join() !== wanted) say(`parts ${heads}`);
      const part = (name: string) => plain.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      if ((part('Failure modes').match(/^- \*\*/gm) ?? []).length < 4) say('too few failure modes');
      const checks = part('Checks').match(/^- .*$/gm) ?? [];
      const own = checks.filter((c) => !/^- (Proof|Not tried): /.test(c));
      if (own.length < 4) say('too few checks');
      for (const c of own) if (!/\d/.test(c)) say(`a check without a number: ${c}`);
      if (!checks.at(-1)?.startsWith('- Not tried: ')) say('does not say what was not tried');
      if (e.body.length > READ_MAX_CHARS) say(`${e.body.length} characters are more than one read gives`);
      const words = [e.title, e.summary, e.when, e.body, ...e.keywords, ...e.sources].join('\n');
      if (/[\u2013\u2014]/.test(words)) say('a long dash');
      if (/\b[A-Z]:[\\/]|\/home\/|\/Users\//.test(words)) say('a path');
    }
    expect(bad).toEqual([]);
    expect(entries.map((e) => e.id).sort()).toEqual(
      [WIDGETS, SCREENS, SCAN, BLUETOOTH, LOCATION, HEALTH, MEDIA, FLUTTER, REACT, SWIFT, PANES].sort(),
    );
  });

  it('calls a guide tested only when its code ran, and says that no Swift was compiled', () => {
    for (const e of entries) {
      const runs = ['js', 'kotlin', 'dart'].some((l) => blocks(e, l).length);
      expect(e.evidence, e.id).toBe(runs ? 'tested' : 'source');
      expect(/^- Proof: /m.test(e.body), e.id).toBe(runs);
      if (blocks(e, 'swift').length) expect(e.body, e.id).toMatch(/not compiled/i);
    }
    expect(entries.filter((e) => e.evidence === 'source').map((e) => e.id)).toEqual([SWIFT]);
  });

  it('says nothing twice, neither here nor in another pack', () => {
    const runs = (e: Entry) => {
      const words = e.body
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^- Proof.*$/gm, ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return new Set(range(Math.max(0, words.length - 8)).map((i) => words.slice(i, i + 9).join(' ')));
    };
    const others = readdirSync(PACKS)
      .filter((f) => f.endsWith('.json') && f !== 'mobile-19.json')
      .flatMap(readPack);
    const seen = new Map<string, string>();
    for (const e of others) for (const r of runs(e)) seen.set(r, e.id);
    const twice: string[] = [];
    for (const e of entries)
      for (const r of runs(e)) {
        if (seen.has(r)) twice.push(`${e.id} and ${seen.get(r)}: ${r}`);
        seen.set(r, e.id);
      }
    expect(twice).toEqual([]);
    expect(others.filter((o) => entries.some((e) => e.id === o.id))).toEqual([]);
  });

  it.skipIf(!existsSync(LAB))('is what the entries make', () => {
    const made = spawnSync(process.execPath, [path.join(LAB, 'build.mjs'), '--check'], { encoding: 'utf8' });
    expect(made.stderr + made.stdout).toContain('up to date');
  });
});

describe.skipIf(!existsSync(LAB))('found by the words people use', () => {
  const ask = (query: string) =>
    searchKnowledge(bundledKnowledge(), { query }, { allowRoblox: false, workspaces: ['mobile'] }, new Date());
  const words = existsSync(LAB)
    ? (JSON.parse(readFileSync(path.join(LAB, 'asked.json'), 'utf8')) as Record<string, string>)
    : {};

  it('has 40 to 75 plain words for each guide, each once', () => {
    expect(Object.keys(words).sort()).toEqual(entries.map((e) => e.id).sort());
    for (const [id, line] of Object.entries(words)) {
      const list = line.split(' ');
      expect(new Set(list).size, id).toBe(list.length);
      expect(list.length, id).toBeGreaterThanOrEqual(40);
      expect(list.length, id).toBeLessThanOrEqual(75);
      expect(line, id).toMatch(/^[a-z0-9 ]+$/);
    }
  });

  it('puts each guide first for its own title', () => {
    for (const e of entries) expect(ask(e.title).hits[0]?.id, e.title).toBe(e.id);
  });

  // The first five are the questions of the audit that found these gaps (tests/qa/knowledge-lineage/findings.json).
  it.each([
    ['home screen widget that stays up to date', WIDGETS],
    ['scan a barcode with the camera', SCAN],
    ['play protected video and cast it to the tv', MEDIA],
    ['edge to edge insets in React Native', REACT],
    ['SwiftUI and Compose layout for a foldable', PANES],
    ['my widget shows yesterday and only changes when I open the app', WIDGETS],
    ['should we make an apple watch app too', SCREENS],
    ['can my app run on the screen in the car', SCREENS],
    ['the qr code reader opens the wrong page', SCAN],
    ['the heart rate strap disconnects and never connects again', BLUETOOTH],
    ['our app finds the scale on android but not on iphone', BLUETOOTH],
    ['the run stops being recorded when the screen goes off', LOCATION],
    ['google rejected my app because of background location', LOCATION],
    ['remind me when I arrive at the supermarket', LOCATION],
    ['steps are counted twice from watch and phone', HEALTH],
    ['read sleep and weight from apple health', HEALTH],
    ['the film is black on the big screen', MEDIA],
    ['stop people from recording the screen in my video app', MEDIA],
    ['which flutter package for bluetooth and do I need my own channel', FLUTTER],
    ['flutter text field is hidden by the keyboard and the draft is lost', FLUTTER],
    ['react native back button closes the app and the text is gone', REACT],
    ['swiftui example that saves a draft when the app goes to the background', SWIFT],
    ['list and detail side by side on iphone duo', PANES],
    ['expo app has an empty strip above the header', REACT],
    // Asked after the words of the guides were settled, which were not changed for them.
    ['how often may a widget update itself', WIDGETS],
    ['is it worth building a version for android tv', SCREENS],
    ['read the ean number from a box of cereal', SCAN],
    ['app must find a temperature sensor nearby without asking for location', BLUETOOTH],
    ['google play wants a declaration for precise location', LOCATION],
    ['sync workouts from garmin through health connect', HEALTH],
    ['do we need widevine for our yoga lessons', MEDIA],
    ['record a voice memo while the phone is locked', MEDIA],
    ['call kotlin code from dart', FLUTTER],
    ['how do I keep form text in swiftui', SWIFT],
    ['what happens to my open page when the foldable is closed', PANES],
  ])('%s', (question, id) => {
    expect(ask(question).hits[0]?.id).toBe(id);
  });

  // Close by, but another guide's job. None of ours may push in front.
  it.each([
    ['draw behind the system bars without hiding anything'],
    ['place a dialog so it does not cross the hinge'],
    ['should I use flutter or react native or go native'],
    ['when should my app ask for a permission'],
    ['upload a file in the background and carry on after the process was killed'],
    ['buttons on a notification that work without opening the app'],
    ['music keeps playing with the screen off and lock screen controls'],
    ['the keyboard covers the text field in compose'],
    ['what do I declare in the privacy manifest'],
    ['reduce the start time of my app'],
  ])('leaves alone: %s', (question) => {
    const first = ask(question).hits[0]?.id;
    expect(first).toBeTruthy();
    expect(entries.map((e) => e.id)).not.toContain(first);
  });
});

describe('home screen widgets', () => {
  it('never shows a value before it is true, and keeps the distance', async () => {
    const { timeline } = await code(WIDGETS);
    for (const seed of range(200)) {
      const pick = chance(seed + 1);
      const now = 1_000 * HOUR;
      const changes = range(Math.floor(pick(60))).map((i) => ({ at: now + pick(DAY) - HOUR, value: i }));
      const savedAt = now - pick(3 * HOUR);
      const made = timeline({ now, value: 'start', savedAt, changes, staleAfter: 2 * HOUR });
      const inOrder = [...changes].sort((a, b) => a.at - b.at);
      const truth = (at: number) => inOrder.filter((c) => c.at <= at).at(-1)?.value ?? 'start';
      expect(made.entries.length).toBeLessThanOrEqual(40);
      expect(made.entries[0].at).toBe(now);
      for (const [i, e] of made.entries.entries()) {
        expect(e.value).toBe(truth(e.at));
        expect(e.old).toBe(e.at >= savedAt + 2 * HOUR);
        if (i) expect(e.at - made.entries[i - 1].at).toBeGreaterThanOrEqual(5 * MIN);
      }
      expect(made.askAgainAt).toBeGreaterThan(now);
    }
  });

  it('says that data is old without the app running', async () => {
    const { timeline } = await code(WIDGETS);
    const made = timeline({ now: 0, value: 'x', savedAt: 0, staleAfter: HOUR });
    expect(made.entries.map((e: Any) => [e.at, e.old])).toEqual([
      [0, false],
      [HOUR, true],
    ]);
    expect(() => timeline({ now: 0, value: 'x', savedAt: 0, staleAfter: 1 })).toThrow(RangeError);
  });

  it('always has something to draw, and nothing private on the lock screen', async () => {
    const { face } = await code(WIDGETS);
    const entry = { value: 'Dentist', savedAt: 5, old: false };
    expect(face(entry, { signedIn: false }).kind).toBe('invite');
    expect(face(null, { signedIn: true }).kind).toBe('empty');
    expect(JSON.stringify(face(entry, { signedIn: true, locked: true, secret: true }))).not.toContain('Dentist');
    expect(face(entry, { signedIn: true, locked: true, secret: false }).text).toBe('Dentist');
    expect(face({ ...entry, old: true }, { signedIn: true }).kind).toBe('old');
  });
});

describe('watch, car and tv', () => {
  it('gives each job the screens that fit', async () => {
    const { place } = await code(SCREENS);
    expect(place({ name: 'timer', seconds: 3, running: true })).toMatchObject({
      watch: 'ongoing activity',
      tv: 'leave out',
    });
    expect(place({ name: 'next step', seconds: 4 }).watch).toBe('tile or complication');
    expect(place({ name: 'write', seconds: 20, typing: true, together: true })).toMatchObject({
      watch: 'phone',
      tv: 'leave out',
      car: { android: 'leave out', apple: 'leave out' },
    });
    expect(place({ name: 'radio', seconds: 30, kind: 'audio' }).car).toEqual({ android: 'driving', apple: 'driving' });
    expect(place({ name: 'film', seconds: 5000, kind: 'video', together: true })).toMatchObject({
      car: { android: 'parked', apple: 'parked' },
      tv: 'tv app',
    });
    expect(() => place({ name: 'x' })).toThrow('x');
  });

  it('finds what the remote cannot reach', async () => {
    const { focusProblems } = await code(SCREENS);
    const moves = { a: { right: 'b' }, b: { left: 'a', down: 'c' }, c: {} };
    expect(focusProblems({ start: 'a', items: ['a', 'b', 'c', 'd'], moves })).toEqual([
      'd: no arrow leads there',
      'c: no way back',
    ]);
    expect(focusProblems({ start: 'a', items: ['a', 'b'], moves: { a: { right: 'b' }, b: { left: 'a' } } })).toEqual(
      [],
    );
    expect(focusProblems({ start: 'a', items: ['a'], moves: { a: { up: 'ghost' } } })[0]).toContain('invisible');
    expect(focusProblems({ start: 'z', items: ['a'], moves: {} })).toHaveLength(1);
  });
});

describe('scanning', () => {
  it('takes a code after two equal readings, once while it is in view', async () => {
    const { makeReader } = await code(SCAN);
    const read = makeReader();
    expect(read('A', 0)).toBeNull();
    expect(read('B', 50)).toBeNull(); // a misreading in between
    expect(read('A', 100)).toBeNull();
    expect(read('A', 150)).toBe('A');
    for (const t of range(50)) expect(read('A', 200 + t * 100)).toBeNull();
    expect(read('A', 7000)).toBeNull();
    expect(read('A', 7050)).toBe('A'); // it was gone for more than 1.5 seconds
    expect(read(null, 7100)).toBeNull();
  });

  it('knows a wrong digit in a product number', async () => {
    const { productNumber } = await code(SCAN);
    const good = '4006381333931';
    expect(productNumber(good)).toBe('04006381333931');
    expect(productNumber('09520123456788')).toBe('09520123456788');
    expect(productNumber('036000291452')).toBe('00036000291452');
    for (const i of range(13))
      for (const d of '0123456789') {
        const text = good.slice(0, i) + d + good.slice(i + 1);
        expect(productNumber(text) !== null, text).toBe(text === good);
      }
    for (const text of ['', '123', `${good} `, '123456789']) expect(productNumber(text)).toBeNull();
  });

  it('opens nothing by itself', async () => {
    const { meaning } = await code(SCAN);
    const kind = (text: string) => meaning(text, ['example.com']).kind;
    expect(kind('https://example.com/table/4')).toBe('ours');
    for (const text of [
      'https://example.com.evil.test/',
      'https://evil.test/example.com',
      'https://sub.example.com/',
      'https://examp\u043be.com/',
    ])
      expect(kind(text), text).toBe('ask before opening');
    for (const text of [
      'javascript:alert(1)',
      'http://example.com/',
      'https://example.com@evil.test/',
      'https://example.com\u202e/gpj',
      'tel:123',
      '',
      `https://example.com/${'a'.repeat(2000)}`,
    ])
      expect(kind(text), text).toBe('refused');
    expect(kind('4006381333932')).toBe('misread');
    expect(meaning('https://id.gs1.org/01/09520123456788/10/AB', [])).toEqual({
      kind: 'product',
      gtin: '09520123456788',
    });
    expect(meaning('Shelf 7', [])).toEqual({ kind: 'text', text: 'Shelf 7' });
  });
});

describe('bluetooth', () => {
  const run = (step: Any, start: Any, events: Any[]) => {
    let state = start;
    const todo: Any[] = [];
    for (const e of events) {
      const [next, actions] = step(state, e);
      state = next;
      todo.push(...actions);
    }
    return { state, todo };
  };

  it('tries again three times, then waits for the device to come near', async () => {
    const { step, start } = await code(BLUETOOTH);
    const events: Any[] = [{ type: 'want' }, { type: 'picked', device: 'band' }];
    for (const n of [1, 2, 3]) events.push({ type: 'dropped', attempt: n }, { type: 'waited', attempt: n });
    events.push({ type: 'dropped', attempt: 4 });
    const { state, todo } = run(step, start, events);
    const how = todo.filter((t) => t[0] === 'connect').map((t) => t[3]);
    expect(how).toEqual(['direct', 'direct', 'direct', 'direct', 'patient']);
    expect(todo.filter((t) => t[0] === 'wait').map((t) => t[2])).toEqual([1000, 5000, 15000]);
    expect(state.link).toBe('waiting');
    expect(step(state, { type: 'ready', attempt: 5 })[0]).toMatchObject({ link: 'ready', tries: 0 });
  });

  it('ignores an old answer and one that comes after the end', async () => {
    const { step, start } = await code(BLUETOOTH);
    const { state } = run(step, start, [
      { type: 'picked', device: 'band' },
      { type: 'want' },
      { type: 'dropped', attempt: 1 },
      { type: 'waited', attempt: 1 },
    ]);
    expect(step(state, { type: 'ready', attempt: 1 })).toEqual([state, []]);
    const off = step(state, { type: 'unwant' })[0];
    expect(off.link).toBe('none');
    for (const type of ['ready', 'dropped', 'waited']) expect(step(off, { type, attempt: 2 })).toEqual([off, []]);
    expect(() => step(off, { type: 'typo' })).toThrow('typo');
  });

  it('never holds two links, whatever happens in whatever order', async () => {
    const { step, start } = await code(BLUETOOTH);
    const types = ['want', 'picked', 'unwant', 'ready', 'dropped', 'waited', 'bond lost', 'radio off', 'radio on'];
    for (const seed of range(300)) {
      const pick = chance(seed + 7);
      let state = start;
      const open = new Set<number>();
      for (let i = 0; i < 60; i++) {
        const type = types[Math.floor(pick(types.length))]!;
        const own = ['ready', 'dropped', 'waited', 'bond lost'].includes(type);
        const attempt = Math.max(0, state.attempt - Math.floor(pick(2)));
        const [next, todo] = step(state, { type, device: 'band', ...(own && { attempt }) });
        for (const [what, n] of todo) {
          if (what === 'connect') open.add(n);
          if (what === 'close') open.delete(n);
        }
        state = next;
        expect(open.size).toBeLessThanOrEqual(1);
        expect(open.size === 1).toBe(['connecting', 'waiting', 'ready'].includes(state.link));
        if (open.size) expect(state.want && state.radio).toBe(true);
      }
    }
  });

  it('asks the device one thing at a time, and gives up on a silent one', async () => {
    const { makeQueue } = await code(BLUETOOTH);
    const begun: string[] = [];
    let ring = () => {};
    let stuck = 0;
    const queue = makeQueue((op: string) => (begun.push(op), op !== 'refused'), {
      later: (f: () => void) => ((ring = f), 1),
      cancel: () => {},
      onStuck: () => stuck++,
    });
    const results = ['a', 'refused', 'b', 'c', 'd'].map((op) => queue.add(op).catch((e: Error) => e.message));
    expect(begun).toEqual(['a']);
    queue.done(null, 1);
    await turns();
    expect(begun).toEqual(['a', 'refused', 'b']);
    queue.done(new Error('status 5'));
    await turns();
    expect(begun.at(-1)).toBe('c');
    ring(); // no answer to c
    expect(await Promise.all(results)).toEqual([1, 'refused', 'status 5', 'no answer', 'no answer']);
    expect(stuck).toBe(1);
    queue.done(null, 'late'); // must not count for the next one
    const next = queue.add('e');
    queue.done(null, 'e');
    expect(await next).toBe('e');
  });
});

describe('location', () => {
  it('asks for the background only where the app is not open', async () => {
    const { access } = await code(LOCATION);
    const background = (when: string) => access({ when, precise: true }).android.includes('ACCESS_BACKGROUND_LOCATION');
    expect(['tap', 'open', 'started'].map(background)).toEqual([false, false, false]);
    expect(['place', 'always'].map(background)).toEqual([true, true]);
    expect(access({ when: 'open' }).android).toEqual(['ACCESS_COARSE_LOCATION']);
    for (const when of ['tap', 'open', 'started', 'place', 'always']) {
      const { android, forms } = access({ when, precise: true });
      expect(android.includes('ACCESS_FINE_LOCATION')).toBe(forms.includes('Play: precise location'));
    }
    expect(() => access({ when: 'sometimes' })).toThrow('sometimes');
  });

  it('measures distances', async () => {
    const { metres } = await code(LOCATION);
    expect(Math.abs(metres({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }) - 111_195)).toBeLessThan(10);
    expect(metres({ lat: 10, lon: 179.999 }, { lat: 10, lon: -179.999 })).toBeLessThan(300);
  });

  it('nobody reaches a place left out without leaving the circle first', async () => {
    const { metres, watchList } = await code(LOCATION);
    let circles = 0;
    for (const seed of range(150)) {
      const pick = chance(seed + 3);
      const here = { lat: 48 + pick(1), lon: 11 + pick(1) };
      const places = range(1 + Math.floor(pick(60))).map((i) => ({
        id: `p${i}`,
        lat: 48 + pick(1),
        lon: 11 + pick(1),
        radius: 50 + pick(400),
      }));
      const { watch, again, late } = watchList(places, here, 20);
      expect(watch.length + (again ? 1 : 0)).toBeLessThanOrEqual(20);
      expect(Boolean(again)).toBe(places.length > 20);
      if (!again || late) continue;
      circles++;
      const out = places.filter((p) => !watch.some((w: Any) => w.id === p.id));
      for (const p of out) expect(metres(here, p) - Math.max(p.radius, 150)).toBeGreaterThan(again.radius);
    }
    expect(circles).toBeGreaterThan(20);
  });

  it('says when places lie too close together', async () => {
    const { watchList } = await code(LOCATION);
    const close = range(30).map((i) => ({ id: `${i}`, lat: 48 + i / 100_000, lon: 11, radius: 100 }));
    expect(watchList(close, { lat: 48, lon: 11 }, 20)).toMatchObject({ late: true });
    expect(() => watchList(close, { lat: 48, lon: 11 }, 1)).toThrow(RangeError);
  });
});

describe('health data', () => {
  /** A made-up health store that keeps a log, gives pages of two and forgets old tokens. */
  function system() {
    const log: Any[] = [];
    const records = new Map<string, Any>();
    let oldest = 0;
    return {
      records,
      put(r: Any) {
        records.set(r.id, r);
        log.push({ record: r });
      },
      remove(id: string) {
        records.delete(id);
        log.push({ deleted: true, id });
      },
      forget: () => (oldest = log.length + 1),
      newToken: async () => log.length,
      async changes(token: number) {
        if (token < oldest) return { expired: true };
        const page = log.slice(token, token + 2);
        return { changes: page, next: token + page.length, more: token + page.length < log.length };
      },
      readAll: async (_kind: string, from: number) => [...records.values()].filter((r) => r.at >= from),
    };
  }
  function copy() {
    const rows = new Map<string, Any>();
    let token: number | null = null;
    return {
      rows,
      broken: false,
      token: async () => token,
      async commit(_kind: string, { token: next, put, drop, since }: Any) {
        if (this.broken) throw new Error('disk full');
        if (since !== undefined) for (const [id, r] of rows) if (r.at >= since) rows.delete(id);
        for (const r of put) rows.set(r.id, r);
        for (const id of drop) rows.delete(id);
        token = next;
      },
    };
  }
  const now = 100 * DAY;
  const record = (id: string, steps = 10, source = 'watch') => ({ id, steps, source, at: now - DAY });

  it('follows every change, and the second run changes nothing', async () => {
    const { pull } = await code(HEALTH);
    for (const seed of range(60)) {
      const pick = chance(seed + 11);
      const client = system();
      const store = copy();
      for (let round = 0; round < 8; round++) {
        for (let i = Math.floor(pick(9)); i > 0; i--) {
          const n = Math.floor(pick(12));
          // An id belongs to one app for good: the first three are ours.
          if (pick(3) < 1) client.remove(`r${n}`);
          else client.put(record(`r${n}`, Math.floor(pick(1000)), n < 3 ? 'me' : 'watch'));
        }
        if (pick(5) < 1) client.forget();
        const again = { client, store, kind: 'steps', me: 'me', now };
        await pull(again);
        const wanted = [...client.records.values()].filter((r) => r.source !== 'me');
        expect([...store.rows.values()].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
          wanted.sort((a, b) => a.id.localeCompare(b.id)),
        );
        if (await client.changes((await store.token())!).then((p: Any) => p.expired)) continue;
        expect(await pull(again)).toEqual({ mode: 'changes', put: 0, dropped: 0 });
      }
    }
  });

  it('misses nothing that arrives during the first read', async () => {
    const { pull } = await code(HEALTH);
    const client = system();
    const store = copy();
    client.put(record('a'));
    const read = client.readAll;
    client.readAll = async (kind, from) => {
      const all = await read(kind, from);
      client.put(record('b')); // just after the picture was taken
      return all;
    };
    await pull({ client, store, kind: 'steps', me: 'me', now });
    await pull({ client, store, kind: 'steps', me: 'me', now });
    expect([...store.rows.keys()]).toEqual(['a', 'b']);
  });

  it('a failed write keeps the old token, so nothing is lost', async () => {
    const { pull } = await code(HEALTH);
    const client = system();
    const store = copy();
    await pull({ client, store, kind: 'steps', me: 'me', now });
    client.put(record('a'));
    store.broken = true;
    await expect(pull({ client, store, kind: 'steps', me: 'me', now })).rejects.toThrow('disk full');
    store.broken = false;
    await pull({ client, store, kind: 'steps', me: 'me', now });
    expect(store.rows.has('a')).toBe(true);
  });

  it('notices a deletion although the token was too old', async () => {
    const { pull } = await code(HEALTH);
    const client = system();
    const store = copy();
    client.put(record('a'));
    client.put(record('b'));
    await pull({ client, store, kind: 'steps', me: 'me', now });
    client.remove('a');
    client.forget();
    expect(await pull({ client, store, kind: 'steps', me: 'me', now })).toMatchObject({ mode: 'all' });
    expect([...store.rows.keys()]).toEqual(['b']);
  });

  it('never turns missing into zero', async () => {
    const { dayText } = await code(HEALTH);
    expect(dayText({ total: 0, platform: 'ios', unit: 'steps' })).toBe('0 steps');
    expect(dayText({ total: 1234.4, platform: 'android', granted: true, unit: 'steps' })).toBe('1,234 steps');
    for (const platform of ['ios', 'android'])
      expect(dayText({ total: null, platform, unit: 'steps' })).not.toMatch(/\d/);
    expect(dayText({ total: null, platform: 'ios', unit: 'steps' })).toContain('Health app');
    expect(dayText({ total: null, platform: 'android', granted: false, unit: 'steps' })).toContain('No access');
  });
});

describe('protected media', () => {
  const offer = (format: string, drm: string | null) => ({
    format,
    drm,
    url: `https://media.example.com/film.${format}`,
    licenceUrl: drm && 'https://licence.example.com/v1',
  });
  const film = {
    id: 'f1',
    mustProtect: true,
    offers: [offer('dash', 'widevine'), offer('hls', 'fairplay'), offer('hls', null)],
  };

  it('never falls back to an open copy of a protected film', async () => {
    const { offerFor } = await code(MEDIA);
    expect(offerFor('apple', film).drm).toBe('fairplay');
    expect(offerFor('android', film).drm).toBe('widevine');
    expect(
      offerFor('apple', { mustProtect: true, offers: [offer('hls', null), offer('dash', 'widevine')] }),
    ).toBeNull();
    expect(offerFor('apple', { mustProtect: false, offers: [offer('hls', null)] }).drm).toBeNull();
    expect(() => offerFor('fridge', film)).toThrow('fridge');
  });

  it('gives the tv only what it can use', async () => {
    const { forTheTv } = await code(MEDIA);
    const asked: string[][] = [];
    const ticket = async (...a: string[]) => (asked.push(a), 'short');
    expect(await forTheTv({ film, position: 61.9, ticket })).toEqual({
      ok: true,
      load: {
        url: 'https://media.example.com/film.dash',
        type: 'application/dash+xml',
        startAt: 61,
        licence: { url: 'https://licence.example.com/v1', ticket: 'short' },
        subtitles: [],
      },
    });
    expect(asked).toEqual([['f1', 'cast']]);
    for (const url of [
      'http://media.example.com/a',
      'https://192.168.1.4/a',
      'https://172.20.0.1/a',
      'https://nas/a',
      'https://tv.local/a',
      'https://me:pw@media.example.com/a',
    ]) {
      const wrong = { ...film, offers: [{ ...offer('dash', 'widevine'), url }] };
      await expect(forTheTv({ film: wrong, position: 0, ticket }), url).rejects.toThrow('reach');
    }
    const appleOnly = { ...film, offers: [offer('hls', 'fairplay')] };
    expect(await forTheTv({ film: appleOnly, position: 0, ticket })).toMatchObject({ ok: false });
    expect(asked).toHaveLength(1); // no right was asked for a film that can't be sent
    const open = { id: 'f2', mustProtect: false, offers: [offer('hls', null)] };
    expect((await forTheTv({ film: open, position: -3, ticket })).load).toMatchObject({ licence: null, startAt: 0 });
  });

  it('comes back to the right place, and pauses while recorded', async () => {
    const { backHere, whileCaptured } = await code(MEDIA);
    expect(backHere({ sentFrom: 60, lastFromTv: 300, length: 5000 })).toBe(300);
    for (const lastFromTv of [0, -1, Number.NaN, null, undefined, Infinity])
      expect(backHere({ sentFrom: 60, lastFromTv, length: 5000 })).toBe(60);
    expect(backHere({ sentFrom: 60, lastFromTv: 9000, length: 5000 })).toBe(5000);
    expect(whileCaptured({ captured: true, mustProtect: true })).toMatchObject({ play: false });
    expect(whileCaptured({ captured: true, mustProtect: false })).toEqual({ play: true, say: null });
  });
});

describe('react native', () => {
  it('uses each side once', async () => {
    const { edges } = await code(REACT);
    const insets = { top: 40, bottom: 24, left: 0, right: 30 };
    expect(edges({ insets })).toEqual({ paddingTop: 40, paddingBottom: 24, paddingLeft: 0, paddingRight: 30 });
    const inside = edges({ insets, header: true, tabs: true });
    expect(inside).toMatchObject({ paddingTop: 0, paddingBottom: 0, paddingRight: 30 });
    expect(edges({ insets, typing: true }).paddingBottom).toBe(0);
  });

  function writer() {
    const calls: { text: string; end: () => void }[] = [];
    return { calls, write: (text: string) => new Promise<void>((end) => calls.push({ text, end })) };
  }

  it('writes one after the other, never the same twice, and the last text wins', async () => {
    const { makeDraft } = await code(REACT);
    const { calls, write } = writer();
    let ring = () => {};
    const draft = makeDraft({ first: 'a', write, later: (f: () => void) => ((ring = f), 1), cancel: () => {} });
    expect(await draft.flush()).toBe(true);
    expect(calls).toHaveLength(0);
    draft.type('ab');
    ring();
    await turns();
    draft.type('abc');
    const all = draft.flush();
    await turns();
    expect(calls.map((c) => c.text)).toEqual(['ab']);
    calls[0]!.end();
    await turns();
    expect(calls.map((c) => c.text)).toEqual(['ab', 'abc']);
    calls[1]!.end();
    expect(await all).toBe(true);
    expect(draft.get()).toEqual({ text: 'abc', state: 'saved' });
  });

  it('notices when the old text is typed again while a write is under way', async () => {
    const { makeDraft } = await code(REACT);
    const { calls, write } = writer();
    let ring = () => {};
    const draft = makeDraft({ first: 'a', write, later: (f: () => void) => ((ring = f), 1), cancel: () => {} });
    draft.type('ab');
    void draft.flush();
    await turns();
    draft.type('a');
    calls[0]!.end();
    await turns();
    expect(draft.get().state).toBe('open'); // 'ab' is on the disk now, so 'a' is not
    ring();
    await turns();
    calls[1]!.end();
    await turns();
    expect(calls.map((c) => c.text)).toEqual(['ab', 'a']);
    expect(draft.get().state).toBe('saved');
  });

  // React Native isn't installed here. The screen of the guide runs with the real React on small stand-ins for the parts
  // it uses, so this shows its logic and its distances, not how a phone draws it.
  const require = createRequire(import.meta.url);
  const open: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const end of open.splice(0)) await end();
  });

  async function screen(draft: Any, props: Any = {}) {
    (globalThis as Any).IS_REACT_ACT_ENVIRONMENT = true;
    const tsx = blocks(entries.find((e) => e.id === REACT)!, 'tsx')[0]!;
    const { outputText, diagnostics } = ts.transpileModule(tsx, {
      reportDiagnostics: true,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    });
    expect(diagnostics).toEqual([]);
    const heard = new Map<string, Set<(v?: Any) => Any>>();
    const listen = (name: string, f: (v?: Any) => Any) => {
      if (!heard.has(name)) heard.set(name, new Set());
      heard.get(name)!.add(f);
      return { remove: () => heard.get(name)!.delete(f) };
    };
    const parts = ['KeyboardAvoidingView', 'Pressable', 'ScrollView', 'Text', 'TextInput', 'View'];
    const modules: Record<string, Any> = {
      'react-native': {
        ...Object.fromEntries(parts.map((p) => [p, p])),
        AppState: { addEventListener: listen },
        BackHandler: { addEventListener: listen },
        Keyboard: { addListener: listen },
      },
      'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 40, bottom: 24, left: 0, right: 0 }) },
      './draft': await code(REACT),
    };
    const made: { exports: Any } = { exports: {} };
    const load = (name: string) => modules[name] ?? require(name);
    new Function('require', 'module', 'exports', outputText)(load, made, made.exports);

    // The smallest host for React: a tree of plain objects. The reconciler comes with ink, a part of Electron Forge.
    const Reconciler = require('react-reconciler') as Any;
    const { DefaultEventPriority } = require('react-reconciler/constants') as Any;
    const drop = (from: Any, child: Any) => {
      const at = from.children.indexOf(child);
      if (at >= 0) from.children.splice(at, 1);
    };
    const add = (to: Any, child: Any) => {
      drop(to, child);
      to.children.push(child);
    };
    const before = (to: Any, child: Any, next: Any) => {
      drop(to, child);
      to.children.splice(to.children.indexOf(next), 0, child);
    };
    const nothing = () => null;
    let priority = 0;
    const host = Reconciler({
      supportsMutation: true,
      isPrimaryRenderer: true,
      noTimeout: -1,
      scheduleTimeout: setTimeout,
      cancelTimeout: clearTimeout,
      supportsMicrotasks: true,
      scheduleMicrotask: queueMicrotask,
      NotPendingTransition: null,
      HostTransitionContext: React.createContext(null),
      getPublicInstance: (i: Any) => i,
      getRootHostContext: () => ({}),
      getChildHostContext: (c: Any) => c,
      prepareForCommit: nothing,
      resetAfterCommit: nothing,
      preparePortalMount: nothing,
      createInstance: (type: string, p: Any) => ({ type, props: p, children: [] }),
      createTextInstance: (text: string) => ({ text }),
      appendInitialChild: add,
      appendChild: add,
      appendChildToContainer: add,
      insertBefore: before,
      insertInContainerBefore: before,
      removeChild: drop,
      removeChildFromContainer: drop,
      clearContainer: (c: Any) => void (c.children.length = 0),
      finalizeInitialChildren: () => false,
      shouldSetTextContent: () => false,
      commitUpdate: (i: Any, _type: string, _old: Any, p: Any) => void (i.props = p),
      commitTextUpdate: (i: Any, _old: string, text: string) => void (i.text = text),
      detachDeletedInstance: nothing,
      getInstanceFromNode: nothing,
      beforeActiveInstanceBlur: nothing,
      afterActiveInstanceBlur: nothing,
      prepareScopeUpdate: nothing,
      getInstanceFromScope: nothing,
      setCurrentUpdatePriority: (p: number) => void (priority = p),
      getCurrentUpdatePriority: () => priority,
      resolveUpdatePriority: () => priority || DefaultEventPriority,
      resetFormInstance: nothing,
      requestPostPaintCallback: nothing,
      shouldAttemptEagerTransition: () => false,
      trackSchedulerEvent: nothing,
      resolveEventType: nothing,
      resolveEventTimeStamp: () => -1.1,
      maySuspendCommit: () => false,
      preloadInstance: () => true,
      startSuspendingCommit: nothing,
      suspendInstance: nothing,
      waitForCommitToBeReady: nothing,
    });
    const root = { children: [] as Any[] };
    const fail = (e: unknown) => {
      throw e;
    };
    const container = host.createContainer(root, 1, null, false, null, '', fail, fail, fail, nothing);
    const draw = (element: Any) => React.act(async () => void host.updateContainer(element, container, null, null));
    await draw(React.createElement(made.exports.NoteScreen, { draft, leave: () => {}, ...props }));
    const end = () => draw(null);
    open.push(end);
    const all = (from: Any = root): Any[] => (from.children ?? []).flatMap((c: Any) => [c, ...all(c)]);
    return {
      end,
      listeners: () => [...heard.values()].reduce((n, s) => n + s.size, 0),
      of: (type: string) => all().filter((n) => n.type === type),
      text: () =>
        all()
          .flatMap((n) => n.text ?? [])
          .join(' '),
      async tell(name: string, value?: Any) {
        let answer: Any;
        await React.act(async () => {
          for (const f of heard.get(name) ?? []) answer = f(value);
          await turns();
        });
        return answer;
      },
      act: (f: () => Any) =>
        React.act(async () => {
          await f();
          await turns();
        }),
    };
  }

  it('keeps the screen free of bars and keyboard, and gives its listeners back', async () => {
    const { makeDraft } = await code(REACT);
    const s = await screen(makeDraft({ write: async () => {} }));
    const top = () => s.of('ScrollView')[0].props.contentContainerStyle.paddingTop;
    const bottom = () => s.of('View').at(-1).props.style.paddingBottom;
    expect([top(), bottom()]).toEqual([56, 24]);
    await s.tell('keyboardDidShow');
    expect(bottom()).toBe(0);
    await s.tell('keyboardDidHide');
    expect(bottom()).toBe(24);
    expect(s.listeners()).toBe(4);
    await s.end();
    expect(s.listeners()).toBe(0);
    const below = await screen(makeDraft({ write: async () => {} }), { header: true });
    expect(below.of('ScrollView')[0].props.contentContainerStyle.paddingTop).toBe(16);
  });

  it('saves when the app goes away, and back waits for it', async () => {
    const { makeDraft } = await code(REACT);
    const written: string[] = [];
    let broken = true;
    const write = async (t: string) => {
      if (broken) throw new Error('no room');
      written.push(t);
    };
    const draft = makeDraft({ write, later: () => 0, cancel: () => {} });
    let left = 0;
    const s = await screen(draft, { leave: () => left++ });
    expect(await s.tell('hardwareBackPress')).toBe(false); // nothing to save: the library goes back
    await s.act(() => s.of('TextInput')[0].props.onChangeText('milk'));
    expect(s.of('TextInput')[0].props.value).toBe('milk');
    expect(await s.tell('hardwareBackPress')).toBe(true);
    expect(left).toBe(0);
    expect(s.text()).toContain('Your text is still here');
    broken = false;
    await s.tell('change', 'background');
    expect(written).toEqual(['milk']);
    expect(s.text()).not.toContain('still here');
    await s.tell('change', 'background');
    await s.act(() => s.of('Pressable')[0].props.onPress());
    expect([written.length, left]).toEqual([1, 1]);
  });
});

describe('two panes', () => {
  it('shows what the person opened when the phone closes, and back goes to the list', async () => {
    const { panes, back } = await code(PANES);
    const closed = { width: 380 };
    const wide = { width: 800 };
    expect(panes(wide, null)).toEqual({ two: true, shows: ['list', 'detail'], list: 320, detail: 480 });
    expect(panes(closed, null).shows).toEqual(['list']);
    expect(panes(closed, 'a').shows).toEqual(['detail']);
    expect(back(panes(closed, 'a'), 'a')).toBeNull();
    expect(back(panes(closed, null), null)).toBe('leave');
    expect(back(panes(wide, 'a'), 'a')).toBe('leave');
  });

  it('ends both panes at the fold, in both directions of writing', async () => {
    const { panes } = await code(PANES);
    const fold = { from: 390, to: 420 };
    expect(panes({ width: 800, fold }, null)).toMatchObject({ list: 390, detail: 380 });
    expect(panes({ width: 800, fold, mirrored: true }, null)).toMatchObject({ list: 380, detail: 390 });
    expect(fold).toEqual({ from: 390, to: 420 });
    expect(panes({ width: 800, fold: { from: 100, to: 110 } }, 'a').two).toBe(false);
  });

  it('gives large text one wide pane', async () => {
    const { panes } = await code(PANES);
    expect(panes({ width: 700 }, 'a').two).toBe(true);
    expect(panes({ width: 700, textScale: 2 }, 'a')).toMatchObject({ two: false, detail: 700 });
    expect(panes({ width: 1100, textScale: 3 }, 'a').two).toBe(true);
  });
});

it('ran the JavaScript of every guide that has some', () => {
  const ids = entries.filter((e) => blocks(e, 'js').length).map((e) => e.id);
  expect([...used].sort()).toEqual(ids.sort());
});
