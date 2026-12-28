import { describe, expect, it } from 'vitest';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  MANIFEST_MAX_BYTES,
  UPDATE_PUBLIC_KEY,
  UPDATE_PUBLIC_KEY_PLACEHOLDER,
  canonicalJson,
  compareVersions,
  isNewer,
  parseManifest,
  parsePackage,
  platformOf,
  sha256Hex,
  signedBytes,
  updateKeySet,
  verifyManifestSignature,
} from '../../electron/update/manifest';

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'release', 'sign-manifest.mjs');

function throwawayKey(): { privateKey: KeyObject; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const x = publicKey.export({ format: 'jwk' }).x!;
  return { privateKey, publicKey: Buffer.from(x, 'base64url').toString('base64') };
}

function signWith(privateKey: KeyObject, manifest: Record<string, unknown>) {
  const { signature: _s, ...rest } = manifest;
  return { ...rest, signature: sign(null, signedBytes(rest), privateKey).toString('base64') };
}

const HEX = 'ab'.repeat(32);
const base = () => ({
  version: '1.3.0',
  build: 14,
  url: 'https://nightport.affluentlabs.dev/download',
  notes: 'Faster huddles.',
  critical: false,
  platforms: {
    windows: { url: 'https://nightport.affluentlabs.dev/downloads/Nightport-1.3.0-Setup.exe', sha256: HEX, size: 1234 },
    macos: { url: 'https://nightport.affluentlabs.dev/downloads/Nightport-1.3.0.dmg', sha256: HEX, size: 2345 },
    linux: {
      url: 'https://nightport.affluentlabs.dev/downloads/Nightport-1.3.0-x86_64.AppImage',
      sha256: HEX,
      size: 3456,
    },
  },
});

describe('canonical bytes', () => {
  // An example manifest, and the bytes the rules give.
  const example = {
    version: '4.0.0',
    build: 310,
    url: 'https://example.com/download',
    notes: 'One or two lines about the release.',
    critical: false,
    platforms: {
      windows: {
        url: 'https://example.com/downloads/Example-4.0.0-Setup.exe',
        sha256: '<64 hex digits>',
        size: 22123456,
      },
      linux: {
        url: 'https://example.com/downloads/Example-4.0.0-linux-x64.tar.gz',
        sha256: '<64 hex digits>',
        size: 31234567,
      },
      macos: { url: 'https://example.com/downloads/Example-4.0.0.dmg', sha256: '<64 hex digits>', size: 41234567 },
    },
    signature: '<base64 Ed25519 signature>',
  };
  const expected =
    '{"build":310,"critical":false,"notes":"One or two lines about the release.","platforms":{' +
    '"linux":{"sha256":"<64 hex digits>","size":31234567,"url":"https://example.com/downloads/Example-4.0.0-linux-x64.tar.gz"},' +
    '"macos":{"sha256":"<64 hex digits>","size":41234567,"url":"https://example.com/downloads/Example-4.0.0.dmg"},' +
    '"windows":{"sha256":"<64 hex digits>","size":22123456,"url":"https://example.com/downloads/Example-4.0.0-Setup.exe"}},' +
    '"url":"https://example.com/download","version":"4.0.0"}';

  it("matches the example's canonical JSON and signed bytes exactly", () => {
    const { signature: _s, ...rest } = example;
    expect(canonicalJson(rest)).toBe(expected);
    expect(signedBytes(example, 'Example update manifest v1\n').toString('utf8')).toBe(
      `Example update manifest v1\n${expected}`,
    );
    expect(signedBytes(example).toString('utf8')).toBe(`Nightport update manifest v1\n${expected}`);
  });

  it('sorts keys at every level, keeps arrays in order, and refuses fractions', () => {
    expect(canonicalJson({ b: [3, { z: 1, a: 'é"' }], a: null })).toBe('{"a":null,"b":[3,{"a":"é\\"","z":1}]}');
    expect(() => canonicalJson({ size: 1.5 })).toThrow();
    expect(() => canonicalJson({ size: 2 ** 60 })).toThrow();
  });
});

describe('the manifest', () => {
  const key = throwawayKey();
  const good = () => JSON.stringify(signWith(key.privateKey, base()));

  it('a good manifest parses, with its packages', () => {
    const r = parseManifest(good(), key.publicKey);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.manifest.version).toBe('1.3.0');
    expect(r.manifest.platforms.windows?.fileName).toBe('Nightport-1.3.0-Setup.exe');
    expect(r.manifest.platforms.linux?.size).toBe(3456);
  });

  it('parses the same whatever the order and spacing of the served file', () => {
    const signed = JSON.parse(good()) as Record<string, unknown>;
    const reordered = JSON.stringify(Object.fromEntries(Object.entries(signed).reverse()), null, 4);
    expect(parseManifest(reordered, key.publicKey).ok).toBe(true);
  });

  it('refuses a signature by another key', () => {
    const other = throwawayKey();
    expect(parseManifest(JSON.stringify(signWith(other.privateKey, base())), key.publicKey)).toEqual({
      ok: false,
      problem: 'bad-signature',
    });
  });

  it.each([
    ['version', (m: ReturnType<typeof base>) => (m.version = '9.9.9')],
    ['notes', (m: ReturnType<typeof base>) => (m.notes = 'Different.')],
    ['a size', (m: ReturnType<typeof base>) => (m.platforms.windows.size = 1235)],
    ['a hash', (m: ReturnType<typeof base>) => (m.platforms.macos.sha256 = 'cd'.repeat(32))],
    [
      'a url',
      (m: ReturnType<typeof base>) => (m.platforms.linux.url = m.platforms.linux.url.replace('1.3.0', '1.3.1')),
    ],
  ])('refuses a manifest with %s changed after signing', (_what, change) => {
    const signed = JSON.parse(good()) as ReturnType<typeof base>;
    change(signed);
    expect(parseManifest(JSON.stringify(signed), key.publicKey)).toEqual({ ok: false, problem: 'bad-signature' });
  });

  it('refuses an unsigned manifest, a broken one and a large one', () => {
    expect(parseManifest(JSON.stringify(base()), key.publicKey)).toEqual({ ok: false, problem: 'unsigned' });
    expect(parseManifest('{"version":', key.publicKey)).toEqual({ ok: false, problem: 'not-json' });
    expect(parseManifest('[1]', key.publicKey)).toEqual({ ok: false, problem: 'not-json' });
    expect(parseManifest(' '.repeat(MANIFEST_MAX_BYTES + 1), key.publicKey)).toEqual({
      ok: false,
      problem: 'too-large',
    });
  });

  it('refuses a signed manifest whose fields are not as a release writes them', () => {
    const bad = (change: (m: Record<string, unknown>) => void) => {
      const m = base() as unknown as Record<string, unknown>;
      change(m);
      return parseManifest(JSON.stringify(signWith(key.privateKey, m)), key.publicKey);
    };
    expect(bad((m) => (m.version = 'latest'))).toEqual({ ok: false, problem: 'bad-shape' });
    expect(bad((m) => (m.critical = 'no'))).toEqual({ ok: false, problem: 'bad-shape' });
    expect(bad((m) => (m.url = 'https://example.com/download'))).toEqual({ ok: false, problem: 'bad-shape' });
    expect(
      bad((m) => ((m.platforms as Record<string, unknown>).windows = { url: 'http://x', sha256: HEX, size: 1 })),
    ).toEqual({ ok: false, problem: 'bad-shape' });
    // A fraction cannot be signed, so it never verifies.
    expect(parseManifest(JSON.stringify({ ...JSON.parse(good()), build: 1.5 }), key.publicKey).ok).toBe(false);
  });

  it('refuses every package that is not https on the release host under /downloads/, of its kind', () => {
    const at = (url: string, platform: 'windows' | 'macos' | 'linux' = 'windows', extra = {}) =>
      parsePackage({ url, sha256: HEX, size: 10, ...extra }, platform);
    const ok = 'https://nightport.affluentlabs.dev/downloads/Nightport-1.3.0-Setup.exe';
    expect(at(ok)).not.toBeNull();
    expect(at(ok.replace('https', 'http'))).toBeNull();
    expect(at(ok.replace('nightport.affluentlabs.dev', 'example.com'))).toBeNull();
    expect(at(ok.replace('nightport.affluentlabs.dev', 'nightport.affluentlabs.dev:8443'))).toBeNull();
    expect(at(ok.replace('https://', 'https://me@'))).toBeNull();
    expect(at(`${ok}?x=1`)).toBeNull();
    expect(at(ok.replace('/downloads/', '/other/'))).toBeNull();
    expect(at(ok.replace('Setup.exe', 'Setup.msi'))).toBeNull();
    expect(at(ok, 'macos')).toBeNull();
    expect(at('https://nightport.affluentlabs.dev/downloads/Nightport.dmg', 'macos')).not.toBeNull();
    expect(at('https://nightport.affluentlabs.dev/downloads/Nightport.AppImage', 'linux')).not.toBeNull();
    expect(at(ok, 'windows', { sha256: 'xyz' })).toBeNull();
    expect(at(ok, 'windows', { size: 0 })).toBeNull();
    expect(at(ok, 'windows', { size: 2 ** 31 })).toBeNull();
  });
});

describe('the pinned key', () => {
  it('ships with the real release key, and the placeholder verifies nothing', () => {
    const key = throwawayKey();
    expect(updateKeySet(UPDATE_PUBLIC_KEY_PLACEHOLDER)).toBe(false);
    expect(updateKeySet(key.publicKey)).toBe(true);
    expect(updateKeySet('')).toBe(false);
    const signed = signWith(key.privateKey, base());
    expect(verifyManifestSignature(signed, UPDATE_PUBLIC_KEY_PLACEHOLDER)).toBe('bad');
    // The real key is in: 32 bytes of an Ed25519 public key, as base64.
    expect(UPDATE_PUBLIC_KEY).not.toBe(UPDATE_PUBLIC_KEY_PLACEHOLDER);
    expect(updateKeySet(UPDATE_PUBLIC_KEY)).toBe(true);
    expect(Buffer.from(UPDATE_PUBLIC_KEY, 'base64')).toHaveLength(32);
  });
});

describe('versions', () => {
  it('compares by semver precedence', () => {
    expect(compareVersions('1.2.0', '1.10.0')).toBe(-1);
    expect(compareVersions('2.0.0', '1.99.99')).toBe(1);
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions('1.3.0-beta.2', '1.3.0')).toBe(-1);
    expect(compareVersions('1.3.0-beta.10', '1.3.0-beta.2')).toBe(1);
    expect(compareVersions('1.3.0-alpha', '1.3.0-alpha.1')).toBe(-1);
    expect(compareVersions('1.3.0+abc', '1.3.0')).toBe(0);
  });

  it('offers only a higher version, or of the same version a higher known build', () => {
    expect(isNewer({ version: '1.3.0', build: 1 }, '1.2.0', null)).toBe(true);
    expect(isNewer({ version: '1.1.0', build: 99 }, '1.2.0', 1)).toBe(false);
    expect(isNewer({ version: '1.2.0', build: 9 }, '1.2.0', null)).toBe(false);
    expect(isNewer({ version: '1.2.0', build: 9 }, '1.2.0', 8)).toBe(true);
    expect(isNewer({ version: '1.2.0', build: 8 }, '1.2.0', 8)).toBe(false);
  });

  it('names the platforms Nightport updates', () => {
    expect(platformOf('win32', 'x64')).toBe('windows');
    expect(platformOf('win32', 'arm64')).toBeNull();
    expect(platformOf('darwin', 'arm64')).toBe('macos');
    expect(platformOf('linux', 'x64')).toBe('linux');
    expect(platformOf('linux', 'x64', true)).toBe('linux-deb');
    expect(platformOf('linux', 'arm64', true)).toBeNull();
    expect(platformOf('freebsd', 'x64')).toBeNull();
  });
});

describe('scripts/release/sign-manifest.mjs', () => {
  it('builds and signs a manifest the app accepts, with a throwaway key, printing no key', () => {
    const made = JSON.parse(execFileSync(process.execPath, [SCRIPT, '--gen-test-key'], { encoding: 'utf8' })) as {
      keyFile: string;
      publicKey: string;
    };
    const work = mkdtempSync(path.join(tmpdir(), 'nightport-sign-test-'));
    try {
      expect(made.keyFile.startsWith(tmpdir())).toBe(true);
      const exe = path.join(work, 'Nightport-1.3.0-Setup.exe');
      const content = Buffer.from('not really an installer');
      writeFileSync(exe, content);
      const out = path.join(work, 'latest.json');
      const env = { ...process.env, NIGHTPORT_UPDATE_KEY: made.keyFile };
      const printed = execFileSync(
        process.execPath,
        [SCRIPT, '--version', '1.3.0', '--build', '14', '--notes', 'Ünïcode notes.', '--windows', exe, '--out', out],
        { encoding: 'utf8', env },
      );
      expect(printed).not.toContain('PRIVATE');
      const text = readFileSync(out, 'utf8');
      const r = parseManifest(text, made.publicKey);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.manifest.notes).toBe('Ünïcode notes.');
      expect(r.manifest.platforms.windows).toEqual({
        url: 'https://nightport.affluentlabs.dev/downloads/Nightport-1.3.0-Setup.exe',
        sha256: sha256Hex(content),
        size: content.length,
        fileName: 'Nightport-1.3.0-Setup.exe',
      });
      expect(execFileSync(process.execPath, [SCRIPT, '--public'], { encoding: 'utf8', env }).trim()).toBe(
        made.publicKey,
      );
      expect(execFileSync(process.execPath, [SCRIPT, '--check', out], { encoding: 'utf8', env })).toContain('good');
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(path.dirname(made.keyFile), { recursive: true, force: true });
    }
  });
});
