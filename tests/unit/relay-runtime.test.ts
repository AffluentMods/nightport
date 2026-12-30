// The phone link's cipher (electron/link/relay-aead.ts): the published RFC 8439 vectors, the same bytes as
// Node's own cipher, and what happens to a message that isn't right. tests/qa/relay-runtime runs the same
// link in Electron's main process, where Node's cipher doesn't exist.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FrameError, MAX_CHUNK, SealedChannel } from '../../electron/link/frame';
import { CipherState, NoiseError, decryptWith, encryptWith } from '../../electron/link/noise';
import { AEAD_TAG, openAead, sealAead } from '../../electron/link/relay-aead';

const hex = (s: string) => new Uint8Array(Buffer.from(s.replace(/\s/g, ''), 'hex'));
const none = new Uint8Array(0);

const nodeSeal = (key: Uint8Array, nonce: Uint8Array, ad: Uint8Array, text: Uint8Array) => {
  const c = createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
  c.setAAD(ad, { plaintextLength: text.length });
  return new Uint8Array(Buffer.concat([c.update(text), c.final(), c.getAuthTag()]));
};
const nodeOpen = (key: Uint8Array, nonce: Uint8Array, ad: Uint8Array, sealed: Uint8Array) => {
  const d = createDecipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
  d.setAAD(ad, { plaintextLength: sealed.length - 16 });
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  return new Uint8Array(Buffer.concat([d.update(sealed.subarray(0, sealed.length - 16)), d.final()]));
};

// RFC 8439, section 2.8.2.
const RFC = {
  key: hex('808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f'),
  nonce: hex('070000004041424344454647'),
  ad: hex('50515253c0c1c2c3c4c5c6c7'),
  text: new TextEncoder().encode(
    "Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.",
  ),
  sealed: hex(`d31a8d34648e60db7b86afbc53ef7ec2 a4aded51296e08fea9e2b5a736ee62d6
    3dbea45e8ca9671282fafb69da92728b 1a71de0a9e060b2905d6a5b67ecd3b36
    92ddbd7f2d778b8c9803aee328091b58 fab324e4fad675945585808b4831d7bc
    3ff4def08e4b7a9de576d26586cec64b 6116 1ae10b594f09e26a7e902ecbd0600691`),
};

describe("the phone link's cipher", () => {
  it('gives the bytes of RFC 8439, and reads them back', () => {
    expect(sealAead(RFC.key, RFC.nonce, RFC.ad, RFC.text)).toEqual(RFC.sealed);
    expect(openAead(RFC.key, RFC.nonce, RFC.ad, RFC.sealed)).toEqual(RFC.text);
  });

  it("gives the same bytes as Node's own cipher at every size that matters, both ways", () => {
    const sizes = [...Array.from({ length: 130 }, (_, i) => i), 255, 256, 257, 4096, 65_508, 65_535, 256 * 1024];
    for (const size of sizes)
      for (const adSize of [0, 1, 16, 32]) {
        const [key, nonce, ad, text] = [32, 12, adSize, size].map((n) => new Uint8Array(randomBytes(n)));
        const sealed = sealAead(key!, nonce!, ad!, text!);
        expect(Buffer.compare(sealed, nodeSeal(key!, nonce!, ad!, text!)), `${size}/${adSize}`).toBe(0);
        expect(Buffer.compare(nodeOpen(key!, nonce!, ad!, sealed), text!)).toBe(0);
        expect(Buffer.compare(openAead(key!, nonce!, ad!, sealed)!, text!)).toBe(0);
      }
  });

  it('takes parts of a larger buffer, and changes nothing it is given', () => {
    // As they come from a socket: views at odd places in one shared block.
    const block = Buffer.alloc(400, 7);
    const at = (from: number, bytes: Uint8Array) => {
      block.set(bytes, from);
      return block.subarray(from, from + bytes.length);
    };
    const [key, nonce, ad, sealed] = [at(1, RFC.key), at(35, RFC.nonce), at(49, RFC.ad), at(67, RFC.sealed)];
    const before = Buffer.from(block);
    const text = openAead(key!, nonce!, ad!, sealed!)!;
    expect(text).toEqual(RFC.text);
    expect(sealAead(key!, nonce!, ad!, text)).toEqual(RFC.sealed);
    expect(block.equals(before)).toBe(true);
  });

  it('opens nothing that was changed: a byte, the tag, the data beside it, the key, the nonce, its length', () => {
    const flip = (b: Uint8Array, i: number) => b.map((x, j) => (j === i ? x ^ 1 : x));
    for (let i = 0; i < RFC.sealed.length; i++)
      expect(openAead(RFC.key, RFC.nonce, RFC.ad, flip(RFC.sealed, i)), `byte ${i}`).toBeNull();
    expect(openAead(flip(RFC.key, 0), RFC.nonce, RFC.ad, RFC.sealed)).toBeNull();
    expect(openAead(RFC.key, flip(RFC.nonce, 11), RFC.ad, RFC.sealed)).toBeNull();
    expect(openAead(RFC.key, RFC.nonce, flip(RFC.ad, 0), RFC.sealed)).toBeNull();
    expect(openAead(RFC.key, RFC.nonce, none, RFC.sealed)).toBeNull();
    for (const n of [0, 1, AEAD_TAG - 1, AEAD_TAG, RFC.sealed.length - 1])
      expect(openAead(RFC.key, RFC.nonce, RFC.ad, RFC.sealed.subarray(0, n)), `${n} bytes`).toBeNull();
  });

  it('refuses a key or nonce of another size, as before', () => {
    for (const n of [0, 16, 31, 33]) {
      expect(() => sealAead(new Uint8Array(n), RFC.nonce, none, none)).toThrow(RangeError);
      expect(() => openAead(new Uint8Array(n), RFC.nonce, none, RFC.sealed)).toThrow(RangeError);
    }
    for (const n of [0, 8, 24]) expect(() => sealAead(RFC.key, new Uint8Array(n), none, none)).toThrow(RangeError);
  });

  it('keeps the errors of the link: a NoiseError, a counter that stays, and a session that ends', () => {
    expect(() => decryptWith(RFC.key, 0n, none, new Uint8Array(15))).toThrow(/too short/);
    const sealed = encryptWith(RFC.key, 0n, none, RFC.text);
    expect(Buffer.from(sealed).equals(nodeSeal(RFC.key, new Uint8Array(12), none, RFC.text))).toBe(true);
    const cipher = new CipherState(RFC.key);
    expect(() => cipher.decrypt(Uint8Array.of(1), sealed)).toThrow(NoiseError);
    expect(cipher.nonce).toBe(0n);
    expect(cipher.decrypt(none, sealed)).toEqual(RFC.text);
    expect(cipher.nonce).toBe(1n);

    const pc = new SealedChannel(new CipherState(RFC.key), new CipherState(RFC.key));
    const phone = new SealedChannel(new CipherState(RFC.key), new CipherState(RFC.key));
    const frames = phone.seal(new Uint8Array(randomBytes(MAX_CHUNK + 5)));
    expect(frames).toHaveLength(2);
    expect(pc.open(frames[0]!)).toBeNull();
    frames[1]![12]! ^= 1;
    expect(() => pc.open(frames[1]!)).toThrow(FrameError);
    expect(() => pc.open(frames[1]!)).toThrow(/closed/);
  });

  it('is pinned to the one version that was checked', () => {
    const root = path.join(__dirname, '..', '..');
    const read = (f: string) => JSON.parse(readFileSync(path.join(root, f), 'utf8'));
    expect(read('package.json').dependencies['@noble/ciphers']).toBe('2.5.0');
    expect(read('package-lock.json').packages['node_modules/@noble/ciphers']).toMatchObject({
      version: '2.5.0',
      license: 'MIT',
    });
  });
});
