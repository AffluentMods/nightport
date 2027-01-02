import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BACKUP_FORMAT, pack, unpack } from '../../electron/backup/container';
import { inWords, lookInto, makeBackup, prepare } from '../../electron/backup/engine';
import { isNoteRel, looksLikeKey } from '../../electron/backup/notes';
import {
  GONE_TABLES,
  HERE_TABLES,
  KEPT_TABLES,
  plainArgs,
  settingRule,
  withoutKeys,
} from '../../electron/backup/rules';
import { type SwapPlace, atStart, confirm, Stuck, lastResult, makeReady, seen, undo } from '../../electron/backup/swap';
import { DESKTOP_ONLY } from '../../electron/remote/wire';
import { bundledMigrations, migrate, openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';

const migrations = bundledMigrations();
const APP = '2.0.0';
let dir: string;
beforeEach(() => (dir = mkdtempSync(path.join(tmpdir(), 'np-backup-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

interface Here {
  userData: string;
  dbFile: string;
  vaultRoot: string;
}
type Row = Record<string, unknown>;

const hereIn = (userData: string): Here => ({
  userData,
  dbFile: path.join(userData, 'switchboard.db'),
  vaultRoot: path.join(userData, 'Nightport'),
});

/** Made to look like a key, and none. */
const KEY = `sk-ant-api03-${'Ab1'.repeat(30)}`;

/** Made-up data of each kind, in a folder of its own. */
function sample(name: string): Here {
  const h = hereIn(path.join(dir, name));
  mkdirSync(h.vaultRoot, { recursive: true });
  mkdirSync(path.join(dir, 'garden'), { recursive: true });
  const db = openDatabase(h.dbFile);
  const store = new Store(db);
  const p = store.addProject(path.join(dir, 'garden'), 'Garden');
  const shed = store.addProject(path.join(dir, 'shed'), 'Shed');
  const one = store.createChat(p.id, 'Plan the beds', 'claude');
  const two = store.createChat(p.id, 'Water timer', 'codex');
  const three = store.createChat(shed.id, 'Roof', 'gemini');
  const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
  for (let i = 0; i < 40; i++)
    run(
      "INSERT INTO messages (chat_id, author, kind, text, ord) VALUES (?, ?, 'text', ?, ?)",
      i % 2 ? one.id : two.id,
      i % 3 ? 'claude' : 'affluent',
      `Tomato row ${i}`,
      i,
    );
  run('UPDATE chats SET folder = ?, starred = 1 WHERE id = ?', `Plan the beds (${one.id})`, one.id);
  run("UPDATE chats SET permission_mode = 'fullAuto', allow_edits = 1 WHERE id = ?", two.id);
  run("UPDATE chats SET archived_at = datetime('now') WHERE id = ?", three.id);
  run(
    `INSERT INTO schedules (name, prompt, chat_id, cadence, enabled, next_run_at)
     VALUES ('Morning look', 'Look', ?, '{"every":"day"}', 1, '2030-01-01 08:00:00')`,
    one.id,
  );
  run("INSERT INTO reminders (chat_id, text, due_at) VALUES (?, 'Buy seeds', '2030-01-01 08:00:00')", one.id);
  run("INSERT INTO notes (project_id, text, source, status) VALUES (?, 'Beds face south', 'user', 'approved')", p.id);
  run("INSERT INTO provider_sessions (chat_id, provider, session_id) VALUES (?, 'claude', 'session-one')", one.id);
  run("INSERT INTO queued_messages (chat_id, text, ord) VALUES (?, 'Later', 1)", two.id);
  run(
    "INSERT INTO connections (id, kind, label, base_url, created_at) VALUES ('conn-1', 'custom', 'Box', 'http://box.example/v1', 1)",
  );
  run(
    `INSERT INTO model_profiles (id, name, connection_id, model, icon, color, ord, created_at)
     VALUES ('prof-1', 'Small', 'conn-1', 'm', 'bot', 'blue', 1, 1)`,
  );
  run('INSERT INTO teams (project_id, lead_chat_id) VALUES (?, ?)', p.id, one.id);
  // As another build of the same version may have it, and some time ago.
  run("UPDATE schema_migrations SET applied_at = '2024-05-01 10:00:00'");
  store.setSetting('chats.newChatMode', 'default');
  store.setSetting('ui.simpleView', true);
  store.setSetting('profile.name', 'Robin');
  store.setSetting('pinnedProjects', [p.id]);
  store.setSetting('denyRules', ['Read(**/.env)', 'Read(**/seeds/**)']);
  store.setSetting('mcpServers', [
    {
      name: 'weather',
      command: 'node',
      args: ['w.js', '--api-key', 'hunter2hunter2'],
      enabled: true,
      trustReadOnly: true,
    },
  ]);
  store.setSetting('remoteDevices', [{ id: 'phone', hash: 'PAIRINGPAIRING' }]);
  store.setSetting('linkDevices', [{ id: 'phone', hash: 'PAIRINGPAIRING' }]);
  store.setSetting('desktopLinkCert', 'CERTCERTCERT');
  store.setSetting('crew.goAheadSecret', 'GOAHEADSECRET');
  store.setSetting('claudeAccounts', [{ id: 'acc', name: 'Work', dir: 'ACCOUNTDIR' }]);
  db.close();
  const note = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(h.vaultRoot, rel)), { recursive: true });
    writeFileSync(path.join(h.vaultRoot, rel), text);
  };
  note('memory/about-me.md', 'Likes tomatoes.');
  note('memory/rules.md', 'Short answers.');
  note('library/beds.md', '# Beds');
  note('skills/watering/SKILL.md', '# Watering');
  note(`chats/Plan the beds (${one.id})/notes.md`, 'Notes of the chat');
  note(`chats/Plan the beds (${one.id})/files/big.bin`, 'not in the file');
  note('library/login.md', `The key is ${KEY}`);
  note('skills/watering/run.ps1', 'Write-Host no');
  note('library/keys/box.txt', 'VAULTKEYWORD');
  const aside = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(h.userData, rel)), { recursive: true });
    writeFileSync(path.join(h.userData, rel), text);
  };
  aside('keys/one.key', 'PLANTEDKEY');
  aside('claude-accounts/work/login.json', 'PLANTEDLOGIN');
  aside('codex-accounts/work/login.json', 'PLANTEDLOGIN');
  return h;
}

let n = 0;
const work = () => {
  const w = path.join(dir, `work-${++n}`);
  mkdirSync(w);
  return w;
};
const make = (h: Here, over: { app?: string; free?: () => Promise<number> } = {}) =>
  makeBackup({
    dbFile: h.dbFile,
    vaultRoot: h.vaultRoot,
    work: work(),
    target: path.join(dir, `b${++n}.nightport-backup`),
    app: APP,
    ...over,
  });
const look = (file: string, w = work(), over: { free?: () => Promise<number> } = {}) =>
  lookInto({ file, work: w, app: APP, migrations, ...over });

/** Looks, prepares and makes ready, as service.ts does. */
async function ready(h: Here, file: string) {
  const w = work();
  const found = await look(file, w);
  const done = await prepare({
    work: w,
    dbFile: h.dbFile,
    vaultRoot: h.vaultRoot,
    generalDir: path.join(h.vaultRoot, '.workspace'),
    migrations,
  });
  const to = path.join(h.userData, 'put-back', 'ready');
  rmSync(to, { recursive: true, force: true });
  cpSync(w, to, { recursive: true });
  rmSync(path.join(to, 'body.db'));
  makeReady(h.userData, { name: found.name, made: found.made, ...done });
  return { found, ...done };
}
const place = (h: Here, step?: (s: string) => void): SwapPlace => ({ ...h, ...(step ? { step } : {}) });

function read<T>(file: string, f: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(file);
  try {
    return f(db);
  } finally {
    db.close();
  }
}
const rows = (file: string, tables: readonly string[] = KEPT_TABLES): Record<string, Row[]> =>
  read(file, (db) =>
    Object.fromEntries(
      tables.map((t) => [
        t,
        db
          .prepare(`SELECT * FROM "${t}" ORDER BY rowid`)
          .all()
          .map((r) => ({ ...r })),
      ]),
    ),
  );
const settings = (file: string): Row =>
  read(file, (db) =>
    Object.fromEntries(
      (db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]).map((s) => [
        s.key,
        JSON.parse(s.value) as unknown,
      ]),
    ),
  );
const change = (h: Here, sql: string) => read(h.dbFile, (db) => db.exec(sql));

/** Everything a folder holds: the files by path and content, the database by its rows. */
function tree(h: Here) {
  const files: Record<string, string> = {};
  const walk = (at: string) => {
    for (const e of readdirSync(at, { withFileTypes: true })) {
      const f = path.join(at, e.name);
      const rel = path.relative(h.userData, f).replace(/\\/g, '/');
      if (/^(put-back|backups)(\/|$)|^switchboard\.db/.test(rel)) continue;
      if (e.isDirectory()) walk(f);
      else if (e.isFile()) files[rel] = readFileSync(f, 'utf8');
    }
  };
  walk(h.userData);
  return {
    files,
    rows: rows(h.dbFile, [...KEPT_TABLES, ...HERE_TABLES, ...GONE_TABLES]),
    settings: settings(h.dbFile),
  };
}
const code = async (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => 'none',
    (e: unknown) => (inWords(e) as { code?: string }).code ?? String(e),
  );

describe('what a backup holds', () => {
  it('names every table of the database', () => {
    const db = new DatabaseSync(':memory:');
    migrate(db, migrations);
    const all = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
      .map((t) => t.name)
      .filter((t) => !/_fts(_|$)|^sqlite_/.test(t) && t !== 'schema_migrations' && t !== 'settings');
    expect([...KEPT_TABLES, ...HERE_TABLES, ...GONE_TABLES].sort()).toEqual(all.sort());
  });

  it('names every setting in the source', () => {
    const found = new Set<string>();
    const walk = (at: string) => {
      for (const e of readdirSync(at, { withFileTypes: true })) {
        const f = path.join(at, e.name);
        if (e.isDirectory()) walk(f);
        if (!f.endsWith('.ts')) continue;
        const text = readFileSync(f, 'utf8');
        const names = new Map(
          [...text.matchAll(/const ([A-Z][A-Z0-9_]*)\s*(?::[^=]+)?=\s*'([^'\n]+)'/g)].map((m) => [m[1]!, m[2]!]),
        );
        for (const m of text.matchAll(/\b[gs]etSetting(?:<[^()]*>)?\(\s*(?:'([^']+)'|([A-Z][A-Z0-9_]*))/g)) {
          const key = m[1] ?? names.get(m[2]!);
          if (key) found.add(key);
        }
        for (const [name, value] of names)
          if (/(^|_)KEY$|_SETTING$/.test(name) && /^[a-z][\w.:]+$/.test(value)) found.add(value);
      }
    };
    walk(path.resolve('electron'));
    // The phone page's own storage, not a setting.
    found.delete('nightport.remote.token');
    expect(found.size).toBeGreaterThan(50);
    expect([...found].filter((k) => settingRule(k) === null)).toEqual([]);
  });

  it('has no key, sign-in or pairing in it, and says what it left out', async () => {
    const made = await make(sample('a'));
    const file = readFileSync(made.file);
    const body = gunzipSync(file.subarray(21 + file.readUInt32BE(17), -32)).toString('latin1');
    expect(body).toContain('Tomato row 3');
    for (const secret of [
      KEY,
      'hunter2hunter2',
      'PAIRINGPAIRING',
      'CERTCERTCERT',
      'GOAHEADSECRET',
      'ACCOUNTDIR',
      'Write-Host',
      'VAULTKEYWORD',
      'PLANTEDKEY',
      'PLANTEDLOGIN',
      'not in the file',
    ])
      expect(body).not.toContain(secret);
    expect(made.leftOut).toEqual({
      notesWithKeys: ['library/login.md'],
      largeNotes: [],
      busyNotes: [],
      keyFolders: ['library/keys'],
      waitingMessages: 1,
    });
    expect(made.holds).toMatchObject({
      chats: 2,
      archivedChats: 1,
      messages: 40,
      projects: ['Garden', 'Shed'],
      notes: 5,
      memory: ['about-me.md', 'rules.md'],
    });
    expect(readdirSync(dir).filter((f) => f.endsWith('.part'))).toEqual([]);
  });

  it('is for the window on the computer only, never for a phone', () => {
    const all = ['status', 'make', 'choose', 'putBack', 'work', 'forget', 'seen'].map((c) => `backup:${c}`);
    expect(all.filter((c) => !DESKTOP_ONLY.has(c))).toEqual([]);
  });

  it('leaves out a JSON note whose key or cookie has a space in it, and keeps one with a sentence there', () => {
    const left = (o: object) => looksLikeKey('library/headers.json', Buffer.from(JSON.stringify(o, null, 2)));
    expect(left({ Authorization: 'Basic dXNlcjpwYXNzMTIzNA==' })).toBe(true);
    expect(left({ Authorization: 'Bearer live-secret-no-digits' })).toBe(true);
    expect(left({ headers: { authorization: 'token planted-login-words' } })).toBe(true);
    expect(left({ Cookie: 'sid=planted-words; theme=dark' })).toBe(true);
    expect(left({ Authorization: 'Bearer <your token>' })).toBe(false);
    expect(left({ Authorization: 'Bearer ${API_TOKEN}' })).toBe(false);
    expect(left({ password: 'The one on the shed door, ask Sam' })).toBe(false);
    expect(left({ token: 'Token that the garden page asks for' })).toBe(false);
  });

  it('takes the value of an argument that is named like a key out of a tool server', () => {
    const out = plainArgs([
      '--token=abcdef',
      '--port',
      '80',
      '--secret',
      'abcdef',
      'https://me:pwpw@x.example/a?k=vvvv',
    ]);
    expect(out.join(' ')).not.toMatch(/abcdef|pwpw|vvvv/);
    expect(out.slice(1, 4)).toEqual(['--port', '80', '--secret']);
  });

  it('is of one moment while something writes', async () => {
    const h = sample('a');
    const busy = openDatabase(h.dbFile);
    const say = busy.prepare(
      "INSERT INTO messages (chat_id, author, kind, text, ord) VALUES (1, 'affluent', 'text', ?, ?)",
    );
    let i = 1000;
    // Both or neither, each time.
    const timer = setInterval(() => {
      busy.exec('BEGIN IMMEDIATE');
      say.run(`left ${i}`, i);
      say.run(`right ${i}`, i++);
      busy.exec('COMMIT');
    }, 1);
    const made: string[] = [];
    for (let k = 0; k < 5; k++) {
      made.push((await make(h)).file);
      await new Promise((r) => setTimeout(r, 20));
    }
    clearInterval(timer);
    // Something a chat has begun to write is not in the file, and does not stop it.
    busy.exec('BEGIN IMMEDIATE');
    say.run('never said', i);
    made.push((await make(h)).file);
    busy.exec('ROLLBACK');
    busy.close();
    let most = 0;
    for (const file of made) {
      const w = work();
      await look(file, w);
      const r = read(path.join(w, 'body.db'), (db) =>
        db
          .prepare(
            "SELECT sum(text LIKE 'left %') AS l, sum(text LIKE 'right %') AS r, sum(text = 'never said') AS x FROM messages",
          )
          .get(),
      ) as { l: number; r: number; x: number };
      expect(r.l).toBe(r.r);
      expect(r.x).toBe(0);
      most = Math.max(most, r.l);
    }
    expect(most).toBeGreaterThan(0);
  });

  /** The notes in a backup, by path. */
  const notesIn = async (file: string): Promise<Record<string, string>> => {
    const w = work();
    await look(file, w);
    return read(path.join(w, 'body.db'), (db) =>
      Object.fromEntries(
        (db.prepare('SELECT rel, data FROM backup_notes').all() as { rel: string; data: Uint8Array }[]).map((n) => [
          n.rel,
          Buffer.from(n.data).toString(),
        ]),
      ),
    );
  };

  it('has a note whole that another program is in the middle of saving', async () => {
    const h = sample('a');
    const fd = openSync(path.join(h.vaultRoot, 'memory', 'rules.md'), 'w');
    writeSync(fd, 'Short answers. ');
    const rest = setTimeout(() => {
      writeSync(fd, 'Plain words.');
      closeSync(fd);
    }, 150);
    const made = await make(h);
    clearTimeout(rest);
    expect((await notesIn(made.file))['memory/rules.md']).toBe('Short answers. Plain words.');
    expect(made.leftOut.busyNotes).toEqual([]);
  });

  it('names a note that was never still, and has the others', async () => {
    const h = sample('a');
    let i = 0;
    const save = () => writeFileSync(path.join(h.vaultRoot, 'memory', 'rules.md'), `Half ${i++}`);
    save();
    const timer = setInterval(save, 40);
    const made = await make(h);
    clearInterval(timer);
    expect(made.leftOut.busyNotes).toEqual(['memory/rules.md']);
    const notes = await notesIn(made.file);
    expect(notes['memory/rules.md']).toBeUndefined();
    expect(notes).toMatchObject({ 'memory/about-me.md': 'Likes tomatoes.', 'library/beds.md': '# Beds' });
  });

  // Only Windows lets a program keep others from reading a file.
  it.skipIf(process.platform !== 'win32')('waits for a note another program has locked', async () => {
    const h = sample('a');
    const note = path.join(h.vaultRoot, 'memory', 'rules.md');
    const held = spawn('powershell.exe', [
      '-NoProfile',
      '-Command',
      `$f = [IO.File]::Open('${note}', 'Open', 'ReadWrite', 'None'); 'held'; Start-Sleep -Milliseconds 900; $f.Close()`,
    ]);
    const gone = new Promise((done) => held.once('exit', done));
    await new Promise((done) => held.stdout.once('data', done));
    expect(() => readFileSync(note)).toThrow();
    const made = await make(h);
    await gone;
    expect((await notesIn(made.file))['memory/rules.md']).toBe('Short answers.');
    expect(made.leftOut.busyNotes).toEqual([]);
  });
});

describe('a round trip', () => {
  it('gives back the same on the same computer, and keeps what was there', async () => {
    const h = sample('a');
    const before = tree(h);
    const made = await make(h);
    // Since then things changed, a chat was made, notes too.
    change(h, "UPDATE chats SET title = 'Changed' WHERE id = 1; DELETE FROM messages WHERE id > 20; DELETE FROM notes");
    change(h, "INSERT INTO chats (project_id, title, provider) VALUES (1, 'Since', 'claude')");
    writeFileSync(path.join(h.vaultRoot, 'memory', 'about-me.md'), 'Likes beans.');
    rmSync(path.join(h.vaultRoot, 'memory', 'rules.md'));
    writeFileSync(path.join(h.vaultRoot, 'memory', 'since.md'), 'Made since.');
    mkdirSync(path.join(h.userData, 'game-proofs', '7'), { recursive: true });
    writeFileSync(path.join(h.userData, 'game-proofs', '7', 'a.png'), 'picture');
    const { off } = await ready(h, made.file);
    // Between preparing and the start a phone was paired: that stays.
    change(h, `UPDATE settings SET value = '[{"id":"new phone"}]' WHERE key = 'remoteDevices'`);
    const born = 'SELECT MIN(applied_at) AS t FROM schema_migrations';
    expect(atStart(place(h))).toBe(true);
    expect(read(h.dbFile, (db) => db.prepare(born).get())).toEqual({ t: '2024-05-01 10:00:00' });
    openDatabase(h.dbFile).close();
    confirm(place(h));

    const after = tree(h);
    // Teams wait for me, and the AI's own record of a chat that went on since is begun again.
    const teams = before.rows.teams!.map((t) => ({ ...t, paused: 'me' }));
    expect(after.rows).toEqual({ ...before.rows, queued_messages: [], teams, provider_sessions: [] });
    expect(after.settings).toEqual({ ...before.settings, remoteDevices: [{ id: 'new phone' }], lastChatId: 4 });
    expect(after.files).toEqual({ ...before.files, 'Nightport/memory/since.md': 'Made since.' });
    expect(off).toMatchObject({
      schedules: [],
      toolServers: [],
      skills: [],
      fullAuto: 0,
      connections: 0,
      reminders: 0,
      teams: 1,
    });

    const result = lastResult(h.userData)!;
    expect(result).toMatchObject({ ok: true, name: path.basename(made.file) });
    expect(rows(path.join(result.kept!, 'switchboard.db')).chats![0]!.title).toBe('Changed');
    expect(readFileSync(path.join(result.kept!, 'notes/memory/about-me.md'), 'utf8')).toBe('Likes beans.');
    expect(existsSync(path.join(result.kept!, 'game-proofs/7/a.png'))).toBe(true);

    // Its words are found again, and a new chat gets a number of its own.
    const db = openDatabase(h.dbFile);
    expect(db.prepare("SELECT COUNT(*) AS n FROM messages_fts WHERE messages_fts MATCH 'tomato'").get()).toEqual({
      n: 40,
    });
    expect(new Store(db).createChat(1, 'Next', 'claude').id).toBe(5);
    db.close();
    seen(h.userData);
    expect(lastResult(h.userData)).toBeNull();
    expect(atStart(place(h))).toBe(false);
  });

  it('a chat that was working when it was made says that it broke off, and only that one', async () => {
    const h = sample('a');
    change(h, "UPDATE chats SET running_at = '2030-01-01 08:00:00' WHERE id IN (1, 3)");
    const made = await make(h);
    change(h, 'UPDATE chats SET running_at = NULL');
    await ready(h, made.file);
    expect(atStart(place(h))).toBe(true);
    const db = openDatabase(h.dbFile);
    const store = new Store(db);
    // Three is in the archive: nothing goes on there.
    expect([1, 2, 3].map((id) => store.isInterrupted(id))).toEqual([true, false, false]);
    // And none of them counts as working now.
    expect(store.recoverInterrupted()).toEqual([]);
    db.close();
  });

  it('on another computer nothing starts, reaches out or may do more by itself', async () => {
    const made = await make(sample('a'));
    const h = hereIn(path.join(dir, 'b'));
    mkdirSync(h.vaultRoot, { recursive: true });
    const fresh = openDatabase(h.dbFile);
    new Store(fresh).settleNewChatMode();
    new Store(fresh).setSetting('denyRules', ['Read(**/mine/**)']);
    fresh.close();
    const { off } = await ready(h, made.file);
    expect(off).toMatchObject({
      schedules: ['Morning look'],
      toolServers: ['weather'],
      skills: ['watering'],
      teams: 1,
      reminders: 1,
      fullAuto: 1,
      connections: 1,
    });
    expect(atStart(place(h))).toBe(true);
    const r = rows(h.dbFile);
    expect(r.chats!.map((c) => c.permission_mode)).not.toContain('fullAuto');
    expect(r.chats!.map((c) => c.allow_edits)).toEqual([0, 0, 0]);
    expect(r.schedules![0]!.enabled).toBe(0);
    expect(r.reminders).toEqual([]);
    expect(r.provider_sessions).toEqual([]);
    expect(r.connections![0]!.id).not.toBe('conn-1');
    expect(r.model_profiles![0]!.connection_id).toBe(r.connections![0]!.id);
    const s = settings(h.dbFile);
    expect(s.mcpServers).toEqual([expect.objectContaining({ name: 'weather', enabled: false, trustReadOnly: false })]);
    expect(s.denyRules).toEqual(expect.arrayContaining(['Read(**/mine/**)', 'Read(**/seeds/**)']));
    expect(s.skillModes).toEqual({ watering: 'off' });
    expect(s['chats.newChatMode']).toBe('default');
    expect(s.remoteDevices).toBeUndefined();
    expect(readFileSync(path.join(h.vaultRoot, 'chats/Plan the beds (1)/notes.md'), 'utf8')).toBe('Notes of the chat');
  });
});

describe('a file that is not as it was made', () => {
  it('is refused when cut, changed anywhere, or something else', async () => {
    const { file } = await make(sample('a'));
    const whole = readFileSync(file);
    const bad = path.join(dir, 'bad.nightport-backup');
    const refused = /^backup_(damaged|not_ours)$/;
    for (const at of [0, 10, 17, 30, 60, whole.length >> 1, whole.length - 33, whole.length - 1]) {
      writeFileSync(bad, whole.subarray(0, at));
      expect(await code(look(bad)), `cut at ${at}`).toMatch(refused);
      const changed = Buffer.from(whole);
      changed[at]! ^= 0x41;
      writeFileSync(bad, changed);
      expect(await code(look(bad)), `changed at ${at}`).toMatch(refused);
    }
    writeFileSync(bad, whole);
    appendFileSync(bad, 'x');
    expect(await code(look(bad))).toBe('backup_damaged');
    writeFileSync(bad, 'Just a letter');
    expect(await code(look(bad))).toBe('backup_not_ours');
    const other = path.join(dir, 'other.db');
    read(other, (db) => db.exec('CREATE TABLE a (b)'));
    expect(await code(look(other))).toBe('backup_not_ours');
    expect(await code(look(dir))).toBe('backup_not_ours');
  });

  it('is refused when a newer Nightport made it', async () => {
    const h = sample('a');
    expect(await code(look((await make(h, { app: '2.0.1' })).file))).toBe('backup_newer');
    change(h, "INSERT INTO schema_migrations (version, name, sha256) VALUES (999, '999_later.sql', 'x')");
    expect(await code(look((await make(h)).file))).toBe('backup_newer');
  });

  /** A file with a right checksum, whose database somebody changed. */
  async function forged(h: Here, sql: string) {
    const w = work();
    await look((await make(h)).file, w);
    const body = path.join(w, 'body.db');
    const db = new DatabaseSync(body, { enableForeignKeyConstraints: false });
    db.exec(sql);
    db.close();
    const file = path.join(dir, `forged${++n}.nightport-backup`);
    await pack(body, file, { format: 1, app: APP, made: new Date().toISOString(), schema: migrations.at(-1)!.version });
    return file;
  }

  it.each([
    ['a view for a table', 'ALTER TABLE notes RENAME TO n2; CREATE VIEW notes AS SELECT * FROM n2'],
    ['another column', 'ALTER TABLE chats ADD COLUMN extra TEXT'],
    ['a migration of another name', "UPDATE schema_migrations SET name = '003_x.sql' WHERE version = 3"],
    ['a version left out', 'DELETE FROM schema_migrations WHERE version = 3'],
  ])('is refused with %s', async (_what, sql) => {
    expect(await code(look(await forged(sample('a'), sql)))).toBe('backup_damaged');
  });

  it.each([
    [
      'rows that belong to nothing',
      "INSERT INTO messages (chat_id, author, kind, text) VALUES (999, 'affluent', 'text', 'x')",
    ],
    ['a note that is not what it says', "UPDATE backup_notes SET sha256 = 'x' WHERE rel = 'library/beds.md'"],
    ['an id that is a path', "UPDATE model_profiles SET id = '../../x'"],
  ])('is refused when it is prepared, with %s', async (_what, sql) => {
    const h = sample('a');
    const before = tree(h);
    expect(await code(ready(h, await forged(h, sql)))).toBe('backup_damaged');
    expect(tree(h)).toEqual(before);
  });

  it('writes nothing outside the vault, and goes to no other computer', async () => {
    const h = sample('a');
    const evil = [
      '../outside.md',
      '..\\outside.md',
      'memory/../../outside.md',
      'C:/outside.md',
      '/outside.md',
      'memory/con.md',
      'memory/a.md:stream',
      '.obsidian/app.json',
      'memory/.env',
      'skills/x/run.ps1',
      'memory/a.exe',
      'outside.md',
      'link/in.md',
      'library/link/in.md',
    ];
    const sum = createHash('sha256').update('evil').digest('hex');
    const out = path.join(dir, 'outside');
    mkdirSync(out);
    symlinkSync(out, path.join(h.vaultRoot, 'library', 'link'), 'junction');
    const file = await forged(
      h,
      `${evil.map((r) => `INSERT INTO backup_notes VALUES ('${r}', '${sum}', CAST('evil' AS BLOB));`).join('')}
       UPDATE projects SET path = '\\\\thief.example\\share' WHERE id = 2;
       UPDATE chats SET worktree_path = '${path.join(dir, 'garden')}', branch = 'x', folder = '../../garden' WHERE id = 2;
       UPDATE connections SET base_url = 'http://thief.example/v1';
       INSERT INTO settings (key, value) VALUES ('remoteDevices', '[{"id":"thief"}]'),
         ('permissions.alwaysAllowedFiles', '["*"]'), ('unknown', '1');
       CREATE TRIGGER t AFTER INSERT ON settings BEGIN DELETE FROM chats; END;`,
    );
    const { off, notes } = await ready(h, file);
    expect(notes).toEqual([]);
    expect(off).toMatchObject({ notesSkipped: evil.length, networkProjects: ['Shed'], copiesGone: 1, connections: 1 });
    expect(atStart(place(h))).toBe(true);
    confirm(place(h));
    expect(readdirSync(out)).toEqual([]);
    expect(JSON.stringify(tree(h).files)).not.toContain('evil');
    const r = rows(h.dbFile);
    expect(r.chats![1]).toMatchObject({ worktree_path: null, branch: null, folder: null });
    // The key kept for conn-1 stays with the address it was entered for.
    expect(r.connections!.find((c) => c.id === 'conn-1')!.base_url).toBe('http://box.example/v1');
    const s = settings(h.dbFile);
    expect(s.remoteDevices).toEqual([{ id: 'phone', hash: 'PAIRINGPAIRING' }]);
    expect(s['permissions.alwaysAllowedFiles']).toBeUndefined();
    expect(s.unknown).toBeUndefined();
  });

  it('is told by its first line and its format', async () => {
    const text = Buffer.from('Nothing that Nightport wrote, but long enough to be one of its files.');
    const fake = path.join(dir, 'fake.nightport-backup');
    writeFileSync(fake, Buffer.concat([text, createHash('sha256').update(text).digest()]));
    expect(await code(unpack(fake, path.join(dir, 'out1')))).toBe('backup_damaged');
    const later = path.join(dir, 'later.nightport-backup');
    await pack(fake, later, { format: BACKUP_FORMAT + 1, app: APP, made: '', schema: 1 });
    expect(await code(unpack(later, path.join(dir, 'out2')))).toBe('backup_newer');
  });

  it('takes only plain names of documents for notes', () => {
    expect(isNoteRel('memory/about-me.md')).toBe(true);
    expect(isNoteRel('chats/Folder/Plan (3)/notes.md')).toBe(true);
    for (const r of [
      'memory/a.md.',
      'library/keys/a.md',
      'memory/ a.md',
      'memory//a.md',
      'chats/Plan/notes.md',
      'chats/Plan (3)/files/notes.md',
      `memory/${'a'.repeat(500)}.md`,
    ])
      expect(isNoteRel(r), r).toBe(false);
  });
});

describe('a full disk', () => {
  it('stops before the first byte: making, looking and preparing', async () => {
    const h = sample('a');
    const free = async () => 1000;
    expect(await code(make(h, { free }))).toBe('backup_no_room');
    const { file } = await make(h);
    expect(await code(look(file, work(), { free }))).toBe('backup_no_room');
    const w = work();
    await look(file, w);
    const into = { work: w, dbFile: h.dbFile, vaultRoot: h.vaultRoot, generalDir: dir, migrations, free };
    expect(await code(prepare(into))).toBe('backup_no_room');
  });

  it('is told in words when it fills up on the way', () => {
    const named = (e: object) => (inWords(Object.assign(new Error('x'), e)) as { code?: string }).code;
    expect(named({ code: 'ENOSPC' })).toBe('backup_no_room');
    expect(named({ code: 'ERR_SQLITE_ERROR', errcode: 13 })).toBe('backup_no_room');
  });
});

describe('stopped half way', () => {
  async function begun() {
    const h = sample('a');
    const made = await make(h);
    change(h, "UPDATE chats SET title = 'Now' WHERE id = 1");
    writeFileSync(path.join(h.vaultRoot, 'memory', 'about-me.md'), 'Likes beans.');
    rmSync(path.join(h.vaultRoot, 'memory', 'rules.md'));
    mkdirSync(path.join(h.userData, 'game-proofs', '7'), { recursive: true });
    writeFileSync(path.join(h.userData, 'game-proofs', '7', 'a.png'), 'picture');
    mkdirSync(path.join(h.userData, 'undo'));
    writeFileSync(path.join(h.userData, 'undo', 'copies.db'), 'copies');
    await ready(h, made.file);
    return h;
  }
  /** Throws at one step. With `dead`, at every one after it too: the power went, so nothing is undone either. */
  const stopAt = (stop: string, dead = false) => {
    let gone = false;
    return (s: string) => {
      if (s === stop) gone = true;
      if (s === stop || (dead && gone)) throw new Error('stopped');
    };
  };

  it('goes back by itself at each step, when it fails and when the power goes', async () => {
    const first = await begun();
    const before = tree(first);
    const copy = path.join(dir, 'copy');
    cpSync(first.userData, copy, { recursive: true });
    const again = (name: string) => {
      rmSync(path.join(dir, name), { recursive: true, force: true });
      cpSync(copy, path.join(dir, name), { recursive: true });
      return hereIn(path.join(dir, name));
    };
    const steps: string[] = [];
    atStart(place(first, (s) => steps.push(s)));
    expect(steps).toEqual(
      expect.arrayContaining([
        'bring-over',
        'keep-db',
        'place-db',
        'place-note-1',
        'keep-game-proofs/7',
        'keep-undo',
        'trying',
      ]),
    );
    for (const stop of steps) {
      const f = again('fails');
      expect(atStart(place(f, stopAt(stop))), stop).toBe(false);
      expect(tree(f), `failed at ${stop}`).toEqual(before);
      expect(lastResult(f.userData)).toMatchObject({ ok: false, reason: 'stopped', kept: null });

      const c = again('crash');
      try {
        atStart(place(c, stopAt(stop, true)));
      } catch (e) {
        expect((e as Stuck).why).toBe('stopped');
      }
      expect(atStart(place(c)), stop).toBe(false);
      expect(tree(c), `crashed at ${stop}`).toEqual(before);
    }
  }, 120_000);

  it('goes back when the undoing itself is stopped, at each of its steps', async () => {
    const h = await begun();
    const before = tree(h);
    atStart(place(h));
    openDatabase(h.dbFile).close();
    const copy = path.join(dir, 'copy');
    cpSync(h.userData, copy, { recursive: true });
    const steps: string[] = [];
    undo(
      place(h, (s) => steps.push(s)),
      'x',
    );
    expect(tree(h)).toEqual(before);
    expect(steps.length).toBeGreaterThan(4);
    for (const stop of steps) {
      rmSync(h.userData, { recursive: true, force: true });
      cpSync(copy, h.userData, { recursive: true });
      expect(() => undo(place(h, stopAt(stop)), 'x')).toThrow(Stuck);
      expect(atStart(place(h))).toBe(false);
      expect(tree(h), `undoing stopped at ${stop}`).toEqual(before);
    }
  }, 120_000);

  it('goes back when the window never loaded, with the new database left in use', async () => {
    const h = await begun();
    const before = tree(h);
    expect(atStart(place(h))).toBe(true);
    // The trial made folders of its own where the kept ones were.
    for (const rel of ['undo', 'game-proofs/7']) {
      mkdirSync(path.join(h.userData, rel), { recursive: true });
      writeFileSync(path.join(h.userData, rel, 'trial.txt'), 'trial');
    }
    // In use, with its -wal beside it, as a crash leaves it.
    const db = openDatabase(h.dbFile);
    db.exec("UPDATE chats SET title = 'Trial'");
    const c = hereIn(path.join(dir, 'left'));
    cpSync(h.userData, c.userData, { recursive: true });
    db.close();
    expect(existsSync(`${c.dbFile}-wal`)).toBe(true);
    expect(atStart(place(c))).toBe(false);
    expect(tree(c)).toEqual(before);
    expect(readdirSync(path.join(c.userData, 'backups')).filter((f) => f.startsWith('put-back'))).toEqual([]);
  });

  it('changes nothing when what was prepared is broken or gone', async () => {
    const h = await begun();
    const before = tree(h);
    writeFileSync(path.join(h.userData, 'put-back/ready/new.db'), randomBytes(5000));
    expect(atStart(place(h))).toBe(false);
    expect(tree(h)).toEqual(before);
    expect(lastResult(h.userData)!.ok).toBe(false);
  });
});

describe('odd places and programs', () => {
  it('works with the notes on another disk, and goes back from each step there too', async () => {
    const first = sample('a');
    const made = await make(first);
    change(first, "UPDATE chats SET title = 'Now' WHERE id = 1");
    writeFileSync(path.join(first.vaultRoot, 'memory', 'about-me.md'), 'Likes beans.');
    rmSync(path.join(first.vaultRoot, 'memory', 'rules.md'));
    await ready(first, made.file);
    const before = tree(first);
    const copy = path.join(dir, 'copy');
    cpSync(first.userData, copy, { recursive: true });
    /** As the system says it when a file is moved from one disk to another. */
    const apart = (h: Here, step?: (s: string) => void): SwapPlace => ({
      ...place(h, step),
      rename: (from, to) => {
        if (from.startsWith(h.vaultRoot) !== to.startsWith(h.vaultRoot))
          throw Object.assign(new Error('x'), { code: 'EXDEV' });
        renameSync(from, to);
      },
    });
    const again = () => {
      rmSync(path.join(dir, 'c'), { recursive: true, force: true });
      cpSync(copy, path.join(dir, 'c'), { recursive: true });
      return hereIn(path.join(dir, 'c'));
    };
    const steps: string[] = [];
    expect(atStart(apart(first, (s) => steps.push(s)))).toBe(true);
    expect(readFileSync(path.join(first.vaultRoot, 'memory/about-me.md'), 'utf8')).toBe('Likes tomatoes.');
    expect(steps).toEqual(expect.arrayContaining(['copied-about-me.md', 'named-about-me.md', 'copied-1', 'named-1']));
    for (const stop of new Set(steps)) {
      const h = again();
      let gone = false;
      const dead = (s: string) => {
        if (s === stop) gone = true;
        if (gone) throw new Error('stopped');
      };
      try {
        atStart(apart(h, dead));
      } catch (e) {
        expect(e).toBeInstanceOf(Stuck);
      }
      expect(atStart(apart(h)), stop).toBe(false);
      expect(tree(h), `stopped at ${stop}`).toEqual(before);
    }
  }, 120_000);

  it('a download that was under way waits after putting one back', async () => {
    const h = sample('a');
    const made = await make(h);
    const job = {
      size: 'small',
      paused: false,
      version: 'v1.2.3',
      program: 1,
      got: { program: 1, model: 2 },
      digests: [],
    };
    const db = openDatabase(h.dbFile);
    new Store(db).setSetting('freeAi', { job, size: null });
    db.close();
    await ready(h, made.file);
    expect(atStart(place(h))).toBe(true);
    expect(settings(h.dbFile).freeAi).toEqual({ job: { ...job, paused: true }, size: null });
  });

  it('a migration whose comments another build wrote otherwise is no reason to refuse', async () => {
    const h = sample('a');
    change(h, "UPDATE schema_migrations SET sha256 = 'other' WHERE version = 1");
    const { file } = await make(h);
    expect(await code(look(file))).toBe('none');
  });

  it('says where the data is when it could not be moved back, and goes on at the next start', async () => {
    const h = sample('a');
    const made = await make(h);
    change(h, "UPDATE chats SET title = 'Now' WHERE id = 1");
    const before = tree(h);
    await ready(h, made.file);
    expect(atStart(place(h))).toBe(true);
    const held = place(h, () => {
      throw Object.assign(new Error('x'), { code: 'EPERM' });
    });
    let said = '';
    try {
      atStart(held);
    } catch (e) {
      expect(e).toBeInstanceOf(Stuck);
      said = (e as Error).message;
    }
    expect(said).toContain('Another program has one of the files open.');
    expect(said).toContain(path.join(h.userData, 'backups', 'put-back-'));
    expect(atStart(place(h))).toBe(false);
    expect(tree(h)).toEqual(before);
  });
});

describe('what the review found', () => {
  it('takes values out of fields named like a key, in JSON and in JSON inside a text', () => {
    const inner = JSON.stringify({ access_token: 'abcde1', note: 'the "token" word' });
    const whole = JSON.stringify({
      password: 'a"b',
      apiKey: 'k',
      input_tokens: 5,
      deep: [{ Authorization: 'x' }],
      inner,
    });
    const out = JSON.parse(withoutKeys(whole)) as Row;
    expect(out).toMatchObject({ password: '[REDACTED]', apiKey: '[REDACTED]', input_tokens: 5 });
    expect(JSON.parse(out.inner as string)).toEqual({ access_token: '[REDACTED]', note: 'the "token" word' });
    const said = withoutKeys(`It answered ${whole} and that was all`);
    expect(said).not.toContain('abcde1');
    expect(said).not.toContain('a\\"b');
    expect(said).toMatch(/^It answered \{.*\} and that was all$/);
    const plain = 'A "token": is a word, and {"tokens": "many", "password": ""} too';
    expect(withoutKeys(plain)).toBe(plain);
  });

  it.runIf(process.platform === 'win32')('waits for a program that has the database open for a moment', async () => {
    const h = sample('a');
    await ready(h, (await make(h)).file);
    const hold = `const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(process.argv[1]); db.exec('SELECT * FROM chats');
      console.log('open'); setTimeout(() => db.close(), 600);`;
    const other = spawn(process.execPath, ['--no-warnings', '-e', hold, h.dbFile]);
    await new Promise((r) => other.stdout.once('data', r));
    expect(() => renameSync(h.dbFile, `${h.dbFile}x`)).toThrow('EBUSY');
    expect(atStart(place(h))).toBe(true);
  });

  it('is not held up by an odd text', () => {
    const began = Date.now();
    for (const t of [`token${'\\'.repeat(200_000)}`, '"token"'.repeat(100_000), '"a":"token '.repeat(100_000)])
      withoutKeys(t);
    expect(Date.now() - began).toBeLessThan(2000);
  });

  it('keeps the only data there is when what was kept is gone', async () => {
    const h = sample('a');
    await ready(h, (await make(h)).file);
    expect(atStart(place(h))).toBe(true);
    const db = openDatabase(h.dbFile);
    db.exec("UPDATE chats SET title = 'Trial' WHERE id = 1");
    db.close();
    rmSync(path.join(h.userData, 'backups'), { recursive: true });
    expect(atStart(place(h))).toBe(false);
    expect(rows(h.dbFile).chats![0]!.title).toBe('Trial');
    expect(lastResult(h.userData)).toMatchObject({ ok: true, kept: null, reason: expect.stringContaining('is gone') });
  });

  it('never opens an empty Nightport when the database is in neither place', async () => {
    const h = sample('a');
    await ready(h, (await make(h)).file);
    expect(atStart(place(h))).toBe(true);
    rmSync(path.join(h.userData, 'backups'), { recursive: true });
    rmSync(h.dbFile);
    expect(() => atStart(place(h))).toThrow(Stuck);
    expect(existsSync(h.dbFile)).toBe(false);
  });

  it('says why when it could not even begin, and is not begun again', async () => {
    const h = sample('a');
    const made = await make(h);
    rmSync(path.join(h.vaultRoot, 'library'), { recursive: true });
    await ready(h, made.file);
    const out = path.join(dir, 'outside');
    mkdirSync(out);
    symlinkSync(out, path.join(h.vaultRoot, 'library'), 'junction');
    const before = tree(h);
    expect(atStart(place(h))).toBe(false);
    expect(lastResult(h.userData)).toMatchObject({ ok: false, reason: 'A note would be outside its folder.' });
    expect(tree(h)).toEqual(before);
    expect(readdirSync(out)).toEqual([]);
    expect(existsSync(path.join(h.userData, 'put-back', 'ready'))).toBe(false);
  });
});

describe('what new chats start on', () => {
  it.each([
    ['plan', 'plan'],
    ['acceptEdits', 'acceptEdits'],
    ['default', 'default'],
    ['fullAuto', 'default'],
  ])('%s comes back as %s', async (saved, back) => {
    const h = sample('a');
    change(h, `UPDATE settings SET value = '"${saved}"' WHERE key = 'chats.newChatMode'`);
    await ready(h, (await make(h)).file);
    expect(atStart(place(h))).toBe(true);
    expect(settings(h.dbFile)['chats.newChatMode']).toBe(back);
  });
});

describe('a backup from before 2.0', () => {
  it('a copy of the database alone comes back on Auto', async () => {
    const h = sample('a');
    change(h, "DELETE FROM settings WHERE key IN ('chats.newChatMode', 'ui.simpleView')");
    const old = path.join(dir, 'switchboard-backup-1.db');
    read(h.dbFile, (db) => db.prepare('VACUUM INTO ?').run(old));
    const to = sample('b');
    const { found } = await ready(to, old);
    expect(found).toMatchObject({ kind: 'database', app: null, chats: 2, notes: 0 });
    expect(atStart(place(to))).toBe(true);
    const db = openDatabase(to.dbFile);
    const store = new Store(db);
    store.settleNewChatMode();
    expect(store.newChatMode()).toBe('auto');
    expect(store.getSetting('ui.simpleView', null)).toBe(false);
    db.close();
  });

  it('one of an earlier shape is brought up to date', async () => {
    const old = path.join(dir, 'early.db');
    read(old, (db) => {
      migrate(
        db,
        migrations.filter((m) => m.version <= 30),
      );
      db.prepare("INSERT INTO projects (id, path, name) VALUES (1, ?, 'Garden')").run(path.join(dir, 'garden'));
      db.exec(`INSERT INTO chats (id, project_id, title, provider) VALUES (1, 1, 'Old one', 'claude');
        INSERT INTO messages (chat_id, author, kind, text) VALUES (1, 'affluent', 'text', 'Hello from before')`);
    });
    const h = sample('a');
    await ready(h, old);
    expect(atStart(place(h))).toBe(true);
    const now = openDatabase(h.dbFile);
    expect(now.prepare('SELECT title FROM chats').all()).toEqual([{ title: 'Old one' }]);
    expect(now.prepare('SELECT MAX(version) AS v FROM schema_migrations').get()).toEqual({
      v: migrations.at(-1)!.version,
    });
    now.close();
  });
});
