import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  UPDATE_MANIFEST_URL,
  UPDATE_PUBLIC_KEY_PLACEHOLDER,
  sha256Hex,
  signedBytes,
} from '../../electron/update/manifest';
import {
  AT_QUIT_KEY,
  CHECK_EVERY_MS,
  FAILED_AT_QUIT_KEY,
  FOLDER_KEPT_MS,
  KEPT_KEY,
  LAST_CHECK_KEY,
  STARTED_KEY,
  UpdateError,
  Updater,
  type UpdaterDeps,
} from '../../electron/update/updater';
import type { UpdateStatus } from '../../electron/shared/types';
import { updateNote } from '../../src/updateNote';

const ARTIFACT_URL = 'https://nightport.affluentlabs.dev/downloads/Nightport-1.3.0-Setup.exe';
const ARTIFACT = Buffer.from('the 1.3.0 installer, byte for byte');
/** The time every updater here starts at, unless a test says otherwise. */
const NOW = 1_800_000_000_000;

function throwawayKey(): { privateKey: KeyObject; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privateKey, publicKey: Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('base64') };
}

const key = throwawayKey();

function manifest(change: (m: Record<string, any>) => void = () => undefined, by: KeyObject = key.privateKey) {
  const m: Record<string, any> = {
    version: '1.3.0',
    build: 14,
    url: 'https://nightport.affluentlabs.dev/download',
    notes: 'Faster huddles.',
    critical: false,
    platforms: { windows: { url: ARTIFACT_URL, sha256: sha256Hex(ARTIFACT), size: ARTIFACT.length } },
  };
  change(m);
  return JSON.stringify({ ...m, signature: sign(null, signedBytes(m), by).toString('base64') });
}

interface Served {
  status?: number;
  body?: string | Buffer;
  location?: string;
}

/** A fake fetch: what each address answers, and every call made. */
function fakeFetch(routes: Record<string, Served | (() => Served)>) {
  const calls: { url: string; init: Record<string, unknown> }[] = [];
  const fetch: UpdaterDeps['fetch'] = async (url, init) => {
    calls.push({ url, init: { ...init } });
    const route = routes[url];
    const r = typeof route === 'function' ? route() : route;
    if (!r) return new Response('missing', { status: 404 });
    const headers: Record<string, string> = r.location ? { location: r.location } : {};
    const body = typeof r.body === 'string' ? r.body : r.body ? new Uint8Array(r.body) : null;
    return new Response(body, { status: r.status ?? 200, headers });
  };
  return { fetch, calls };
}

function memorySettings() {
  const map = new Map<string, unknown>();
  return {
    map,
    getSetting: <T>(k: string, fallback: T): T => (map.has(k) ? (map.get(k) as T) : fallback),
    setSetting: (k: string, v: unknown) => void map.set(k, v),
  };
}

let temp: string;
beforeEach(() => {
  temp = mkdtempSync(path.join(tmpdir(), 'nightport-updater-test-'));
});
afterEach(() => {
  rmSync(temp, { recursive: true, force: true });
});

function makeUpdater(routes: Record<string, Served | (() => Served)>, over: Partial<UpdaterDeps> = {}) {
  const net = fakeFetch(routes);
  const settings = memorySettings();
  const launched: string[] = [];
  let now = NOW;
  const updater = new Updater({
    edition: 'public',
    officialBuild: true,
    packaged: true,
    currentVersion: '1.2.0',
    platform: 'win32',
    arch: 'x64',
    publicKey: key.publicKey,
    fetch: net.fetch,
    settings,
    downloadRoot: temp,
    launch: async (file) => void launched.push(file),
    log: { info: () => undefined, warn: () => undefined },
    now: () => now,
    ...over,
  });
  return { updater, net, settings, launched, advance: (ms: number) => (now += ms) };
}

const downloads = () =>
  readdirSync(temp).flatMap((d) => readdirSync(path.join(temp, d)).map((f) => path.join(temp, d, f)));

describe('the updater', () => {
  it('a good manifest: downloads, verifies, offers, and runs the checked file on Install', async () => {
    const { updater, net, launched } = makeUpdater({
      [UPDATE_MANIFEST_URL]: { body: manifest() },
      [ARTIFACT_URL]: { body: ARTIFACT },
    });
    const s = await updater.check();
    expect(s.state).toBe('ready');
    expect(s.offer).toMatchObject({ version: '1.3.0', notes: 'Faster huddles.', size: ARTIFACT.length });
    expect(s.error).toBeNull();
    expect(launched).toEqual([]);
    const [file] = downloads();
    expect(readFileSync(file!)).toEqual(ARTIFACT);

    await updater.install();
    expect(launched).toEqual([file]);

    // Plain requests: no headers, no identifiers, only these two addresses.
    expect(net.calls.map((c) => c.url)).toEqual([UPDATE_MANIFEST_URL, ARTIFACT_URL]);
    for (const c of net.calls) expect(Object.keys(c.init).sort()).toEqual(['redirect', 'signal']);
  });

  it('a bad signature: nothing is downloaded and nothing can be installed', async () => {
    const other = throwawayKey();
    const { updater, net, launched } = makeUpdater({
      [UPDATE_MANIFEST_URL]: { body: manifest(undefined, other.privateKey) },
      [ARTIFACT_URL]: { body: ARTIFACT },
    });
    const s = await updater.check();
    expect(s.state).toBe('error');
    expect(s.error).toMatch(/signature/);
    expect(net.calls.map((c) => c.url)).toEqual([UPDATE_MANIFEST_URL]);
    await expect(updater.install()).rejects.toThrow(/No verified update/);
    expect(launched).toEqual([]);
  });

  it('a field changed after signing is refused', async () => {
    const tampered = JSON.parse(manifest()) as Record<string, any>;
    tampered.platforms.windows.url = 'https://nightport.affluentlabs.dev/downloads/Evil-Setup.exe';
    const { updater, net } = makeUpdater({ [UPDATE_MANIFEST_URL]: { body: JSON.stringify(tampered) } });
    expect((await updater.check()).state).toBe('error');
    expect(net.calls).toHaveLength(1);
  });

  it('a file of the wrong size is refused and deleted', async () => {
    const { updater, launched } = makeUpdater({
      [UPDATE_MANIFEST_URL]: { body: manifest((m) => (m.platforms.windows.size = ARTIFACT.length + 1)) },
      [ARTIFACT_URL]: { body: ARTIFACT },
    });
    const s = await updater.check();
    expect(s.state).toBe('error');
    expect(s.error).toMatch(/size/);
    expect(downloads()).toEqual([]);
    await expect(updater.install()).rejects.toThrow();
    expect(launched).toEqual([]);
  });

  it('stops reading at the size the manifest names', async () => {
    const { updater } = makeUpdater({
      [UPDATE_MANIFEST_URL]: { body: manifest((m) => (m.platforms.windows.size = 10)) },
      // Served without a length, so only the byte cap can stop it.
      [ARTIFACT_URL]: () => ({ body: Buffer.concat([ARTIFACT, Buffer.alloc(1 << 20)]) }),
    });
    const s = await updater.check();
    expect(s.state).toBe('error');
    expect(downloads()).toEqual([]);
  });

  it('a file with the wrong SHA-256 is refused and deleted', async () => {
    const { updater, launched } = makeUpdater({
      [UPDATE_MANIFEST_URL]: { body: manifest() },
      [ARTIFACT_URL]: { body: Buffer.from(ARTIFACT.toString().replace('1.3.0', '6.6.6')) },
    });
    const s = await updater.check();
    expect(s.state).toBe('error');
    expect(s.error).toMatch(/SHA-256/);
    expect(downloads()).toEqual([]);
    expect(launched).toEqual([]);
  });

  it('an older or equal version is "up to date" and nothing is downloaded', async () => {
    for (const version of ['1.1.9', '1.2.0']) {
      const { updater, net } = makeUpdater({
        [UPDATE_MANIFEST_URL]: { body: manifest((m) => (m.version = version)) },
        [ARTIFACT_URL]: { body: ARTIFACT },
      });
      const s = await updater.check();
      expect(s.state).toBe('up-to-date');
      expect(s.offer).toBeNull();
      expect(net.calls).toHaveLength(1);
    }
  });

  it('refuses to run with the placeholder key: no request is made at all', async () => {
    const { updater, net } = makeUpdater(
      { [UPDATE_MANIFEST_URL]: { body: manifest() }, [ARTIFACT_URL]: { body: ARTIFACT } },
      { publicKey: UPDATE_PUBLIC_KEY_PLACEHOLDER },
    );
    const s = await updater.check();
    expect(s.available).toBe(false);
    expect(s.reason).toMatch(/release key/);
    await updater.checkIfDue();
    await expect(updater.install()).rejects.toThrow(/release key/);
    expect(net.calls).toEqual([]);
  });

  it('never checks in the private edition or in a development build', async () => {
    for (const over of [{ edition: 'private' as const }, { packaged: false }]) {
      const { updater, net } = makeUpdater({ [UPDATE_MANIFEST_URL]: { body: manifest() } }, over);
      expect((await updater.check()).available).toBe(false);
      expect(net.calls).toEqual([]);
    }
  });

  it('follows a redirect only to the same host over https', async () => {
    const moved = 'https://nightport.affluentlabs.dev/downloads/mirror/Nightport-1.3.0-Setup.exe';
    const same = makeUpdater({
      [UPDATE_MANIFEST_URL]: { body: manifest() },
      [ARTIFACT_URL]: { status: 302, location: moved },
      [moved]: { body: ARTIFACT },
    });
    expect((await same.updater.check()).state).toBe('ready');

    for (const location of ['https://example.com/x.exe', 'http://nightport.affluentlabs.dev/downloads/x.exe']) {
      const away = makeUpdater({
        [UPDATE_MANIFEST_URL]: { body: manifest() },
        [ARTIFACT_URL]: { status: 302, location },
        [location]: { body: ARTIFACT },
      });
      const s = await away.updater.check();
      expect(s.state).toBe('error');
      expect(s.error).toMatch(/another host/);
      expect(away.net.calls.map((c) => c.url)).not.toContain(location);
    }
  });

  it('checks by itself at most every six hours, and quietly', async () => {
    const { updater, net, settings, advance } = makeUpdater({ [UPDATE_MANIFEST_URL]: { status: 500 } });
    let s = await updater.checkIfDue();
    expect(net.calls).toHaveLength(1);
    expect(s.error).toBeNull();
    // A check that got no answer doesn't count: it's tried again.
    expect(settings.map.get(LAST_CHECK_KEY)).toBeUndefined();
    settings.setSetting(LAST_CHECK_KEY, 1);
    s = await updater.checkIfDue();
    expect(net.calls).toHaveLength(2);
    // Asked for by hand, it checks at once and says why it failed.
    s = await updater.check();
    expect(net.calls).toHaveLength(3);
    expect(s.error).toMatch(/500/);
  });

  it('refuses to run a file that changed on disk after it was verified', async () => {
    const { updater, launched } = makeUpdater({
      [UPDATE_MANIFEST_URL]: { body: manifest() },
      [ARTIFACT_URL]: { body: ARTIFACT },
    });
    expect((await updater.check()).state).toBe('ready');
    const [file] = downloads();
    writeFileSync(file!, Buffer.from(ARTIFACT.toString().replace('installer', 'Installer')));
    await expect(updater.install()).rejects.toThrow(/changed on disk/);
    expect(launched).toEqual([]);
    expect(existsSync(file!)).toBe(false);
  });

  it('refuses to run a file reached through a link put there after it was verified', async () => {
    const { updater, launched } = makeUpdater({
      [UPDATE_MANIFEST_URL]: { body: manifest() },
      [ARTIFACT_URL]: { body: ARTIFACT },
    });
    expect((await updater.check()).state).toBe('ready');
    const [file] = downloads();
    const dir = path.dirname(file!);
    const elsewhere = path.join(temp, 'elsewhere');
    renameSync(dir, elsewhere);
    symlinkSync(elsewhere, dir, 'junction');
    // The very bytes that were checked, and still not run from there.
    expect(readFileSync(file!)).toEqual(ARTIFACT);
    await expect(updater.install()).rejects.toThrow(/changed on disk/);
    expect(launched).toEqual([]);
    expect(readdirSync(elsewhere)).toEqual([path.basename(file!)]);
  });

  it('tries again within the hour when the line drops half way, three times and then with the next check', async () => {
    let drop = true;
    const net = fakeFetch({ [UPDATE_MANIFEST_URL]: { body: manifest() }, [ARTIFACT_URL]: { body: ARTIFACT } });
    const { updater, advance } = makeUpdater(
      {},
      {
        fetch: async (url, init) => {
          const res = await net.fetch(url, init);
          if (url !== ARTIFACT_URL || !drop) return res;
          return new Response(
            new ReadableStream({
              start(c) {
                c.enqueue(new Uint8Array(ARTIFACT.subarray(0, 8)));
                c.error(new TypeError('terminated'));
              },
            }),
          );
        },
      },
    );
    const tries = () => net.calls.filter((c) => c.url === ARTIFACT_URL).length;
    for (const expected of [1, 2, 3, 4, 4, 4]) {
      expect(await updater.checkIfDue()).toMatchObject({ state: 'idle', error: null });
      expect(tries()).toBe(expected);
      expect(downloads()).toEqual([]);
    }
    advance(CHECK_EVERY_MS);
    drop = false;
    expect((await updater.checkIfDue()).state).toBe('ready');
    expect(tries()).toBe(5);
  });

  it('tries again within the hour whatever the last check said, and says no more that this is the newest', async () => {
    for (const last of ['up-to-date', 'error'] as const) {
      let out: Served = last === 'error' ? { status: 500 } : { body: manifest((m) => (m.version = '1.2.0')) };
      let fetched = 0;
      const { updater, advance } = makeUpdater(
        {},
        {
          fetch: async (url, init) => {
            if (url === ARTIFACT_URL && ++fetched === 1) throw new TypeError('fetch failed');
            return fakeFetch({ [UPDATE_MANIFEST_URL]: out, [ARTIFACT_URL]: { body: ARTIFACT } }).fetch(url, init);
          },
        },
      );
      expect((await updater.check()).state).toBe(last);
      out = { body: manifest() };
      advance(CHECK_EVERY_MS);
      expect(await updater.checkIfDue()).toMatchObject({ state: 'idle', offer: null, error: null });
      expect(await updater.checkIfDue()).toMatchObject({ state: 'ready', offer: { version: '1.3.0' } });
      expect(fetched).toBe(2);
    }
  });

  it('a newer version without a file for this computer: says no more that this is the newest, keeps what is ready', async () => {
    const notHere = manifest((m) => (m.platforms = {}));
    for (const last of ['up-to-date', 'error', 'idle'] as const) {
      let out: Served = last === 'error' ? { status: 500 } : { body: manifest((m) => (m.version = '1.2.0')) };
      // An offer whose download was refused stands, until a newer version is out.
      if (last === 'idle') out = { body: manifest((m) => (m.platforms.windows.sha256 = 'a'.repeat(64))) };
      let asked = 0;
      const { updater, advance } = makeUpdater(
        {},
        {
          fetch: (url, init) => {
            asked++;
            return fakeFetch({ [UPDATE_MANIFEST_URL]: out, [ARTIFACT_URL]: { body: ARTIFACT } }).fetch(url, init);
          },
        },
      );
      const first = last === 'idle' ? await updater.checkIfDue() : await updater.check();
      expect([first.state, first.offer === null]).toEqual([last, last !== 'idle']);
      out = { body: notHere };
      advance(CHECK_EVERY_MS);
      expect(await updater.checkIfDue()).toMatchObject({ state: 'idle', offer: null, error: null });
      // Nothing is pending any more: the next look is a day later, not an hour.
      const before = asked;
      advance(CHECK_EVERY_MS / 24);
      await updater.checkIfDue();
      expect(asked).toBe(before);
    }
    // A checked download stays on offer.
    let out: Served = { body: manifest() };
    const { updater, advance } = makeUpdater(
      {},
      {
        fetch: (url, init) =>
          fakeFetch({ [UPDATE_MANIFEST_URL]: out, [ARTIFACT_URL]: { body: ARTIFACT } }).fetch(url, init),
      },
    );
    expect((await updater.check()).state).toBe('ready');
    out = { body: manifest((m) => Object.assign(m, { version: '1.4.0', platforms: {} })) };
    advance(CHECK_EVERY_MS);
    expect(await updater.checkIfDue()).toMatchObject({ state: 'ready', offer: { version: '1.3.0' }, error: null });
  });

  it('a checked download can still be installed after a check that failed, whoever asked for it', async () => {
    let out: Served = { body: manifest() };
    const { updater, launched, advance } = makeUpdater(
      {},
      {
        fetch: (url, init) =>
          fakeFetch({ [UPDATE_MANIFEST_URL]: out, [ARTIFACT_URL]: { body: ARTIFACT } }).fetch(url, init),
      },
    );
    expect((await updater.check()).state).toBe('ready');
    const ready = { state: 'ready', offer: { version: '1.3.0' } };
    out = { body: manifest((m) => Object.assign(m, { version: '1.4.0', platforms: {} })) };
    expect(await updater.check()).toMatchObject({ ...ready, error: expect.stringContaining('1.4.0 is out') });
    out = { status: 500 };
    expect(await updater.check()).toMatchObject({ ...ready, error: expect.any(String) });
    advance(CHECK_EVERY_MS);
    expect(await updater.checkIfDue()).toMatchObject({ ...ready, error: null });
    await updater.install();
    expect(launched).toHaveLength(1);
  });

  it('names a newer version wherever its notes are shown without it', () => {
    const offer = { version: '1.3.0', notes: 'Faster huddles.', critical: false, size: 1, page: '' };
    const note = (state: UpdateStatus['state'], o: UpdateStatus['offer'] = offer) => updateNote({ state, offer: o });
    for (const state of ['idle', 'checking', 'error'] as const)
      expect(note(state)).toBe('Version 1.3.0 is out.\nFaster huddles.');
    for (const state of ['downloading', 'ready'] as const) expect(note(state)).toBe('Faster huddles.');
    expect(note('up-to-date')).toBeNull();
    expect(note('idle', null)).toBeNull();
    expect(note('idle', { ...offer, notes: '' })).toBe('Version 1.3.0 is out.');
    expect(note('ready', { ...offer, notes: '' })).toBeNull();
  });

  it('refuses an oversized manifest', async () => {
    const { updater } = makeUpdater({ [UPDATE_MANIFEST_URL]: { body: ' '.repeat(65 * 1024) } });
    const s = await updater.check();
    expect(s.state).toBe('error');
    expect(s.error).toMatch(/too large/);
  });
});

describe('a download kept until it is installed', () => {
  const ROUTES = { [UPDATE_MANIFEST_URL]: { body: manifest() }, [ARTIFACT_URL]: { body: ARTIFACT } };
  const NEXT_URL = 'https://nightport.affluentlabs.dev/downloads/Nightport-1.4.0-Setup.exe';
  const NEXT = Buffer.from('the 1.4.0 installer, byte for byte');
  const folders = () => readdirSync(temp).filter((d) => d.startsWith('nightport-update-'));
  const urls = (u: { net: { calls: { url: string }[] } }) => u.net.calls.map((c) => c.url);

  /**
   * Downloads 1.3.0, at [at], and closes: its file, and a way to start Nightport again on the same
   * settings and folder.
   */
  async function downloaded(at = NOW - 5 * CHECK_EVERY_MS) {
    const { updater, settings } = makeUpdater(ROUTES);
    expect((await updater.check()).state).toBe('ready');
    const [file] = downloads();
    utimesSync(path.dirname(file!), new Date(at), new Date(at));
    const again = (routes: Parameters<typeof makeUpdater>[0] = ROUTES, over: Partial<UpdaterDeps> = {}) =>
      makeUpdater(routes, { settings, ...over });
    return { file: file!, dir: path.dirname(file!), settings, again };
  }

  const soon = (check: () => void) => vi.waitFor(check, { timeout: 4000 });

  /** What start() clears by itself, with its timers stopped. */
  async function startUp(updater: Updater) {
    // A download no setting names, from long ago: gone once start() has looked through the folder.
    const stray = path.join(temp, 'nightport-update-zzzzzz');
    mkdirSync(stray);
    utimesSync(stray, new Date(0), new Date(0));
    updater.start();
    updater.stop();
    await soon(() => expect(existsSync(stray)).toBe(false));
  }

  it('is offered again after a restart, with no second download', async () => {
    const { file, again } = await downloaded();
    const next = again();
    await startUp(next.updater);
    // Nothing is offered before the signed manifest was fetched again.
    expect(next.updater.status()).toMatchObject({ state: 'idle', offer: null });
    await expect(next.updater.install()).rejects.toThrow(/No verified update/);

    expect(await next.updater.checkIfDue()).toMatchObject({ state: 'ready', offer: { version: '1.3.0' } });
    expect(urls(next)).toEqual([UPDATE_MANIFEST_URL]);
    expect(downloads()).toEqual([file]);
    await next.updater.install();
    expect(next.launched).toEqual([file]);
  });

  it('is checked once more before it runs, also after a restart', async () => {
    const { file, again } = await downloaded();
    const next = again();
    expect((await next.updater.checkIfDue()).state).toBe('ready');
    writeFileSync(file, Buffer.from(ARTIFACT.toString().replace('installer', 'Installer')));
    await expect(next.updater.install()).rejects.toThrow(/changed on disk/);
    expect(next.launched).toEqual([]);
    expect(folders()).toEqual([]);
  });

  it('is thrown away and downloaded again when it changed while Nightport was closed', async () => {
    const { file, dir, again } = await downloaded();
    writeFileSync(file, Buffer.from(ARTIFACT.toString().replace('installer', 'Installer')));
    const next = again();
    expect((await next.updater.checkIfDue()).state).toBe('ready');
    expect(urls(next)).toEqual([UPDATE_MANIFEST_URL, ARTIFACT_URL]);
    expect(existsSync(dir)).toBe(false);
    expect(folders()).toHaveLength(1);
    await next.updater.install();
    expect(next.launched).toEqual(downloads());
    expect(readFileSync(next.launched[0]!)).toEqual(ARTIFACT);
  });

  it('is thrown away when the release was signed again with another file', async () => {
    const { dir, again } = await downloaded();
    const other = Buffer.from('the 1.3.0 installer, built again!!');
    const next = again({
      [UPDATE_MANIFEST_URL]: {
        body: manifest((m) => Object.assign(m.platforms.windows, { sha256: sha256Hex(other), size: other.length })),
      },
      [ARTIFACT_URL]: { body: other },
    });
    expect((await next.updater.checkIfDue()).state).toBe('ready');
    expect(existsSync(dir)).toBe(false);
    expect(readFileSync(downloads()[0]!)).toEqual(other);
  });

  it('makes way for a newer release: one kept version at a time', async () => {
    const { dir, again } = await downloaded();
    const next = again({
      [UPDATE_MANIFEST_URL]: {
        body: manifest((m) => {
          m.version = '1.4.0';
          m.platforms.windows = { url: NEXT_URL, sha256: sha256Hex(NEXT), size: NEXT.length };
        }),
      },
      [NEXT_URL]: { body: NEXT },
    });
    expect(await next.updater.checkIfDue()).toMatchObject({ state: 'ready', offer: { version: '1.4.0' } });
    expect(existsSync(dir)).toBe(false);
    expect(folders()).toHaveLength(1);
    expect(readFileSync(downloads()[0]!)).toEqual(NEXT);
  });

  it('is deleted once the signed manifest names no such file: withdrawn, or not for this computer', async () => {
    for (const change of [
      (m: Record<string, any>) => (m.version = '1.2.0'),
      (m: Record<string, any>) => Object.assign(m, { version: '1.4.0', platforms: {} }),
    ]) {
      const { again } = await downloaded();
      const next = again({ [UPDATE_MANIFEST_URL]: { body: manifest(change) } });
      expect((await next.updater.checkIfDue()).offer).toBeNull();
      expect(folders()).toEqual([]);
    }
  });

  it('is deleted at the start of a version newer than it, with no request made', async () => {
    const { again } = await downloaded(NOW);
    const next = again(ROUTES, { currentVersion: '1.3.1' });
    await startUp(next.updater);
    expect(folders()).toEqual([]);
    expect(next.net.calls).toEqual([]);
  });

  it('stays a day after it was installed: its installer may still be closing', async () => {
    const { file, again } = await downloaded();
    const installed = again(ROUTES, { currentVersion: '1.3.0' });
    await startUp(installed.updater);
    expect(await installed.updater.check()).toMatchObject({ state: 'up-to-date', offer: null });
    expect(existsSync(file)).toBe(true);
    const later = again(ROUTES, { currentVersion: '1.3.0', now: () => NOW + FOLDER_KEPT_MS + 1 });
    await startUp(later.updater);
    await soon(() => expect(folders()).toEqual([]));
  });

  it('is neither deleted nor offered while offline, and is offered again once back online', async () => {
    const { file, again } = await downloaded();
    let online = false;
    const net = fakeFetch(ROUTES);
    const next = again(ROUTES, {
      fetch: (url, init) => (online ? net.fetch(url, init) : Promise.reject(new TypeError('fetch failed'))),
    });
    await startUp(next.updater);
    expect(await next.updater.checkIfDue()).toMatchObject({ state: 'idle', offer: null, error: null });
    await expect(next.updater.install()).rejects.toThrow(/No verified update/);
    expect(readFileSync(file)).toEqual(ARTIFACT);

    online = true;
    expect((await next.updater.checkIfDue()).state).toBe('ready');
    expect(net.calls.map((c) => c.url)).toEqual([UPDATE_MANIFEST_URL]);
    expect(downloads()).toEqual([file]);
  });

  it('is not offered on a manifest signed by somebody else', async () => {
    const { file, again } = await downloaded();
    const next = again({ [UPDATE_MANIFEST_URL]: { body: manifest(undefined, throwawayKey().privateKey) } });
    expect(await next.updater.check()).toMatchObject({ state: 'error', offer: null });
    await expect(next.updater.install()).rejects.toThrow(/No verified update/);
    expect(existsSync(file)).toBe(true);
  });

  it('is never one that Nightport was closed in the middle of', async () => {
    let body: ReadableStreamDefaultController<Uint8Array>;
    const settings = memorySettings();
    const cut = makeUpdater(ROUTES, {
      settings,
      fetch: async (url) =>
        new Response(
          url === UPDATE_MANIFEST_URL
            ? manifest()
            : // Every byte arrived, but the download was not over and nothing was checked.
              new ReadableStream<Uint8Array>({
                start: (c) => {
                  body = c;
                  c.enqueue(new Uint8Array(ARTIFACT));
                },
              }),
        ),
    });
    const running = cut.updater.check();
    await soon(() => expect(downloads().map((f) => readFileSync(f).length)).toEqual([ARTIFACT.length]));
    const [left] = folders();
    utimesSync(path.join(temp, left!), new Date(NOW), new Date(NOW));

    const next = makeUpdater(ROUTES, { settings });
    await startUp(next.updater);
    await soon(() => expect(folders()).toEqual([]));
    expect(next.net.calls).toEqual([]);
    expect((await next.updater.checkIfDue()).state).toBe('ready');
    expect(urls(next)).toEqual([UPDATE_MANIFEST_URL, ARTIFACT_URL]);
    expect(folders()).toHaveLength(1);
    expect(folders()).not.toContain(left);

    body!.error(new Error('closed'));
    await running;
  });

  it('is not used through a link that took the place of its folder', async () => {
    const { file, dir, again } = await downloaded();
    const elsewhere = path.join(temp, 'elsewhere');
    renameSync(dir, elsewhere);
    symlinkSync(elsewhere, dir, 'junction');
    const next = again();
    expect((await next.updater.checkIfDue()).state).toBe('ready');
    expect(urls(next)).toEqual([UPDATE_MANIFEST_URL, ARTIFACT_URL]);
    // Only the link went.
    expect(existsSync(dir)).toBe(false);
    expect(readdirSync(elsewhere)).toEqual([path.basename(file)]);
  });

  it('is not used when the file itself is a link', async () => {
    const { file, again } = await downloaded();
    const elsewhere = path.join(temp, 'elsewhere.exe');
    renameSync(file, elsewhere);
    try {
      symlinkSync(elsewhere, file, 'file');
    } catch {
      return; // Windows without the right to make one.
    }
    const next = again();
    expect((await next.updater.checkIfDue()).state).toBe('ready');
    expect(urls(next)).toEqual([UPDATE_MANIFEST_URL, ARTIFACT_URL]);
    expect(readFileSync(elsewhere)).toEqual(ARTIFACT);
  });

  it('stays while the running AppImage is in it, however old', async () => {
    const { file, again } = await downloaded();
    const over = { currentVersion: '1.3.0', runningFrom: file };
    const first = again(ROUTES, over);
    await startUp(first.updater);
    const later = again(ROUTES, { ...over, now: () => NOW + 9 * CHECK_EVERY_MS });
    await startUp(later.updater);
    expect(existsSync(file)).toBe(true);
    // Run from anywhere else, it goes.
    await startUp(again(ROUTES, { currentVersion: '1.3.0', now: () => NOW + 9 * CHECK_EVERY_MS }).updater);
    await soon(() => expect(folders()).toEqual([]));
  });

  it('stays while the running AppImage is in it by another name for the same folder', async () => {
    const { dir, file, again } = await downloaded();
    const linked = path.join(temp, 'linked');
    symlinkSync(temp, linked, 'junction');
    const through = path.join(linked, path.basename(dir), path.basename(file));
    await startUp(again(ROUTES, { currentVersion: '1.3.0', runningFrom: through }).updater);
    const over = { currentVersion: '1.3.0', now: () => NOW + 9 * CHECK_EVERY_MS };
    await startUp(again(ROUTES, { ...over, runningFrom: through }).updater);
    expect(existsSync(file)).toBe(true);
    // Nor does any go while it can't be told where this runs from.
    const lost = again(ROUTES, { ...over, runningFrom: path.join(temp, 'gone', 'Nightport.AppImage') });
    lost.updater.start();
    lost.updater.stop();
    await new Promise((r) => setTimeout(r, 200));
    expect(existsSync(file)).toBe(true);
  });

  it('goes even when the settings cannot be written', async () => {
    const { dir, settings, again } = await downloaded(NOW);
    const full = () => {
      throw new Error('database or disk is full');
    };
    const next = again(ROUTES, { currentVersion: '1.4.0', settings: { ...settings, setSetting: full } });
    await startUp(next.updater);
    expect(existsSync(dir)).toBe(false);
  });

  it('clears the temporary folder of what earlier versions left there, after a day', async () => {
    const old = path.join(temp, 'old-temp');
    const [stale, fresh, other] = ['nightport-update-aaaaaa', 'nightport-update-bbbbbb', 'somebody-elses'].map((n) =>
      path.join(old, n),
    ) as [string, string, string];
    for (const d of [stale, fresh, other]) mkdirSync(d, { recursive: true });
    utimesSync(stale, new Date(NOW - 2 * FOLDER_KEPT_MS), new Date(NOW - 2 * FOLDER_KEPT_MS));
    utimesSync(fresh, new Date(NOW), new Date(NOW));
    utimesSync(other, new Date(0), new Date(0));
    const { updater } = makeUpdater(ROUTES, { oldRoot: old });
    updater.start();
    updater.stop();
    await soon(() => expect(readdirSync(old).sort()).toEqual(['nightport-update-bbbbbb', 'somebody-elses']));
  });

  it('makes its folder when there is none yet', async () => {
    const root = path.join(temp, 'data', 'updates');
    const { updater } = makeUpdater(ROUTES, { downloadRoot: root });
    expect((await updater.check()).state).toBe('ready');
    expect(readdirSync(root)).toHaveLength(1);
  });

  it('is not used from a folder that belongs to somebody else', async () => {
    const { again } = await downloaded();
    const uid = Object.getOwnPropertyDescriptor(process, 'getuid');
    Object.defineProperty(process, 'getuid', { value: () => 54321, configurable: true });
    try {
      const next = again();
      await next.updater.checkIfDue();
      expect(urls(next)).toEqual([UPDATE_MANIFEST_URL, ARTIFACT_URL]);
    } finally {
      if (uid) Object.defineProperty(process, 'getuid', uid);
      else delete (process as { getuid?: unknown }).getuid;
    }
  });

  it('deletes nothing but a download folder, whatever the settings say', async () => {
    mkdirSync(path.join(temp, 'mine'));
    for (const folder of ['mine', '.', '../mine', 'nightport-update-abcdef/../mine', 7]) {
      const settings = memorySettings();
      settings.setSetting(KEPT_KEY, { version: '1.1.0', folder, whole: true });
      const next = makeUpdater(ROUTES, { settings });
      await startUp(next.updater);
      await next.updater.check();
      expect(existsSync(path.join(temp, 'mine'))).toBe(true);
    }
  });
});

describe('installing the update', () => {
  const ROUTES = { [UPDATE_MANIFEST_URL]: { body: manifest() }, [ARTIFACT_URL]: { body: ARTIFACT } };

  it('as Nightport closes: only a checked file, only while my switch is on', async () => {
    const { updater, settings } = makeUpdater(ROUTES, { canInstallAtQuit: true });
    expect(updater.status()).toMatchObject({ way: 'restart', atQuit: true, installsAtQuit: false });
    expect(updater.forQuit()).toBeNull();
    expect(await updater.check()).toMatchObject({ state: 'ready', installsAtQuit: true });

    expect(updater.setAtQuit(false)).toMatchObject({ atQuit: false, installsAtQuit: false });
    expect(settings.map.get(AT_QUIT_KEY)).toBe(false);
    expect(updater.forQuit()).toBeNull();
    expect(settings.map.get(STARTED_KEY)).toBeUndefined();

    updater.setAtQuit(true);
    const [file] = downloads();
    expect(updater.forQuit()).toMatchObject({ file, version: '1.3.0' });
    expect(settings.map.get(STARTED_KEY)).toEqual({ version: '1.3.0', atQuit: true, at: NOW });
  });

  it('never as Nightport closes when the file changed, or where that cannot be done', async () => {
    const { updater, settings } = makeUpdater(ROUTES, { canInstallAtQuit: true });
    await updater.check();
    writeFileSync(downloads()[0]!, Buffer.from(ARTIFACT.toString().replace('installer', 'Installer')));
    expect(updater.forQuit()).toBeNull();
    expect(settings.map.get(STARTED_KEY)).toBeUndefined();

    rmSync(temp, { recursive: true, force: true });
    const other = makeUpdater(ROUTES);
    expect(await other.updater.check()).toMatchObject({ state: 'ready', atQuit: null, installsAtQuit: false });
    expect(other.updater.forQuit()).toBeNull();
  });

  /** Nightport started again after an install at a quit was begun. */
  async function after(over: Partial<UpdaterDeps>) {
    const first = makeUpdater(ROUTES, { canInstallAtQuit: true });
    await first.updater.check();
    expect(first.updater.forQuit()).not.toBeNull();
    const next = makeUpdater(ROUTES, { canInstallAtQuit: true, settings: first.settings, ...over });
    next.updater.start();
    next.updater.stop();
    expect(first.settings.map.get(STARTED_KEY)).toBeNull();
    return { ...next, settings: first.settings };
  }

  it('says nothing after one that worked', async () => {
    const { updater, settings } = await after({ currentVersion: '1.3.0' });
    expect(updater.status().failed).toBeNull();
    expect(settings.map.get(FAILED_AT_QUIT_KEY)).toBeNull();
  });

  it('says that one failed, and leaves that version to Restart to update', async () => {
    const { updater, launched, settings } = await after({});
    expect(updater.status().failed).toEqual({ version: '1.3.0', atQuit: true });
    // Not at every quit from now on.
    expect(await updater.check()).toMatchObject({ state: 'ready', atQuit: true, installsAtQuit: false });
    expect(updater.forQuit()).toBeNull();
    expect(await updater.install()).toMatchObject({ state: 'installing', failed: null });
    expect(launched).toHaveLength(1);

    // The version after it is a new one.
    const NEXT = Buffer.from('the 1.4.0 installer');
    const url = 'https://nightport.affluentlabs.dev/downloads/Nightport-1.4.0-Setup.exe';
    const newer = manifest((m) => {
      m.version = '1.4.0';
      m.platforms.windows = { url, sha256: sha256Hex(NEXT), size: NEXT.length };
    });
    const next = makeUpdater(
      { [UPDATE_MANIFEST_URL]: { body: newer }, [url]: { body: NEXT } },
      { canInstallAtQuit: true, settings },
    );
    expect(await next.updater.check()).toMatchObject({ state: 'ready', installsAtQuit: true });
  });

  it('tries again at a later quit when Nightport was only open again too soon', async () => {
    const { updater } = await after({ wasPutOff: () => true });
    expect(updater.status().failed).toBeNull();
    expect(await updater.check()).toMatchObject({ state: 'ready', installsAtQuit: true });
  });

  it('a restart: installing from the press on, and noted for the next start', async () => {
    const seen: string[] = [];
    let during: UpdateStatus | null = null;
    const { updater, settings } = makeUpdater(ROUTES, {
      onChange: (s) => seen.push(s.state),
      launch: async () => {
        during = updater.status();
        // The six-hourly look leaves it alone.
        await updater.check();
      },
    });
    await updater.check();
    expect(seen.at(-1)).toBe('ready');
    await updater.install();
    expect(during).toMatchObject({ state: 'installing' });
    expect(seen.at(-1)).toBe('installing');
    expect(settings.map.get(STARTED_KEY)).toEqual({ version: '1.3.0', atQuit: false, at: NOW });
  });

  it('a restart that did not begin: ready again, with the reason, and nothing noted', async () => {
    const { updater, settings } = makeUpdater(ROUTES, {
      launch: () => Promise.reject(new UpdateError("Windows wasn't allowed to install it, so nothing changed.")),
    });
    await updater.check();
    await expect(updater.install()).rejects.toThrow(/wasn't allowed/);
    expect(updater.status()).toMatchObject({ state: 'ready', error: expect.stringMatching(/wasn't allowed/) });
    expect(settings.map.get(STARTED_KEY)).toBeNull();
    expect(downloads()).toHaveLength(1);
  });

  it('where I use the file myself, says where it is and stays ready', async () => {
    const url = 'https://nightport.affluentlabs.dev/downloads/nightport_1.3.0_amd64.deb';
    const deb = manifest((m) => {
      m.platforms['linux-deb'] = { ...m.platforms.windows, url };
    });
    const { updater, launched, settings } = makeUpdater(
      { [UPDATE_MANIFEST_URL]: { body: deb }, [url]: { body: ARTIFACT } },
      { platform: 'linux', deb: true },
    );
    const s = await updater.check();
    expect(s).toMatchObject({ state: 'ready', platform: 'linux-deb', way: 'show', file: downloads()[0] });
    expect(path.basename(s.file!)).toBe('nightport_1.3.0_amd64.deb');
    expect(await updater.install()).toMatchObject({ state: 'ready', error: null });
    expect(launched).toEqual([s.file]);
    expect(settings.map.get(STARTED_KEY)).toBeUndefined();
  });

  it('tells how far a download is, twice a second at most', async () => {
    const seen: UpdateStatus[] = [];
    let at = NOW;
    const parts = [0, 8, 16, 24].map((i) => ARTIFACT.subarray(i, i === 24 ? undefined : i + 8));
    const net = fakeFetch(ROUTES);
    const { updater } = makeUpdater(
      {},
      {
        now: () => at,
        onChange: (s) => seen.push(s),
        fetch: async (url, init) => {
          if (url !== ARTIFACT_URL) return net.fetch(url, init);
          return new Response(
            new ReadableStream({
              pull(c) {
                const next = parts.shift();
                if (!next) return c.close();
                at += 300;
                c.enqueue(new Uint8Array(next));
              },
            }),
          );
        },
      },
    );
    expect((await updater.check()).state).toBe('ready');
    const steps = seen.filter((s) => s.state === 'downloading').map((s) => s.progress!.received);
    expect(steps[0]).toBe(0);
    expect(steps.length).toBeGreaterThan(1);
    expect(steps.length).toBeLessThan(5);
    expect(seen.at(-1)).toMatchObject({ state: 'ready', progress: null });
  });
});
