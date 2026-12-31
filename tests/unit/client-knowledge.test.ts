// The desktop, mobile and web guides that were added to electron/knowledge/packs/client.json for 1.7. Each JavaScript
// example is taken out of the guide as it is written there and run here, so what a chat reads is what was tested. The
// five guides that shipped earlier are run by client-services-knowledge.test.ts; here it is only checked that they are
// still the same. No network and no browser: tests/qa/knowledge-client/check-browser.mjs does the browser part by hand.
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { checkEntry } from '../../electron/knowledge/schema';

const ROOT = path.join(import.meta.dirname, '../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const QA = path.join(ROOT, 'tests/qa/knowledge-client');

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
const pack = readPack('client.json');
/** The guides of 1.6 and what their words add up to. A chat may have been told to follow them. */
const SHIPPED = 5;
const SHIPPED_HASH = '5f2fe48511f76e75b7752f27a866a45af0ddd1626a057f0f33fb7750c24ae325';
const entries = pack.slice(SHIPPED);
const others = readdirSync(PACKS)
  .filter((f) => f.endsWith('.json') && f !== 'client.json')
  .flatMap(readPack);

// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const example = (e: Entry) => [...e.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
const used = new Set<string>();
function address(id: string): string {
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`no guide ${id}`);
  used.add(id);
  return `data:text/javascript;base64,${Buffer.from(example(entry)).toString('base64')}`;
}
const code = async (id: string) => (await import(/* @vite-ignore */ address(id))) as Record<string, Code>;
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const temp = mkdtempSync(path.join(tmpdir(), 'client-guides-'));
afterAll(() => rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('the pack', () => {
  it('keeps the guides that shipped, word for word', () => {
    expect(
      createHash('sha256')
        .update(JSON.stringify(pack.slice(0, SHIPPED)))
        .digest('hex'),
    ).toBe(SHIPPED_HASH);
  });

  it('has guides in the agreed format', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const say = (what: string) => bad.push(`${e.id}: ${what}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      const { entry, problems } = checkEntry(e, 'client.json');
      if (!entry || problems.length) say(problems.map((p) => p.message).join());
      if (!/^(desktop|mobile|web)\//.test(e.id)) say('workspace');
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 2 || new Set(e.sources).size !== e.sources.length) say('sources');
      const heads = [...e.body.matchAll(/^## (.+)$/gm)].map((h) => h[1]);
      if (heads.join() !== 'Decision,Alternatives,Worked example,Failure modes,Checks') say(`parts ${heads.join()}`);
      const part = (name: string) => e.body.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      if ((part('Failure modes').match(/^- /gm) ?? []).length < 4) say('too few failure modes');
      if ((part('Alternatives').match(/^- /gm) ?? []).length < 3) say('too few alternatives');
      const checks = (part('Checks').match(/^- (?!Proof|Browser|Not tried).*$/gm) ?? []) as string[];
      if (checks.length < 3 || checks.some((c) => !/\d/.test(c))) say('a check without a number');
      if (e.body.length > 9000) say(`${e.body.length} characters`);
      // "Tested" is about the example. The guide names this file as the proof, and says what nobody tried.
      if (e.evidence !== 'tested' || !example(e)) say('nothing to run');
      if (!e.body.includes('- Proof: tests/unit/client-knowledge.test.ts runs the JavaScript above')) say('no proof');
      if (!/^- Not tried: \S.{20}/m.test(e.body)) say('does not say what was not tried');
      const all = JSON.stringify(e);
      if (/[\u2013\u2014]/.test(all)) say('a long dash');
      if (/[A-Z]:[\\/]{2}|\/home\/|\/Users\/|@[a-z]+\.(com|dev)|localhost/.test(all)) say('a path or address');
    }
    expect(bad).toEqual([]);
    expect(new Set(pack.map((e) => e.id)).size).toBe(pack.length);
  });

  it('cites official pages only', () => {
    const official =
      /^https:\/\/(www\.(sqlite|electronjs|w3|designtokens)\.org|jrsoftware\.org|learn\.microsoft\.com|(developer|support)\.(apple|android|google)\.com|developers\.google\.com|firebase\.google\.com|specifications\.freedesktop\.org|docs\.(flatpak|appimage)\.org|theupdateframework\.io|playwright\.dev|testing-library\.com|datatracker\.ietf\.org|mas\.owasp\.org|cheatsheetseries\.owasp\.org|developer\.mozilla\.org|web\.dev|schema\.org|react\.dev|html\.spec\.whatwg\.org|docs\.flutter\.dev|docs\.maestro\.dev)\/\S*$/;
    expect(entries.flatMap((e) => e.sources).filter((s) => !official.test(s))).toEqual([]);
  });

  it('says nothing twice, in this pack or in another', () => {
    const runs = (e: Entry) => {
      const words = e.body
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^- (Proof|Browser|Not tried).*$/gm, ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return new Set(range(Math.max(0, words.length - 8)).map((i) => words.slice(i, i + 9).join(' ')));
    };
    const seen = new Map<string, string>();
    for (const e of [...others, ...pack.slice(0, SHIPPED)]) for (const r of runs(e)) seen.set(r, e.id);
    const twice: string[] = [];
    for (const e of entries)
      for (const r of runs(e)) {
        if (seen.has(r)) twice.push(`${e.id} and ${seen.get(r)}: ${r}`);
        seen.set(r, e.id);
      }
    expect(twice).toEqual([]);
    const taken = new Set([...others, ...pack.slice(0, SHIPPED)].map((e) => e.title.toLowerCase()));
    expect(entries.filter((e) => taken.has(e.title.toLowerCase()))).toEqual([]);
  });

  // The guides are written in tests/qa, which is not part of the public source.
  it.skipIf(!existsSync(QA))('is what the entry files make', async () => {
    const { buildPack } = (await import(/* @vite-ignore */ `file://${QA.replaceAll('\\', '/')}/build.mjs`)) as {
      buildPack: () => string;
    };
    expect(readFileSync(path.join(PACKS, 'client.json'), 'utf8').replace(/\r\n/g, '\n')).toBe(buildPack());
  });
});

describe('desktop examples', () => {
  const v2 = [
    (db: DatabaseSync) => db.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)'),
    (db: DatabaseSync) => {
      db.exec('CREATE TABLE tags (note INTEGER REFERENCES notes(id), name TEXT)');
      db.exec("INSERT INTO tags SELECT id, 'old' FROM notes");
    },
  ];
  const oldFile = (name: string) => {
    const file = path.join(temp, name);
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = WAL');
    v2[0]!(db);
    db.exec("INSERT INTO notes (body) VALUES ('one'), ('two'); PRAGMA user_version = 1");
    return { file, db };
  };
  const version = (db: DatabaseSync) => db.prepare('PRAGMA user_version').get()!.user_version;

  it('upgrades a file completely, and copies it first', async () => {
    const { upgrade } = await code('desktop/local-data/upgrade-all-or-nothing');
    const { db } = oldFile('up.db');
    const copy = path.join(temp, 'up-copy.db');
    expect(upgrade(db, v2, copy)).toEqual({ from: 1, to: 2, copy });
    expect(db.prepare('SELECT count(*) AS n FROM tags').get()!.n).toBe(2);
    expect(upgrade(db, v2, copy)).toEqual({ from: 2, to: 2, copy: null });
    db.close();
    const before = new DatabaseSync(copy);
    expect([version(before), before.prepare('SELECT count(*) AS n FROM notes').get()!.n]).toEqual([1, 2]);
    before.close();
    const empty = new DatabaseSync(':memory:');
    expect(upgrade(empty, v2, 'never made')).toEqual({ from: 0, to: 2, copy: null });
    expect(empty.prepare('PRAGMA foreign_keys').get()!.foreign_keys).toBe(1);
  });

  it('leaves the old file when a step fails, points to nothing or is unknown', async () => {
    const { upgrade } = await code('desktop/local-data/upgrade-all-or-nothing');
    const { db } = oldFile('fail.db');
    const fails = [v2[0], (d: DatabaseSync) => (d.exec('DELETE FROM notes'), d.exec('no such words'))];
    expect(() => upgrade(db, fails, path.join(temp, 'f1.db'))).toThrow(/syntax/);
    const orphans = [v2[0], (d: DatabaseSync) => (v2[1]!(d), d.exec('DELETE FROM notes WHERE id = 1'))];
    expect(() => upgrade(db, orphans, path.join(temp, 'f2.db'))).toThrow('1 rows point to nothing, first in tags');
    expect([version(db), db.prepare('SELECT count(*) AS n FROM notes').get()!.n]).toEqual([1, 2]);
    db.exec('PRAGMA user_version = 3');
    expect(() => upgrade(db, v2, path.join(temp, 'f3.db'))).toThrow('newer version (3, this app knows 2)');
    expect(existsSync(path.join(temp, 'f3.db'))).toBe(false);
    db.close();
  });

  it('does nothing when another process did the work while it waited for the lock', async () => {
    const { upgrade } = await code('desktop/local-data/upgrade-all-or-nothing');
    let at = 1;
    let steps = 0;
    const db = {
      prepare: (sql: string) => ({
        get: () => ({ user_version: at }),
        all: () => [],
        run: () => sql.startsWith('VACUUM') && (at = 2),
      }),
      exec: () => {},
    };
    upgrade(db, [() => steps++, () => steps++], 'copy');
    expect(steps).toBe(0);
  });

  it('leaves all or nothing when the process is killed in the middle', async () => {
    const source = address('desktop/local-data/upgrade-all-or-nothing');
    const ends: unknown[] = [];
    for (const stop of ['copied', 'started', 'half', 'before commit', 'done']) {
      const { file, db } = oldFile(`kill-${stop.replace(' ', '-')}.db`);
      db.close();
      const child = path.join(temp, 'child.mjs');
      // The child says where it is and then waits to be killed.
      writeFileSync(
        child,
        `import { DatabaseSync } from 'node:sqlite';
import { writeSync } from 'node:fs';
const { upgrade } = await import(${JSON.stringify(source)});
const [file, stop] = process.argv.slice(2);
const at = (name) => { if (name === stop) { writeSync(1, 'here'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); } };
const real = new DatabaseSync(file);
const db = {
  prepare: (sql) => real.prepare(sql),
  exec: (sql) => {
    if (sql.startsWith('BEGIN')) at('copied');
    if (sql === 'COMMIT') at('before commit');
    real.exec(sql);
    if (sql.startsWith('BEGIN')) at('started');
    if (sql === 'COMMIT') at('done');
  },
};
upgrade(db, [null, (d) => {
  d.exec('CREATE TABLE tags (note INTEGER REFERENCES notes(id), name TEXT)');
  d.exec("INSERT INTO tags VALUES (1, 'old')");
  at('half');
  d.exec("INSERT INTO tags VALUES (2, 'old')");
}], file + '.copy');
`,
      );
      const run = spawn(process.execPath, ['--no-warnings', child, file, stop], { stdio: ['ignore', 'pipe', 'pipe'] });
      let wrong = '';
      run.stderr.on('data', (d: Buffer) => (wrong += d.toString()));
      const closed = new Promise((r) => run.on('close', r));
      const here = await Promise.race([new Promise((r) => run.stdout.once('data', () => r('here'))), closed]);
      expect(here, wrong).toBe('here');
      run.kill('SIGKILL');
      await closed;
      const after = new DatabaseSync(file);
      const tables = after.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name = 'tags'").get()!.n;
      ends.push([
        stop,
        version(after),
        tables ? after.prepare('SELECT count(*) AS n FROM tags').get()!.n : 'no table',
        after.prepare('SELECT count(*) AS n FROM notes').get()!.n,
        after.prepare('PRAGMA integrity_check').get()!.integrity_check,
      ]);
      after.close();
    }
    expect(ends).toEqual([
      ['copied', 1, 'no table', 2, 'ok'],
      ['started', 1, 'no table', 2, 'ok'],
      ['half', 1, 'no table', 2, 'ok'],
      ['before commit', 1, 'no table', 2, 'ok'],
      ['done', 2, 2, 2, 'ok'],
    ]);
  }, 60_000);

  it('reads files and links out of a start, and drops the rest', async () => {
    const { requests, toRemove } = await code('desktop/native-integration/open-files-and-links');
    const win = { scheme: 'notes', types: ['.note'], screens: ['open'], cwd: 'C:\\Work', p: path.win32 };
    expect(
      requests(
        ['--allow-file-access', 'My day.note', 'D:\\Ä\\日記.NOTE', 'notes://open/42', 'run.exe', '..\\b.note'],
        win,
      ),
    ).toEqual([
      { kind: 'file', path: 'C:\\Work\\My day.note' },
      { kind: 'file', path: 'D:\\Ä\\日記.NOTE' },
      { kind: 'screen', screen: 'open', id: '42' },
      { kind: 'file', path: 'C:\\b.note' },
    ]);
    const linux = { ...win, cwd: '/work', p: path.posix };
    expect(requests(['file:///srv/a%20b.note', 'file://%zz/x.note', '--', '-odd.note'], linux)).toEqual([
      { kind: 'file', path: '/srv/a b.note' },
      { kind: 'file', path: '/work/-odd.note' },
    ]);
    const hostile = [
      'notes://delete/42',
      'notes://open/../../x',
      'notes://open/a%22b',
      `notes://open/${'a'.repeat(5000)}`,
      'NOTES://other/1',
      'notes:open',
      'notes://',
      'notes://open/1/2',
      'https://open/42',
      'javascript:alert(1)',
    ];
    expect(requests(hostile, win)).toEqual([]);
    const made = [
      { key: '.note\\OpenWith', name: 'Demo.Note', value: '' },
      { key: '.note', name: '', value: 'Demo.Note' },
    ];
    // Another program is the default now, so that value stays.
    expect(toRemove(made, (_key: string, name: string) => (name ? '' : 'Other.Note'))).toEqual([made[0]]);
  });

  it('lets only known messages of the own page through', async () => {
    const { gate, shaped, textUpTo, inside, openable } = await code('desktop/process-security/message-gate');
    const ran: unknown[] = [];
    const log: unknown[] = [];
    const call = gate(
      { rename: { accepts: shaped({ id: Number.isInteger, name: textUpTo(20) }), run: (v: unknown) => ran.push(v) } },
      { origins: ['app://notes'], log: (l: unknown) => log.push(l) },
    );
    const own = { origin: 'app://notes', parent: null };
    const good = { id: 1, name: 'A' };
    await call(own, 'rename', good);
    expect([textUpTo(20)('x'.repeat(20)), textUpTo(20)('')]).toEqual([true, false]);
    const bad: [unknown, string, unknown][] = [
      [null, 'rename', good],
      [{ origin: 'https://evil.example', parent: null }, 'rename', good],
      [{ origin: 'app://notes', parent: own }, 'rename', good],
      [own, 'constructor', good],
      [own, 'rename', { id: 1 }],
      [own, 'rename', { ...good, extra: 1 }],
      [own, 'rename', { id: '1', name: 'A' }],
      [own, 'rename', { id: 1, name: 'x'.repeat(21) }],
      [own, 'rename', null],
      [own, 'rename', JSON.parse('{"id":1,"__proto__":"A"}')],
    ];
    for (const [frame, channel, input] of bad) await expect(call(frame, channel, input)).rejects.toThrow('Refused');
    expect(ran).toEqual([good]);
    expect(log).toHaveLength(bad.length);
    expect(JSON.stringify(log)).not.toContain('xxx');
    const p = path.win32;
    expect(inside('C:\\data\\notes', 'a\\..\\..b.txt', p)).toBe('C:\\data\\notes\\..b.txt');
    for (const name of ['..\\notes-old\\a', '..', '.', 'D:\\a', 'C:\\data\\notes-old\\a', '\\\\server\\share\\a'])
      expect(() => inside('C:\\data\\notes', name, p), name).toThrow('Refused');
    expect(openable('https://example.org/a')).toBe('https://example.org/a');
    for (const a of ['file:///c:/x.exe', 'javascript:1', 'ms-msdt:/id', 'http://a.example', 'https://a@b.example', 'x'])
      expect(openable(a), a).toBeNull();
  });

  it('judges starts and memory, and works in slices', async () => {
    const m = await code('desktop/performance/start-and-memory-budget');
    const starts = [900, 1000, 1000, 1100, 1100, 1200, 1300, 1400, 1900, 9000];
    expect(m.startReport(starts, 2000)).toEqual({ ok: true, p90: 1900, worst: 9000, why: '' });
    expect(m.startReport(starts, 1500).why).toBe('1900 ms, 1500 allowed');
    expect(m.startReport(starts, 1900)).toMatchObject({ ok: true, why: '' });
    expect(m.startReport(starts.slice(1), 2000).ok).toBe(false);
    const hour = (mb: (minute: number) => number) => range(61).map((minute) => ({ minute, mb: mb(minute) }));
    expect(m.memoryGrowth(hour((t) => (t < 10 ? 500 : 200)))).toMatchObject({ ok: true, share: 0 });
    expect(m.memoryGrowth(hour((t) => 200 + t))).toMatchObject({ ok: false, why: '21% more memory' });
    expect(m.memoryGrowth(hour((t) => (t < 20 ? 200 : 220)))).toMatchObject({ ok: true, why: '' });
    // Minute 10 and 15 count, and so do the last five: without the edges the middle value is another.
    const edges = hour((t) => (t === 10 || t === 15 || t === 11 ? 100 : t < 20 ? 300 : 100));
    expect(m.memoryGrowth(edges).share).toBe(0);
    expect(m.memoryGrowth(hour(() => 200).slice(0, 40)).ok).toBe(false);
    let clock = 0;
    const slices: number[] = [];
    let from = 0;
    const opts = { now: () => clock, rest: async () => (slices.push(clock - from), (clock += 5), (from = clock)) };
    expect(await m.inSlices(range(100), () => (clock += 1), opts)).toBe(100);
    expect(Math.max(...slices)).toBe(8);
    expect(slices).toHaveLength(12);
    let done = 0;
    expect(await m.inSlices(range(100), () => (clock += ++done && 1), { ...opts, stopped: () => done >= 16 })).toBe(16);
  });

  it('keeps test runs away from the real profile', async () => {
    const m = await code('desktop/testing/packaged-app-in-a-spare-profile');
    const p = path.win32;
    const plan = { program: 'C:\\out\\Notes.exe', realProfile: 'C:\\me\\Notes', runFolder: 'C:\\tmp\\run-1', p };
    expect(m.launchPlan(plan).args).toEqual(['--user-data-dir=C:\\tmp\\run-1']);
    for (const runFolder of ['C:\\me\\Notes', 'c:\\ME\\notes\\test', 'C:\\me'])
      expect(() => m.launchPlan({ ...plan, runFolder }), runFolder).toThrow('real profile');
    expect(() => m.launchPlan({ ...plan, program: 'C:\\node_modules\\electron.exe' })).toThrow('development build');
    expect(m.changes({ a: '1:1', b: '2:1' }, { a: '1:1', b: '2:9', c: '0:1' })).toEqual(['b', 'c']);
    const ok = { passed: 8, failed: 0, skipped: 0 };
    const verdict = (runs: unknown[]) => m.verdict(runs, { expected: 8 });
    expect(verdict([ok, ok, ok])).toBe('ready');
    expect(verdict([ok, ok])).toBe('not ready');
    expect(verdict([ok, ok, { ...ok, skipped: 1 }])).toBe('not ready');
    expect(verdict([ok, ok, { ...ok, passed: 9 }])).toBe('not ready');
    expect(verdict([ok, { ...ok, passed: 7, failed: 1 }, ok])).toMatch('unsteady');
    expect(verdict([{ passed: 0, failed: 0, skipped: 0 }])).toMatch('incomplete');
    expect(verdict(range(3).map(() => ({ passed: 6, failed: 0, skipped: 2 })))).toMatch('incomplete');
  });

  it('knows what a package lacks, and writes a launcher line that reads back', async () => {
    const m = await code('desktop/cross-platform-packaging/what-each-package-needs');
    expect(m.newer('2.9', '2.35')).toBeLessThan(0);
    expect(m.newer('2.35', '2.35.0')).toBe(0);
    const mac = { hardenedRuntime: true, notarized: true, stapled: true, arches: ['x64', 'arm64'] };
    expect(m.packageProblems('macos', mac)).toEqual([]);
    expect(m.packageProblems('macos', { ...mac, arches: ['x64'], stapled: false })).toHaveLength(2);
    expect(m.packageProblems('macos', {})).toHaveLength(4);
    const flat = { sockets: ['wayland', 'fallback-x11'], filesystems: ['xdg-download'], sameId: true };
    expect(m.packageProblems('flatpak', flat)).toEqual([]);
    expect(m.packageProblems('flatpak', { ...flat, filesystems: ['home:ro'] })[0]).toMatch('file portal');
    expect(m.packageProblems('flatpak', { ...flat, sockets: ['x11'] })).toHaveLength(1);
    for (const sockets of [['wayland'], ['fallback-x11'], undefined])
      expect(m.packageProblems('flatpak', { ...flat, sockets })).toHaveLength(1);
    expect(m.packageProblems('appimage', { glibc: '2.39' }, { glibc: '2.35' })).toHaveLength(1);
    expect(m.packageProblems('appimage', { glibc: '2.31' }, { glibc: '2.35' })).toEqual([]);
    expect(m.packageProblems('windows', { digest: 'sha1', timestamped: true })).toHaveLength(1);
    expect(m.packageProblems('snap', {})).toHaveLength(1);
    // Reads the line the way the specification says: file escapes, then quotes, then field codes.
    const read = (line: string) => {
      const text = line.replace(/^Exec=/, '').replace(/\\\\/g, '\\');
      return [...text.matchAll(/"((?:\\.|[^"\\])*)"|(\S+)/g)].map((w) =>
        (w[1] === undefined ? w[2]! : w[1].replace(/\\(.)/g, '$1')).replace(/%%/g, '%'),
      );
    };
    const odd = ['/opt/My App/run', '--name=100% "sure" $HOME `x` \\ ~;'];
    expect(read(m.execLine(odd[0], [odd[1]], '%U'))).toEqual([...odd, '%U']);
    expect(m.execLine('/opt/a b', ['$x'], '%F')).toBe('Exec="/opt/a b" "\\\\$x" %F');
    expect(() => m.execLine('/opt/a=b')).toThrow();
  });

  it('takes only updates that are signed, fresh, newer and whole', async () => {
    const m = await code('desktop/auto-update/signed-and-never-older');
    const key = generateKeyPairSync('ed25519');
    const next = generateKeyPairSync('ed25519');
    const file = Buffer.from('new program');
    const sha256 = createHash('sha256').update(file).digest('hex');
    const about = { version: '1.10.0', counter: 7, percent: 100, size: file.length, sha256, expires: '2027-01-10' };
    const state = {
      keys: [key.publicKey, next.publicKey],
      now: Date.parse('2027-01-01'),
      installed: '1.9.0',
      highest: 6,
      installId: 'a',
    };
    const offer = (change: object, by = key) => {
      const bytes = Buffer.from(JSON.stringify({ ...about, ...change }));
      return m.readUpdate(bytes, sign(null, bytes, by.privateKey), state);
    };
    expect(offer({})).toMatchObject({ update: { version: '1.10.0' }, highest: 7 });
    expect(offer({}, next).update).toBeDefined();
    expect(offer({}, generateKeyPairSync('ed25519')).no).toBe('signature');
    const bytes = Buffer.from(JSON.stringify(about));
    const signature = sign(null, bytes, key.privateKey);
    bytes[bytes.length - 3]! ^= 1;
    expect(m.readUpdate(bytes, signature, state).no).toBe('signature');
    expect(offer({ expires: '2026-12-31' }).no).toBe('expired');
    expect(offer({ expires: 'soon' }).no).toBe('expired');
    expect(offer({ counter: 5 }).no).toBe('older description');
    expect(offer({ counter: '9' }).no).toBe('older description');
    for (const version of ['1.8.9', '1.9.0', '1.10', 'latest']) expect(offer({ version }).no).toBe('nothing newer');
    expect(offer({ percent: 0 })).toEqual({ no: 'not yet', highest: 7 });
    expect(m.wholeFile(about, file)).toBe(true);
    expect(m.wholeFile(about, Buffer.from('new prograM'))).toBe(false);
    expect(m.wholeFile(about, Buffer.concat([file, file]))).toBe(false);
    expect(m.wholeFile(about, file.subarray(1))).toBe(false);
    const installs = range(10_000).map((i) => `install-${i}`);
    const first = installs.filter((i) => m.inShare(i, '1.10.0', 10));
    expect(first.length).toBeGreaterThan(800);
    expect(first.length).toBeLessThan(1200);
    expect(first.every((i) => m.inShare(i, '1.10.0', 50))).toBe(true);
    expect(installs.every((i) => m.inShare(i, '1.10.0', 100))).toBe(true);
    // The next version starts with other people.
    expect(first.filter((i) => m.inShare(i, '1.11.0', 10)).length).toBeLessThan(250);
  });

  it('finds clashing shortcuts, and draws and selects rows of a long list', async () => {
    const m = await code('desktop/ui-patterns/commands-and-long-lists');
    expect([m.keys('Shift+Mod+K', 'mac'), m.keys('Mod+Shift+k', 'windows')]).toEqual(['cmd+shift+k', 'ctrl+shift+k']);
    const c = (id: string, shortcut: string, where = 'app', more = {}) => ({
      id,
      shortcut,
      where,
      menu: 'File',
      ...more,
    });
    expect(m.commandProblems([c('open', 'Mod+O'), c('copy', 'Mod+C', 'app', { standard: true })], 'mac')).toEqual([]);
    expect(m.commandProblems([c('a', 'Mod+K', 'list'), c('b', 'Mod+K', 'editor')], 'linux')).toEqual([]);
    expect(m.commandProblems([c('a', 'Mod+K', 'list'), c('b', 'Mod+K')], 'linux')).toEqual(['a and b: both ctrl+k']);
    expect(m.commandProblems([c('hide', 'Mod+H')], 'mac')).toEqual(['hide: cmd+h belongs to the system']);
    expect(m.commandProblems([c('hide', 'Mod+H')], 'windows')).toEqual([]);
    expect(m.commandProblems([c('x', 'Mod+X', 'app', { menu: '' })], 'windows')).toHaveLength(2);
    const list = { height: 600, row: 24, count: 10_000 };
    expect(m.rowsToDraw({ ...list, top: 0 })).toEqual({ first: 0, end: 30, above: 0, below: 9970 * 24 });
    for (const top of [0, 13, 119_988, 239_400, 999_999]) {
      const r = m.rowsToDraw({ ...list, top });
      expect(r.above + (r.end - r.first) * 24 + r.below).toBe(240_000);
      expect(r.end - r.first).toBeLessThan(100);
      if (top < 240_000) expect(r.first * 24 <= top && r.end * 24 >= Math.min(240_000, top + 600)).toBe(true);
    }
    expect(m.rowsToDraw({ ...list, count: 0, top: 0 })).toEqual({ first: 0, end: 0, above: 0, below: 0 });
    const ids = [...'abcdef'];
    let s = m.select(ids, { chosen: new Set(), anchor: null }, 'b');
    s = m.select(ids, s, 'e', { shift: true });
    expect([...s.chosen].join('')).toBe('bcde');
    s = m.select(ids, s, 'a', { shift: true });
    expect([[...s.chosen].join(''), s.anchor]).toEqual(['ab', 'b']);
    s = m.select(ids, s, 'f', { mod: true });
    s = m.select(ids, s, 'a', { mod: true });
    expect([...s.chosen].join('')).toBe('bf');
    // The anchor was filtered away, so shift starts anew.
    expect([...m.select(['c', 'd'], s, 'd', { shift: true }).chosen]).toEqual(['d']);
  });

  it('finds controls without a name, role, state or way to them', async () => {
    const m = await code('desktop/accessibility/names-roles-and-reach');
    const button = (name: string, more = {}) => ({ role: 'button', name, focusable: true, action: true, ...more });
    const window = (...children: unknown[]) => ({ role: 'window', name: 'Notes', children });
    const box = { role: 'checkbox', name: 'Wrap lines', focusable: true, action: true, state: { checked: false } };
    expect(m.treeProblems(window(button('Save'), box, { role: 'text', name: 'Ready' }))).toEqual([]);
    expect(m.treeProblems(window(button(' ')))[0]).toMatch('no name');
    expect(m.treeProblems(window(button('Save', { focusable: false })))[0]).toMatch('not reached by keyboard');
    expect(m.treeProblems(window(button('Save', { role: 'image' })))[0]).toMatch('does not say so');
    expect(m.treeProblems(window(button('Save button')))[0]).toMatch('read twice');
    expect(m.treeProblems(window({ ...box, state: {} }))[0]).toBe(
      'window "Notes" > checkbox "Wrap lines": does not tell "checked"',
    );
    expect(m.treeProblems(window(button('Remove'), button('Remove'), button('Remove')))).toHaveLength(1);
    // Two texts that say the same are no problem: nobody has to choose between them.
    const text = { role: 'text', name: 'Today' };
    expect(m.treeProblems(window(text, text))).toEqual([]);
    const all = ['menu', 'list', 'save'];
    expect(m.reach({ menu: 'list', list: 'save', save: 'menu' }, 'menu', all)).toEqual({ missed: [], trap: null });
    expect(m.reach({ menu: 'list', list: 'list' }, 'menu', all)).toEqual({ missed: ['save'], trap: 'list' });
  });

  it('installs for one person or everyone, and removes only its own files', async () => {
    const m = await code('desktop/installers-signing/one-person-or-everyone');
    const dirs = { programFiles: 'C:\\Program Files', localAppData: 'C:\\Local' };
    const plan = (scope: string, more = {}) =>
      m.installPlan({ scope, id: 'example.notes', name: 'Notes', dirs, ...more });
    expect(plan('person')).toEqual({
      folder: 'C:\\Local\\Programs\\Notes',
      registry: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\example.notes',
      administrator: false,
    });
    expect(plan('everyone')).toMatchObject({ folder: 'C:\\Program Files\\Notes', administrator: true });
    expect(plan('everyone').registry).toMatch(/^HKLM/);
    for (const bad of [{ id: 'a\\b' }, { id: '' }, { name: '..\\x' }, { name: '' }])
      expect(() => plan('person', bad), JSON.stringify(bad)).toThrow();
    const now = { scope: 'person', build: 7 };
    const step = (found: object[]) => m.beforeInstall(found, now);
    expect(step([])).toBe('install');
    expect([6, 7].map((build) => step([{ scope: 'person', build }]))).toEqual(['update', 'repair']);
    expect(step([{ scope: 'person', build: 8 }])).toMatch('newer');
    expect(
      step([
        { scope: 'person', build: 6 },
        { scope: 'everyone', build: 6 },
      ]),
    ).toMatch('for everyone');
    const root = 'D:\\';
    const list = ['Notes.exe', 'res/app.dat'];
    expect(m.toRemove({ root, list, disk: ['notes.EXE', 'res\\app.dat', 'holiday.jpg'] })).toEqual({
      files: ['notes.EXE', 'res\\app.dat'],
      stay: ['holiday.jpg'],
      folder: false,
    });
    expect(m.toRemove({ root: 'C:\\N', list, disk: ['Notes.exe'] })).toEqual({
      files: ['Notes.exe'],
      stay: [],
      folder: true,
    });
    expect(m.toRemove({ root: 'C:\\N', list: ['..data'], disk: [] }).folder).toBe(true);
    for (const bad of ['..\\x', '..', '.', 'D:\\x', 'a\\..\\..\\x', '\\\\server\\share\\x'])
      expect(() => m.toRemove({ root: 'C:\\N', list: [bad], disk: [] }), bad).toThrow('Not in the program folder');
    const mine = (x: string) => x.startsWith('Documents');
    expect(
      m.traces({
        before: ['system.ini', 'Documents/old.txt'],
        installed: ['system.ini', 'Documents/old.txt', 'Notes.exe', 'Documents/new.txt'],
        after: ['Documents/new.txt', 'HKCU/Notes', 'system.ini'],
        mine,
      }),
    ).toEqual({ leftBehind: ['HKCU/Notes'], lost: ['Documents/old.txt'] });
  });
});

describe('mobile examples', () => {
  it('keeps a form through turning, ending and a lost answer', async () => {
    const m = await code('mobile/lifecycle-state/what-to-save-where');
    expect([
      m.placeFor({ secret: true, typed: true }),
      m.placeFor({ typed: true, onServer: true }),
      m.placeFor({ onServer: true }),
      m.placeFor({ bytes: 1000 }),
      m.placeFor({ bytes: 1001 }),
    ]).toEqual(['key store, or ask again', 'storage', 'memory, with its id in saved state', 'saved state', 'storage']);
    const storage = new Map<string, string>();
    let running = new Map();
    let keys = 0;
    const orders = new Map<string, string>();
    const calls: string[] = [];
    let answer: (key: string) => Promise<{ ok: boolean }> = async () => ({ ok: true });
    const post = (text: string, key: string) => {
      calls.push(key);
      orders.set(key, text);
      return answer(key);
    };
    const open = (id = 'ann:7') => m.openForm({ id, storage, running, post, newKey: () => `k${++keys}` });
    expect(await open().resume()).toBe('open');
    expect(open().type('two cups')).toBe(true);
    // Turned: another screen, the same text. Another person: nothing.
    expect(open().read()).toMatchObject({ text: 'two cups', key: null, state: 'open' });
    expect(open('ben:7').read().text).toBe('');
    // Turned five times during a slow request.
    let finish: (answer: { ok: boolean }) => void = () => {};
    answer = () => new Promise((r) => (finish = r));
    const first = open().send();
    const after = range(5).map(() => open().resume());
    expect(open().type('three cups')).toBe(false);
    finish({ ok: false });
    expect(await Promise.all([first, ...after])).toEqual(range(6).map(() => 'refused'));
    expect(calls).toEqual(['k1']);
    // Refused: the text is back, may be changed, and gets a new key.
    expect(open().read()).toEqual({ text: 'two cups', key: null, state: 'open' });
    expect(open().type('one cup')).toBe(true);
    // Ended while nobody knows whether it arrived: the memory is gone, storage is not.
    answer = () => new Promise(() => {});
    void open().send();
    running = new Map();
    answer = async () => Promise.reject(new Error('offline'));
    await expect(open().resume()).rejects.toThrow('offline');
    expect(open().read()).toEqual({ text: 'one cup', key: 'k2', state: 'sending' });
    answer = async () => ({ ok: true });
    expect(await open().resume()).toBe('sent');
    expect(calls).toEqual(['k1', 'k2', 'k2', 'k2']);
    expect([...orders]).toEqual([
      ['k1', 'two cups'],
      ['k2', 'one cup'],
    ]);
    expect([storage.size, running.size]).toEqual([0, 0]);
    expect(await open().resume()).toBe('open');
  });

  it('goes back to the parent of each screen', async () => {
    const m = await code('mobile/navigation-layout/back-from-anywhere');
    const parents = { home: null, orders: 'home', order: 'orders', loop: 'loop' };
    expect(m.stackFor(parents, 'order')).toEqual(['home', 'orders', 'order']);
    expect(() => m.stackFor(parents, 'loop')).toThrow('back to itself');
    expect(() => m.stackFor(parents, 'toString')).toThrow('no parent');
    let s = { stack: m.stackFor(parents, 'order'), sheet: 'share', dirty: true } as Code;
    s = m.back(s);
    expect([s.sheet, s.stack.length]).toEqual([null, 3]);
    s = m.back(s);
    expect([s.draftSaved, s.stack.at(-1)]).toEqual([true, 'orders']);
    expect(m.back(m.back(s))).toBeNull();
    expect([599, 600, 839, 840, 1199, 1200, 1600].map(m.widthClass)).toEqual(
      'compact medium medium expanded expanded large extra-large'.split(' '),
    );
    const close = { name: 'close', width: 44, height: 44 };
    expect([m.hardToHit([close], 'ios'), m.hardToHit([close], 'android')]).toEqual([
      [],
      ['close: 44 by 44, 48 needed'],
    ]);
  });

  it('asks for a permission, and compares traffic with the declaration', async () => {
    const m = await code('mobile/permissions-privacy/ask-in-context');
    expect(m.beforeAsking({ granted: true })).toBe('use it');
    expect(m.beforeAsking({ granted: false, rationale: false })).toBe('ask');
    expect(m.beforeAsking({ granted: false, rationale: true })).toBe('explain, then ask');
    const after = (granted: boolean, rationaleBefore: boolean, rationaleAfter: boolean) =>
      m.afterAsking({ granted, rationaleBefore, rationaleAfter });
    expect(after(true, false, false)).toEqual({ feature: 'on' });
    expect(after(false, false, true).settingsLink).toBeUndefined();
    expect(after(false, true, false)).toMatchObject({ settingsLink: true, forGood: true });
    expect(after(false, false, false)).toMatchObject({ feature: 'off', settingsLink: true, forGood: false });
    const declared = [
      { host: 'api.example', field: 'email' },
      { host: 'api.example', field: 'city' },
    ];
    const seen = [
      { host: 'api.example', fields: ['email'] },
      { host: 'ads.example', fields: ['adId', 'city'] },
      { host: 'api.example', fields: ['phone'] },
    ];
    expect(m.undeclared(seen, declared)).toEqual(['ads.example: adId', 'ads.example: city', 'api.example: phone']);
    expect(m.neverSeen(seen, declared)).toEqual([declared[1]]);
  });

  it('ends the same wherever background work is cut', async () => {
    const m = await code('mobile/background-work/checkpoints');
    const parts = ['a', 'b', 'c', 'd'];
    let sendsOfAll = 0;
    // Each cut is one step of the work: before a send, after it, before the save and after it.
    for (const cut of range(17)) {
      const saved = new Map<string, number>();
      const server = new Map<string, string>();
      let step = 0;
      const may = () => {
        if (step++ === cut) throw new Error('cut');
      };
      const store = {
        read: async (id: string) => saved.get(id),
        write: async (id: string, at: number) => (may(), saved.set(id, at), may()),
      };
      const send = async (key: string, part: string) => (may(), sendsOfAll++, server.set(key, part), may());
      let end;
      for (let tries = 0; tries < 3 && end?.state !== 'done'; tries++)
        end = await m.run({ id: 'backup', parts }, store, send).catch(() => null);
      expect(end, `cut at ${cut}`).toEqual({ state: 'done', done: 4 });
      expect([...server.values()], `cut at ${cut}`).toEqual(parts);
    }
    // In 17 runs of 4 parts, a part went out twice when the cut fell between sent and saved.
    expect(sendsOfAll).toBe(17 * 4 + 8);
    const store = { read: async () => 1, write: async () => {} };
    expect(
      await m.run(
        { id: 'x', parts },
        store,
        async () => {},
        () => false,
      ),
    ).toEqual({ state: 'later', done: 1 });
    const wait = (attempt: number, random: number) =>
      m.afterFailure({ status: 503, attempt }, { random: () => random }).seconds;
    expect([wait(1, 0), wait(1, 1), wait(3, 1)]).toEqual([15, 30, 120]);
    expect(m.afterFailure({ status: 500, attempt: 7 }, { most: 600, random: () => 1 }).seconds).toBe(600);
    expect(m.afterFailure({ status: 0, attempt: 8 }).do).toMatch('give up');
    expect(m.afterFailure({ status: 422, attempt: 1 }).do).toMatch('give up');
    expect(m.afterFailure({ status: 400, attempt: 1 }).do).toMatch('give up');
    expect(m.afterFailure({ status: 429, attempt: 1 }).do).toBe('try again');
    expect(m.afterFailure({ status: 401, attempt: 1 }).do).toBe('ask for sign-in');
    expect(m.kindOfWork({ exactTime: true })).toMatch('alarm');
    expect(m.kindOfWork({ personWaits: true, minutes: 1 })).toMatch('now');
    expect(m.kindOfWork({ personWaits: true, minutes: 20 })).toMatch('transfer');
    expect(m.kindOfWork({ minutes: 60 })).toMatch('in parts');
    expect(m.kindOfWork({ minutes: 10 })).toBe('scheduled work');
    expect(m.kindOfWork({ personWaits: true, minutes: 3 })).toMatch('now');
  });

  it('sends pushes to the account that is signed in, and follows known taps', async () => {
    const m = await code('mobile/push-notifications/right-account-right-screen');
    const day = 86_400_000;
    const d = new m.Devices();
    d.seen('phone', 'ann', 0);
    d.seen('tablet', 'ann', 20 * day);
    expect(d.tokensOf('ann', 25 * day)).toEqual(['phone', 'tablet']);
    expect(d.tokensOf('ann', 30 * day)).toEqual(['phone', 'tablet']);
    expect(d.tokensOf('ann', 31 * day)).toEqual(['tablet']);
    d.seen('phone', 'ben', 31 * day);
    expect([d.tokensOf('ann', 31 * day), d.tokensOf('ben', 31 * day)]).toEqual([['tablet'], ['phone']]);
    d.signedOut('phone');
    expect(d.tokensOf('ben', 31 * day)).toEqual([]);
    d.result('tablet', 'INVALID_ARGUMENT');
    d.result('tablet', 'UNAVAILABLE', true);
    expect(d.rows.size).toBe(1);
    d.result('tablet', 'UNREGISTERED');
    expect(d.rows.size).toBe(0);
    const tap = (data: object, account: string | null = 'ann') => m.tapLeadsTo({ account: 'ann', ...data }, account);
    expect(tap({ kind: 'order', id: '42' })).toMatchObject({ screen: 'order', id: '42' });
    expect(tap({ kind: 'order', id: '42' }, null)).toEqual({ screen: 'sign-in' });
    expect(tap({ kind: 'order', id: '42' }, 'ben')).toMatchObject({ screen: 'home' });
    for (const bad of [{ kind: 'order', id: '4/2' }, { kind: 'toString', id: '1' }, { kind: 'order' }, {}])
      expect(tap(bad)).toEqual({ screen: 'home' });
    const isNew = m.once(2);
    expect(['a', 'a', 'b', 'c', 'c', 'a'].map((id) => isNew(id))).toEqual([true, false, true, true, false, true]);
  });

  it('reads a screen aloud and finds what is cut off', async () => {
    const m = await code('mobile/accessibility/large-text-and-spoken-order');
    const boxes = [
      { name: 'Pay', needs: 60, has: 48, action: true },
      { name: 'Total', needs: 40, has: 40 },
    ];
    expect(m.cutOff(boxes)).toEqual(['Pay: an action is cut, 12 missing']);
    const row = (label: string, more = {}) => ({
      role: 'button',
      children: [{ decorative: true, label: 'file.png' }, { label }, { label: 'overdue' }],
      ...more,
    });
    const good = m.speak({
      children: [
        { label: 'Invoices' },
        row('March', { gestures: [{ kind: 'swipe', does: 'Delete' }], actions: ['Delete'] }),
      ],
    });
    expect(good).toEqual({ lines: ['Invoices', 'March, overdue, button'], problems: [] });
    const bad = m.speak({
      children: [
        { role: 'button' },
        row('March', { gestures: [{ kind: 'swipe', does: 'Delete' }] }),
        { role: 'button', label: 'Save button' },
        { role: 'switch', label: 'Wi-Fi only' },
        { role: 'link', label: 'More' },
        { role: 'link', label: 'More' },
      ],
    });
    expect(bad.problems).toEqual([
      'line 1: a button without a label',
      '"March, overdue, button": "Delete" is only behind a swipe',
      '"Save button, button": says button twice',
      '"Wi-Fi only, switch": does not say on or off',
      '"More, link": more than once, so nobody knows which',
    ]);
  });

  it('tells a slower build from noise', async () => {
    const m = await code('mobile/performance/slow-frames-and-a-gate');
    const frames = [...range(97).map(() => 10), 20, 90, 800];
    expect(m.frameReport(frames)).toMatchObject({ slow: 0.03, frozen: 1 });
    expect(m.frameReport(frames, 120).slow).toBe(1);
    // Between two values, worked out by hand: place 2.85 of 10, 20, 30, 40.
    expect(m.frameReport([40, 10, 30, 20]).p95).toBeCloseTo(38.5, 5);
    expect(m.median([1, 2, 3, 10])).toBe(2.5);
    const steady = range(10).map((i) => 1000 + i * 5);
    const times = (f: number) => steady.map((v) => v * f);
    expect(m.gate(steady, times(1.2)).answer).toBe('worse');
    expect(m.gate(steady, times(1.09)).answer).toBe('fine');
    expect(m.gate(steady, times(0.8)).answer).toBe('fine');
    expect(m.gate(steady, steady.slice(1)).why).toBe('fewer than 10 runs');
    const wild = range(10).map((i) => 1000 + i * 100);
    expect(m.gate(steady, wild).answer).toBe('measure again');
    // One odd run does not decide it.
    expect(m.gate(steady, [...steady.slice(1), 5000]).answer).toBe('fine');
  });

  it('signs in with PKCE and refreshes once', async () => {
    const m = await code('mobile/secure-storage-auth/system-browser-sign-in');
    // The pair printed in RFC 7636, appendix B.
    expect(m.challenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
    const redirect = 'com.example.notes:/back';
    const to = { redirect, issuer: 'https://id.example' };
    const start = () =>
      m.startSignIn({ authorize: 'https://id.example/go?tenant=1', client: 'notes', redirect, scope: 'openid' });
    const { url, pending } = start();
    const q = new URL(url).searchParams;
    expect(pending.verifier).toMatch(/^[\w-]{43}$/);
    expect([q.get('tenant'), q.get('code_challenge_method'), q.get('redirect_uri')]).toEqual(['1', 'S256', redirect]);
    expect(url).not.toContain(pending.verifier);
    const back = (more: string) => `${redirect}?code=abc&state=${pending.state}${more}`;
    expect(() => m.finishSignIn(`${redirect}?code=abc`, pending, to)).toThrow('Not the sign-in');
    expect(() => m.finishSignIn(`${redirect}?code=abc&state=${'é'.repeat(22)}`, pending, to)).toThrow(
      'Not the sign-in',
    );
    expect(() => m.finishSignIn(back('').replace('/back', '/other'), pending, to)).toThrow('return address');
    expect(() => m.finishSignIn(back('&iss=https://evil.example'), pending, to)).toThrow('Another');
    expect(m.finishSignIn(back('&iss=https://id.example'), pending, to)).toEqual({
      code: 'abc',
      code_verifier: pending.verifier,
    });
    expect(() => m.finishSignIn(back(''), pending, to)).toThrow('Not the sign-in');
    const other = start().pending;
    expect(m.finishSignIn(`${redirect}?error=access_denied&state=${other.state}`, other, to)).toEqual({
      cancelled: true,
    });
    let calls = 0;
    const refresh = m.oneRefresh(async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 5));
      if (calls === 2) throw new Error('offline');
      return calls;
    });
    expect(await Promise.all(range(20).map(() => refresh()))).toEqual(range(20).map(() => 1));
    await expect(refresh()).rejects.toThrow('offline');
    expect(await refresh()).toBe(3);
  });

  it('turns a link into a known screen or nothing', async () => {
    const m = await code('mobile/deep-links/parse-then-confirm');
    const read = (link: unknown) => m.readLink(link, ['food.example']);
    expect(read('https://food.example/recipe/12#x')).toEqual({ screen: 'recipe', values: { id: '12' }, confirm: null });
    expect(read('https://food.example/invite/AB12CD34').confirm).toBe('Join this group?');
    expect(read('https://food.example/search?q=so%C3%9Fe&utm=1').values).toEqual({ q: 'soße' });
    const hostile = [
      'https://evil.example/recipe/12',
      'http://food.example/recipe/12',
      'https://food.example@evil.example/recipe/12',
      'https://user@food.example/recipe/12',
      'https://food.example:8443/recipe/12',
      'https://food.example.evil.example/recipe/12',
      'https://food.example/recipe/12%2F..%2Fpay',
      'https://food.example/recipe/12/delete',
      'https://food.example/search?q=a&q=b',
      'https://food.example/search?q=a%00b',
      'javascript:alert(1)',
      `https://food.example/search?q=${'a'.repeat(3000)}`,
    ];
    expect(hostile.map(read)).toEqual(hostile.map(() => null));
    expect([read(null), read('')]).toEqual([null, null]);
    const print = range(32)
      .map(() => 'AB')
      .join(':');
    expect(m.assetLinks('com.example.food', [print])[0].target.sha256_cert_fingerprints).toEqual([print]);
    expect(() => m.assetLinks('com.example.food', [print.toLowerCase()])).toThrow();
    expect(() => m.assetLinks('com.example.food', [])).toThrow();
  });

  it('grants a purchase once, whatever comes twice or late', async () => {
    const m = await code('mobile/in-app-purchases/grant-once-from-the-server');
    const p = new m.Purchases();
    const paid = { product: 'pro', state: 'active', at: 10, until: 100, confirmed: false };
    // The store's message is there first, then the app, then the app again after a crash.
    expect(p.record('t1', paid, null)).toEqual({ confirm: false });
    expect(p.mayUse('ann', 'pro', 20)).toBe(false);
    expect(p.record('t1', paid, 'ann')).toEqual({ confirm: true });
    expect(p.record('t1', { ...paid, confirmed: true }, 'ann')).toEqual({ confirm: false });
    expect([p.rows.size, p.rows.get('t1').granted, p.mayUse('ann', 'pro', 20)]).toEqual([1, 1, true]);
    expect(p.record('t1', paid, 'ben')).toEqual({ no: 'belongs to another account' });
    expect([p.mayUse('ben', 'pro', 20), p.mayUse('ann', 'other', 20), p.mayUse('ann', 'pro', 100)]).toEqual([
      false,
      false,
      false,
    ]);
    const state = (s: string, at: number) => {
      p.record('t1', { ...paid, state: s, at }, null);
      return p.mayUse('ann', 'pro', 20);
    };
    expect([state('grace', 11), state('hold', 12), state('active', 13), state('refunded', 14)]).toEqual([
      true,
      false,
      true,
      false,
    ]);
    // The older message comes late and changes nothing.
    expect(state('active', 13)).toBe(false);
    const later = ['cancelled', 'paused', 'pending', 'expired', 'active'].map((s, i) => state(s, 15 + i));
    expect(later).toEqual([true, false, false, false, true]);
    expect(p.record('t2', { ...paid, state: 'pending' }, 'ben')).toEqual({ confirm: false });
    expect(p.mayUse('ben', 'pro', 20)).toBe(false);
    expect(p.record('t2', { ...paid, at: 11 }, 'ben')).toEqual({ confirm: true });
    expect(p.mayUse('ben', 'pro', 20)).toBe(true);
    expect(m.message('hold')).toMatch('paused');
    expect(m.message('active')).toBe('');
  });

  it('widens, waits or halts by what the numbers can prove', async () => {
    const m = await code('mobile/store-release/staged-rollout');
    const [low, high] = m.range(10, 200);
    // Wilson's range for 10 of 200, worked out by hand: 0.0274 to 0.0896.
    expect(low).toBeCloseTo(0.0274, 4);
    expect(high).toBeCloseTo(0.0896, 4);
    expect(m.range(0, 0)).toEqual([0, 1]);
    const next = (more: object) =>
      m.nextStep({ crashes: 0, sessions: 20_000, hours: 30, usual: 0.004, share: 5, ...more });
    expect(next({ crashes: 80 })).toEqual({ do: 'widen', to: 20 });
    expect(next({ crashes: 200 }).do).toBe('halt');
    expect(next({ crashes: 200, hours: 2 }).do).toBe('halt');
    expect(next({ crashes: 80, hours: 2 }).why).toMatch('less than a day');
    expect(next({ crashes: 80, hours: 24 }).do).toBe('widen');
    expect(next({ crashes: 1, sessions: 200 }).why).toMatch('too few');
    expect(next({ crashes: 80, share: 100 })).toEqual({ do: 'done' });
    const build = { code: 12, target: 36, debuggable: false, permissions: ['CAMERA'] };
    const rules = { used: [9, 11], targetNeeded: 36, declared: ['CAMERA'] };
    expect(m.uploadProblems(build, rules)).toEqual([]);
    expect(m.uploadProblems({ ...build, code: 1 }, { ...rules, used: [] })).toEqual([]);
    const bad = { code: 11, target: 35, debuggable: true, permissions: ['CAMERA', 'CONTACTS'] };
    expect(m.uploadProblems(bad, rules)).toHaveLength(4);
  });

  it('picks few phones with reasons, and finds unsteady tests', async () => {
    const m = await code('mobile/device-testing/matrix-with-reasons');
    const devices = [
      { name: 'A', covers: ['newest', 'large'] },
      { name: 'B', covers: ['oldest', 'small', 'weak'] },
      { name: 'C', covers: ['small', 'most used'] },
      { name: 'D', covers: ['newest'] },
    ];
    expect(m.matrix(devices, ['oldest', 'newest', 'small', 'large', 'weak', 'most used'])).toEqual({
      chosen: [
        { name: 'B', reasons: ['oldest', 'small', 'weak'] },
        { name: 'A', reasons: ['newest', 'large'] },
        { name: 'C', reasons: ['most used'] },
      ],
      missing: [],
    });
    expect(m.matrix(devices, ['newest', 'foldable']).missing).toEqual(['foldable']);
    const r = (test: string, commit: string, passed: boolean, device = 'A') => ({ test, commit, passed, device });
    expect(
      m.unsteady([
        r('pay', '1', true),
        r('pay', '1', false),
        r('login', '1', false),
        r('login', '2', true),
        r('list', '1', true),
        r('list', '1', false, 'B'),
      ]),
    ).toEqual(['pay']);
    const aside = { pay: { who: 'ann', until: '2027-01-10' }, list: { until: '2027-01-10' } };
    expect([
      m.blocks('pay', false, aside, '2027-01-09'),
      m.blocks('pay', false, aside, '2027-01-10'),
      m.blocks('pay', false, aside, '2027-01-11'),
      m.blocks('list', false, aside, '2027-01-09'),
      m.blocks('login', false, aside, '2027-01-09'),
      m.blocks('login', true, aside, '2027-01-09'),
    ]).toEqual([false, false, true, true, true, false]);
  });
});

describe('web examples', () => {
  it('writes a strict policy and refuses changes from other sites', async () => {
    const m = await code('web/security/strict-policy-and-post-check');
    const nonce = 'q83vEjRWeJq83vEjRWeJqg==';
    const p = m.policy(nonce, { report: 'csp' });
    expect(p).toContain(`script-src 'nonce-${nonce}' 'strict-dynamic'`);
    expect(p).not.toContain('unsafe');
    for (const bad of ['', 'abc', `${nonce}'; script-src *`, `${nonce}\r\nX: 1`]) expect(() => m.policy(bad)).toThrow();
    const cookie = m.sessionCookie('A'.repeat(32), 3600);
    for (const part of ['__Host-', 'Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax']) expect(cookie).toContain(part);
    expect(cookie).not.toContain('Domain');
    expect(() => m.sessionCookie('a; Domain=x', 1)).toThrow();
    const own = 'https://shop.example';
    const may = (method: string, headers: object) => m.mayChange(method, headers, own);
    expect(may('GET', { 'sec-fetch-site': 'cross-site' })).toBe(true);
    expect(may('POST', { 'sec-fetch-site': 'same-origin' })).toBe(true);
    expect(may('POST', { origin: own })).toBe(true);
    for (const headers of [
      { 'sec-fetch-site': 'cross-site', origin: own },
      { 'sec-fetch-site': 'same-site' },
      { origin: 'https://evil.example' },
      { origin: 'null' },
      {},
    ])
      expect(may('DELETE', headers), JSON.stringify(headers)).toBe(false);
    expect(m.corsHeaders('https://evil.example', [own])).toEqual({ Vary: 'Origin' });
    expect(m.corsHeaders(own, [own])['Access-Control-Allow-Origin']).toBe(own);
    expect(m.corsHeaders(own, [own])).toMatchObject({ 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' });
  });

  it('gives each page one address, one head and an honest status', async () => {
    const m = await code('web/seo-metadata/one-address-one-head');
    const site = 'https://www.shop.example';
    const page = {
      path: '/Tea/',
      title: 'Tea & "more" </script>',
      description: 'All <b>tea</b>',
      image: '/tea.jpg',
      kind: 'WebPage',
      state: 'live',
    };
    expect(m.canonical('http://shop.example/Tea/?utm_source=x&size=2&color=1#top', site)).toBe(
      'https://www.shop.example/tea?color=1&size=2',
    );
    expect(m.canonical('/', site)).toBe(`${site}/`);
    const head = m.head(page, site) as string;
    expect(head.match(/<title>/g)).toHaveLength(1);
    expect(head).toContain('<title>Tea &#38; &#34;more&#34; &#60;/script&#62;</title>');
    expect(head.match(/<\/script>/g)).toHaveLength(1);
    const data = JSON.parse(/ld\+json">(.*)<\/script>/.exec(head)![1]!);
    expect([data.name, data.url]).toEqual([page.title, `${site}/tea`]);
    expect(m.answerFor(page, '/tea?color=1', site)).toEqual({ status: 200 });
    expect(m.answerFor(page, '/TEA/', site)).toEqual({ status: 301, location: `${site}/tea` });
    expect(m.answerFor({ ...page, state: 'removed' }, '/tea', site)).toEqual({ status: 410 });
    expect(m.answerFor({ ...page, state: 'moved', movedTo: '/Coffee' }, '/tea', site).location).toBe(`${site}/coffee`);
    expect(m.answerFor(undefined, '/x', site)).toEqual({ status: 404 });
    const pages = [
      page,
      { ...page, path: '/coffee', description: '' },
      { path: '/old', state: 'moved', movedTo: '/gone' },
      { path: '/gone', state: 'removed' },
      { path: '/older', state: 'moved', movedTo: '/tea' },
    ];
    expect(m.siteProblems(pages, site)).toEqual([
      '/coffee and /Tea/: the same title',
      '/coffee: no description',
      '/old: moved to a page that is not live',
    ]);
  });

  it('resolves tokens, checks both themes and finds raw colours', async () => {
    const m = await code('web/design-systems/tokens-in-two-themes');
    const theme = (text: string, surface: string) => ({
      palette: {
        $description: 'raw',
        ink: { $value: '#1a1a1a' },
        paper: { $value: '#ffffff' },
        grey: { $value: '#8a8a8a' },
      },
      role: { text: { $value: text }, surface: { $value: surface }, quiet: { $value: '{palette.grey}' } },
    });
    const themes = {
      light: theme('{palette.ink}', '{palette.paper}'),
      dark: theme('{palette.paper}', '{palette.ink}'),
    };
    expect(m.resolve(themes.dark)['role.surface']).toBe('#1a1a1a');
    expect(() => m.resolve({ a: { $value: '{b}' }, b: { $value: '{a}' } })).toThrow('a > b > a');
    expect(() => m.resolve({ a: { $value: '{c}' } })).toThrow('a points to c');
    expect(m.contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(m.contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(() => m.contrast('#fff', '#000000')).toThrow();
    const pairs = [
      { on: 'role.text', under: 'role.surface', least: 4.5 },
      { on: 'role.quiet', under: 'role.surface', least: 4.5 },
    ];
    expect(m.weakPairs(themes, pairs)).toEqual(['light: role.quiet on role.surface is 3.45, 4.5 needed']);
    const exact = m.contrast('#1a1a1a', '#ffffff');
    expect(m.weakPairs(themes, [{ on: 'role.text', under: 'role.surface', least: exact }])).toEqual([]);
    const css = m.css(themes) as string;
    expect(css.match(/--text: #\w+/g)).toEqual(['--text: #1a1a1a', '--text: #ffffff']);
    expect(css).not.toContain('palette');
    const source =
      '.a {\n  color: var(--text);\n  /* was: #fff */\n  border: 1px solid #ABC;\n}\n#add { background: rgb(0 0 0 / 50%) }';
    expect(m.rawColours(source)).toEqual(['line 4: #ABC', 'line 6: rgb(0 0 0 / 50%)']);
  });

  it('counts in other languages, and shows what is not translated', async () => {
    const m = await code('web/internationalization/plurals-and-pseudo-language');
    const messages = {
      en: { files: { one: '{count} file', other: '{count} files' }, due: 'Due {day}', hello: 'Hello {name}' },
      pl: {
        files: { one: '{count} plik', few: '{count} pliki', many: '{count} plików', other: '{count} pliku' },
        due: 'Termin: {day}',
      },
      ar: { files: { one: 'ملف', other: '{count}' }, due: 'x', hello: 'مرحبا {name}' },
    };
    const say = (locale: string, count: number) => m.say(messages, locale, 'files', { count });
    expect([0, 1, 2, 5, 21, 22, 1000].map((n) => say('pl', n).split(/\s/u).at(-1))).toEqual(
      'plików plik pliki plików plików pliki plików'.split(' '),
    );
    expect([say('en', 1), say('en', 0), say('en', 1000)]).toEqual(['1 file', '0 files', '1,000 files']);
    expect(m.say(messages, 'pl', 'hello', { name: 'Ola {x}' })).toBe('Hello Ola {x}');
    expect(m.say(messages, 'en', 'due', { day: new Date('2027-01-05T23:30:00Z') })).toBe('Due Jan 5, 2027');
    expect(() => m.say(messages, 'en', 'hello')).toThrow('hello needs name');
    expect(() => m.say(messages, 'en', 'nothing')).toThrow('no message');
    expect(m.incomplete(messages, 'pl')).toEqual(['hello: missing']);
    const arabic = m.incomplete(messages, 'ar');
    expect(arabic.filter((p: string) => p.includes('no form'))).toHaveLength(4);
    expect(arabic).toContain('due: other gaps than the source');
    const long = m.pseudo('Save {name} now');
    expect(long).toBe('[Šåvé {name} ñöw~~~~]');
    expect(m.pseudo('x'.repeat(100))).toHaveLength(142);
    expect(['ar', 'he-IL', 'fa', 'ur', 'en', 'pl', 'az-Arab'].map(m.directionOf)).toEqual(
      'rtl rtl rtl rtl ltr ltr rtl'.split(' '),
    );
  });

  it('serves the start files offline, and updates only after a yes', async () => {
    const m = await code('web/progressive-web-apps/offline-and-offered-update');
    const stores = new Map<string, Map<string, string>>([
      ['app-1', new Map()],
      ['other', new Map()],
    ]);
    const listeners: Record<string, (e: Code) => void> = {};
    let online = true;
    let skipped = 0;
    const path_ = (r: Code) => new URL(r.url ?? r, 'https://app.example').pathname;
    const scope = {
      location: new URL('https://app.example/sw.js'),
      addEventListener: (name: string, f: (e: Code) => void) => (listeners[name] = f),
      skipWaiting: () => skipped++,
      fetch: async (r: Code) => {
        if (!online) throw new TypeError('offline');
        return `net ${path_(r)}`;
      },
      caches: {
        keys: async () => [...stores.keys()],
        delete: async (n: string) => stores.delete(n),
        open: async (n: string) => {
          const s = stores.get(n) ?? new Map<string, string>();
          stores.set(n, s);
          return {
            addAll: async (all: Request[]) => all.forEach((r) => s.set(path_(r), `kept ${path_(r)}`)),
            match: async (r: string) => s.get(path_(r)),
          };
        },
      },
    };
    m.worker(scope, { version: '2', files: ['/', '/app.js'], page: '/' });
    const wait = async (name: string) => {
      let work: Promise<unknown> | undefined;
      listeners[name]!({ waitUntil: (w: Promise<unknown>) => (work = w) });
      await work;
    };
    await wait('install');
    expect(skipped).toBe(0);
    await wait('activate');
    // Its own old set goes, and what another part of the site keeps stays.
    expect([...stores.keys()].sort()).toEqual(['app-2', 'other']);
    const get = async (url: string, mode = 'cors', method = 'GET') => {
      let answer: unknown = 'not touched';
      listeners.fetch!({ request: { url, mode, method }, respondWith: (a: unknown) => (answer = a) });
      return answer;
    };
    expect(await get('https://app.example/notes', 'navigate')).toBe('net /notes');
    online = false;
    expect(await get('https://app.example/notes', 'navigate')).toBe('kept /');
    expect(await get('https://app.example/app.js')).toBe('kept /app.js');
    expect(await get('https://app.example/api/me')).toBe('not touched');
    expect(await get('https://app.example/', 'navigate', 'POST')).toBe('not touched');
    expect(await get('https://cdn.example/app.js')).toBe('not touched');
    listeners.message!({ data: 'hello' });
    expect(skipped).toBe(0);
    listeners.message!({ data: 'take over' });
    expect(skipped).toBe(1);

    // The page's half.
    const page = (controller: unknown) => {
      const sent: string[] = [];
      const offers: (() => void)[] = [];
      let reloads = 0;
      const container = Object.assign(new EventTarget(), { controller });
      const next = Object.assign(new EventTarget(), { state: 'installing', postMessage: (t: string) => sent.push(t) });
      const registration = Object.assign(new EventTarget(), { waiting: null, installing: next });
      m.offerUpdate(
        registration,
        container,
        (yes: () => void) => offers.push(yes),
        () => reloads++,
      );
      registration.dispatchEvent(new Event('updatefound'));
      next.state = 'installed';
      next.dispatchEvent(new Event('statechange'));
      return { sent, offers, container, reloads: () => reloads };
    };
    expect(page(null).offers).toHaveLength(0);
    const open = page({});
    open.container.dispatchEvent(new Event('controllerchange'));
    expect([open.offers.length, open.sent.length, open.reloads()]).toEqual([1, 0, 0]);
    open.offers[0]!();
    open.container.dispatchEvent(new Event('controllerchange'));
    expect([open.sent, open.reloads()]).toEqual([['take over'], 1]);
  });

  it('judges visits, layout shifts, the largest paint and the size', async () => {
    const m = await code('web/performance/vitals-and-a-size-budget');
    const visits = range(200).map((i) => ({
      device: i % 2 ? 'phone' : 'desktop',
      lcp: i % 2 ? 1000 + i * 12 : 900,
      cls: 0.05,
    }));
    const report = m.vitals(visits);
    expect(report.desktop.lcp).toEqual({ p75: 900, answer: 'good' });
    expect(report.phone.lcp).toEqual({ p75: 1000 + 149 * 12, answer: 'too slow' });
    expect(report.phone.inp).toEqual({ visits: 0, answer: 'too few visits' });
    const edge = m.vitals(range(100).map(() => ({ device: 'phone', lcp: 2500, inp: 201 }))).phone;
    expect([edge.lcp.answer, edge.inp.answer]).toEqual(['good', 'too slow']);
    const shift = (at: number, value: number, byInput = false) => ({ at, value, byInput });
    expect(m.layoutShift([shift(0, 0.05), shift(900, 0.05), shift(2000, 0.04)])).toBeCloseTo(0.1);
    expect(m.layoutShift([shift(0, 0.05), shift(100, 0.9, true)])).toBeCloseTo(0.05);
    expect(m.layoutShift(range(12).map((i) => shift(i * 900, 0.01)))).toBeCloseTo(0.06);
    expect(m.layoutShift([])).toBe(0);
    expect(m.lcpParts({ answered: 300, requested: 1500, loaded: 2000, painted: 2100 }).first).toBe('found late');
    expect(m.lcpParts({ answered: 300, requested: 350, loaded: 900, painted: 1900 }).first).toBe('drawn late');
    expect(m.lcpParts({ answered: 2000, requested: 2050, loaded: 2500, painted: 2550 }).first).toBe('server');
    const files = [
      { page: 'start', name: 'app.js', bytes: 90 * 1024 },
      { page: 'start', name: 'chart.js', bytes: 120 * 1024 },
      { page: 'help', name: 'app.js', bytes: 90 * 1024 },
    ];
    expect(m.overBudget(files, { start: 200 * 1024, help: 100 * 1024 })).toEqual([
      'start: 210 KB, 200 allowed, largest chart.js',
    ]);
  });

  it('drops late answers and takes back only the change that failed', async () => {
    const m = await code('web/rendering-state/late-answers-and-rollback');
    const shown: string[] = [];
    const failed: unknown[] = [];
    const answers = new Map<string, { ok: (v: string) => void; no: (e: Error) => void; signal: AbortSignal }>();
    const ask = (q: string, signal: AbortSignal) => new Promise<string>((ok, no) => answers.set(q, { ok, no, signal }));
    const search = m.latest(
      ask,
      (a: string) => shown.push(a),
      (e: Error) => failed.push(e.message),
    );
    const runs = [search('a'), search('ab'), search('abc')];
    expect(answers.get('ab')!.signal.aborted).toBe(true);
    answers.get('abc')!.ok('third');
    answers.get('a')!.ok('first');
    answers.get('ab')!.no(new Error('broken'));
    await Promise.all(runs);
    expect([shown, failed]).toEqual([['third'], []]);
    const last = search('x');
    answers.get('x')!.no(new Error('offline'));
    await last;
    expect(failed).toEqual(['offline']);

    const list = new m.Optimistic(['a']);
    const gates: { ok: (v: unknown) => void; no: () => void }[] = [];
    const add = (item: string) => {
      const apply = (s: string[]) => [...s, item];
      return list.change(
        apply,
        () => new Promise((ok, no) => gates.push({ ok: () => ok(apply), no: () => no(new Error()) })),
      );
    };
    const all = [add('b'), add('c'), add('d')];
    expect(list.now).toEqual(['a', 'b', 'c', 'd']);
    gates[1]!.no();
    expect(await all[1]).toBe(false);
    expect(list.now).toEqual(['a', 'b', 'd']);
    gates[2]!.ok(0);
    expect(await all[2]).toBe(true);
    expect([list.server, list.now]).toEqual([
      ['a', 'd'],
      ['a', 'd', 'b'],
    ]);
    gates[0]!.ok(0);
    await all[0];
    expect([list.now, list.changes]).toEqual([['a', 'd', 'b'], []]);
    expect(m.whereToRender({ mostlyInput: true })).toBe('in the browser');
    expect(m.whereToRender({ mostlyInput: true, mustBeFound: true, perPerson: true })).toMatch('each visit');
    expect(m.whereToRender({ changesPerDay: 1 })).toMatch('ahead');
    expect(m.whereToRender({ changesPerDay: 500 })).toMatch('short time');
  });

  it('moves through tabs by key', async () => {
    const { tabForKey } = await code('web/accessibility/tabs-and-dialog-keys');
    expect(['ArrowRight', 'ArrowLeft', 'Home', 'End', 'ArrowDown', 'a'].map((k) => tabForKey(k, 2, 3))).toEqual([
      0,
      1,
      0,
      2,
      null,
      null,
    ]);
    expect(tabForKey('ArrowLeft', 0, 3)).toBe(2);
    expect(tabForKey('ArrowLeft', 0, 3, { rtl: true })).toBe(1);
    expect([
      tabForKey('ArrowDown', 0, 3, { vertical: true }),
      tabForKey('ArrowRight', 0, 3, { vertical: true }),
    ]).toEqual([1, null]);
  });

  it('waits for a result, and finds stubs that lie', async () => {
    const m = await code('web/testing/wait-for-what-is-seen');
    let clock = 0;
    const time = { now: () => clock, sleep: async (ms: number) => void (clock += ms) };
    let asked = 0;
    expect(await m.until(() => ++asked === 4 && 'Saved', 'the message', time)).toBe('Saved');
    expect(clock).toBe(150);
    await expect(m.until(() => null, 'the message', { ...time, limit: 200 })).rejects.toThrow(
      'Waited 200 ms for the message',
    );
    // Four looks in 200 ms and one at the end, not one more.
    expect(clock).toBe(350);
    const broken = () => {
      throw new Error('no such button');
    };
    await expect(m.until(broken, 'Save', { ...time, limit: 100 })).rejects.toThrow('for Save: no such button');
    expect(m.levelFor({})).toBe('a unit test');
    expect(m.levelFor({ needsPage: true })).toBe('a component test');
    expect(m.levelFor({ needsBrowser: true, needsPage: true })).toMatch('stubbed');
    expect(m.levelFor({ needsRealServer: true })).toMatch('real site');
    const real = { id: 1, tags: [{ name: 'a', color: null }], total: '9.90', next: null };
    expect(m.stubDrift({ id: 5, tags: [], total: '1' }, real)).toEqual([]);
    expect(m.stubDrift({ id: 'x', tags: [{ title: 'a' }], total: 9.9, old: 1, next: 'p2' }, real)).toEqual([
      'answer.id: string in the stub, number in the real answer',
      'answer.tags[0].title: only in the stub',
      'answer.total: number in the stub, string in the real answer',
      'answer.old: only in the stub',
      'answer.next: string in the stub, null in the real answer',
    ]);
    const source =
      'await page.waitForTimeout(500);\nawait sleep(100);\nawait new Promise((r) => setTimeout(r, 300));\nawait expect(x).toBeVisible();';
    expect(m.fixedWaits(source).map((l: string) => l.slice(0, 6))).toEqual(['line 1', 'line 2', 'line 3']);
  });

  it('makes the right pictures and finds what sticks out', async () => {
    const m = await code('web/responsive-layout/containers-and-picture-sizes');
    const widths = m.widthsFor([360, 400, 800]);
    expect(widths).toEqual([400, 800, 1600]);
    expect(m.widthsFor([400, 800], { original: 1000 })).toEqual([400, 800, 1000]);
    expect(m.widthsFor([400], { original: 3000 })).toEqual([400, 800]);
    expect(m.widthsFor([400], { original: 800 })).toEqual([400, 800]);
    expect(m.srcset('tea', [400, 800])).toBe('tea-400.webp 400w, tea-800.webp 800w');
    expect([m.sharpEnough(widths, 390, 2), m.sharpEnough(widths, 400, 2), m.sharpEnough(widths, 1200, 2)]).toEqual([
      800, 800, 1600,
    ]);
    const boxes = [
      { name: 'card', left: 0, right: 320.3 },
      { name: 'table', left: 0, right: 900, scrolls: true },
      { name: 'title', left: 8, right: 341.2 },
      { name: 'menu', left: -20, right: 100 },
      { name: 'edge', left: -0.5, right: 320.5 },
    ];
    expect(m.sticksOut(boxes, 320)).toEqual(['title: 22 px outside', 'menu: 20 px outside']);
  });

  it('sends a form once, also after a lost answer', async () => {
    const m = await code('web/semantic-html-forms/one-send-on-a-slow-network');
    const store = new Map();
    let orders = 0;
    let lose = true;
    const keys: string[] = [];
    const post = async (values: object, key: string) => {
      keys.push(key);
      await new Promise((r) => setTimeout(r, 5));
      const content = JSON.stringify(Object.entries(values).sort());
      const answer = m.answerOnce(store, key, content, () => ({ saved: true, order: ++orders }));
      if (lose) throw new Error('line cut');
      return answer;
    };
    const send = m.sender(post);
    const clicks = await Promise.allSettled(range(10).map(() => send({ tea: 1, cups: 2 })));
    expect(clicks.every((c) => c.status === 'rejected')).toBe(true);
    lose = false;
    // Same wish with the fields in another order: the same key.
    expect(await send({ cups: 2, tea: 1 })).toEqual({ saved: true, order: 1 });
    expect([orders, keys.length, new Set(keys).size]).toEqual([1, 2, 1]);
    await send({ tea: 1, cups: 2 });
    expect([orders, new Set(keys).size]).toEqual([2, 2]);
    await send({ tea: 2, cups: 2 });
    expect(orders).toBe(3);
    // Answered, but not saved: the next try is the same wish.
    const seen: string[] = [];
    const busy = m.sender(async (_: object, k: string) => (seen.push(k), { saved: seen.length === 2 }));
    for (let i = 0; i < 3; i++) await busy({ tea: 1 });
    expect([seen[0] === seen[1], seen[1] === seen[2]]).toEqual([true, false]);
    const key = 'k'.repeat(36);
    const save = () => ({ saved: true });
    expect(m.answerOnce(store, key, 'a', () => ({ status: 503 }))).toEqual({ status: 503 });
    expect([
      m.answerOnce(store, key, 'a', save),
      m.answerOnce(store, key, 'b', save),
      m.answerOnce(store, '', 'a', save),
    ]).toEqual([{ saved: true }, { status: 422 }, { status: 400 }]);
    const field = { name: 'mail', type: 'email', label: 'E-mail', autocomplete: 'email', personal: true };
    expect(m.fieldProblems([field, { name: 'note', type: 'text', label: 'Note' }])).toEqual([]);
    expect(m.fieldProblems([{ ...field, autocomplete: 'section-gift shipping email' }])).toEqual([]);
    expect(
      m.fieldProblems([
        { ...field, label: ' ' },
        { ...field, autocomplete: '' },
        { ...field, autocomplete: 'name' },
        { name: 'zip', type: 'number', label: 'Postcode', autocomplete: 'postal-code', personal: true },
      ]),
    ).toHaveLength(4);
  });
});

// A number nobody measured, or one that can't be, must never let anything through. Each check has a valid case beside
// it, so that a guide that always says no doesn't pass either.
describe('missing and impossible values', () => {
  const NOT_A_NUMBER = [undefined, null, NaN, Infinity, '5', {}];

  it('never widens a rollout without all its numbers', async () => {
    const { nextStep } = await code('mobile/store-release/staged-rollout');
    const good = { crashes: 0, sessions: 100_000, hours: 48, usual: 0.01, share: 5 };
    expect(nextStep(good)).toEqual({ do: 'widen', to: 20 }); // a real zero counts
    expect(nextStep({ ...good, share: 0 })).toEqual({ do: 'widen', to: 1 });
    expect(nextStep({ ...good, crashes: 5000 }).do).toBe('halt');
    const bad: [string, unknown[]][] = [
      ['crashes', [...NOT_A_NUMBER, -1, 0.5, 100_001, 110_000]],
      ['sessions', [...NOT_A_NUMBER, -1, 0.5]],
      ['hours', [...NOT_A_NUMBER, -1]],
      ['usual', [...NOT_A_NUMBER, -0.1, 1.1]],
      ['share', [...NOT_A_NUMBER, -1, 101]],
      // Left out, these two have a default.
      ['margin', [...NOT_A_NUMBER.slice(1), -0.1, 1.1]],
      ['steps', [null, [], [1, 5, 20], [5, 1, 100], [1, NaN, 100], [1, '20', 100], [1, 20, 100, 200], 20, '100']],
    ];
    for (const [name, values] of bad)
      for (const value of values) {
        const answer = nextStep({ ...good, [name]: value });
        expect(answer.do, `${name}: ${String(value)}`).toBe('wait');
        expect(answer.why).toContain(name);
      }
    const { crashes: _, ...unreported } = good;
    expect(nextStep(unreported)).toEqual({ do: 'wait', why: 'missing or impossible: crashes' });
    expect(nextStep({}).why).toBe('missing or impossible: sessions, crashes, usual, hours, share');
    // Nobody has it yet: that proves nothing, however much worse is accepted.
    for (const margin of [0.002, 1]) expect(nextStep({ ...good, sessions: 0, margin }).do).toBe('wait');
    // A release that is proven bad stops, also when the plan is unknown.
    for (const gone of ['hours', 'share'])
      expect(nextStep({ ...good, crashes: 5000, [gone]: undefined }).do).toBe('halt');
    const { range: wilson } = await code('mobile/store-release/staged-rollout');
    for (const [b, a] of [
      [1, 0],
      [3, 2],
      [-1, 5],
      [undefined, 5],
      [1, NaN],
    ])
      expect(() => wilson(b, a)).toThrow('not a share');
  });

  it('lets no upload through that is not fully described', async () => {
    const { uploadProblems } = await code('mobile/store-release/staged-rollout');
    const build = { code: 12, target: 36, debuggable: false, permissions: ['CAMERA'] };
    const rules = { used: [9, 11], targetNeeded: 36, declared: ['CAMERA'] };
    expect(uploadProblems(build, rules)).toEqual([]);
    expect(uploadProblems({ ...build, permissions: [] }, { ...rules, used: [], declared: [] })).toEqual([]);
    expect(uploadProblems({ permissions: [] }, { used: [2], targetNeeded: 35, declared: [] })).toEqual([
      'the build number is missing or not a whole number above 0',
      'the target level of the build is missing',
      'does not say if it is a debug build',
    ]);
    for (const nothing of [undefined, null, {}]) {
      expect(uploadProblems(nothing, rules)).toHaveLength(4);
      expect(uploadProblems(build, nothing)).toHaveLength(3);
    }
    const numbers = [...NOT_A_NUMBER, 0, -1, 1.5];
    for (const v of numbers) {
      for (const name of ['code', 'target'])
        expect(uploadProblems({ ...build, [name]: v }, rules), `${name}: ${String(v)}`).toHaveLength(1);
      expect(uploadProblems(build, { ...rules, targetNeeded: v }), `needed: ${String(v)}`).toHaveLength(1);
      expect(uploadProblems(build, { ...rules, used: [9, v] }), `used: ${String(v)}`).toHaveLength(1);
    }
    for (const v of [undefined, null, 0, 'false'])
      expect(uploadProblems({ ...build, debuggable: v }, rules)).toHaveLength(1);
    for (const v of [undefined, null, 'CAMERA', [undefined], ['']]) {
      expect(uploadProblems({ ...build, permissions: v }, rules)).toHaveLength(1);
      expect(uploadProblems(build, { ...rules, declared: v })).toHaveLength(1);
    }
  });

  const SHOP = 'mobile/in-app-purchases/grant-once-from-the-server';
  const paid = { product: 'pro', state: 'active', at: 1, until: 10, confirmed: false };
  /** What is left after these answers of the store, in this order. */
  const after = async (...answers: object[]) => {
    const { Purchases } = await code(SHOP);
    const p = new Purchases();
    const said = answers.map((a) => p.record('t', { ...paid, ...a }, 'ann'));
    return { said, may: p.mayUse('ann', 'pro', 2), row: p.rows.get('t'), p };
  };

  it('ends the same in every order, also when two answers have the same time', async () => {
    const [active, refunded] = [{ state: 'active' }, { state: 'refunded' }];
    const one = await after(active, refunded);
    const other = await after(refunded, active);
    expect([one.may, other.may]).toEqual([false, false]);
    expect([one.said[1], other.said[1]]).toEqual(Array(2).fill({ confirm: false, askAgain: true }));
    // Sent twice, nothing changes and nobody has to ask.
    const twice = await after(active, active);
    expect([twice.may, twice.said[1]]).toEqual([true, { confirm: true }]);
    expect((await after(active, refunded, refunded, active, active)).may).toBe(false);
    // The store says later that it is paid after all.
    for (const both of [
      [active, refunded],
      [refunded, active],
    ]) {
      const back = await after(...both, { state: 'active', at: 2 });
      expect([back.may, back.said[2]]).toEqual([true, { confirm: true }]);
    }
    const orders = <T>(list: T[]): T[][] =>
      list.length < 2 ? [list] : list.flatMap((x, i) => orders(list.toSpliced(i, 1)).map((rest) => [x, ...rest]));
    const kept = async (answers: object[]) => {
      const ends = new Set<string>();
      for (const order of orders(answers)) {
        const { row, may } = await after(...order);
        ends.add(JSON.stringify([row.state, row.until, row.product, row.at, may]));
      }
      return [...ends].map((e) => JSON.parse(e) as unknown[]);
    };
    const states = ['active', 'grace', 'cancelled', 'paused', 'hold', 'pending', 'expired', 'refunded'];
    for (const a of states)
      for (const b of states) expect(await kept([{ state: a }, { state: b }]), `${a} and ${b}`).toHaveLength(1);
    expect(await kept([active, { state: 'hold' }, refunded, { state: 'active', at: 0 }])).toEqual([
      ['refunded', 10, 'pro', 1, false],
    ]);
    // The same state with two ends keeps the earlier one, and "for good" is the latest there is.
    expect(await kept([{ until: 10 }, { until: 1.5 }, { until: null }])).toEqual([['active', 1.5, 'pro', 1, false]]);
    expect(await kept([{ product: 'pro' }, { product: 'team' }])).toHaveLength(1);
  });

  it('grants nothing on an answer that lacks something', async () => {
    const full = await after({});
    expect([full.may, full.said]).toEqual([true, [{ confirm: true }]]);
    const once = await after({ until: null }); // bought once, for good
    expect([once.may, once.p.mayUse('ann', 'pro', 1e15)]).toEqual([true, true]);
    const bad: [string, unknown[]][] = [
      ['at', NOT_A_NUMBER],
      ['until', [undefined, NaN, Infinity, '10', {}]],
      ['state', [undefined, null, '', 'Active', 'constructor', 7]],
      ['product', [undefined, null, '', 7]],
    ];
    for (const [name, values] of bad)
      for (const value of values) {
        const { said, may, row } = await after({ [name]: value });
        expect([said, may, row], `${name}: ${String(value)}`).toEqual([
          [{ no: 'the answer of the store is not complete' }],
          false,
          undefined,
        ]);
        // Nor does it change what is known already.
        const later = await after({}, { at: 5, [name]: value });
        expect([later.may, later.row.at], `${name}: ${String(value)}`).toEqual([true, 1]);
      }
    const { Purchases } = await code(SHOP);
    const p = new Purchases();
    for (const nothing of [undefined, null, 'active']) expect(p.record('t', nothing, 'ann').no).toBeDefined();
    for (const token of [undefined, null, '', 7]) expect(p.record(token, paid, 'ann')).toEqual({ no: 'no token' });
    expect(p.rows.size).toBe(0);
    // Without an end there is still an answer when it takes access away.
    expect((await after({}, { state: 'refunded', at: 2, until: undefined })).may).toBe(false);
    // Nobody owns it yet, so nobody may use it, whoever asks.
    p.record('t', paid, null);
    for (const who of [null, undefined, '', 'ann']) expect(p.mayUse(who, 'pro', 2)).toBe(false);
    p.record('t', paid, 'ann');
    expect([p.mayUse('ann', 'pro', 2), p.mayUse('ann', 'pro', undefined), p.mayUse('ann', undefined, 2)]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('passes no measurement that was not taken', async () => {
    const desk = await code('desktop/performance/start-and-memory-budget');
    const starts = range(10).map(() => 900);
    expect(desk.startReport(starts, 1000).ok).toBe(true);
    for (const v of [...NOT_A_NUMBER, 0, -1])
      expect(desk.startReport([...starts, v], 1000), String(v)).toEqual({ ok: false, why: 'a start has no time' });
    for (const v of [undefined, null, NaN]) expect(desk.startReport(starts, v).ok).toBe(false);
    const hour = (mb: (minute: number) => unknown) => range(61).map((minute) => ({ minute, mb: mb(minute) }));
    expect(desk.memoryGrowth(hour(() => 200)).ok).toBe(true);
    for (const v of [...NOT_A_NUMBER, 0]) {
      expect(desk.memoryGrowth(hour((t) => (t > 57 ? v : 200))).ok, String(v)).toBe(false);
      expect(desk.memoryGrowth([...hour(() => 200), { minute: v || undefined, mb: 200 }]).ok).toBe(false);
    }
    expect(desk.memoryGrowth(hour(() => 200).filter((s) => s.minute < 10 || s.minute > 15)).why).toMatch(
      'not measured',
    );
    expect(desk.memoryGrowth([]).ok).toBe(false);

    const phone = await code('mobile/performance/slow-frames-and-a-gate');
    const steady = range(10).map((i) => 1000 + i);
    const slower = steady.map((v) => v * 3);
    expect([phone.gate(steady, steady).answer, phone.gate(steady, slower).answer]).toEqual(['fine', 'worse']);
    for (const v of [...NOT_A_NUMBER, 0, -1]) {
      expect(phone.gate(steady, [...steady, v]), String(v)).toEqual({
        answer: 'measure again',
        why: 'a run has no time',
      });
      expect(phone.gate([...steady, v], steady).answer).toBe('measure again');
    }
    expect(phone.gate(steady, slower, { allowed: NaN }).answer).toBe('worse');
    expect(phone.gate(steady, steady, { noise: NaN }).answer).toBe('measure again');
    expect(phone.frameReport([10, 10]).slow).toBe(0);
    for (const frames of [[], [10, undefined], [NaN], [null], [-1]])
      expect(() => phone.frameReport(frames)).toThrow('no time');

    const web = await code('web/performance/vitals-and-a-size-budget');
    const visits = (lcp: unknown) =>
      web.vitals(range(100).map((i) => ({ device: 'phone', lcp: i ? 900 : lcp }))).phone.lcp;
    expect(visits(900).answer).toBe('good');
    for (const v of [undefined, null, NaN, '900'])
      expect(visits(v), String(v)).toEqual({ visits: 99, answer: 'too few visits' });
    const file = { page: 'start', name: 'a.js', bytes: 10 };
    expect(web.overBudget([file], { start: 10 })).toEqual([]);
    expect(web.overBudget([file], { start: 10, help: 10 })).toEqual(['help: no files measured']);
    for (const v of NOT_A_NUMBER) {
      expect(web.overBudget([file, { ...file, bytes: v }], { start: 100 }), String(v)).toEqual([
        'start: a size or the budget is missing',
      ]);
      expect(web.overBudget([file], { start: v })).toHaveLength(1);
    }

    const large = await code('mobile/accessibility/large-text-and-spoken-order');
    expect(large.cutOff([{ name: 'Pay', needs: 40, has: 40 }])).toEqual([]);
    for (const v of NOT_A_NUMBER)
      for (const name of ['needs', 'has'])
        expect(large.cutOff([{ name: 'Pay', needs: 40, has: 40, [name]: v }]), String(v)).toEqual([
          'Pay: not measured',
        ]);
    const { hardToHit } = await code('mobile/navigation-layout/back-from-anywhere');
    expect(hardToHit([{ name: 'x', width: 48, height: 48 }], 'android')).toEqual([]);
    for (const v of [undefined, null, NaN])
      for (const name of ['width', 'height'])
        expect(hardToHit([{ name: 'x', width: 48, height: 48, [name]: v }], 'android')).toHaveLength(1);
    const { weakPairs } = await code('web/design-systems/tokens-in-two-themes');
    const themes = { light: { a: { $value: '#000000' }, b: { $value: '#ffffff' } } };
    const pair = (least: unknown) => weakPairs(themes, [{ on: 'a', under: 'b', least }]);
    expect([pair(21), pair(4.5)]).toEqual([[], []]);
    for (const v of [undefined, null, NaN, 0]) expect(pair(v), String(v)).toHaveLength(1);
  });

  it('starts, installs and packs nothing on facts that are missing', async () => {
    const { readUpdate } = await code('desktop/auto-update/signed-and-never-older');
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const state = { keys: [publicKey], now: Date.parse('2027-01-01'), installed: '1.0.0', highest: 6, installId: 'a' };
    const offer = (more = {}, change = {}) => {
      const bytes = Buffer.from(
        JSON.stringify({ version: '1.1.0', counter: 7, percent: 100, expires: '2027-02-01', ...change }),
      );
      return readUpdate(bytes, sign(null, bytes, privateKey), { ...state, ...more });
    };
    expect([offer().update?.version, offer({ highest: 0 }).update?.version]).toEqual(['1.1.0', '1.1.0']);
    for (const highest of NOT_A_NUMBER)
      expect(offer({ highest }), String(highest)).toEqual({ no: 'older description' });
    for (const gone of ['counter', 'expires', 'version', 'percent'])
      expect(offer({}, { [gone]: undefined }).update, gone).toBeUndefined();
    for (const gone of ['now', 'installed']) expect(offer({ [gone]: undefined }).update, gone).toBeUndefined();

    const { beforeInstall } = await code('desktop/installers-signing/one-person-or-everyone');
    const now = { scope: 'person', build: 7 };
    expect([beforeInstall([], now), beforeInstall([{ scope: 'person', build: 6 }], now)]).toEqual([
      'install',
      'update',
    ]);
    for (const build of NOT_A_NUMBER) {
      expect(beforeInstall([{ scope: 'person', build }], now), String(build)).toMatch(
        /^stop: a build number is missing/,
      );
      expect(beforeInstall([], { ...now, build })).toMatch(/^stop/);
      expect(beforeInstall([{ scope: 'person', build }], { ...now, build })).toMatch(/^stop/);
    }

    const { packageProblems } = await code('desktop/cross-platform-packaging/what-each-package-needs');
    const flat = { sockets: ['wayland', 'fallback-x11'], filesystems: [], sameId: true };
    expect(packageProblems('flatpak', flat)).toEqual([]);
    for (const filesystems of [undefined, null, 'home'])
      expect(packageProblems('flatpak', { ...flat, filesystems })).toHaveLength(1);
    expect(packageProblems('appimage', { glibc: '2.31' }, { glibc: '2.35' })).toEqual([]);
    for (const glibc of [undefined, null, '', 'unknown'])
      expect(packageProblems('appimage', { glibc }, { glibc: '2.35' }), String(glibc)).toHaveLength(1);
    expect(packageProblems('appimage', { glibc: '2.31' })).toHaveLength(1);
    expect(['windows', 'macos', 'flatpak', 'appimage'].map((kind) => packageProblems(kind, {}).length)).toEqual([
      2, 4, 3, 1,
    ]);

    const { verdict, launchPlan } = await code('desktop/testing/packaged-app-in-a-spare-profile');
    const run = { passed: 8, failed: 0, skipped: 0 };
    expect(verdict([run, run, run], { expected: 8 })).toBe('ready');
    for (const v of [undefined, null, NaN, 0])
      expect(
        verdict(
          range(3).map(() => ({ ...run, passed: v })),
          { expected: v },
        ),
        String(v),
      ).toMatch('not ready');
    expect(verdict([], { expected: 8, needed: 0 })).toMatch('not ready');
    for (const gone of ['passed', 'failed', 'skipped'])
      expect(verdict([run, run, { ...run, [gone]: undefined }], { expected: 8 })).not.toBe('ready');
    const plan = { program: 'Notes.exe', realProfile: path.join(temp, 'real'), runFolder: path.join(temp, 'run') };
    expect(launchPlan(plan).program).toBe('Notes.exe');
    for (const name of ['realProfile', 'runFolder'])
      for (const v of [undefined, '']) expect(() => launchPlan({ ...plan, [name]: v }), name).toThrow('Say where');

    const { mayChange } = await code('web/security/strict-policy-and-post-check');
    expect(mayChange('POST', { origin: 'https://shop.example' }, 'https://shop.example')).toBe(true);
    for (const own of [undefined, null, ''])
      expect(mayChange('POST', own === undefined ? {} : { origin: own }, own)).toBe(false);
  });
});

describe('all guides', () => {
  it('leaves no example out', () => {
    expect(entries.map((e) => e.id).filter((id) => !used.has(id))).toEqual([]);
  });
});
