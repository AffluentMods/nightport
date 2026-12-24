// Frames and inner messages for the phone link over a relay (design doc, sections 5 and 6). A frame
// is a 10-byte header and a sealed body; the header's counter must be exactly the receiving
// cipher's next nonce, so a dropped, replayed or reordered frame closes the session. An inner
// message (a call, an answer, an event, a piece of a file) may span several frames. Pure.
import { type CipherState, NoiseError, concat } from './noise';

export const FRAME_VERSION = 0x01;
export const FRAME_HANDSHAKE = 0x01;
export const FRAME_DATA = 0x02;
export const FRAME_CLOSE = 0x03;

const HEADER = 10;
const TAG = 16;
/** One frame, header and tag included. */
export const MAX_FRAME = 65_535;
/** Plaintext in one data frame: what fits, less the byte that says whether more follows. */
export const MAX_CHUNK = MAX_FRAME - HEADER - TAG - 1;
/** One inner message (the link's existing limit for one event). */
export const MAX_MESSAGE = 256 * 1024;
/** A session reconnects (fresh keys) after this many frames in one direction, or after REKEY_AFTER_MS. */
export const REKEY_FRAMES = 2 ** 24;
export const REKEY_AFTER_MS = 24 * 60 * 60 * 1000;

const END = 0;
const MORE = 1;

/** Anything wrong with a frame: the session closes. */
export class FrameError extends Error {}

export interface Frame {
  type: number;
  counter: bigint;
  body: Uint8Array;
}

export function encodeFrame(type: number, counter: bigint, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(HEADER + body.length);
  if (out.length > MAX_FRAME) throw new FrameError('A frame is too long.');
  out[0] = FRAME_VERSION;
  out[1] = type;
  new DataView(out.buffer).setBigUint64(2, counter, false);
  out.set(body, HEADER);
  return out;
}

export function decodeFrame(bytes: Uint8Array): Frame {
  if (bytes.length < HEADER) throw new FrameError('A frame is too short.');
  if (bytes.length > MAX_FRAME) throw new FrameError('A frame is too long.');
  if (bytes[0] !== FRAME_VERSION) throw new FrameError('Unknown frame version.');
  const type = bytes[1]!;
  if (type !== FRAME_HANDSHAKE && type !== FRAME_DATA && type !== FRAME_CLOSE)
    throw new FrameError('Unknown frame type.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { type, counter: view.getBigUint64(2, false), body: bytes.subarray(HEADER) };
}

/** A handshake message in a frame. Each side sends one, so its counter is always 0. */
export const handshakeFrame = (message: Uint8Array) => encodeFrame(FRAME_HANDSHAKE, 0n, message);

export function readHandshakeFrame(bytes: Uint8Array): Uint8Array {
  const f = decodeFrame(bytes);
  if (f.type !== FRAME_HANDSHAKE || f.counter !== 0n) throw new FrameError('Expected a handshake frame.');
  return f.body;
}

/** The sealed channel after the handshake: seals messages into frames, and opens frames into messages. */
export class SealedChannel {
  private readonly started: number;
  private partial: Uint8Array[] = [];
  private partialBytes = 0;
  private closed = false;

  constructor(
    private readonly send: CipherState,
    private readonly receive: CipherState,
    private readonly now: () => number = Date.now,
  ) {
    this.started = now();
  }

  /** Time to reconnect with fresh keys: the sender closes, then the link reconnects. */
  needsRekey(): boolean {
    return this.send.nonce >= BigInt(REKEY_FRAMES) || this.now() - this.started >= REKEY_AFTER_MS;
  }

  /** One inner message as one or more data frames, in order. */
  seal(message: Uint8Array): Uint8Array[] {
    if (this.closed) throw new FrameError('This session is closed.');
    if (message.length > MAX_MESSAGE) throw new FrameError('A message is too long.');
    const frames: Uint8Array[] = [];
    let at = 0;
    do {
      const piece = message.subarray(at, at + MAX_CHUNK);
      at += piece.length;
      const flag = at < message.length ? MORE : END;
      const counter = this.send.nonce;
      frames.push(
        encodeFrame(FRAME_DATA, counter, this.send.encrypt(new Uint8Array(0), concat([Uint8Array.of(flag), piece]))),
      );
    } while (at < message.length);
    return frames;
  }

  /** A close frame (sealed, so only the other end can have sent it). */
  sealClose(): Uint8Array {
    const counter = this.send.nonce;
    const frame = encodeFrame(FRAME_CLOSE, counter, this.send.encrypt(new Uint8Array(0), new Uint8Array(0)));
    this.closed = true;
    return frame;
  }

  /**
   * Opens one frame. Returns a whole message when this frame ends one, null when more follows, or
   * 'closed' for the other end's close. Throws FrameError for anything else: the session ends.
   */
  open(bytes: Uint8Array): Uint8Array | null | 'closed' {
    if (this.closed) throw new FrameError('This session is closed.');
    const f = decodeFrame(bytes);
    if (f.type === FRAME_HANDSHAKE) throw new FrameError('A handshake frame after the handshake.');
    if (f.counter !== this.receive.nonce) throw this.fail('A frame arrived out of order.');
    let plain: Uint8Array;
    try {
      plain = this.receive.decrypt(new Uint8Array(0), f.body);
    } catch (e) {
      throw this.fail(e instanceof NoiseError ? e.message : 'A frame did not open.');
    }
    if (f.type === FRAME_CLOSE) {
      this.closed = true;
      return 'closed';
    }
    const flag = plain[0];
    if (flag !== END && flag !== MORE) throw this.fail('A frame has no message flag.');
    const piece = plain.subarray(1);
    this.partialBytes += piece.length;
    if (this.partialBytes > MAX_MESSAGE) throw this.fail('A message is too long.');
    this.partial.push(piece);
    if (flag === MORE) return null;
    const message = concat(this.partial);
    this.partial = [];
    this.partialBytes = 0;
    return message;
  }

  private fail(why: string): FrameError {
    this.closed = true;
    return new FrameError(why);
  }
}

// ---- Inner messages (section 6) ----

export const INNER_JSON = 0x00;
export const INNER_BYTES = 0x01;

export type Inner = { kind: 'json'; value: unknown } | { kind: 'bytes'; id: number; last: boolean; data: Uint8Array };

export function encodeJson(value: unknown): Uint8Array {
  return concat([Uint8Array.of(INNER_JSON), new TextEncoder().encode(JSON.stringify(value))]);
}

/** A piece of an upload or a download: raw bytes, never base64 inside JSON. */
export function encodeBytes(id: number, last: boolean, data: Uint8Array): Uint8Array {
  if (!Number.isInteger(id) || id < 0 || id > 0xffffffff) throw new FrameError('A transfer id is 32 bits.');
  const head = new Uint8Array(6);
  head[0] = INNER_BYTES;
  new DataView(head.buffer).setUint32(1, id, false);
  head[5] = last ? 1 : 0;
  return concat([head, data]);
}

export function decodeInner(message: Uint8Array): Inner {
  if (message.length === 0) throw new FrameError('An empty message.');
  if (message[0] === INNER_JSON) {
    try {
      return { kind: 'json', value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(message.subarray(1))) };
    } catch {
      throw new FrameError('A message is not JSON.');
    }
  }
  if (message[0] === INNER_BYTES) {
    if (message.length < 6) throw new FrameError('A byte message is too short.');
    const view = new DataView(message.buffer, message.byteOffset, message.byteLength);
    const last = message[5];
    if (last !== 0 && last !== 1) throw new FrameError('A byte message has no end flag.');
    return { kind: 'bytes', id: view.getUint32(1, false), last: last === 1, data: message.subarray(6) };
  }
  throw new FrameError('Unknown message kind.');
}
