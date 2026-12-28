#!/usr/bin/env node
/**
 * Builds and signs Nightport's update manifest (latest.json) from the built release files.
 *
 *   node scripts/release/sign-manifest.mjs --version 1.3.0 --build 14 --notes "One or two lines." \
 *     [--critical] [--windows <Setup.exe>] [--macos <file.dmg>] [--linux <file.AppImage>] [--linux-deb <file.deb>] [--out latest.json]
 *       builds latest.json: each file's size and SHA-256, its address under
 *       https://nightport.affluentlabs.dev/downloads/, and the release key's signature.
 *   node scripts/release/sign-manifest.mjs --check <latest.json>
 *       says whether the signature verifies with the key's public half.
 *   node scripts/release/sign-manifest.mjs --public
 *       prints the key's public half (base64 of its 32 bytes), for UPDATE_PUBLIC_KEY in
 *       electron/update/manifest.ts. A public key is not a secret.
 *   node scripts/release/sign-manifest.mjs --gen-test-key
 *       FOR TESTS ONLY: writes a throwaway key into a new folder in the OS's temporary folder and
 *       prints that file's path and its public key as JSON. Never use it for a release.
 *
 * The private key (PKCS#8 PEM, Ed25519) is read from the file NIGHTPORT_UPDATE_KEY names. It is
 * never printed, copied or written anywhere, and must never be put in a repository.
 *
 * What is signed (the app, electron/update/manifest.ts, checks exactly
 * this): the UTF-8 bytes of "Nightport update manifest v1\n" followed by the manifest's
 * canonical JSON: every key but "signature", object keys sorted by UTF-16 code units at every
 * level, no white space, strings as JSON.stringify writes them, whole numbers only. The signature
 * is Ed25519, base64, in the manifest's "signature" field.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { createReadStream, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

export const SIGNATURE_PREFIX = 'Nightport update manifest v1\n';
export const DOWNLOAD_BASE = 'https://nightport.affluentlabs.dev/downloads/';
export const RELEASE_PAGE = 'https://nightport.affluentlabs.dev/download';
export const MANIFEST_NOTES_MAX = 2000;
export const DEFAULT_NOTES_FILE = resolve(import.meta.dirname, '..', '..', 'release', 'notes.json');
// linux-deb is for the download page, and for a Nightport installed from the .deb (1.2.98 on; versions
// before that skip this key).
const FILE_KIND = { windows: /\.exe$/, macos: /\.dmg$/, linux: /\.AppImage$/, 'linux-deb': /\.deb$/ };

/**
 * Formats release note items into plain lines that fit within the manifest's 2000-character limit
 * (electron/update/manifest.ts).
 */
export function formatReleaseNotes(items, maxLen = MANIFEST_NOTES_MAX) {
  if (!Array.isArray(items)) return '';
  const clean = items
    .filter((s) => typeof s === 'string')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (clean.length === 0) return '';
  let out = '';
  for (const item of clean) {
    const line = `- ${item}`;
    const candidate = out ? `${out}\n${line}` : line;
    if (candidate.length <= maxLen) {
      out = candidate;
    } else {
      if (!out) return line.slice(0, Math.max(0, maxLen - 3)).trimEnd() + '...';
      break;
    }
  }
  return out;
}

/** Reads the formatted manifest notes for [version] from release/notes.json (or [notesFile]). */
export function loadReleaseNotesForVersion(version, notesFile = DEFAULT_NOTES_FILE) {
  if (!existsSync(notesFile)) {
    throw new Error(`Release notes file not found at ${notesFile}.`);
  }
  const parsed = JSON.parse(readFileSync(notesFile, 'utf8'));
  if (!Array.isArray(parsed)) {
    throw new Error(`Release notes file ${notesFile} must be a JSON array.`);
  }
  const entry = parsed.find((e) => e && typeof e === 'object' && e.version === version);
  if (!entry || !Array.isArray(entry.items) || entry.items.length === 0) {
    throw new Error(`No release notes found for version ${version} in ${notesFile}.`);
  }
  return formatReleaseNotes(entry.items, MANIFEST_NOTES_MAX);
}

/** The manifest's canonical JSON (see the header). Throws on what the app would not take. */
export function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error(`The manifest holds ${value}: only whole numbers can be signed.`);
    return String(value);
  }
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
  }
  throw new Error(`The manifest holds a ${typeof value}, which cannot be signed.`);
}

/** The bytes the signature is made over. */
export function signedBytes(manifest) {
  const { signature: _left, ...rest } = manifest;
  return Buffer.concat([Buffer.from(SIGNATURE_PREFIX, 'utf8'), Buffer.from(canonicalJson(rest), 'utf8')]);
}

/** The raw 32 bytes of an Ed25519 public key, as base64. */
export function publicKeyBase64(publicKey) {
  return Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
}

function keyPath() {
  const p = process.env.NIGHTPORT_UPDATE_KEY;
  if (!p) throw new Error('Set NIGHTPORT_UPDATE_KEY to the path of the release key file.');
  if (!existsSync(p)) throw new Error('There is no key file where NIGHTPORT_UPDATE_KEY points.');
  return p;
}

function readKey(path = keyPath()) {
  const key = createPrivateKey(readFileSync(path));
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('The key file is not an Ed25519 key.');
  return key;
}

/** [manifest] with a fresh signature, checked against the key's public half before it is given back. */
export function signManifest(manifest, path = keyPath()) {
  const privateKey = readKey(path);
  const { signature: _old, ...rest } = manifest;
  const bytes = signedBytes(rest);
  const signature = sign(null, bytes, privateKey).toString('base64');
  if (!verify(null, bytes, createPublicKey(privateKey), Buffer.from(signature, 'base64')))
    throw new Error('The signature just made does not verify: the manifest was not signed.');
  return { ...rest, signature };
}

/** A release file's size and SHA-256, read in pieces. */
export async function describeFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return { size: statSync(file).size, sha256: hash.digest('hex') };
}

/** The unsigned manifest for these release files. */
export async function buildManifest({ version, build, notes, notesFile, critical, files }) {
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version ?? '')) throw new Error('--version must be like 1.3.0.');
  if (!Number.isSafeInteger(build) || build < 0) throw new Error('--build must be a whole number.');
  const resolvedNotes = notes !== undefined ? notes : loadReleaseNotesForVersion(version, notesFile);
  if (typeof resolvedNotes !== 'string' || resolvedNotes.length > MANIFEST_NOTES_MAX) {
    throw new Error(`Manifest notes must be a string of at most ${MANIFEST_NOTES_MAX} characters.`);
  }
  const platforms = {};
  for (const [platform, file] of Object.entries(files)) {
    if (!file) continue;
    const name = basename(file);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || !FILE_KIND[platform].test(name))
      throw new Error(`${name} is not a ${platform} release file name.`);
    const { size, sha256 } = await describeFile(file);
    if (size <= 0) throw new Error(`${name} is empty.`);
    platforms[platform] = { url: DOWNLOAD_BASE + name, sha256, size };
  }
  if (Object.keys(platforms).length === 0) throw new Error('Name at least one release file.');
  return { version, build, url: RELEASE_PAGE, notes: resolvedNotes, critical: Boolean(critical), platforms };
}

async function main() {
  const { values } = parseArgs({
    options: {
      version: { type: 'string' },
      build: { type: 'string' },
      notes: { type: 'string' },
      'notes-file': { type: 'string' },
      critical: { type: 'boolean' },
      windows: { type: 'string' },
      macos: { type: 'string' },
      linux: { type: 'string' },
      'linux-deb': { type: 'string' },
      out: { type: 'string' },
      check: { type: 'string' },
      public: { type: 'boolean' },
      'gen-test-key': { type: 'boolean' },
    },
  });

  if (values['gen-test-key']) {
    const dir = mkdtempSync(join(tmpdir(), 'nightport-test-key-'));
    const file = join(dir, 'test_update_ed25519.pem');
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    writeFileSync(file, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600, flag: 'wx' });
    console.log(JSON.stringify({ keyFile: file, publicKey: publicKeyBase64(publicKey) }));
    return;
  }
  if (values.public) {
    console.log(publicKeyBase64(createPublicKey(readKey())));
    return;
  }
  if (values.check) {
    const manifest = JSON.parse(readFileSync(values.check, 'utf8'));
    const good =
      typeof manifest.signature === 'string' &&
      verify(null, signedBytes(manifest), createPublicKey(readKey()), Buffer.from(manifest.signature, 'base64'));
    console.log(good ? 'The signature is good.' : 'NOT signed, or the signature does not match.');
    process.exitCode = good ? 0 : 1;
    return;
  }

  const manifest = await buildManifest({
    version: values.version,
    build: Number(values.build),
    notes: values.notes,
    notesFile: values['notes-file'] ? resolve(values['notes-file']) : undefined,
    critical: values.critical,
    files: { windows: values.windows, macos: values.macos, linux: values.linux, 'linux-deb': values['linux-deb'] },
  });
  const out = resolve(values.out ?? 'latest.json');
  writeFileSync(out, JSON.stringify(signManifest(manifest), null, 2) + '\n');
  console.log(`Signed ${out}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  });
}
