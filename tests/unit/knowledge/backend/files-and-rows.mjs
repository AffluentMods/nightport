// What the second JavaScript block of backend/backups/files-and-rows-together has to do: an SQLite file in WAL mode and a
// folder of uploads, while another process writes to both. examples.mjs runs it after its own case for that guide.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const { deepEqual, equal, match, ok, throws } = assert;

// Stores the file, then the row. Deletes a row now and then and leaves its file. Each change is two rows that belong together.
const WRITER = `
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const { writeFileSync, renameSync, existsSync } = require('node:fs');
const [dir] = process.argv.slice(1);
const db = new DatabaseSync(dir + '/app.db', { timeout: 5000 });
const add = db.prepare('INSERT INTO upload (id, file) VALUES (?, ?)');
const pair = db.prepare('INSERT INTO pair (id) VALUES (?)');
const drop = db.prepare('DELETE FROM upload WHERE id = ?');
let n = 1000;
const step = () => {
  if (existsSync(dir + '/stop')) return db.close();
  n++;
  const bytes = 'live ' + n;
  const name = createHash('sha256').update(bytes).digest('hex');
  writeFileSync(dir + '/new', bytes);
  renameSync(dir + '/new', dir + '/uploads/' + name);
  db.exec('BEGIN IMMEDIATE');
  add.run(n, name);
  pair.run(n);
  db.exec('COMMIT');
  if (n % 5 === 0) drop.run(n - 3);
  if (n === 1001) console.log('writing');
  // Pace writes so slower snapshots cannot feed exponential directory growth on busy disks.
  setTimeout(step, 10);
};
step();
`;

export async function filesAndRows({ app, backupBoth, compare, folder, nameOf, rowsOf }) {
  // A replaced file waits like a deleted one, from the last moment a row used it.
  const DAY = 86400000;
  const a = app();
  const bytes = (s) => Buffer.from(s);
  const has = (s) => a.files.has(nameOf(bytes(s)));
  a.save(1, bytes('A'), 0);
  a.save(2, bytes('A'), 0);
  a.save(1, bytes('B'), 10 * DAY);
  equal(a.sweep(1e12, 30), 0); // row 2 still has A
  a.save(2, bytes('A'), 15 * DAY); // the same content again replaces nothing
  a.save(2, bytes('B'), 20 * DAY);
  equal(a.sweep(57 * DAY, 30), 0);
  ok(has('A'));
  equal(a.sweep(58 * DAY, 30), 1);
  deepEqual([has('A'), has('B')], [false, true]);
  a.save(1, bytes('C'), 60 * DAY);
  a.save(2, bytes('C'), 60 * DAY);
  a.save(1, bytes('B'), 61 * DAY); // wanted again in time
  equal(a.sweep(1e12, 30), 0);
  // Without a time the wait could never end, so nothing is changed.
  throws(() => a.save(1, bytes('D')), /needs the time/);
  throws(() => a.remove(1), /needs the time/);
  deepEqual([has('D'), a.rows.get(1).file], [false, nameOf(bytes('B'))]);

  const dir = mkdtempSync(join(tmpdir(), 'guides-'));
  const opened = [];
  let writer;
  try {
    const uploads = join(dir, 'uploads');
    const to = join(dir, 'backup');
    const live = join(dir, 'app.db');
    mkdirSync(uploads);
    const db = new DatabaseSync(live);
    opened.push(db);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;');
    db.exec(
      'CREATE TABLE upload (id INTEGER PRIMARY KEY, file TEXT NOT NULL) STRICT; CREATE TABLE pair (id INTEGER) STRICT;',
    );
    const save = (id, text) => {
      const file = nameOf(Buffer.from(text));
      writeFileSync(join(uploads, file), text);
      db.prepare('INSERT INTO upload VALUES (?, ?)').run(id, file);
      return file;
    };
    const one = save(1, 'one');
    const two = save(2, 'two');
    const clean = { good: 2, missing: [], damaged: [], unowned: [] };

    // The rows are still in the -wal file only, and the copy has them.
    deepEqual(backupBoth({ live, uploads, to, name: 'mon' }), clean);
    deepEqual([...rowsOf(join(to, 'mon.db')).keys()], [1, 2]);
    deepEqual(readdirSync(join(to, 'files')).sort(), [one, two].sort());
    equal(readFileSync(join(to, 'files', one), 'utf8'), 'one');
    ok(!readdirSync(to).some((f) => f.endsWith('.part')));
    // A row deleted later: Monday still has its file.
    db.exec('DELETE FROM upload WHERE id = 1');
    deepEqual(backupBoth({ live, uploads, to, name: 'tue' }), { good: 1, missing: [], damaged: [], unowned: [one] });
    deepEqual(compare(rowsOf(join(to, 'mon.db')), folder(join(to, 'files'))), clean);

    // The same name again, now with a row whose file is gone: refused, and the good backup is the same to the byte.
    const good = readFileSync(join(to, 'tue.db'));
    const three = save(3, 'three');
    rmSync(join(uploads, three));
    const listed = readdirSync(to).sort();
    throws(() => backupBoth({ live, uploads, to, name: 'tue' }), /there already/);
    deepEqual(readdirSync(to).sort(), listed);
    ok(readFileSync(join(to, 'tue.db')).equals(good));
    deepEqual(compare(rowsOf(join(to, 'tue.db')), folder(join(to, 'files'))).good, 1);

    // Under a new name it fails, says what is wrong, and keeps the rows apart. Twice, and neither replaces the other.
    const failed = (name) => {
      try {
        backupBoth({ live, uploads, to, name });
      } catch (e) {
        ok(e.report, e.stack);
        return e;
      }
      throw new Error(`${name} should have failed`);
    };
    const first = failed('wed');
    deepEqual(first.report.missing, [3]);
    match(first.kept, /wed\.incomplete-\d+\.db$/);
    const keptBytes = readFileSync(first.kept);
    await new Promise((yes) => setTimeout(yes, 5));
    const second = failed('wed');
    ok(second.kept !== first.kept && readFileSync(first.kept).equals(keptBytes));
    deepEqual([...rowsOf(second.kept).keys()], [2, 3]);
    ok(!existsSync(join(to, 'wed.db')));
    // The upload is there but spoilt: it doesn't get into the backup under its good name.
    writeFileSync(join(uploads, three), 'thr');
    deepEqual(failed('wed').report.missing, [3]);
    ok(!existsSync(join(to, 'files', three)));
    // Mended: the same name is free, since it was never finished.
    writeFileSync(join(uploads, three), 'three');
    equal(backupBoth({ live, uploads, to, name: 'wed' }).good, 2);

    // A file spoilt in the backup is mended from the live one. If that is gone too, it is told.
    writeFileSync(join(to, 'files', two), 'tw');
    equal(backupBoth({ live, uploads, to, name: 'thu' }).good, 2);
    equal(readFileSync(join(to, 'files', two), 'utf8'), 'two');
    writeFileSync(join(to, 'files', two), 'tw');
    rmSync(join(uploads, two));
    deepEqual(failed('thu2').report.damaged, [2]);
    writeFileSync(join(uploads, two), 'two');
    ok(!readdirSync(to).some((f) => f.endsWith('.part')));
    // A leftover of a run that died is no obstacle. A wrong path makes no backup and no new database.
    writeFileSync(join(to, `fri.${process.pid}.part`), 'half');
    equal(backupBoth({ live, uploads, to, name: 'fri' }).good, 2);
    const typo = join(dir, 'typo.db');
    throws(() => backupBoth({ live: typo, uploads, to, name: 'sat' }));
    ok(!existsSync(typo) && !existsSync(join(to, 'sat.db')));

    // Another process writes concurrently during 20 backups.
    writer = spawn(process.execPath, ['--no-warnings', '-e', WRITER, dir], { stdio: ['ignore', 'pipe', 'inherit'] });
    const ended = new Promise((yes) => writer.once('exit', yes));
    await new Promise((yes) => writer.stdout.once('data', yes));
    const sizes = [];
    for (let i = 0; i < 20; i++) {
      const r = backupBoth({ live, uploads, to, name: `n${i}` });
      deepEqual([r.missing, r.damaged], [[], []]);
      sizes.push(r.good);
      const copy = new DatabaseSync(join(to, `n${i}.db`), { readOnly: true });
      const { rows, pairs } = copy
        .prepare('SELECT (SELECT max(id) FROM upload) AS rows, (SELECT max(id) FROM pair) AS pairs')
        .get();
      copy.close();
      equal(rows, pairs); // one whole moment
      await new Promise((yes) => setTimeout(yes, 10));
    }
    writeFileSync(join(dir, 'stop'), '');
    equal(await ended, 0);
    ok(sizes.at(-1) > sizes[0], 'nothing was written during the backups, so this shows nothing');
    for (let i = 0; i < 20; i++)
      deepEqual(compare(rowsOf(join(to, `n${i}.db`)), folder(join(to, 'files'))).missing, []);
  } finally {
    if (writer?.exitCode === null) {
      writer.kill();
      await new Promise((yes) => writer.once('exit', yes));
    }
    for (const db of opened) db.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
}

/** Mistakes put into the block on purpose: with each of them the case has to fail. */
export const breaks = [
  ["using(live, (db) => db.prepare('VACUUM INTO ?').run(part));", 'writeFileSync(part, readFileSync(live));'],
  [
    '  mkdirSync(files, { recursive: true });\n  rmSync(part, { force: true });',
    '  mkdirSync(files, { recursive: true });',
  ],
  ['if (existsSync(done)) throw', 'if (false) throw'],
  ['linkSync(part, kept);', ''],
  ['linkSync(part, kept);', 'renameSync(part, done);'],
  ['if (gaps) throw', 'if (false) throw'],
  ['if (!whole(bytes, file)) continue;', 'if (!bytes) continue;'],
  ['if (whole(folder(files).get(file), file)) continue;', 'if (existsSync(join(files, file))) continue;'],
  ['  } finally {\n    rmSync(part, { force: true });', '  } finally {'],
  ['readOnly: true, timeout: 5000', 'timeout: 5000'],
  [
    'const report = compare(rows, folder(files));',
    'const report = { good: 0, missing: [], damaged: [], unowned: [] };',
  ],
  ['removed.set(old.file, now)', 'removed'],
  ['if (old && ![...rows.values()].some((r) => r.file === old.file))', 'if (old && old.file !== file)'],
  ['if (old && old.file !== file && !Number.isFinite(now))', 'if (false)'],
  ['if (row && !Number.isFinite(now))', 'if (false)'],
];
