import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  UPDATE_MANIFEST_URL,
  UPDATE_PUBLIC_KEY_PLACEHOLDER,
  sha256Hex,
  signedBytes,
} from '../../electron/update/manifest';
import { CHECK_EVERY_MS, LAST_CHECK_KEY, Updater, type UpdaterDeps } from '../../electron/update/updater';

const ARTIFACT_URL = 'https://nightport.affluentlabs.dev/downloads/Nightport-1.3.0-Setup.exe';
const ARTIFACT = Buffer.from('the 1.3.0 installer, byte for byte');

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
  let now = 1_800_000_000_000;
  const updater = new Updater({
    edition: 'public',
    packaged: true,
    currentVersion: '1.2.0',
    platform: 'win32',
    arch: 'x64',
    publicKey: key.publicKey,
    fetch: net.fetch,
    settings,
    tempRoot: temp,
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

  it('checks by itself at most once a day, and quietly', async () => {
    const { updater, net, settings, advance } = makeUpdater({ [UPDATE_MANIFEST_URL]: { status: 500 } });
    let s = await updater.checkIfDue();
    expect(net.calls).toHaveLength(1);
    expect(s.error).toBeNull();
    expect(settings.map.get(LAST_CHECK_KEY)).toBeTypeOf('number');
    advance(CHECK_EVERY_MS - 1000);
    await updater.checkIfDue();
    expect(net.calls).toHaveLength(1);
    advance(2000);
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

  it('refuses an oversized manifest', async () => {
    const { updater } = makeUpdater({ [UPDATE_MANIFEST_URL]: { body: ' '.repeat(65 * 1024) } });
    const s = await updater.check();
    expect(s.state).toBe('error');
    expect(s.error).toMatch(/too large/);
  });
});
