import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeToOthers, makeClosed, onWayland, windowIcon } from '../../electron/linux';
import { ZestSshConnector } from '../../electron/zestssh/connector';
import { CipherZestSshSecretStore } from '../../electron/zestssh/storage';

const ROOT = path.resolve(__dirname, '..', '..');
const onLinux = process.platform === 'linux';
const rights = (p: string) => (statSync(p).mode & 0o777).toString(8);
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-linux-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('on Linux', () => {
  it('a window brings its icon, from the package and from the source', () => {
    expect(windowIcon(false, ROOT, dir, 'linux')).toEqual({ icon: path.join(ROOT, 'assets', 'icon.png') });
    expect(windowIcon(true, ROOT, dir, 'linux')).toEqual({});
    writeFileSync(path.join(dir, 'icon.png'), '');
    expect(windowIcon(true, ROOT, dir, 'linux')).toEqual({ icon: path.join(dir, 'icon.png') });
    expect(windowIcon(true, ROOT, dir, 'win32')).toEqual({});
    expect(windowIcon(true, ROOT, dir, 'darwin')).toEqual({});
  });

  it('tells Wayland from X11', () => {
    expect(onWayland({ WAYLAND_DISPLAY: 'wayland-0' }, 'linux')).toBe(true);
    expect(onWayland({ XDG_SESSION_TYPE: 'wayland' }, 'linux')).toBe(true);
    expect(onWayland({ XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' }, 'linux')).toBe(false);
    expect(onWayland({ WAYLAND_DISPLAY: 'wayland-0' }, 'win32')).toBe(false);
  });

  it('the AppImage names the window as the window names itself', () => {
    const name = (JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { name: string }).name;
    expect(readFileSync(path.join(ROOT, 'scripts', 'release', 'build-linux.sh'), 'utf8')).toContain(
      `StartupWMClass=${name}\n`,
    );
  });

  it.runIf(onLinux)('nobody else reads the chats', () => {
    const data = path.join(dir, 'data');
    mkdirSync(data, { mode: 0o755 });
    closeToOthers(data);
    expect(rights(data)).toBe('700');
    const folder = path.join(dir, 'Nightport');
    makeClosed(folder);
    expect(rights(folder)).toBe('700');
  });

  it.runIf(onLinux)('a Nightport folder somebody opened to others stays open', () => {
    const folder = path.join(dir, 'Nightport');
    mkdirSync(folder, { mode: 0o755 });
    makeClosed(folder);
    expect(rights(folder)).toBe('755');
  });

  it('elsewhere nothing is made or changed', () => {
    const folder = path.join(dir, 'Nightport');
    makeClosed(folder, 'win32');
    makeClosed(folder, 'darwin');
    expect(existsSync(folder)).toBe(false);
  });
});

describe('a start with ZestSSH never set up', () => {
  const start = async (kept: Record<string, unknown>, file?: string) => {
    let asked = 0;
    if (file) writeFileSync(path.join(dir, file), 'sealed');
    const cipher = {
      // On Linux this can open the password window of the keyring.
      available: () => {
        asked++;
        return true;
      },
      encrypt: (s: string) => Buffer.from(s),
      decrypt: () => 'zmcp_made-up-token-1234',
    };
    const sky = new ZestSshConnector({
      stateStore: { getSetting: <T>(k: string, f: T) => (kept[k] as T) ?? f, setSetting: () => undefined },
      secretStore: new CipherZestSshSecretStore(dir, cipher),
      transport: (() => Promise.reject(new Error('not here'))) as never,
    });
    await sky.wake();
    return { sky, asked: () => asked };
  };

  it('asks the keyring for nothing', async () => {
    const { sky, asked } = await start({});
    expect(asked()).toBe(0);
    expect(sky.status()).toMatchObject({
      enabled: false,
      configured: false,
      state: 'disabled',
      storageAvailable: true,
    });
  });

  it('with a token kept, it is read as before', async () => {
    const { sky, asked } = await start({}, 'zestssh-root.key');
    expect(asked()).toBeGreaterThan(0);
    expect(sky.status().configured).toBe(true);
  });
});
