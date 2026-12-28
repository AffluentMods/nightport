import { describe, expect, it } from 'vitest';
import { Redactor, STRICT_WORDS, hashOf, redactLevelOf, type RecordingState } from '../../electron/shared/recording';

// Recording mode: the app's own chrome shows stand-ins, the same one for the same name everywhere.

const state = (over: Partial<RecordingState> = {}): RecordingState => ({
  on: true,
  level: 'strict',
  salt: 'salt-for-tests',
  ...over,
});
const words = new Set(STRICT_WORDS);
const isWords = (s: string) =>
  s
    .split(' ')
    .filter((w) => !/^\d+$/.test(w))
    .every((w) => words.has(w));

// Made-up places and addresses, put together here so the file itself holds no home path and no email.
const BS = String.fromCharCode(92);
const win = (...parts: string[]) => ['C:', 'Users', ...parts].join(BS);
const home = (...parts: string[]) => ['', 'home', ...parts].join('/');
const mail = (who: string) => [who, 'harborworks.dev'].join('@');

describe('names', () => {
  it('off: everything is as it is', () => {
    const r = new Redactor(state({ on: false }));
    r.register(['harbor-game']);
    expect(r.name('harbor-game')).toBe('harbor-game');
    expect(r.path(win('sam', 'code', 'harbor-game'))).toBe(win('sam', 'code', 'harbor-game'));
    expect(r.email(mail('sam'))).toBe(mail('sam'));
    expect(r.text(`harbor-game is in ${win('sam')}`)).toBe(`harbor-game is in ${win('sam')}`);
  });

  it('strict: a name becomes unrelated words, the same ones every time, and nothing of it is left', () => {
    const r = new Redactor(state());
    const a = r.name('harbor-game');
    expect(a).not.toContain('harbor-game');
    expect(isWords(a)).toBe(true);
    expect(r.name('harbor-game')).toBe(a);
    expect(new Redactor(state()).name('harbor-game')).toBe(a);
    // A title of several words gets two words, so it still reads as a title.
    expect(r.name('Fix the checkout button spacing').split(' ')).toHaveLength(2);
    expect(r.name('')).toBe('');
    expect(r.name(null)).toBe('');
  });

  it('another install (another salt) gives other stand-ins, so a guess cannot be checked by hashing', () => {
    const names = ['harbor-game', 'lantern-app', 'pocket-garden', 'Design', 'QA Helper', 'Boats'];
    const one = names.map((n) => new Redactor(state()).name(n));
    const other = names.map((n) => new Redactor(state({ salt: 'a different install' })).name(n));
    expect(other).not.toEqual(one);
    expect(hashOf('a', 'x')).not.toBe(hashOf('b', 'x'));
  });

  it('layout: first two, three zeros, last two; short names get a number', () => {
    const r = new Redactor(state({ level: 'layout' }));
    expect(r.name('harbor-game')).toBe('ha000me');
    expect(r.name('Boats')).toMatch(/^name-\d\d$/);
    // A name that already looks like a mask is not shown as itself.
    expect(r.name('ab000cd')).toMatch(/^name-\d\d$/);
  });

  it('two registered names that would look the same are told apart, the same way on every screen', () => {
    const names = ['app-server-01', 'app-router-01', 'lantern-app'];
    const r = new Redactor(state({ level: 'layout' }));
    r.register(names);
    expect(r.name('app-router-01')).toBe('ap00001 1');
    expect(r.name('app-server-01')).toBe('ap00001 2');
    expect(r.name('lantern-app')).toBe('la000pp');
    const again = new Redactor(state({ level: 'layout' }));
    again.register([...names].reverse());
    expect(again.name('app-server-01')).toBe('ap00001 2');
  });

  it('a stand-in passed through again comes back unchanged', () => {
    const r = new Redactor(state());
    r.register(['harbor-game']);
    const once = r.name('harbor-game');
    expect(r.name(once)).toBe(once);
  });

  it('turning the level changes the stand-ins and keeps the names registered', () => {
    const r = new Redactor(state());
    r.register(['harbor-game']);
    const strict = r.name('harbor-game');
    r.update(state({ level: 'layout' }));
    expect(r.name('harbor-game')).toBe('ha000me');
    r.update(state());
    expect(r.name('harbor-game')).toBe(strict);
  });
});

describe('paths and addresses', () => {
  it('a path still reads as a path, but no folder keeps its name, the user folder least of all', () => {
    const r = new Redactor(state());
    const masked = r.path(win('samantha', 'StudioProjects', 'harbor-game', 'src', 'main.ts'));
    const parts = masked.split(BS);
    expect(parts).toHaveLength(7);
    expect(parts[0]).toBe('C:');
    expect(parts[1]).toBe('Users');
    expect(parts[5]).toBe('src');
    expect(parts[6]!.endsWith('.ts')).toBe(true);
    for (const real of ['samantha', 'StudioProjects', 'harbor-game', 'main'])
      expect(masked.toLowerCase()).not.toContain(real.toLowerCase());
    // The same folder is the same word wherever it shows.
    expect(r.path(win('samantha', 'Desktop')).split(BS)[2]).toBe(parts[2]);
  });

  it('forward slashes, a home path and a relative one keep their shape', () => {
    const r = new Redactor(state({ level: 'layout' }));
    expect(r.path(home('samantha', 'code', 'harbor-game'))).toBe('/home/s••a/c••e/h••e');
    expect(r.path('~/code/harbor-game')).toBe('~/c••e/h••e');
    expect(r.path('../ab/notes.md')).toBe('../••/n••s.md');
    expect(r.path('')).toBe('');
  });

  it('an email keeps nothing of its owner or its domain', () => {
    const r = new Redactor(state());
    const e = r.email(mail('samantha'));
    expect(e).toMatch(/^[a-z]+@example\.com$/);
    expect(e).not.toContain('samantha');
    expect(r.email('not an address')).toBe('not an address');
  });
});

describe('sentences the app wrote', () => {
  it('registered names, paths and emails inside a sentence are all replaced', () => {
    const r = new Redactor(state());
    r.register(['harbor-game', 'Design v2', 'Harbor']);
    const out = r.text(
      `Design v2 in harbor-game works in ${win('samantha', 'code', 'harbor-game')}, owner ${mail('samantha')}.`,
    );
    for (const real of ['harbor-game', 'Design v2', 'samantha', 'harborworks']) expect(out).not.toContain(real);
    expect(out).toContain(r.name('Design v2'));
    expect(out).toContain(r.name('harbor-game'));
    expect(out).toContain('@example.com');
    expect(out.endsWith('.')).toBe(true);
  });

  it('the longer name wins, and a name is not masked inside another word', () => {
    const r = new Redactor(state({ level: 'layout' }));
    r.register(['Harbor', 'Harbor game', 'art']);
    expect(r.text('Open Harbor game now')).toBe(`Open ${r.name('Harbor game')} now`);
    expect(r.text('Harbor started')).toBe(`${r.name('Harbor')} started`);
    expect(r.text('started the cart')).toBe('started the cart');
    expect(r.text('the art chat')).toBe(`the ${r.name('art')} chat`);
  });

  it('a name registered later, and another level, count from then on', () => {
    const r = new Redactor(state());
    r.register(['Lantern Keep']);
    expect(r.text('Orchard Run and Lantern Keep')).not.toContain('Lantern Keep');
    r.register(['Orchard Run']);
    const strict = r.text('Orchard Run and Lantern Keep');
    expect(strict).not.toMatch(/Orchard|Lantern/);
    r.update(state({ level: 'layout' }));
    expect(r.text('Orchard Run and Lantern Keep')).toBe('Or000un and La000ep');
  });

  it('a stand-in put in for one name is not then read as another name', () => {
    const r = new Redactor(state({ level: 'layout' }));
    // "ha000me" is what harbor-game becomes; it is also registered as a real name here.
    r.register(['harbor-game', 'ha000me']);
    const out = r.text('harbor-game');
    expect(out).toBe(r.name('harbor-game'));
  });
});

describe('the level from settings', () => {
  it('is strict unless layout was stored', () => {
    expect(redactLevelOf('layout')).toBe('layout');
    expect(redactLevelOf('strict')).toBe('strict');
    expect(redactLevelOf(undefined)).toBe('strict');
    expect(redactLevelOf(7)).toBe('strict');
  });
});

// The phone app's masker pins the same numbers.
describe('the hash the phone shares', () => {
  it('gives the values the Dart port is checked against', () => {
    expect(hashOf('', '')).toBe(0x811c9dc5);
    expect(hashOf('test-salt', 'Harbor')).toBe(27395258);
    expect(hashOf('test-salt', 'Café')).toBe(4149412889);
  });
});
