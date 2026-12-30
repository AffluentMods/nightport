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

describe('paths with spaces, quotes and doubled backslashes', () => {
  const two = (p: string) => p.split(BS).join(BS + BS);
  const lee = win('Sam Lee', 'Private Project', 'secret.md');
  const real = /\b(Sam|Lee|samdoe|Private|Project|Personal|secret|O'Neil|Neil)\b/i;
  const hide = (text: string, level: 'strict' | 'layout' = 'strict') => new Redactor(state({ level })).text(text);

  it.each([
    ['quoted', `type "${lee}"`],
    ['quoted and doubled', `type "${two(lee)}"`],
    ['inside JSON', JSON.stringify({ command: `type "${lee}"` })],
    ['doubled, no spaces', `type ${two(win('samdoe', 'Personal', 'secret.md'))}`],
    ['not quoted', `type ${lee}`],
    ['a sentence that ends in it', `Saved to ${win('Sam Lee', 'Private Project')}.`],
    ['a file with a space in its name', `Saved ${win('samdoe', 'Private Project.md')} for you`],
    ['the home folder alone', `Works in ${win('Sam Lee')}`],
    ['forward slashes', `type "${lee.split(BS).join('/')}"`],
    ['quoted POSIX', 'cat "/srv/Sam Lee/Private Project/secret.md"'],
    ['single quotes', "cat '/srv/Sam Lee/Private Project/secret.md'"],
    ['a home folder, not quoted', 'Read /Users/Sam Lee/Private Project/secret.md'],
    ['escaped spaces', 'cat /srv/Sam\\ Lee/Private\\ Project/secret.md'],
    ['~ in quotes', 'cat "~/Private Project/secret.md"'],
    ['an apostrophe in a name', `type "${win("Sam O'Neil", 'secret.md')}"`],
    ['an ampersand in quotes', `type "${win('Sam & Lee', 'secret.md')}"`],
    ['a share', String.raw`type \\nas01\Private Project\Sam Lee\secret.md`],
    ['a share in quotes', String.raw`type "\\nas01\Private Project\secret.md"`],
    ['a share, doubled', String.raw`type \\\\nas01\\Private Project\\secret.md`],
    ['a share after another path', String.raw`copy C:\a\b \\nas01\Private Project\secret.md`],
    ['POSIX outside a home folder', 'cat /srv/Sam Lee/Private Project/secret.md'],
    ['POSIX in any folder', 'cat /opt/Sam Lee/Private Project/secret.md'],
    ['a path alone, in small letters', '/opt/private project/secret.md'],
    ['at the start of the next line', 'Files:\n/opt/private project/personal lee/secret.md'],
    ['after a Windows line end', 'Files:\r\n/opt/private project/secret.md'],
    ['a first folder of two words', '/private project/secret.md'],
    ['in brackets', 'the file (/opt/private project/secret.md) is new'],
    ['an ampersand, not quoted', `type ${win('Sam & Lee', 'secret.md')}`],
    ['an ampersand at the end', String.raw`Open C:\Work\Sam & Lee`],
    ['an ampersand in POSIX', 'cat /srv/Sam & Lee/secret.md'],
    ['two drives', String.raw`move C:\Work\Private Project D:\Sam Lee\secret.md`],
    ['a name with dots', `type ${win('samdoe', 'secret.Private.md')}`],
  ])('%s: nothing of the names is left', (_name, text) => {
    for (const level of ['strict', 'layout'] as const) expect(hide(text, level)).not.toMatch(real);
    const off = new Redactor(state({ on: false }));
    expect(off.text(text)).toBe(text);
  });

  it('a quoted path has the stand-in it has everywhere else', () => {
    const r = new Redactor(state());
    expect(r.text(`cd "${lee}"`)).toBe(`cd "${r.path(lee)}"`);
  });

  it('what a command does stays readable around the paths', () => {
    expect(hide(`copy "${lee}" "D:${BS}out" /Y && del ${win('samdoe', 'a.txt')} --force`)).toMatch(
      /^copy "C:.*" "D:.*" \/\S+ && del C:\S+\.txt --force$/,
    );
    expect(hide('bash -c "/usr/bin/env FOO=1 && rm -rf /srv/x"')).toMatch(/ FOO=1 && rm -rf \/srv?\S*"$|&& rm -rf \//);
    expect(hide('/opt/tool rm build/x')).toMatch(/^\/opt\/\S+ rm build\//);
    expect(hide(`${win('samdoe', 'tool')} rm build${BS}x`)).toMatch(/ rm \S+/);
    expect(hide(`rm ${win('samdoe', 'a.txt')} notes.txt | sort`)).toMatch(/^rm C:\S+\.txt notes\.txt \| sort$/);
    expect(hide(`cd ${win('samdoe', 'x')} && npm test`)).toMatch(/ && npm test$/);
  });

  it.each([
    [String.raw`C:\a\run & del build\x`, / & del \S+$/],
    [String.raw`C:\a\run & netsh advfirewall reset`, / & netsh advfirewall reset$/],
    [String.raw`cd C:\repo & Remove-Item old\x`, / & Remove-Item \S+$/],
    [String.raw`C:\a\x&del C:\b`, /&del C:\S+$/],
    ['bash -c "/srv/run & rm x"', / & rm x"$/],
    ['/opt/tool terraform destroy infra/x', / terraform destroy /],
    ['/opt/tool rm build/x', /^\/opt\/\S+ rm \S+\/\S+$/],
    ['cd x\n/opt/tool rm build/x --force', /\n\/opt\/\S+ rm \S+\/\S+ --force$/],
    ['/opt/tool revoke client/x && /opt/tool deploy infra/x', / revoke \S+ && \/opt\/\S+ deploy \S+$/],
    ['/usr/bin/env mytool erase client/x', / mytool erase /],
    ['rmdir /s /q build/x', /^rmdir \/s \/q \S+$/],
    ['sudo /app/tool wipe infra/x', /^sudo \/\S+ wipe /],
    [String.raw`rmdir /s /q C:\work\x`, /^rmdir \/s \/q C:\S+$/],
    [String.raw`robocopy C:\a\b D:\c /MIR`, /^robocopy C:\S+ D:\S+ \/MIR$/],
    ['/tmp/x;rm -rf /y', /;rm -rf \/\S+$/],
  ])('%s: the action can still be read, at both levels', (command, action) => {
    for (const level of ['strict', 'layout'] as const) expect(hide(command, level)).toMatch(action);
  });

  it('two backslashes in a pattern are no share', () => {
    for (const t of [String.raw`grep -E "\\bfoo\\b" a`, String.raw`grep "\\d+\\w" a`]) expect(hide(t)).toBe(t);
  });

  it('text with no path in it is left alone', () => {
    for (const t of [
      'either this and that',
      '3 of 4 checks, 50% done',
      "don't stop",
      'a "quoted" word',
      '- one\n+ two',
    ])
      expect(hide(t)).toBe(t);
  });

  it('a very long text is done at once', () => {
    const long = [
      'C:\\' + 'word '.repeat(40_000),
      '/'.repeat(100_000),
      'C:' + '\\'.repeat(100_000),
      '"/' + 'a b '.repeat(40_000),
      '"/a '.repeat(20_000),
      'x'.repeat(200_000),
      '/a'.repeat(50_000),
      'C:\\' + 'a'.repeat(100_000) + '|',
      'C:\\a' + ' & b'.repeat(40_000),
      'cat /srv/' + 'word '.repeat(40_000),
      (BS + BS + 'nas' + BS + 'a b ').repeat(20_000),
      BS + BS + 'a'.repeat(100_000),
      '/opt/' + 'word '.repeat(40_000),
      '/a b '.repeat(40_000),
      '/a b\n'.repeat(40_000),
    ];
    for (const t of long) {
      const at = performance.now();
      hide(t);
      expect(performance.now() - at, t.slice(0, 12)).toBeLessThan(1500);
    }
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
