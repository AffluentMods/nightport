import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CipherState,
  Handshake,
  NoiseError,
  dh,
  generateKeyPair,
  keyPairFrom,
  linkPrologue,
  type PatternName,
} from '../../electron/link/noise';

// Published Noise test vectors (the cacophony set, KK and IK with 25519_ChaChaPoly_SHA256), kept in
// tests/fixtures/noise-vectors.json. The phone app's Dart suite runs the same file.
interface Vector {
  protocol_name: string;
  init_prologue: string;
  init_static: string;
  init_ephemeral: string;
  init_remote_static?: string;
  resp_prologue: string;
  resp_static: string;
  resp_ephemeral: string;
  resp_remote_static?: string;
  handshake_hash: string;
  messages: { payload: string; ciphertext: string }[];
}

const VECTORS = JSON.parse(
  readFileSync(path.join(__dirname, '..', 'fixtures', 'noise-vectors.json'), 'utf8'),
) as Vector[];
const hex = (s: string) => new Uint8Array(Buffer.from(s, 'hex'));
const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('Noise vectors', () => {
  it('has the KK and IK vectors', () => {
    expect(VECTORS.map((v) => v.protocol_name).sort()).toEqual([
      'Noise_IK_25519_ChaChaPoly_SHA256',
      'Noise_KK_25519_ChaChaPoly_SHA256',
    ]);
  });

  for (const v of VECTORS) {
    it(`${v.protocol_name}: every handshake and transport message matches, both ways`, () => {
      const pattern = v.protocol_name.split('_')[1] as PatternName;
      const init = new Handshake({
        pattern,
        initiator: true,
        prologue: hex(v.init_prologue),
        s: keyPairFrom(hex(v.init_static)),
        rs: v.init_remote_static ? hex(v.init_remote_static) : undefined,
        e: keyPairFrom(hex(v.init_ephemeral)),
      });
      const resp = new Handshake({
        pattern,
        initiator: false,
        prologue: hex(v.resp_prologue),
        s: keyPairFrom(hex(v.resp_static)),
        rs: v.resp_remote_static ? hex(v.resp_remote_static) : undefined,
        e: keyPairFrom(hex(v.resp_ephemeral)),
      });
      let i = 0;
      // Handshake: initiator, then responder.
      for (; !init.finished; i++) {
        const m = v.messages[i]!;
        const [writer, reader] = i % 2 === 0 ? [init, resp] : [resp, init];
        const sent = writer.writeMessage(hex(m.payload));
        expect(toHex(sent)).toBe(m.ciphertext);
        expect(toHex(reader.readMessage(sent))).toBe(m.payload);
      }
      expect(resp.finished).toBe(true);
      const a = init.result();
      const b = resp.result();
      expect(toHex(a.handshakeHash)).toBe(v.handshake_hash);
      expect(toHex(b.handshakeHash)).toBe(v.handshake_hash);
      expect(toHex(a.remoteStatic)).toBe(toHex(keyPairFrom(hex(v.resp_static)).publicKey));
      expect(toHex(b.remoteStatic)).toBe(toHex(keyPairFrom(hex(v.init_static)).publicKey));
      // Transport: still alternating, initiator first.
      for (; i < v.messages.length; i++) {
        const m = v.messages[i]!;
        const [send, receive] = i % 2 === 0 ? [a.send, b.receive] : [b.send, a.receive];
        const sealed = send.encrypt(new Uint8Array(0), hex(m.payload));
        expect(toHex(sealed)).toBe(m.ciphertext);
        expect(toHex(receive.decrypt(new Uint8Array(0), sealed))).toBe(m.payload);
      }
    });
  }
});

describe('Noise, failing closed', () => {
  const pc = generateKeyPair();
  const phone = generateKeyPair();
  const pcId = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const kk = (prologueDevice: string, rsForPc = phone.publicKey) => ({
    phone: new Handshake({
      pattern: 'KK',
      initiator: true,
      prologue: linkPrologue(pcId, 'abcdefghijkl'),
      s: phone,
      rs: pc.publicKey,
    }),
    pc: new Handshake({
      pattern: 'KK',
      initiator: false,
      prologue: linkPrologue(pcId, prologueDevice),
      s: pc,
      rs: rsForPc,
    }),
  });

  it('a paired phone and PC agree, and sealed data opens only once, in order', () => {
    const { phone: a, pc: b } = kk('abcdefghijkl');
    b.readMessage(a.writeMessage());
    expect(new TextDecoder().decode(a.readMessage(b.writeMessage(new TextEncoder().encode('{"ok":true}'))))).toBe(
      '{"ok":true}',
    );
    const x = a.result();
    const y = b.result();
    const one = x.send.encrypt(new Uint8Array(0), Uint8Array.of(1));
    const two = x.send.encrypt(new Uint8Array(0), Uint8Array.of(2));
    // Out of order: the second can't open where the first is expected.
    expect(() => y.receive.decrypt(new Uint8Array(0), two)).toThrow(NoiseError);
    expect([...y.receive.decrypt(new Uint8Array(0), one)]).toEqual([1]);
    expect([...y.receive.decrypt(new Uint8Array(0), two)]).toEqual([2]);
    // Replayed: the counter has moved on.
    expect(() => y.receive.decrypt(new Uint8Array(0), one)).toThrow(NoiseError);
  });

  it('a different prologue fails the handshake', () => {
    const { phone: a, pc: b } = kk('zzzzzzzzzzzz');
    expect(() => b.readMessage(a.writeMessage())).toThrow(NoiseError);
  });

  it('a PC expecting another phone fails the handshake', () => {
    const { phone: a, pc: b } = kk('abcdefghijkl', generateKeyPair().publicKey);
    expect(() => b.readMessage(a.writeMessage())).toThrow(NoiseError);
  });

  it('a flipped bit or a cut message fails', () => {
    const { phone: a, pc: b } = kk('abcdefghijkl');
    const m = a.writeMessage();
    const flipped = new Uint8Array(m);
    flipped[flipped.length - 1]! ^= 1;
    expect(() => b.readMessage(flipped)).toThrow(NoiseError);
    const { phone: c, pc: d } = kk('abcdefghijkl');
    expect(() => d.readMessage(c.writeMessage().subarray(0, 20))).toThrow(NoiseError);
  });

  it('first contact (IK) carries the phone key sealed, and the PC learns it', () => {
    const phoneNew = generateKeyPair();
    const a = new Handshake({
      pattern: 'IK',
      initiator: true,
      prologue: linkPrologue(pcId, null),
      s: phoneNew,
      rs: pc.publicKey,
    });
    const b = new Handshake({ pattern: 'IK', initiator: false, prologue: linkPrologue(pcId, null), s: pc });
    const first = a.writeMessage(new TextEncoder().encode('{"token":"t"}'));
    // The phone's key is not in the clear.
    expect(Buffer.from(first).includes(Buffer.from(phoneNew.publicKey))).toBe(false);
    b.readMessage(first);
    a.readMessage(b.writeMessage());
    expect(Buffer.from(b.result().remoteStatic).equals(Buffer.from(phoneNew.publicKey))).toBe(true);
  });

  it('a low-order public key (all-zero shared secret) is refused', () => {
    expect(() => dh(generateKeyPair(), new Uint8Array(32))).toThrow(/all-zero|not usable/);
    const one = new Uint8Array(32);
    one[0] = 1;
    expect(() => dh(generateKeyPair(), one)).toThrow(/all-zero|not usable/);
  });

  it('a cipher with no key passes bytes through (the first handshake steps only)', () => {
    expect([...new CipherState().encrypt(new Uint8Array(0), Uint8Array.of(7))]).toEqual([7]);
  });

  it('prologue ids must be the right length', () => {
    expect(() => linkPrologue('short', null)).toThrow(NoiseError);
    expect(() => linkPrologue(pcId, 'short')).toThrow(NoiseError);
  });
});
