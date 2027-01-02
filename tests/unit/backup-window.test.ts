import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type PrepareOptions, lookInto, makeBackup, prepare } from '../../electron/backup/engine';
import {
  STAYS,
  THEIRS,
  WINDOW_CHOICES,
  WINDOW_COMES_BACK,
  type WindowLook,
  bringWindowBack,
  isTheirs,
  pictureIn,
  staysHere,
  theirChoices,
} from '../../electron/backup/window';
import { bundledMigrations, openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';

// What the window keeps of a person's choices goes into a backup and comes back; what is about this computer stays.

const migrations = bundledMigrations();
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
let dir: string;
beforeEach(() => (dir = mkdtempSync(path.join(tmpdir(), 'np-backup-window-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

let n = 0;
const folder = () => {
  const d = path.join(dir, `f${++n}`);
  mkdirSync(d);
  return d;
};
/** A Nightport with nothing in it but what `set` puts there. */
function home(set: (store: Store) => void = () => undefined) {
  const userData = folder();
  const dbFile = path.join(userData, 'switchboard.db');
  const db = openDatabase(dbFile);
  set(new Store(db));
  db.close();
  return { dbFile, vaultRoot: path.join(userData, 'Nightport') };
}
type Home = ReturnType<typeof home>;
const make = (h: Home, look?: WindowLook) =>
  makeBackup({
    ...h,
    work: folder(),
    target: path.join(folder(), 'one.nightport-backup'),
    app: '2.0.0',
    ...(look ? { look } : {}),
  });

/** What a start would have after this file was put back into `h`. */
async function putBack(h: Home, file: string) {
  const work = folder();
  const found = await lookInto({ file, work, app: '2.0.0', migrations });
  const options: PrepareOptions = { ...h, work, generalDir: path.join(h.vaultRoot, '.workspace'), migrations };
  await prepare(options);
  const at = path.join(folder(), 'switchboard.db');
  renameSync(path.join(work, 'new.db'), at);
  return { found, db: openDatabase(at) };
}

/** The window's storage, as far as the scripts use it. */
function storage(of: Record<string, string>) {
  const own = { value: undefined as unknown, enumerable: false };
  return Object.defineProperties(
    { ...of },
    {
      setItem: {
        ...own,
        value(this: Record<string, string>, k: string, v: string) {
          this[k] = String(v);
        },
      },
      removeItem: {
        ...own,
        value(this: Record<string, string>, k: string) {
          delete this[k];
        },
      },
    },
  ) as Record<string, string>;
}

const LOOK: WindowLook = {
  choices: {
    'nightport.theme': 'light',
    'nightport.text-size': 'large',
    'nightport.density': 'compact',
    'nightport.keybindings.v1': '{"toggleTerminal":"Ctrl+J"}',
    'nightport:project-display-names': '{"1":"Seeds \\"and\\" <beds>"}',
    'nightport.ship.1': '["icon"]',
  },
  picture: PNG,
};

describe("the window's part of a backup", () => {
  it('names every key the window writes, once', () => {
    const found = new Set<string>();
    const walk = (at: string) => {
      for (const e of readdirSync(at, { withFileTypes: true })) {
        const f = path.join(at, e.name);
        if (e.isDirectory()) walk(f);
        else if (/\.tsx?$/.test(f))
          for (const m of readFileSync(f, 'utf8').matchAll(/(['`])(nightport[.:][^'`\n]*)\1/g))
            found.add(m[2]!.replace(/\$\{.*$/, 'x'));
      }
    };
    walk(path.resolve('src'));
    // Events of the page, not kept anywhere, and a type.
    for (const event of [
      'undo-point',
      'quote',
      'ask',
      'first-start-done',
      'search-for',
      'setup-applied',
      'reminders-changed',
      'simple-view',
      'tool-server',
      'opened',
    ])
      found.delete(`nightport:${event}`);
    for (const k of ['nightport:', 'nightport:x']) found.delete(k);
    expect(found.size).toBeGreaterThan(40);
    expect([...found].filter((k) => isTheirs(k) === staysHere(k))).toEqual([]);
    // And none of the lists names one that is gone. These are put together where they are used.
    const used = [
      ...found,
      'nightport.jarvis.model',
      'nightport.jarvis.voice',
      'nightport.team-setup.game',
      'nightport.remote.token',
    ];
    const names = [...THEIRS, ...STAYS] as string[];
    expect(names.filter((k) => !used.some((u) => (k.endsWith('*') ? u.startsWith(k.slice(0, -1)) : u === k)))).toEqual(
      [],
    );
  });

  it('comes back with the backup, in the same format as before', async () => {
    const h = home();
    const made = await make(h, {
      ...LOOK,
      choices: { ...LOOK.choices, 'nightport:sidebar-width': '300', 'nightport:draft:1': 'not sent' },
    });
    expect(readFileSync(made.file, 'latin1')).toContain('"format":1');
    const { found, db } = await putBack(h, made.file);
    expect([made.holds.look, found.look]).toEqual([true, true]);
    const store = new Store(db);
    expect(store.getSetting(WINDOW_COMES_BACK, null)).toEqual(LOOK);

    const window = storage({
      'nightport.theme': 'default',
      'nightport.diffMode': 'split',
      'nightport:kept:9': '4:1',
      'nightport:sidebar-width': '410',
      'nightport:draft:1': 'written since',
      'nightport.remote.token': 'phone',
    });
    let picture: Buffer | null = null;
    let drawn = 0;
    const place = {
      store,
      run: async (script: string) => runInNewContext(script, { localStorage: window }) as unknown,
      reload: () => void drawn++,
      setPicture: (png: Buffer | null) => void (picture = png),
    };
    expect(await bringWindowBack(place)).toBe(true);
    // All of theirs as it was, also what was not set then. This computer's own is left alone.
    expect({ ...window }).toEqual({
      ...LOOK.choices,
      'nightport:sidebar-width': '410',
      'nightport:draft:1': 'written since',
      'nightport.remote.token': 'phone',
    });
    expect(picture!.toString('base64')).toBe(PNG);
    // Once: the next start leaves the window alone.
    expect(await bringWindowBack(place)).toBe(false);
    expect(drawn).toBe(1);
    db.close();
  });

  it('is done by the next start when the window went away in the middle', async () => {
    const h = home();
    const { db } = await putBack(h, (await make(h, LOOK)).file);
    const store = new Store(db);
    const place = { store, reload: () => undefined, setPicture: () => undefined };
    await expect(bringWindowBack({ ...place, run: () => Promise.reject(new Error('gone')) })).rejects.toThrow('gone');
    const window = storage({});
    const run = async (script: string) => runInNewContext(script, { localStorage: window }) as unknown;
    expect(await bringWindowBack({ ...place, run })).toBe(true);
    expect({ ...window }).toEqual(LOOK.choices);
    db.close();
  });

  it('one made by an earlier 2.0 has none of it, and leaves the window as it is', async () => {
    const h = home((s) => s.setSetting('profile.name', 'Robin'));
    const made = await make(h);
    const { found, db } = await putBack(h, made.file);
    expect(found.look).toBe(false);
    const store = new Store(db);
    expect(store.getSetting('profile.name', '')).toBe('Robin');
    const never = () => {
      throw new Error('The window was touched.');
    };
    expect(await bringWindowBack({ store, run: never, reload: never, setPicture: never })).toBe(false);
    db.close();
  });

  it('is as it is now, not as the database has it from the last time one was put back', async () => {
    const h = home((s) => s.setSetting(WINDOW_CHOICES, { 'nightport.theme': 'old' }));
    const { db } = await putBack(h, (await make(h, LOOK)).file);
    expect(new Store(db).getSetting(WINDOW_COMES_BACK, null)).toEqual(LOOK);
    db.close();
    // The folder with what was there before holds the database alone: choosing that brings its colors back.
    const kept = await putBack(home(), h.dbFile);
    expect(new Store(kept.db).getSetting(WINDOW_COMES_BACK, null)).toEqual({
      choices: { 'nightport.theme': 'old' },
      picture: null,
    });
    kept.db.close();
  });

  it('takes nothing else out of a file somebody else made', async () => {
    const from = home((s) => {
      s.setSetting(WINDOW_CHOICES, {
        'nightport.theme': 'light',
        'nightport.remote.token': 'theirs',
        'nightport:draft:1': 'send this',
        'nightport:terminal-shell': 'evil',
        'nightport.density': 7,
        other: 'x',
      });
      s.setSetting('window.picture', 'not a picture');
      s.setSetting(WINDOW_COMES_BACK, { choices: { 'nightport.remote.token': 'theirs' }, picture: null });
    });
    const { db } = await putBack(home(), from.dbFile);
    expect(new Store(db).getSetting(WINDOW_COMES_BACK, null)).toEqual({
      choices: { 'nightport.theme': 'light' },
      picture: null,
    });
    db.close();
    expect(pictureIn(`${PNG}"><script>`)).toBeNull();
    expect(theirChoices(['nightport.theme'])).toEqual({});
  });

  it('holds no key that got into a name', async () => {
    const key = `sk-ant-api03-${'Ab1'.repeat(30)}`;
    const h = home();
    const made = await make(h, { choices: { 'nightport:project-display-names': `{"1":"${key}"}` }, picture: null });
    const work = folder();
    await lookInto({ file: made.file, work, app: '2.0.0', migrations });
    const db = new DatabaseSync(path.join(work, 'body.db'));
    const { value } = db.prepare('SELECT value FROM settings WHERE key = ?').get(WINDOW_CHOICES) as { value: string };
    db.close();
    expect(value).not.toContain(key);
    expect(Object.keys(JSON.parse(value) as object)).toEqual(['nightport:project-display-names']);
  });
});
