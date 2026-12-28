// The update manifest's trust: what makes Nightport believe that a release it is told about is
// Nightport's, and that the file it downloads for it is the one that was released. No Electron
// imports, so it is tested on plain Node.
//
// The signature covers Nightport's own prefix, and only its host and file kinds are taken. The site
// serves one static file:
//
//   {
//     "version": "1.3.0", "build": 14, "url": "https://nightport.affluentlabs.dev/download",
//     "notes": "...", "critical": false,
//     "platforms": {
//       "windows": {"url": "https://nightport.affluentlabs.dev/downloads/Nightport-1.3.0-Setup.exe", "sha256": "<64 hex>", "size": 123},
//       "macos":   {"url": ".../downloads/Nightport-1.3.0.dmg", "sha256": "...", "size": ...},
//       "linux":   {"url": ".../downloads/Nightport-1.3.0-x86_64.AppImage", "sha256": "...", "size": ...}
//     },
//     "signature": "<base64 Ed25519 signature>"
//   }
//
// What is signed: the UTF-8 bytes of UPDATE_SIGNATURE_PREFIX (a line and a line feed) followed by
// the manifest's canonical JSON: every key but "signature", object keys sorted by UTF-16 code units
// at every level, no white space, strings as JSON.stringify writes them, whole numbers only. The
// bytes are written again from the parsed values, so what was checked is exactly what is used.
//
// Refused before anything is downloaded: a manifest that is not signed, or whose signature does not
// verify with the pinned key; a package that is not https on UPDATE_HOST under /downloads/, has a
// user, a port, a query or a fragment, or is not the file kind of its platform; a sha256 that is
// not 64 hex digits; a size that is not a whole number in range; a version that is not higher than
// the running one (no downgrade).
import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';

/**
 * What the signed bytes start with. A signature by the release key means this and nothing else.
 * scripts/release/sign-manifest.mjs writes the same line.
 */
export const UPDATE_SIGNATURE_PREFIX = 'Nightport update manifest v1\n';

/** The value UPDATE_PUBLIC_KEY holds until the real key is put in. Not base64, so it never verifies. */
export const UPDATE_PUBLIC_KEY_PLACEHOLDER = 'NIGHTPORT-UPDATE-PUBLIC-KEY-NOT-SET';

/**
 * The release key's public half: the raw 32 bytes of an Ed25519 key, as base64 (what
 * `node scripts/release/sign-manifest.mjs --public` prints). This must be set to the real key
 * before a release. While it is the placeholder the updater refuses to run.
 */
export const UPDATE_PUBLIC_KEY: string = 'lqoj+qh6w2VFzSS6mLW0+Xl/2q/DVau5afhu7WdO2e8=';

/** The one host the manifest and the releases come from. */
export const UPDATE_HOST = 'nightport.affluentlabs.dev';
export const UPDATE_MANIFEST_URL = `https://${UPDATE_HOST}/app/latest.json`;

/** Returns the update manifest URL only for official release builds; null for community/source builds. */
export function officialUpdateManifestUrl(officialBuild: boolean): string | null {
  return officialBuild ? UPDATE_MANIFEST_URL : null;
}

/** The page About opens for help. Null for community/source builds: we can't support those. */
export function officialSupportUrl(officialBuild: boolean): string | null {
  return officialBuild ? `https://${UPDATE_HOST}/support` : null;
}
/** The folder the release files are served from on UPDATE_HOST. */
export const UPDATE_DOWNLOAD_PATH = '/downloads/';
/** The largest manifest read. */
export const MANIFEST_MAX_BYTES = 64 * 1024;
/** The largest file an update may be. */
export const UPDATE_MAX_SIZE = 1024 * 1024 * 1024;

/** The computers that update themselves, as the manifest names them. */
export type UpdatePlatform = 'windows' | 'macos' | 'linux' | 'linux-deb';
export const UPDATE_PLATFORMS: readonly UpdatePlatform[] = ['windows', 'macos', 'linux', 'linux-deb'];

/** The file kind each platform's release is: the Inno Setup installer, the dmg, the AppImage, the .deb. */
const FILE_KIND: Record<UpdatePlatform, RegExp> = {
  windows: /\.exe$/,
  macos: /\.dmg$/,
  linux: /\.AppImage$/,
  'linux-deb': /\.deb$/,
};

/** The manifest's name for this computer (and whether the .deb put it there), or null where Nightport has no update for it. */
export function platformOf(platform: string, arch: string, deb = false): UpdatePlatform | null {
  if (platform === 'win32' && arch === 'x64') return 'windows';
  if (platform === 'darwin') return 'macos';
  if (platform === 'linux' && arch === 'x64') return deb ? 'linux-deb' : 'linux';
  return null;
}

/** The manifest's canonical JSON. Throws on what a release never writes (a fraction, a function). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error('Only whole numbers can be signed.');
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  throw new Error(`A ${typeof value} cannot be signed.`);
}

/** The bytes the signature is made over: the prefix, then the canonical JSON without "signature". */
export function signedBytes(manifest: Record<string, unknown>, prefix = UPDATE_SIGNATURE_PREFIX): Buffer {
  const { signature: _signature, ...rest } = manifest;
  return Buffer.concat([Buffer.from(prefix, 'utf8'), Buffer.from(canonicalJson(rest), 'utf8')]);
}

/** A raw base64 Ed25519 public key as a key object, or null where it is not one. */
export function publicKeyFrom(base64: string): KeyObject | null {
  if (!/^[A-Za-z0-9+/]{43}=$/.test(base64)) return null;
  const raw = Buffer.from(base64, 'base64');
  if (raw.length !== 32) return null;
  try {
    return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') }, format: 'jwk' });
  } catch {
    return null;
  }
}

/** Whether [key] is a real public key and not the placeholder. */
export function updateKeySet(key: string): boolean {
  return key !== UPDATE_PUBLIC_KEY_PLACEHOLDER && publicKeyFrom(key) !== null;
}

export type SignatureCheck = 'good' | 'missing' | 'bad';

/** Checks the manifest's "signature" against [publicKey], over the bytes written from its values. */
export function verifyManifestSignature(
  manifest: Record<string, unknown>,
  publicKey: string,
  prefix = UPDATE_SIGNATURE_PREFIX,
): SignatureCheck {
  const raw = manifest.signature;
  if (raw === undefined || raw === null) return 'missing';
  if (typeof raw !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(raw)) return 'bad';
  const key = publicKeyFrom(publicKey);
  if (!key) return 'bad';
  let bytes: Buffer;
  try {
    bytes = signedBytes(manifest, prefix);
  } catch {
    return 'bad';
  }
  const sig = Buffer.from(raw, 'base64');
  if (sig.length !== 64) return 'bad';
  try {
    return verify(null, bytes, key, sig) ? 'good' : 'bad';
  } catch {
    return 'bad';
  }
}

/** One platform's file of a release, as the signed manifest names it. */
export interface UpdatePackage {
  url: string;
  /** Lower-case hex, 64 digits. */
  sha256: string;
  /** In bytes. */
  size: number;
  /** The file's name, as the URL ends. */
  fileName: string;
}

/**
 * Whether [url] is one a release is downloaded from: https on [host], port 443 if any, under
 * /downloads/, no user, query or fragment, and a plain file name of the platform's kind.
 */
export function isAllowedDownloadUrl(url: string, platform: UpdatePlatform, host = UPDATE_HOST): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.hostname.toLowerCase() !== host) return false;
  if (u.username || u.password || (u.port !== '' && u.port !== '443')) return false;
  if (u.search || u.hash || url.includes('?') || url.includes('#')) return false;
  if (!u.pathname.startsWith(UPDATE_DOWNLOAD_PATH)) return false;
  const name = u.pathname.slice(UPDATE_DOWNLOAD_PATH.length);
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) && !name.includes('..') && FILE_KIND[platform].test(name);
}

/** Whether [url] is a page the app may open for a release: https on [host], no user, no other port. */
export function isAllowedReleasePage(url: string, host = UPDATE_HOST): boolean {
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' &&
      u.hostname.toLowerCase() === host &&
      !u.username &&
      !u.password &&
      (u.port === '' || u.port === '443')
    );
  } catch {
    return false;
  }
}

/** [raw] read as [platform]'s package, or null where any of it is not as a release writes it. */
export function parsePackage(raw: unknown, platform: UpdatePlatform, host = UPDATE_HOST): UpdatePackage | null {
  if (!isPlainObject(raw)) return null;
  const { url, sha256, size } = raw;
  if (typeof url !== 'string' || typeof sha256 !== 'string' || typeof size !== 'number') return null;
  if (!isAllowedDownloadUrl(url, platform, host)) return null;
  const hex = sha256.toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hex)) return null;
  if (!Number.isSafeInteger(size) || size <= 0 || size > UPDATE_MAX_SIZE) return null;
  const fileName = new URL(url).pathname.slice(UPDATE_DOWNLOAD_PATH.length);
  return { url, sha256: hex, size, fileName };
}

/** A manifest whose signature verified and whose fields are as a release writes them. */
export interface UpdateManifest {
  version: string;
  build: number;
  /** The download page. */
  url: string;
  notes: string;
  critical: boolean;
  platforms: Partial<Record<UpdatePlatform, UpdatePackage>>;
}

export type ManifestProblem = 'too-large' | 'not-json' | 'unsigned' | 'bad-signature' | 'bad-shape';

export type ParsedManifest = { ok: true; manifest: UpdateManifest } | { ok: false; problem: ManifestProblem };

/**
 * Reads and checks a manifest: its size, its signature against [publicKey] (before anything else in
 * it is trusted), then every field. A package that is not as a release writes it fails the whole
 * manifest, so a tampered entry for another platform is noticed too.
 */
export function parseManifest(text: string, publicKey: string, host = UPDATE_HOST): ParsedManifest {
  if (Buffer.byteLength(text, 'utf8') > MANIFEST_MAX_BYTES) return { ok: false, problem: 'too-large' };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, problem: 'not-json' };
  }
  if (!isPlainObject(json)) return { ok: false, problem: 'not-json' };
  const sig = verifyManifestSignature(json, publicKey);
  if (sig === 'missing') return { ok: false, problem: 'unsigned' };
  if (sig === 'bad') return { ok: false, problem: 'bad-signature' };

  const { version, build, url, notes, critical, platforms } = json;
  if (typeof version !== 'string' || !parseVersion(version)) return { ok: false, problem: 'bad-shape' };
  if (typeof build !== 'number' || !Number.isSafeInteger(build) || build < 0)
    return { ok: false, problem: 'bad-shape' };
  if (typeof url !== 'string' || !isAllowedReleasePage(url, host)) return { ok: false, problem: 'bad-shape' };
  if (typeof notes !== 'string' || notes.length > 2000) return { ok: false, problem: 'bad-shape' };
  if (typeof critical !== 'boolean') return { ok: false, problem: 'bad-shape' };
  if (!isPlainObject(platforms)) return { ok: false, problem: 'bad-shape' };
  const packages: Partial<Record<UpdatePlatform, UpdatePackage>> = {};
  for (const [name, raw] of Object.entries(platforms)) {
    if (!(UPDATE_PLATFORMS as readonly string[]).includes(name)) continue;
    const pkg = parsePackage(raw, name as UpdatePlatform, host);
    if (!pkg) return { ok: false, problem: 'bad-shape' };
    packages[name as UpdatePlatform] = pkg;
  }
  return { ok: true, manifest: { version, build, url, notes, critical, platforms: packages } };
}

interface Version {
  core: [number, number, number];
  pre: string[];
}

/** A semantic version ("1.2.3", "1.3.0-beta.2", build metadata ignored), or null. */
export function parseVersion(text: string): Version | null {
  const m =
    /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
      text,
    );
  if (!m) return null;
  return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] };
}

/** -1, 0 or 1 as [a] is lower than, the same as or higher than [b], by semver precedence. */
export function compareVersions(a: string, b: string): number {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) throw new Error('Not a version.');
  for (let i = 0; i < 3; i++) {
    const d = va.core[i]! - vb.core[i]!;
    if (d !== 0) return Math.sign(d);
  }
  // A pre-release is lower than its release.
  if (va.pre.length === 0 || vb.pre.length === 0) return Math.sign(vb.pre.length - va.pre.length);
  for (let i = 0; i < Math.max(va.pre.length, vb.pre.length); i++) {
    const x = va.pre[i];
    const y = vb.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) {
      const d = Number(x) - Number(y);
      if (d !== 0) return Math.sign(d);
    } else if (xn !== yn) {
      return xn ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Whether [manifest] is newer than the running copy: a higher version, or of the same version a
 * higher build where the running build is known.
 */
export function isNewer(manifest: Pick<UpdateManifest, 'version' | 'build'>, version: string, build: number | null) {
  if (!parseVersion(version)) return false;
  const c = compareVersions(manifest.version, version);
  if (c !== 0) return c > 0;
  return build !== null && manifest.build > build;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
