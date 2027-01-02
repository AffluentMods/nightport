import { execFileSync, spawn } from 'node:child_process';
import type * as Fs from 'node:fs';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lookInto, makeBackup } from '../../electron/backup/engine';
import { bundledMigrations, openDatabase } from '../../electron/store/db';

// A backup to a place that is gone, closed or full, and a file that went away: each in words that say what to do.

/** What the disk does to the file that is being written, after its first bytes. */
const disk = vi.hoisted(() => ({ fails: null as null | (() => string) }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof Fs>();
  const createWriteStream: typeof Fs.createWriteStream = (file, options) => {
    const out = fs.createWriteStream(file, options);
    const { fails } = disk;
    if (!fails || !String(file).endsWith('.part')) return out;
    const write = out._write.bind(out);
    let written = 0;
    const broken = (done: (e?: Error | null) => void) => {
      const code = fails();
      done(Object.assign(new Error(`${code}: write`), { code, syscall: 'write' }));
    };
    out._writev = undefined as never;
    out._write = (chunk, enc, done) => (written++ < 2 ? write(chunk, enc, done) : broken(done));
    return out;
  };
  return { ...fs, default: { ...fs, createWriteStream }, createWriteStream };
});

let dir: string;
let out: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'np-backup-places-'));
  out = path.join(dir, 'stick');
  mkdirSync(out);
  openDatabase(path.join(dir, 'switchboard.db')).close();
});
afterEach(() => {
  disk.fails = null;
  rmSync(dir, { recursive: true, force: true });
});
let n = 0;
const work = () => {
  const d = path.join(dir, `w${++n}`);
  mkdirSync(d);
  return d;
};
const file = () => path.join(out, 'one.nightport-backup');
const make = (target = file()) =>
  makeBackup({
    dbFile: path.join(dir, 'switchboard.db'),
    vaultRoot: path.join(dir, 'Nightport'),
    work: work(),
    target,
    app: '2.0.0',
  });
const look = (at = file()) => lookInto({ file: at, work: work(), app: '2.0.0', migrations: bundledMigrations() });
const said = (p: Promise<unknown>) =>
  p.then(
    () => 'nothing',
    (e: unknown) => `${(e as { code?: string }).code}: ${(e as Error).message}`,
  );

describe('a place for a backup that is not there', () => {
  it('says that the folder is gone, and makes none in its stead', async () => {
    rmSync(out, { recursive: true });
    expect(await said(make())).toBe('backup_folder_gone: That folder is not there any more. Choose another.');
    expect(existsSync(out)).toBe(false);
  });

  it('says so too when a stick is pulled out while it is written', async () => {
    // A way to the folder that goes in the middle, as the letter of a stick does.
    const stick = path.join(dir, 'E');
    symlinkSync(out, stick, 'junction');
    disk.fails = () => {
      unlinkSync(stick);
      return 'EIO';
    };
    expect(await said(make(path.join(stick, 'one.nightport-backup')))).toBe(
      'backup_folder_gone: That folder is not there any more. Choose another.',
    );
  });

  it('says that the disk stopped answering', async () => {
    disk.fails = () => 'EIO';
    expect(await said(make())).toBe(
      'backup_disk_gone: That disk stopped answering. Nothing was changed. Choose another place.',
    );
    expect(readdirSync(out)).toEqual([]);
  });

  it('says that the disk is full when it fills up while it is written, and leaves the last backup as it was', async () => {
    writeFileSync(file(), 'the last one');
    disk.fails = () => 'ENOSPC';
    expect(await said(make())).toBe(
      'backup_no_room: The disk is full. Nothing was changed. Free some space and try again.',
    );
    expect(readdirSync(out)).toEqual([path.basename(file())]);
    expect(readFileSync(file(), 'utf8')).toBe('the last one');
  });

  it('says that it may not save there', async () => {
    const windows = process.platform === 'win32';
    const who = userInfo().username;
    if (windows) execFileSync('icacls', [out, '/deny', `${who}:(WD,AD)`]);
    else execFileSync('chmod', ['555', out]);
    try {
      // The one account nothing is closed to.
      if (!windows && process.getuid?.() === 0) return;
      expect(await said(make())).toBe('backup_folder_closed: Nightport may not save in that folder. Choose another.');
    } finally {
      if (windows) execFileSync('icacls', [out, '/remove:d', who]);
      else execFileSync('chmod', ['755', out]);
    }
  });

  // Only Windows lets a program keep others from a file.
  it.skipIf(process.platform !== 'win32')('says that the file is open in another program', async () => {
    const { file: at } = await make();
    const held = spawn('powershell.exe', [
      '-NoProfile',
      '-Command',
      `$f = [IO.File]::Open('${at}', 'Open', 'ReadWrite', 'None'); 'held'; [Console]::In.ReadLine(); $f.Close()`,
    ]);
    const gone = new Promise((done) => held.once('exit', done));
    await new Promise((done) => held.stdout.once('data', done));
    try {
      expect(await said(make())).toMatch(/^backup_name_taken: The file of that name is in use/);
      expect(await said(look())).toMatch(/^backup_file_closed: Nightport can't read that file/);
    } finally {
      held.stdin.end('\n');
      await gone;
    }
    expect(readdirSync(out)).toEqual([path.basename(at)]);
    expect(await said(look())).toBe('nothing');
  });
});

describe('a backup that is not there', () => {
  it('says that the file is gone', async () => {
    const words = 'backup_file_gone: That file is not there any more. Choose another.';
    expect(await said(look())).toBe(words);
    rmSync(out, { recursive: true });
    expect(await said(look())).toBe(words);
  });
});
