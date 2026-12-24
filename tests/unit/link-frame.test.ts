import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FrameError,
  MAX_CHUNK,
  MAX_FRAME,
  MAX_MESSAGE,
  REKEY_AFTER_MS,
  SealedChannel,
  decodeFrame,
  decodeInner,
  encodeBytes,
  encodeFrame,
  encodeJson,
  handshakeFrame,
  readHandshakeFrame,
} from '../../electron/link/frame';
import { Handshake, generateKeyPair, keyPairFrom, linkPrologue, type KeyPair } from '../../electron/link/noise';

const PC_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const DEVICE = 'abcdefghijkl';

function pairedChannels(phone: KeyPair, pc: KeyPair, eA?: KeyPair, eB?: KeyPair, now?: () => number) {
  const a = new Handshake({
    pattern: 'KK',
    initiator: true,
    prologue: linkPrologue(PC_ID, DEVICE),
    s: phone,
    rs: pc.publicKey,
    e: eA,
  });
  const b = new Handshake({
    pattern: 'KK',
    initiator: false,
    prologue: linkPrologue(PC_ID, DEVICE),
    s: pc,
    rs: phone.publicKey,
    e: eB,
  });
  const m1 = handshakeFrame(a.writeMessage());
  b.readMessage(readHandshakeFrame(m1));
  const m2 = handshakeFrame(b.writeMessage(new TextEncoder().encode('{"ok":true}')));
  a.readMessage(readHandshakeFrame(m2));
  const x = a.result();
  const y = b.result();
  return {
    phone: new SealedChannel(x.send, x.receive, now),
    pc: new SealedChannel(y.send, y.receive, now),
    handshake: [m1, m2],
  };
}

describe('frames', () => {
  it('header round-trips, and a bad version, type or size is refused', () => {
    const f = encodeFrame(2, 7n, Uint8Array.of(1, 2, 3));
    expect(decodeFrame(f)).toEqual({ type: 2, counter: 7n, body: Uint8Array.of(1, 2, 3) });
    const badVersion = new Uint8Array(f);
    badVersion[0] = 2;
    expect(() => decodeFrame(badVersion)).toThrow(FrameError);
    const badType = new Uint8Array(f);
    badType[1] = 9;
    expect(() => decodeFrame(badType)).toThrow(FrameError);
    expect(() => decodeFrame(f.subarray(0, 9))).toThrow(FrameError);
    expect(() => encodeFrame(2, 0n, new Uint8Array(MAX_FRAME))).toThrow(FrameError);
  });

  it('a message longer than one frame spans several, each at most 65,535 bytes', () => {
    const { phone, pc } = pairedChannels(generateKeyPair(), generateKeyPair());
    const big = new Uint8Array(MAX_CHUNK * 2 + 10).map((_, i) => i % 251);
    const frames = phone.seal(big);
    expect(frames.length).toBe(3);
    for (const f of frames) expect(f.length).toBeLessThanOrEqual(MAX_FRAME);
    expect(pc.open(frames[0]!)).toBeNull();
    expect(pc.open(frames[1]!)).toBeNull();
    expect(Buffer.from(pc.open(frames[2]!) as Uint8Array).equals(Buffer.from(big))).toBe(true);
    // And back the other way.
    const [answer] = pc.seal(encodeJson({ id: 1, status: 200, body: { ok: true } }));
    expect(decodeInner(phone.open(answer!) as Uint8Array)).toEqual({
      kind: 'json',
      value: { id: 1, status: 200, body: { ok: true } },
    });
  });

  it('a dropped, replayed or reordered frame ends the session', () => {
    const drop = pairedChannels(generateKeyPair(), generateKeyPair());
    const [f1] = drop.phone.seal(Uint8Array.of(1));
    const [f2] = drop.phone.seal(Uint8Array.of(2));
    expect(() => drop.pc.open(f2!)).toThrow(/out of order/);
    // Closed now: even the right frame is refused.
    expect(() => drop.pc.open(f1!)).toThrow(FrameError);

    const replay = pairedChannels(generateKeyPair(), generateKeyPair());
    const [r1] = replay.phone.seal(Uint8Array.of(1));
    replay.pc.open(r1!);
    expect(() => replay.pc.open(r1!)).toThrow(/out of order/);
  });

  it('a flipped bit or a changed counter ends the session', () => {
    const s = pairedChannels(generateKeyPair(), generateKeyPair());
    const [f] = s.phone.seal(Uint8Array.of(1, 2, 3));
    const flipped = new Uint8Array(f!);
    flipped[flipped.length - 1]! ^= 0x80;
    expect(() => s.pc.open(flipped)).toThrow(FrameError);
    const t = pairedChannels(generateKeyPair(), generateKeyPair());
    const [g] = t.phone.seal(Uint8Array.of(1));
    const moved = new Uint8Array(g!);
    moved[9] = 1;
    expect(() => t.pc.open(moved)).toThrow(/out of order/);
  });

  it('a truncated frame ends the session', () => {
    const s = pairedChannels(generateKeyPair(), generateKeyPair());
    const [f] = s.phone.seal(Uint8Array.of(1, 2, 3));
    expect(() => s.pc.open(f!.subarray(0, f!.length - 5))).toThrow(FrameError);
  });

  it('a message over 256 KB is refused, sending and receiving', () => {
    const s = pairedChannels(generateKeyPair(), generateKeyPair());
    expect(() => s.phone.seal(new Uint8Array(MAX_MESSAGE + 1))).toThrow(/too long/);
    // A sender that keeps saying "more follows" is cut off once the pieces pass the cap.
    const phone = generateKeyPair();
    const pc = generateKeyPair();
    const a = new Handshake({
      pattern: 'KK',
      initiator: true,
      prologue: linkPrologue(PC_ID, DEVICE),
      s: phone,
      rs: pc.publicKey,
    });
    const b = new Handshake({
      pattern: 'KK',
      initiator: false,
      prologue: linkPrologue(PC_ID, DEVICE),
      s: pc,
      rs: phone.publicKey,
    });
    b.readMessage(a.writeMessage());
    a.readMessage(b.writeMessage());
    const send = a.result().send;
    const receiver = new SealedChannel(b.result().send, b.result().receive);
    const more = () =>
      encodeFrame(
        2,
        send.nonce,
        send.encrypt(new Uint8Array(0), new Uint8Array(MAX_CHUNK + 1).fill(0, 0, 1).fill(1, 0, 1)),
      );
    const pieces = Math.floor(MAX_MESSAGE / MAX_CHUNK);
    for (let i = 0; i < pieces; i++) expect(receiver.open(more())).toBeNull();
    expect(() => receiver.open(more())).toThrow(/too long/);
  });

  it('a close frame is sealed and ends the session at both ends', () => {
    const s = pairedChannels(generateKeyPair(), generateKeyPair());
    expect(s.pc.open(s.phone.sealClose())).toBe('closed');
    expect(() => s.phone.seal(Uint8Array.of(1))).toThrow(/closed/);
    expect(() => s.pc.open(encodeFrame(2, 1n, new Uint8Array(17)))).toThrow(/closed/);
  });

  it('asks for fresh keys after 24 hours', () => {
    let t = 1_000;
    const s = pairedChannels(generateKeyPair(), generateKeyPair(), undefined, undefined, () => t);
    expect(s.phone.needsRekey()).toBe(false);
    t += REKEY_AFTER_MS;
    expect(s.phone.needsRekey()).toBe(true);
  });

  it('inner messages: JSON, and raw byte pieces with a 32-bit id and an end flag', () => {
    expect(decodeInner(encodeJson({ since: 4 }))).toEqual({ kind: 'json', value: { since: 4 } });
    expect(decodeInner(encodeBytes(0xfeedbeef, true, Uint8Array.of(9, 8)))).toEqual({
      kind: 'bytes',
      id: 0xfeedbeef,
      last: true,
      data: Uint8Array.of(9, 8),
    });
    expect(() => decodeInner(Uint8Array.of(7))).toThrow(FrameError);
    expect(() => decodeInner(Uint8Array.of(0, 0xff))).toThrow(FrameError);
    expect(() => encodeBytes(-1, false, new Uint8Array(0))).toThrow(FrameError);
  });
});

// The bytes both apps must produce from fixed keys (design doc section 5, "Proving the two sides
// match"). The phone app's suite reads the same file. UPDATE_LINK_VECTORS=1 rewrites it.
describe('link vectors', () => {
  const file = path.join(__dirname, '..', 'fixtures', 'link-vectors.json');
  const key = (b: number) => keyPairFrom(new Uint8Array(32).fill(b));
  const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

  it('fixed keys give the recorded handshake frames and data frames', () => {
    const phone = key(1);
    const pc = key(2);
    const s = pairedChannels(phone, pc, key(3), key(4));
    const call = s.phone.seal(encodeJson({ id: 1, method: 'GET', path: '/api/v1/chats' }));
    const answer = s.pc.seal(encodeJson({ id: 1, status: 200, body: { ok: true, data: [] } }));
    const piece = s.phone.seal(encodeBytes(7, true, Uint8Array.of(0xff, 0xd8, 0xff)));
    const got = {
      about:
        'Noise_KK_25519_ChaChaPoly_SHA256 with the link prologue; private keys are 32 bytes of 01, 02 (identity: phone, PC) and 03, 04 (one-time: phone, PC).',
      pcId: PC_ID,
      deviceId: DEVICE,
      prologue: hex(linkPrologue(PC_ID, DEVICE)),
      phoneStatic: '01'.repeat(32),
      pcStatic: '02'.repeat(32),
      phoneEphemeral: '03'.repeat(32),
      pcEphemeral: '04'.repeat(32),
      handshake: s.handshake.map(hex),
      phoneToPc: [...call, ...piece].map(hex),
      pcToPhone: answer.map(hex),
    };
    if (process.env.UPDATE_LINK_VECTORS === '1' || !existsSync(file))
      writeFileSync(file, `${JSON.stringify(got, null, 2)}\n`);
    expect(got).toEqual(JSON.parse(readFileSync(file, 'utf8')));
  });
});
