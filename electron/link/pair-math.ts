// The math of pairing by a typed code (docs/PAIRING.md): the eight letters, CPace on X25519 and SHA-512
// (draft-irtf-cfrg-cpace-21), the seals and the number both screens show. X25519, the hashes and the random values are
// node:crypto's. Made here, because no library that Node and Dart share has it: the hash to a curve point, and how the
// parts are put together. Checked against the draft's own numbers, and the phone app's twin
// (phone/lib/link/pair_math.dart) against tests/fixtures/pair-vectors.json. Pure, no network, no Electron.
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { dh, DHLEN } from './noise';

const sha256 = (...b: Uint8Array[]) => createHash('sha256').update(Buffer.concat(b)).digest();
const sha512 = (...b: Uint8Array[]) => createHash('sha512').update(Buffer.concat(b)).digest();
const utf8 = (s: string) => Buffer.from(s, 'utf8');

// ---- The code: two letters say where the PC is and carry a check, six are the secret ----

/** No 0, O, 1, I or L: they look like each other. */
export const CODE_LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const N = CODE_LETTERS.length;
const SECRETS = N ** 6;

/** Catches about two of three typing mistakes on the phone, before a try is used. It never leaves the phone. */
const checkOf = (octet: number, secret: number) => sha256(utf8(`np-code:${octet}:${secret}`)).readUInt16BE(0) % 3;

/** The eight letters, without the space. `octet`: the last number of the PC's address. */
export function codeOf(octet: number, secret: number): string {
  const head = octet + 256 * checkOf(octet, secret);
  let s = CODE_LETTERS[Math.floor(head / N)]! + CODE_LETTERS[head % N]!;
  for (let i = 5; i >= 0; i--) s += CODE_LETTERS[Math.floor(secret / N ** i) % N]!;
  return s;
}

export const newCode = (octet: number): string => codeOf(octet, randomInt(SECRETS));

/** In two groups, as it is shown. */
export const spaced = (code: string): string => `${code.slice(0, 4)} ${code.slice(4)}`;

// ---- A hash to a point of Curve25519: Elligator 2 (RFC 9380, section 6.7.1) ----

const P = 2n ** 255n - 19n;
const J = 486662n;
const mod = (a: bigint) => ((a % P) + P) % P;
function pow(base: bigint, exponent: bigint): bigint {
  let r = 1n;
  let b = mod(base);
  for (let e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) r = (r * b) % P;
    b = (b * b) % P;
  }
  return r;
}
const toBytes = (n: bigint) => Buffer.from(n.toString(16).padStart(64, '0'), 'hex').reverse();
const fromBytes = (b: Uint8Array) => BigInt(`0x${Buffer.from(b).reverse().toString('hex')}`);

function elligator2(u: bigint): bigint {
  // 1 + 2u^2 is never 0: -1/2 is not a square in this field.
  const x1 = mod(-J * pow(1n + 2n * u * u, P - 2n));
  const gx1 = mod(x1 * x1 * x1 + J * x1 * x1 + x1);
  const square = gx1 === 0n || pow(gx1, (P - 1n) / 2n) === 1n;
  return square ? x1 : mod(-x1 - J);
}

// ---- CPace ----

/** Each part with its length before it (LEB128), so no two lists of parts give the same bytes. */
export function lvCat(...parts: Uint8Array[]): Buffer {
  const out: Uint8Array[] = [];
  for (const p of parts) {
    const len: number[] = [];
    let n = p.length;
    do {
      len.push(n < 128 ? n : (n & 0x7f) | 0x80);
      n >>= 7;
    } while (n);
    out.push(Uint8Array.from(len), p);
  }
  return Buffer.concat(out);
}

const DSI = utf8('CPace255');
const DSI_ISK = utf8('CPace255_ISK');
/** SHA-512's block: the code fills the first one by itself. */
const BLOCK = 128;

/** The point a run starts from, made of the code (`prs`), what the run is tied to (`ci`) and its number (`sid`). */
export function cpacePoint(prs: Uint8Array, ci: Uint8Array, sid: Uint8Array): Uint8Array {
  const pad = Math.max(0, BLOCK - 1 - lvCat(prs).length - lvCat(DSI).length);
  const h = sha512(lvCat(DSI, prs, Buffer.alloc(pad), ci, sid)).subarray(0, 32);
  h[31]! &= 0x7f;
  return new Uint8Array(toBytes(elligator2(mod(fromBytes(h)))));
}

/** X25519 of a run's own secret and a point. An all-zero answer (a low-order point) throws, as in noise.ts. */
export const times = (secret: Uint8Array, point: Uint8Array): Uint8Array =>
  dh({ privateKey: secret, publicKey: new Uint8Array(DHLEN) }, point);

/** One side's point and what it said beside it. */
export interface Said {
  y: Uint8Array;
  ad: Uint8Array;
}

/** The key of a run. */
export const cpaceKey = (sid: Uint8Array, shared: Uint8Array, phone: Said, pc: Said): Buffer =>
  sha512(lvCat(DSI_ISK, sid, shared), lvCat(phone.y, phone.ad), lvCat(pc.y, pc.ad));

// ---- What Nightport puts around it ----

/** What every run is tied to: this version of the exchange, who asks and who answers, and the PC's certificate. */
export const pairContext = (fingerprint: Uint8Array): Buffer =>
  lvCat(utf8('nightport-pair/1'), utf8('phone'), utf8('pc'), fingerprint);

/** The phone's promise of a random value it shows later. */
export const promiseOf = (random: Uint8Array): Buffer => sha256(random);

/** What the phone says beside its point. */
export const phoneSays = (name: string, platform: string, promise: Uint8Array): Buffer =>
  lvCat(utf8(name), utf8(platform), promise);

const seal = (key: Uint8Array, label: string, ...parts: Uint8Array[]) =>
  createHmac('sha512', key)
    .update(lvCat(utf8(label), ...parts))
    .digest();

export const phoneSeal = (key: Uint8Array, y: Uint8Array, says: Uint8Array) => seal(key, 'np-pair phone', y, says);
export const pcSeal = (key: Uint8Array, y: Uint8Array, random: Uint8Array, pcName: string) =>
  seal(key, 'np-pair pc', y, random, utf8(pcName));
/** The phone's answer to "the same number?" (`stop`: it gave none, somebody went back), with its key for the relay. */
export const finishSeal = (key: Uint8Array, sid: Uint8Array, says: 'yes' | 'no' | 'stop', identityKey: string) =>
  seal(key, 'np-pair finish', sid, utf8(says), utf8(identityKey));

/** What a phone that was paired again proves itself over (same-phone.ts). */
export interface SamePhone {
  pcId: string;
  /** The new entry. */
  deviceId: string;
  /** The SHA-256 of the certificate the phone was paired with, raw. */
  fingerprint: Uint8Array;
  /** Made by the PC for this one proof. */
  random: Uint8Array;
  pcPoint: Uint8Array;
  phoneKey: Uint8Array;
}

/**
 * Only who holds the private half of `phoneKey`, or of `pcPoint`, can make this. `shared`: X25519 of the two. The
 * phone's key can't sign (it is an X25519 key), so this stands where a signature would.
 */
export const samePhoneSeal = (shared: Uint8Array, s: SamePhone) =>
  seal(
    sha512(lvCat(utf8('np-same-phone/1 key'), shared)),
    'np-same-phone/1',
    utf8(s.pcId),
    utf8(s.deviceId),
    s.fingerprint,
    s.random,
    s.pcPoint,
    s.phoneKey,
  );

/** Six digits, leading zeros kept. */
export const numberOf = (key: Uint8Array, phoneRandom: Uint8Array, pcRandom: Uint8Array): string =>
  String(seal(key, 'np-pair number', phoneRandom, pcRandom).readBigUInt64BE() % 1_000_000n).padStart(6, '0');

export const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && timingSafeEqual(a, b);
