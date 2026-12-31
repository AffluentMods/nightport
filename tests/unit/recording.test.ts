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
      win('alice.smith') + ' jones'.repeat(40_000),
      '/home/' + 'a.b '.repeat(40_000),
      '/home/a.b c'.repeat(20_000),
      (BS + BS + 'nas.lan' + BS + 'a.b c' + BS).repeat(10_000),
      (BS + BS + 'x' + BS + 'sam doe ').repeat(20_000),
      (win('sam doe') + ', ').repeat(20_000),
      win('sam ') + 'a'.repeat(200_000),
      win('sam') + ' '.repeat(100_000),
      win('sam') + ' and'.repeat(40_000),
      win('sam') + ' ('.repeat(40_000),
      win('sam') + ' ' + '.'.repeat(100_000),
      'smb://x/' + 'sam doe '.repeat(40_000),
      'file:///'.repeat(20_000),
    ];
    for (const t of long) {
      const at = performance.now();
      hide(t);
      expect(performance.now() - at, t.slice(0, 12)).toBeLessThan(1500);
    }
  });
});

describe('names with a dot in them', () => {
  const levels = ['strict', 'layout'] as const;
  const at = (level: 'strict' | 'layout') => new Redactor(state({ level }));
  const real = /alice|smith|jones|private|\.lan\b/i;
  const share = [BS + BS + 'nas.lan', 'alice.smith'].join(BS);

  it.each([
    ['a person, at the end', win('alice.smith')],
    ['a person, with a slash after', win('alice.smith') + BS],
    ['a person, on the way', win('alice.smith', 'plan.md')],
    ['a home folder', home('alice.smith')],
    ['a home folder on the way', home('alice.smith', 'plan.md')],
    ['a Mac', ['', 'Users', 'alice.smith'].join('/')],
    ['a Mac volume', '/Volumes/alice.smith'],
    ['from WSL', ['', 'mnt', 'c', 'Users', 'alice.smith', 'plan.md'].join('/')],
    ['old Windows', ['C:', 'Documents and Settings', 'alice.smith'].join(BS)],
    ['a share', share],
    ['a share, on the way', [share, 'plan.md'].join(BS)],
    ['a share with slashes', '//nas.lan/alice.smith'],
    ['a share as an address', 'smb://nas.lan/alice.smith'],
    ['a file address', 'file://nas.lan/alice.smith/plan.md'],
    ['a computer alone', 'smb://nas.lan'],
    ['a folder further in', ['D:', 'clients', 'alice.smith', 'plan.md'].join(BS)],
    ['a folder from the project', 'clients/alice.smith/plan.md'],
    ['a dot and a space', win('alice.smith jones', 'plan.md')],
    ['a dot and a space at the end', win('Alice.Smith Jones')],
    ['a share with a dot and a space', [BS + BS + 'nas.lan', 'alice.smith jones', 'plan.md'].join(BS)],
  ])('%s: neither half is left, alone or in a sentence', (_name, where) => {
    for (const level of levels) {
      const r = at(level);
      const alone = r.path(where);
      expect(alone).not.toMatch(real);
      expect(alone.endsWith('.md')).toBe(where.endsWith('.md'));
      // Its shape stays: as many slashes, of the same kind.
      expect(alone.replace(/[^\\/]/g, '')).toBe(where.replace(/[^\\/]/g, ''));
      if (where.startsWith('clients')) continue;
      const doubled = where.split(BS).join(BS + BS);
      for (const text of [
        `Could not read ${where}`,
        `Could not read ${where}, try again.`,
        `Could not read "${where}".`,
        `Could not read ${doubled}`,
        JSON.stringify({ path: where }),
      ]) {
        expect(r.text(text), text).not.toMatch(real);
        expect(r.text(text).startsWith(text.slice(0, 8))).toBe(true);
      }
      const off = new Redactor(state({ on: false, level }));
      expect(off.path(where)).toBe(where);
      expect(off.text(`Could not read ${where}`)).toBe(`Could not read ${where}`);
    }
  });

  it('a folder known to be one loses what is after its dot; a file keeps its type', () => {
    for (const level of levels) {
      const r = at(level);
      const folder = ['D:', 'work', 'client.smith'].join(BS);
      expect(r.path(folder, true)).not.toMatch(/client|smith/);
      expect(r.path('plan.md')).toMatch(/\.md$/);
      expect(r.path('src/App.test.tsx')).toMatch(/^src\/.+\.tsx$/);
      expect(r.path('.gitignore')).not.toContain('gitignore');
      expect(new Redactor(state({ on: false })).path(folder, true)).toBe(folder);
    }
  });

  it('a command after such a name can still be read', () => {
    for (const level of levels) {
      const r = at(level);
      expect(r.text(`del ${win('alice.smith', 'a.txt')} --force`)).toMatch(/^del C:\S+\.txt --force$/);
      expect(r.text(`cd ${win('alice.smith')} && npm test`)).toMatch(/^cd C:\S+ && npm test$/);
      expect(r.text(`cd ${home('alice.smith')}; rm -rf build`)).toMatch(/^cd \S+; rm -rf build$/);
      expect(r.text(`${win('alice.smith')} is locked`)).toMatch(/ is locked$/);
    }
  });
});

describe("a person's or a share's name at the end of a path, not quoted", () => {
  const levels = ['strict', 'layout'] as const;
  const at = (level: 'strict' | 'layout') => new Redactor(state({ level }));
  const off = new Redactor(state({ on: false }));
  const slashes = (name: string) => ['', name, ''].join('/');
  const users = win('');
  const wordsOf = (name: string) => name.split(/[ .'(),&-]+/).filter((w) => w.length > 1);

  // The phone app's cases (redactor_review_test.dart): the root, the name, and what is said after it.
  const ends: [string, string, string][] = [
    [users, 'sam doe', ''],
    [users, 'Alice van Smith', ''],
    [users, 'alice.smith Jones', ''],
    [users, 'alice van der berg smith', ' failed'],
    [users, 'Sam J. Doe', ' is locked'],
    [users, 'J. Doe', ' is locked'],
    [users, "sean o'neil", ' because it is locked'],
    [users, "sean o'neil", "'s folder"],
    [users, 'sam  doe', ' D:\\'],
    [users, 'sam doe', ' (locked)'],
    [users.split(BS).join(BS + BS), 'sam doe', ' was not found'],
    ['C:\\Documents and Settings\\', 'sam doe', ', then stopped'],
    [slashes('home'), 'sam doe', ''],
    [slashes('home'), 'sam doe', ' --verbose'],
    [slashes('Users'), 'alice van smith', ' && npm test'],
    ['file:///C:/Users/', 'sam doe', ' and stopped'],
    ['\\\\nas.private\\', 'alice.smith', ''],
    ['\\\\nas.private\\', 'private share', ''],
    ['\\\\nas.private\\', 'private share', ' is offline'],
    ['\\\\nas.private\\', 'Bank of America', '.'],
    ['\\\\nas.private\\', 'Research and Payroll', ' /s /q'],
    ['\\\\\\\\nas.private\\\\', 'private share', ' -Force'],
    ['//nas.private/', 'private share', ' cannot be reached'],
    ['smb://nas.private/', 'alice.smith', ' needs a password'],
    ['smb://nas.private/', 'private share', ''],
    ['/Volumes/', 'private share', ' is full'],
    // Joined shares, with no capitals.
    ['\\\\nas.private\\', 'sales and marketing', ''],
    ['\\\\nas.private\\', 'research and development', ' is offline'],
    ['\\\\nas.private\\', 'sales and marketing', ' and stopped'],
    ['\\\\nas.private\\', 'sales and marketing', ' because it is locked'],
    ['\\\\nas.private\\', 'research & development', ' && npm test'],
    ['\\\\nas.private\\', 'sales, marketing and finance', ' /s /q'],
    ['\\\\nas.private\\', 'plans for clients', ' --force'],
    ['\\\\nas.private\\', 'sales - north', ' was refused'],
    ['\\\\nas.private\\', 'finance (north region)', ' is full'],
    ['\\\\\\\\nas.private\\\\', 'sales and marketing', '.'],
    ['smb://nas.private/', 'sales or marketing', ' cannot be reached'],
    ['/Volumes/', 'sales and marketing', ': denied'],
    // The surname first, and surnames that are everyday words.
    [users, 'Doe, Jane', ''],
    [users, 'doe, jane', ' is locked'],
    [users, 'van Smith, Jane A.', ' was not found'],
    [users, 'john may', ''],
    [users, 'john may', '.'],
    [users, 'john may', ' --verbose'],
    [users, 'john may', ' is locked'],
    [users, 'john will', ' && npm test'],
    [users, 'May, John', ' failed'],
    [users, 'Doe, Will', ', then stopped'],
    [slashes('home'), 'john read', ' failed'],
    [slashes('home'), 'kim so', ''],
    [slashes('home'), 'kim so', ' is locked'],
    // A computer with a name of one letter.
    ['\\\\x\\', 'alice.smith', ''],
    ['\\\\x\\', 'alice.smith jones', ' is offline'],
    ['\\\\x\\', 'sales and marketing', ' && npm test'],
    ['\\\\\\\\x\\\\', 'alice.smith', '.'],
    ['\\\\\\\\x\\\\', 'private share', ' -Force'],
    ['//x/', 'alice.smith', ''],
    ['//x/', 'private share', ' /s /q'],
    ['smb://x/', 'alice.smith jones', ''],
    [users, 'alice.smith jones', ''],
    [users, 'alice.smith jones', '; rm -rf build'],
    [users, 'alice.smith jones', ' | sort'],
    [slashes('home'), 'alice.smith jones', ' && npm test'],
    [slashes('home'), 'sam doe', ';rm -rf build'],
    [users, 'sam doe', '&del plan.txt'],
    [users, 'sam doe', ' & netsh advfirewall reset'],
    [users, 'sam & lee', ' is locked'],
    [users, 'sam & lee', ''],
    ['\\\\x\\', 'sam & lee', ' failed'],
    [users, 'sam doe', ' & Remove-Item plan'],
    [users, 'sam doe', ' rm -rf build'],
    [users, 'sam doe', ' --out D:\\'],
  ];

  it.each(ends)('%s%s%s', (root, name, rest) => {
    const said = `Failed on ${root}${name}${rest}`;
    for (const level of levels) {
      const r = at(level);
      const out = r.text(said);
      expect(out.startsWith('Failed on ')).toBe(true);
      expect(out.endsWith(rest), out).toBe(true);
      const masked = out.slice(0, out.length - rest.length);
      for (const word of wordsOf(name)) expect(masked).not.toMatch(new RegExp(`\\b${word}\\b`));
      expect(masked).not.toContain('private');
      expect(r.path(root + name)).not.toContain(wordsOf(name).at(-1));
    }
    expect(off.text(said)).toBe(said);
    expect(off.path(root + name)).toBe(root + name);
  });

  it('files below such a name keep their type, and what follows stays', () => {
    for (const [said, rest] of [
      [String.raw`\\nas.private\private share\plan.docx today`, '.docx today'],
      [String.raw`\\nas.private\share\q3 plan.docx today`, '.docx today'],
      [String.raw`\\x\alice.smith\plan.docx today`, '.docx today'],
      [String.raw`\\x\alice.smith jones\q3 plan.docx today`, '.docx today'],
      [String.raw`\\\\x\\alice.smith\\plan.docx today`, '.docx today'],
      ['//x/alice.smith/plan.docx today', '.docx today'],
      ['smb://nas.private/private share/plan.md --force', '.md --force'],
      [`${win('sam doe', 'plan.txt')} because it is open`, '.txt because it is open'],
      [String.raw`\\nas\sales and marketing\plan.docx today`, '.docx today'],
      [String.raw`\\nas\research & development\q3 plan.docx today`, '.docx today'],
      [String.raw`\\nas\sales, marketing and finance\plan.docx today`, '.docx today'],
      [`${win('Doe, Jane', 'plan.docx')} today`, '.docx today'],
      [`${win('van Smith, Jane', 'plan.docx')} today`, '.docx today'],
    ] as const)
      for (const level of levels) {
        const out = at(level).text(`Failed on ${said}`);
        expect(out.endsWith(rest), out).toBe(true);
        expect(out).not.toMatch(
          /nas|private|share|sam|doe|jane|smith|alice|jones|sales|market|finance|research|develop|plan|q3/i,
        );
        expect(off.text(said)).toBe(said);
      }
    for (const level of levels) {
      const two = at(level).text(String.raw`Compare \\x\alpha beta with \\y\gamma delta`);
      expect(two).toContain(String.raw` with \\`);
      expect(two).not.toMatch(/alpha|beta|gamma|delta\b(?<=\\delta)/);
    }
  });

  it('a sentence or a command that clearly goes on stays readable', () => {
    for (const level of levels)
      for (const root of [users, slashes('home'), String.raw`\\nas` + BS, String.raw`\\x` + BS, 'smb://nas/'])
        for (const rest of [
          ' may be locked',
          ' will not open',
          ' can be deleted',
          " isn't there",
          " can't be opened",
          ' and then stopped',
          ', and it failed',
          ', it is locked',
          ', Then it stopped',
          ', please try again',
          ' or the server is offline',
          ' to the other drive',
          ' for reading',
          ' with error 5',
          ' - not found',
          ' (not found)',
          ' & del plan.txt',
          ' to D:' + BS,
          ' D:' + BS,
          ' /s /q',
          ' "again"',
          '\nnext line',
        ]) {
          const out = at(level).text(`Failed on ${root}sam${rest}`);
          expect(out.endsWith(rest), `${rest} => ${out}`).toBe(true);
          expect(out).not.toContain('sam');
        }
  });

  it('a "home" or "users" folder inside a project holds files, which keep their type', () => {
    for (const level of levels) {
      const r = at(level);
      const both = ['src/home/plan.ts', 'src/users/plan.ts'];
      expect(r.text(`npx vitest run ${both.join(' ')} --run`)).toMatch(/^npx vitest run src\S+\.ts src\S+\.ts --run$/);
      expect(r.text('open src/home/plan.tsx carefully')).toMatch(/^open src\/home\/\S+\.tsx carefully$/);
      for (const p of both) expect(r.path(p)).toMatch(/\.ts$/);
    }
  });

  it('a folder with the name of a command is masked in a path of one word each', () => {
    for (const level of levels) {
      expect(at(level).text(String.raw`Saved to D:\deploy\build`)).not.toMatch(/deploy|build/);
      expect(at(level).text('Saved to /srv/deploy/build')).not.toMatch(/deploy|build/);
    }
  });

  it('a name in a copy of a Users folder is one too', () => {
    for (const level of levels)
      for (const said of ['D:/copy/Users/alice.smith jones/plan.md', '/mnt/d/Users/alice.smith jones/plan.md'])
        expect(at(level).text(`Read ${said} today`)).toMatch(/^(?!.*(?:alice|smith|jones|plan)).*\.md today$/);
  });

  it('one letter after two backslashes is a computer only where a share follows', () => {
    for (const t of [
      String.raw`grep "\\d+\\w" a`,
      String.raw`grep -E "\\bx\\b" a`,
      String.raw`split on \\n or \\t`,
      String.raw`a\\b\c`,
      'cmd /c dir /s /q',
      'robocopy /E /MIR',
    ])
      for (const level of levels) expect(at(level).text(t)).toBe(t);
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
