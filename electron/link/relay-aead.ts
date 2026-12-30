// ChaCha20-Poly1305 (RFC 8439) for the phone link's sealed channel. Electron's main process is built on
// BoringSSL and node:crypto has no `chacha20-poly1305` there, so it comes from @noble/ciphers: plain
// JavaScript, no dependencies, MIT. Plain Node uses the same code, so the tests run what the app ships.
//
// The version is pinned exactly (2.5.0). What was audited: Cure53, July and August 2024, every module of
// noble-ciphers at tag 0.6.0 (the project calls it the audit of 1.0.0); no finding was about ChaCha20 or
// Poly1305. Later releases, Poly1305's faster code in 2.5.0 among them, have had no audit from outside.
// Report: https://github.com/paulmillr/noble-ciphers/tree/main/audit. Before a new version:
// tests/unit/relay-runtime.test.ts and tests/qa/relay-runtime.
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';

const KEY = 32;
const NONCE = 12;
/** The tag at the end of every sealed message. */
export const AEAD_TAG = 16;

function check(key: Uint8Array, nonce: Uint8Array): void {
  if (key.length !== KEY) throw new RangeError('Invalid key length');
  if (nonce.length !== NONCE) throw new RangeError('Invalid nonce length');
}

/** The ciphertext with its tag at the end. */
export function sealAead(key: Uint8Array, nonce: Uint8Array, ad: Uint8Array, plaintext: Uint8Array): Uint8Array {
  check(key, nonce);
  return chacha20poly1305(key, nonce, ad).encrypt(plaintext);
}

/** The plaintext, or null when the message, its tag, the associated data, the key or the nonce isn't right. */
export function openAead(key: Uint8Array, nonce: Uint8Array, ad: Uint8Array, sealed: Uint8Array): Uint8Array | null {
  check(key, nonce);
  if (sealed.length < AEAD_TAG) return null;
  try {
    return chacha20poly1305(key, nonce, ad).decrypt(sealed);
  } catch {
    return null;
  }
}
