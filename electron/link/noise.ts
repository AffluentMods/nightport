// The Noise handshake for the phone link over a relay (design doc, section 5): the KK pattern for a
// paired phone and PC, IK for first contact at pairing, suite 25519_ChaChaPoly_SHA256. Written to
// the Noise specification (revision 34) on node:crypto, and checked against published test vectors
// (tests/fixtures/noise-vectors.json). The phone app has the same in Dart. Pure, no Electron.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  type KeyObject,
} from 'node:crypto';

export const DHLEN = 32;
const HASHLEN = 32;
const TAGLEN = 16;
/** The largest Noise message (handshake or transport), tag included. */
export const MAX_NOISE_MESSAGE = 65_535;
/** A cipher's nonce may not reach 2^64 - 1 (reserved); a session rekeys long before (frame.ts). */
const MAX_NONCE = 2n ** 64n - 2n;

export class NoiseError extends Error {}

// ---- X25519 on raw 32-byte keys (Node wants them in their DER wrappers) ----

const PKCS8_X25519 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const SPKI_X25519 = Buffer.from('302a300506032b656e032100', 'hex');

const privateKeyOf = (raw: Uint8Array): KeyObject =>
  createPrivateKey({ key: Buffer.concat([PKCS8_X25519, raw]), format: 'der', type: 'pkcs8' });
const publicKeyOf = (raw: Uint8Array): KeyObject =>
  createPublicKey({ key: Buffer.concat([SPKI_X25519, raw]), format: 'der', type: 'spki' });

export interface KeyPair {
  /** 32 raw bytes. */
  privateKey: Uint8Array;
  /** 32 raw bytes. */
  publicKey: Uint8Array;
}

/** The public half of a raw private key. */
export function publicFromPrivate(privateKey: Uint8Array): Uint8Array {
  const der = createPublicKey(privateKeyOf(privateKey)).export({ format: 'der', type: 'spki' });
  return new Uint8Array(der.subarray(der.length - DHLEN));
}

export function keyPairFrom(privateKey: Uint8Array): KeyPair {
  if (privateKey.length !== DHLEN) throw new NoiseError('A private key is 32 bytes.');
  return { privateKey: new Uint8Array(privateKey), publicKey: publicFromPrivate(privateKey) };
}

export function generateKeyPair(): KeyPair {
  const { privateKey } = generateKeyPairSync('x25519');
  const der = privateKey.export({ format: 'der', type: 'pkcs8' });
  return keyPairFrom(new Uint8Array(der.subarray(der.length - DHLEN)));
}

/** X25519. An all-zero result (a low-order public key) is refused, never used as a key. */
export function dh(own: KeyPair, theirs: Uint8Array): Uint8Array {
  if (theirs.length !== DHLEN) throw new NoiseError('A public key is 32 bytes.');
  let out: Buffer;
  try {
    out = diffieHellman({ privateKey: privateKeyOf(own.privateKey), publicKey: publicKeyOf(theirs) });
  } catch {
    throw new NoiseError('That public key is not usable.');
  }
  if (out.every((b) => b === 0)) throw new NoiseError('That public key gives an all-zero shared secret.');
  return new Uint8Array(out);
}

// ---- Hash and HKDF (the Noise kind: HMAC-SHA256 chained) ----

const sha256 = (...parts: Uint8Array[]) => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return new Uint8Array(h.digest());
};
const hmac = (key: Uint8Array, ...parts: Uint8Array[]) => {
  const h = createHmac('sha256', key);
  for (const p of parts) h.update(p);
  return new Uint8Array(h.digest());
};

function hkdf(ck: Uint8Array, ikm: Uint8Array): [Uint8Array, Uint8Array] {
  const temp = hmac(ck, ikm);
  const out1 = hmac(temp, Uint8Array.of(1));
  const out2 = hmac(temp, out1, Uint8Array.of(2));
  return [out1, out2];
}

// ---- CipherState ----

/** ChaCha20-Poly1305 nonce: four zero bytes, then the counter as 64-bit little-endian. */
function nonceOf(n: bigint): Buffer {
  const nonce = Buffer.alloc(12);
  nonce.writeBigUInt64LE(n, 4);
  return nonce;
}

export function encryptWith(k: Uint8Array, n: bigint, ad: Uint8Array, plaintext: Uint8Array): Uint8Array {
  const c = createCipheriv('chacha20-poly1305', k, nonceOf(n), { authTagLength: TAGLEN });
  c.setAAD(ad, { plaintextLength: plaintext.length });
  const body = Buffer.concat([c.update(plaintext), c.final()]);
  return new Uint8Array(Buffer.concat([body, c.getAuthTag()]));
}

export function decryptWith(k: Uint8Array, n: bigint, ad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
  if (ciphertext.length < TAGLEN) throw new NoiseError('A sealed message is too short.');
  const d = createDecipheriv('chacha20-poly1305', k, nonceOf(n), { authTagLength: TAGLEN });
  d.setAAD(ad, { plaintextLength: ciphertext.length - TAGLEN });
  d.setAuthTag(ciphertext.subarray(ciphertext.length - TAGLEN));
  try {
    return new Uint8Array(Buffer.concat([d.update(ciphertext.subarray(0, ciphertext.length - TAGLEN)), d.final()]));
  } catch {
    throw new NoiseError('A sealed message did not open.');
  }
}

/** One direction's key and counter. The counter is the nonce: never random, never reused. */
export class CipherState {
  private n = 0n;
  constructor(private k: Uint8Array | null = null) {}

  hasKey(): boolean {
    return this.k !== null;
  }
  /** The next nonce this cipher uses (frame.ts puts it in each frame's header). */
  get nonce(): bigint {
    return this.n;
  }

  encrypt(ad: Uint8Array, plaintext: Uint8Array): Uint8Array {
    if (!this.k) return new Uint8Array(plaintext);
    if (this.n > MAX_NONCE) throw new NoiseError('This session has used every nonce; reconnect.');
    const out = encryptWith(this.k, this.n, ad, plaintext);
    this.n++;
    return out;
  }

  decrypt(ad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
    if (!this.k) return new Uint8Array(ciphertext);
    if (this.n > MAX_NONCE) throw new NoiseError('This session has used every nonce; reconnect.');
    const out = decryptWith(this.k, this.n, ad, ciphertext);
    // Only a message that opened moves the counter.
    this.n++;
    return out;
  }
}

// ---- SymmetricState ----

class SymmetricState {
  ck: Uint8Array;
  h: Uint8Array;
  cipher = new CipherState();

  constructor(protocolName: string) {
    const name = new TextEncoder().encode(protocolName);
    this.h = name.length <= HASHLEN ? Uint8Array.from({ length: HASHLEN }, (_, i) => name[i] ?? 0) : sha256(name);
    this.ck = new Uint8Array(this.h);
  }

  mixKey(ikm: Uint8Array): void {
    const [ck, k] = hkdf(this.ck, ikm);
    this.ck = ck;
    this.cipher = new CipherState(k);
  }

  mixHash(data: Uint8Array): void {
    this.h = sha256(this.h, data);
  }

  encryptAndHash(plaintext: Uint8Array): Uint8Array {
    const c = this.cipher.encrypt(this.h, plaintext);
    this.mixHash(c);
    return c;
  }

  decryptAndHash(ciphertext: Uint8Array): Uint8Array {
    const p = this.cipher.decrypt(this.h, ciphertext);
    this.mixHash(ciphertext);
    return p;
  }

  split(): [CipherState, CipherState] {
    const [k1, k2] = hkdf(this.ck, new Uint8Array(0));
    return [new CipherState(k1), new CipherState(k2)];
  }
}

// ---- Patterns ----

type Token = 'e' | 's' | 'ee' | 'es' | 'se' | 'ss';

interface Pattern {
  /** Pre-messages: the initiator's, then the responder's (only 's' here). */
  pre: { initiator: Token[]; responder: Token[] };
  messages: Token[][];
}

export const PATTERNS = {
  /** Both sides know each other's identity key: a paired phone and its PC. */
  KK: {
    pre: { initiator: ['s'], responder: ['s'] },
    messages: [
      ['e', 'es', 'ss'],
      ['e', 'ee', 'se'],
    ],
  },
  /** The phone knows the PC's key (from the QR) and sends its own sealed: first contact. */
  IK: {
    pre: { initiator: [], responder: ['s'] },
    messages: [
      ['e', 'es', 's', 'ss'],
      ['e', 'ee', 'se'],
    ],
  },
} satisfies Record<string, Pattern>;

export type PatternName = keyof typeof PATTERNS;

export const protocolName = (p: PatternName) => `Noise_${p}_25519_ChaChaPoly_SHA256`;

export interface HandshakeOptions {
  pattern: PatternName;
  initiator: boolean;
  prologue: Uint8Array;
  /** Our identity key. */
  s: KeyPair;
  /** Their identity key, when the pattern says we know it beforehand. */
  rs?: Uint8Array;
  /** Tests only: a fixed one-time key, to match published vectors. */
  e?: KeyPair;
}

export interface HandshakeResult {
  /** The cipher for what we send, and the one for what we receive. */
  send: CipherState;
  receive: CipherState;
  /** The other side's identity key, as the handshake proved it. */
  remoteStatic: Uint8Array;
  /** The transcript hash (channel binding). */
  handshakeHash: Uint8Array;
}

/** One side of a handshake: write and read messages in turn, then take the two ciphers. */
export class Handshake {
  private readonly ss: SymmetricState;
  private readonly pattern: Pattern;
  private readonly initiator: boolean;
  private readonly s: KeyPair;
  private e: KeyPair | null = null;
  private rs: Uint8Array | null;
  private re: Uint8Array | null = null;
  private readonly fixedE: KeyPair | null;
  private step = 0;
  private done: HandshakeResult | null = null;

  constructor(o: HandshakeOptions) {
    this.pattern = PATTERNS[o.pattern];
    this.initiator = o.initiator;
    this.s = o.s;
    this.rs = o.rs ? new Uint8Array(o.rs) : null;
    this.fixedE = o.e ?? null;
    this.ss = new SymmetricState(protocolName(o.pattern));
    this.ss.mixHash(o.prologue);
    const needsRs = o.initiator ? this.pattern.pre.responder.length > 0 : this.pattern.pre.initiator.length > 0;
    if (needsRs && !this.rs) throw new NoiseError("This pattern needs the other side's identity key.");
    // Pre-messages: the initiator's keys, then the responder's.
    const initiatorStatic = o.initiator ? this.s.publicKey : this.rs;
    const responderStatic = o.initiator ? this.rs : this.s.publicKey;
    for (const t of this.pattern.pre.initiator) if (t === 's') this.ss.mixHash(initiatorStatic!);
    for (const t of this.pattern.pre.responder) if (t === 's') this.ss.mixHash(responderStatic!);
  }

  /** Whose turn: true when this side writes the next message. */
  get myTurn(): boolean {
    return !this.done && (this.step % 2 === 0) === this.initiator;
  }
  get finished(): boolean {
    return this.done !== null;
  }

  private dhFor(token: 'ee' | 'es' | 'se' | 'ss'): Uint8Array {
    // The first letter is the initiator's key, the second the responder's.
    const [a, b] = token.split('') as ('e' | 's')[];
    const mine = this.initiator ? a : b;
    const theirs = this.initiator ? b : a;
    const own = mine === 'e' ? this.e : this.s;
    const other = theirs === 'e' ? this.re : this.rs;
    if (!own || !other) throw new NoiseError('A key the handshake needs is missing.');
    return dh(own, other);
  }

  writeMessage(payload: Uint8Array = new Uint8Array(0)): Uint8Array {
    if (!this.myTurn) throw new NoiseError("Not this side's turn to write.");
    const out: Uint8Array[] = [];
    for (const t of this.pattern.messages[this.step]!) {
      if (t === 'e') {
        this.e = this.fixedE ?? generateKeyPair();
        out.push(this.e.publicKey);
        this.ss.mixHash(this.e.publicKey);
      } else if (t === 's') {
        out.push(this.ss.encryptAndHash(this.s.publicKey));
      } else this.ss.mixKey(this.dhFor(t));
    }
    out.push(this.ss.encryptAndHash(payload));
    const msg = concat(out);
    if (msg.length > MAX_NOISE_MESSAGE) throw new NoiseError('A handshake message is too long.');
    this.advance();
    return msg;
  }

  readMessage(message: Uint8Array): Uint8Array {
    if (this.done || this.myTurn) throw new NoiseError("Not this side's turn to read.");
    if (message.length > MAX_NOISE_MESSAGE) throw new NoiseError('A handshake message is too long.');
    let at = 0;
    const take = (n: number) => {
      if (at + n > message.length) throw new NoiseError('A handshake message is too short.');
      const part = message.subarray(at, at + n);
      at += n;
      return part;
    };
    for (const t of this.pattern.messages[this.step]!) {
      if (t === 'e') {
        this.re = new Uint8Array(take(DHLEN));
        this.ss.mixHash(this.re);
      } else if (t === 's') {
        const len = this.ss.cipher.hasKey() ? DHLEN + TAGLEN : DHLEN;
        this.rs = this.ss.decryptAndHash(take(len));
      } else this.ss.mixKey(this.dhFor(t));
    }
    const payload = this.ss.decryptAndHash(message.subarray(at));
    this.advance();
    return payload;
  }

  private advance(): void {
    this.step++;
    if (this.step < this.pattern.messages.length) return;
    const [c1, c2] = this.ss.split();
    this.done = {
      send: this.initiator ? c1 : c2,
      receive: this.initiator ? c2 : c1,
      remoteStatic: new Uint8Array(this.rs!),
      handshakeHash: new Uint8Array(this.ss.h),
    };
  }

  result(): HandshakeResult {
    if (!this.done) throw new NoiseError('The handshake has not finished.');
    return this.done;
  }
}

/** The prologue both sides bind into the handshake: "nightport-link-v1" || pcId || deviceId. */
export function linkPrologue(pcId: string, deviceId: string | null): Uint8Array {
  if (!/^[0-9a-f-]{36}$/i.test(pcId)) throw new NoiseError('A PC id is 36 characters.');
  const device = deviceId === null ? new Uint8Array(12) : new TextEncoder().encode(deviceId);
  if (device.length !== 12) throw new NoiseError('A device id is 12 characters.');
  return concat([new TextEncoder().encode('nightport-link-v1'), new TextEncoder().encode(pcId), device]);
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
