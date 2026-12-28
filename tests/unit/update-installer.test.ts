import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  OPEN_AFTER,
  UPDATING_MARK,
  UpdateError,
  beingReplaced,
  isPackage,
  openAfter,
  openOnceClosed,
  setupArgs,
  setupInstalled,
  startSetup,
  startSetupAtQuit,
  swapAppImage,
  swappable,
  wasPutOff,
} from '../../electron/update/installer';
import { sha256Hex } from '../../electron/update/manifest';

let temp: string;
beforeEach(() => {
  temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'nightport-installer-test-')));
});
afterEach(() => {
  rmSync(temp, { recursive: true, force: true });
});

/** A setup that does as it is told: a stand-in for the process. */
class FakeSetup extends EventEmitter {
  killed = false;
  unrefd = false;
  kill() {
    this.killed = true;
    return true;
  }
  unref() {
    this.unrefd = true;
  }
}

describe('running Setup', () => {
  const log = () => path.join(temp, 'updates', 'setup.log');

  it('tells it which Nightport to wait for, and closes one only for a restart', () => {
    expect(setupArgs('restart', 42, 'L')).toEqual(
      expect.arrayContaining(['/SILENT', '/LOG=L', '/RELAUNCH=1', '/WAITPID=42', '/CLOSEAPPLICATIONS']),
    );
    const quit = setupArgs('quit', 42, 'L');
    expect(quit).toEqual(expect.arrayContaining(['/ONQUIT=42', '/NOCLOSEAPPLICATIONS']));
    expect(quit.join(' ')).not.toMatch(/RELAUNCH|WAITPID|\/CLOSEAPPLICATIONS/);
  });

  it('comes back once Setup runs, with what an earlier run left cleared away', async () => {
    mkdirSync(path.dirname(log()));
    for (const f of [log(), `${log()}.cancelled`, `${log()}.skipped`]) writeFileSync(f, 'old');
    const setup = new FakeSetup();
    let before: string[] = ['not looked at'];
    await startSetup('setup.exe', 42, log(), {
      settleMs: 1,
      run: () => {
        before = readdirSync(path.dirname(log()));
        setTimeout(() => writeFileSync(log(), 'running'), 150);
        return setup as unknown as ChildProcess;
      },
    });
    expect(before).toEqual([]);
    expect(setup.unrefd).toBe(true);
    expect(wasPutOff(log())).toBe(false);
  });

  it('throws the reason, in words, when Setup never ran', async () => {
    const go = (happens: (s: FakeSetup) => void, allowMs?: number) => {
      const setup = new FakeSetup();
      setTimeout(() => happens(setup), 10);
      return startSetup('setup.exe', 42, log(), {
        allowMs,
        settleMs: 1,
        run: () => setup as unknown as ChildProcess,
      }).then(
        () => null,
        (e: unknown) => ({ setup, message: e instanceof UpdateError ? e.message : `not an UpdateError: ${String(e)}` }),
      );
    };
    expect((await go((s) => s.emit('error', new Error('EACCES'))))?.message).toMatch(/didn't let the update start/);
    expect((await go((s) => s.emit('exit', 2)))?.message).toMatch(/wasn't allowed/);
    expect((await go((s) => s.emit('exit', 5)))?.message).toMatch(/code 5/);
    // Setup that ran and stopped at once is no restart either.
    const died = await go((s) => {
      writeFileSync(log(), 'running');
      s.emit('exit', 1);
    });
    expect(died?.message).toMatch(/code 1/);

    const late = await go(() => undefined, 200);
    expect(late?.message).toMatch(/two minutes/);
    expect(late?.setup.killed).toBe(true);
    // A Yes after that finds this, and installs nothing.
    expect(existsSync(`${log()}.cancelled`)).toBe(true);
  });

  it('at a quit, waits for nothing and throws nothing later', () => {
    const setup = new FakeSetup();
    startSetupAtQuit('setup.exe', 42, log(), () => setup as unknown as ChildProcess);
    expect(setup.unrefd).toBe(true);
    expect(() => setup.emit('error', new Error('EACCES'))).not.toThrow();
  });
});

describe('a Nightport started while Setup replaces it', () => {
  it('goes on when the mark was left by a power cut, and asks to be opened after otherwise', () => {
    const exe = path.join(temp, 'Nightport.exe');
    expect(beingReplaced(exe)).toBe(false);
    writeFileSync(path.join(temp, UPDATING_MARK), '');
    expect(beingReplaced(exe)).toBe(false);
    expect(existsSync(path.join(temp, UPDATING_MARK))).toBe(false);
    openAfter(exe);
    expect(existsSync(path.join(temp, OPEN_AFTER))).toBe(true);
    // A folder that isn't mine: nothing is thrown.
    expect(() => openAfter(path.join(temp, 'nowhere', 'Nightport.exe'))).not.toThrow();
  });

  it('knows a copy Setup installed by its uninstaller, and leaves nothing behind looking', () => {
    const exe = path.join(temp, 'Nightport.exe');
    expect(setupInstalled(exe)).toBe(false);
    writeFileSync(path.join(temp, 'unins000.exe'), '');
    expect(setupInstalled(exe)).toBe(true);
    expect(readdirSync(temp)).toEqual(['unins000.exe']);
    expect(setupInstalled(path.join(temp, 'nowhere', 'Nightport.exe'))).toBe(false);
  });
});

describe('an AppImage', () => {
  const NEW = Buffer.from('the new AppImage');
  const pkg = { size: NEW.length, sha256: sha256Hex(NEW) };

  it('is swapped where it is, under its own name, once the copy is checked', () => {
    const [from, target] = [path.join(temp, 'new.AppImage'), path.join(temp, 'apps', 'Nightport.AppImage')];
    mkdirSync(path.dirname(target));
    writeFileSync(from, NEW);
    writeFileSync(target, 'the old one');
    expect(isPackage(from, pkg)).toBe(true);
    swapAppImage(from, target, pkg);
    expect(readFileSync(target)).toEqual(NEW);
    expect(readdirSync(path.dirname(target))).toEqual(['Nightport.AppImage']);
    if (process.platform !== 'win32') expect(statSync(target).mode & 0o111).toBe(0o111);
  });

  it('stays as it is when the new one is not the signed one, or cannot be copied', () => {
    const [from, target] = [path.join(temp, 'new.AppImage'), path.join(temp, 'apps', 'Nightport.AppImage')];
    mkdirSync(path.dirname(target));
    writeFileSync(target, 'the old one');
    expect(() => swapAppImage(from, target, pkg)).toThrow(UpdateError);
    writeFileSync(from, 'another AppImag');
    expect(() => swapAppImage(from, target, pkg)).toThrow(/couldn't be put/);
    expect(readFileSync(target, 'utf8')).toBe('the old one');
    expect(readdirSync(path.dirname(target))).toEqual(['Nightport.AppImage']);
  });

  it('is found through a link, and not at all in a folder I cannot write to', () => {
    const file = path.join(temp, 'Nightport.AppImage');
    writeFileSync(file, '');
    expect(swappable(file)).toBe(file);
    expect(swappable(undefined)).toBeNull();
    expect(swappable(path.join(temp, 'gone.AppImage'))).toBeNull();
    expect(swappable(temp)).toBeNull();
    if (process.platform === 'win32' || process.getuid?.() === 0) return;
    symlinkSync(file, path.join(temp, 'link'));
    expect(swappable(path.join(temp, 'link'))).toBe(file);
    const shut = path.join(temp, 'shut');
    mkdirSync(shut);
    writeFileSync(path.join(shut, 'N.AppImage'), '');
    chmodSync(shut, 0o555);
    expect(swappable(path.join(shut, 'N.AppImage'))).toBeNull();
    chmodSync(shut, 0o755);
  });

  it.skipIf(process.platform === 'win32')('opens the new one only once the old one is gone', async () => {
    const said = path.join(temp, 'said');
    const program = path.join(temp, 'Night port.AppImage');
    writeFileSync(program, `#!/bin/sh\nprintf '%s' "opened $APPIMAGE" > '${said}'\n`);
    chmodSync(program, 0o755);
    const old = spawn('sleep', ['30'], { stdio: 'ignore' });
    process.env.APPIMAGE = '/old/one';
    try {
      openOnceClosed(program, old.pid!);
      await new Promise((r) => setTimeout(r, 1000));
      expect(existsSync(said)).toBe(false);
      old.kill();
      for (let i = 0; i < 50 && !existsSync(said); i++) await new Promise((r) => setTimeout(r, 100));
      expect(readFileSync(said, 'utf8')).toBe('opened ');
    } finally {
      delete process.env.APPIMAGE;
      old.kill();
    }
  });
});
