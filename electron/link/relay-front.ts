// The relay as a front for the link core (design doc, sections 6 and 7): what a phone sends over
// its sealed lane becomes the same (deviceId, call) the HTTPS front makes, and the answer goes back
// on the lane. A call that comes this way is from outside the home network, and is marked so.
//
// Inner messages, as JSON unless said:
//   phone to PC  { id, method, path, query?, body?, type? }   a call; `type` is a file's kind when
//                                                             it is an upload, whose bytes follow
//                bytes(id, last, data)                        the upload's bytes, in pieces
//                { since }                                    open the event stream (null: from now)
//   PC to phone  { id, status, body }                         the answer to call `id`
//                bytes(id, last, data)                        a download's bytes, after its answer
//                { event }                                    one line of the event stream
// It is made only when there is a relay address and a sign-in to give it. No Electron imports.
import type { ComputersFront } from '../computers/service';
import type { Devices } from '../remote/devices';
import { LinkError, type EventSink, type LinkCall, type LinkCore } from './core';
import { encodeBytes, encodeJson, type Inner } from './frame';
import type { KeyPair } from './noise';
import { RelayClient, type RelaySocket, type RelayStatus } from './relay';

/** One piece of a download: well under one inner message, with room for its header. */
const PIECE = 192 * 1024;
/** How long an upload may wait for its next piece before it is given up. */
const UPLOAD_STALL_MS = 60_000;
/** Longest time one upload may stay open overall, even while pieces trickle in. */
const UPLOAD_TOTAL_MS = 5 * 60_000;
/** Uploads one phone may have open over the relay (the core allows two at a time; the rest wait their turn to be refused). */
const UPLOADS_OPEN = 4;

const isU32 = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffffffff;

export interface RelayFrontDeps {
  url: string;
  /** The account's sign-in token for the relay, or null when signed out. */
  token(): Promise<string | null>;
  pcId: string;
  /** This PC's identity key for the link. */
  pcKey: KeyPair;
  core: LinkCore;
  devices: Devices;
  /** My other PCs that may read this one: a lane of theirs only reads the workspace. Left out: they get none. */
  computers?: ComputersFront;
  log: { info(e: string, d?: Record<string, unknown>): void; warn(e: string, d?: Record<string, unknown>): void };
  /** Tests: a stand-in socket and timers. */
  connect?(url: string): RelaySocket;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(t: unknown): void;
}

/** An upload on its way in: its pieces so far, and who is waiting for them. */
interface Incoming {
  chunks: Buffer[];
  size: number;
  /** Set once the core asked for the bytes; until then they are kept. */
  limit: number | null;
  done: boolean;
  over: boolean;
  /** The core stopped caring (the call was refused): the rest is dropped as it arrives. */
  dead: boolean;
  settle: ((data: Buffer | null) => void) | null;
  fail: ((e: Error) => void) | null;
  timer: unknown;
  totalTimer: unknown;
}

export class RelayFront {
  readonly client: RelayClient;
  private readonly offRevoke: () => void;
  private readonly offComputers: (() => void) | undefined;
  /** Each phone's open event stream over the relay: what closes it. */
  private readonly streams = new Map<string, () => void>();
  private readonly uploads = new Map<string, Map<number, Incoming>>();

  constructor(private readonly d: RelayFrontDeps) {
    this.client = new RelayClient({
      url: d.url,
      pcId: d.pcId,
      token: d.token,
      pcKey: d.pcKey,
      identityKey: (id) => d.devices.identityKey(id) ?? d.computers?.identityKey(id) ?? null,
      isPhone: (id) => d.devices.has(id),
      // Checked as the home-network link checks a key, and counted against this phone's id.
      checkDeviceKey: (deviceId, key) => {
        // Another PC has no such key. Its first sealed message only opens if it holds its identity key.
        if (this.isComputer(deviceId)) return key === deviceId;
        try {
          d.core.authenticateDevice(deviceId, key);
          return true;
        } catch {
          return false;
        }
      },
      onMessage: (deviceId, inner, reply) => this.onMessage(deviceId, inner, reply),
      onLaneClosed: (deviceId) => this.forget(deviceId),
      log: d.log,
      ...(d.connect ? { connect: d.connect } : {}),
      ...(d.setTimer ? { setTimer: d.setTimer } : {}),
      ...(d.clearTimer ? { clearTimer: d.clearTimer } : {}),
    });
    // Removing a phone closes its lane in the same step as everything else of its.
    this.offRevoke = d.core.onRevoke((deviceId) => {
      this.forget(deviceId);
      this.client.revoke(deviceId);
    });
    this.offComputers = d.computers?.onRevoke((id) => this.client.revoke(id));
  }

  /** A PC that may read this one now, and no phone. */
  private isComputer(id: string): boolean {
    return !this.d.devices.has(id) && Boolean(this.d.computers?.identityKey(id));
  }

  start(): void {
    this.client.start();
  }

  stop(): void {
    this.client.stop();
    for (const id of [...this.streams.keys(), ...this.uploads.keys()]) this.forget(id);
  }

  /** Stops, and lets go of the core's hook. */
  dispose(): void {
    this.stop();
    this.offRevoke();
    this.offComputers?.();
  }

  status(): RelayStatus {
    return this.client.status();
  }

  private timer(fn: () => void, ms: number): unknown {
    return (this.d.setTimer ?? setTimeout)(fn, ms);
  }

  private clearTimer(t: unknown): void {
    if (t === null || t === undefined) return;
    (this.d.clearTimer ?? ((x: unknown) => clearTimeout(x as ReturnType<typeof setTimeout>)))(t);
  }

  /** Closes what one phone has open over the relay. */
  private forget(deviceId: string): void {
    this.streams.get(deviceId)?.();
    this.streams.delete(deviceId);
    const mine = this.uploads.get(deviceId);
    if (mine) {
      for (const [id, u] of Array.from(mine.entries()))
        this.end(deviceId, id, u, new LinkError(408, 'timeout', 'The phone went away.'));
      this.uploads.delete(deviceId);
    }
  }

  private dropUpload(deviceId: string, id: number): void {
    const mine = this.uploads.get(deviceId);
    if (!mine) return;
    mine.delete(id);
    if (!mine.size) this.uploads.delete(deviceId);
  }

  private onMessage(deviceId: string, inner: Inner, reply: (message: Uint8Array) => void): void {
    if (!this.d.devices.has(deviceId)) return void this.computer(deviceId, inner, reply);
    if (inner.kind === 'bytes') return this.piece(deviceId, inner.id, inner.last, inner.data);
    const m = (inner.value && typeof inner.value === 'object' ? inner.value : {}) as Record<string, unknown>;
    if (typeof m.method === 'string' && typeof m.path === 'string') return void this.call(deviceId, m, reply);
    if ('since' in m) return this.watch(deviceId, m.since);
    // Anything else is not part of the protocol: ignored, as unknown kinds are.
  }

  /** One question from another PC of mine, answered on its lane. It never reaches the phone's calls. */
  private async computer(id: string, inner: Inner, reply: (message: Uint8Array) => void): Promise<void> {
    if (inner.kind !== 'json' || !inner.value || typeof inner.value !== 'object' || !this.d.computers) return;
    const m = inner.value as Record<string, unknown>;
    if (typeof m.method !== 'string' || typeof m.path !== 'string') return;
    const r = await this.d.computers.onLane(id, m.method, m.path, m.body ?? null);
    try {
      reply(encodeJson({ id: typeof m.id === 'number' ? m.id : null, status: r.status, body: r.body }));
    } catch (e) {
      this.d.log.warn('relay_reply_failed', { error: e instanceof Error ? e.message : String(e) });
    }
  }

  // ---- Calls ----

  private async call(
    deviceId: string,
    m: Record<string, unknown>,
    reply: (message: Uint8Array) => void,
  ): Promise<void> {
    const id = typeof m.id === 'number' || typeof m.id === 'string' ? m.id : null;
    const query: Record<string, string> = {};
    if (m.query && typeof m.query === 'object')
      for (const [k, v] of Object.entries(m.query as Record<string, unknown>)) if (typeof v === 'string') query[k] = v;
    const path = (m.path as string).split('?')[0]!;
    const call: LinkCall = {
      ...(id !== null ? { id } : {}),
      method: m.method as string,
      path,
      query,
      json: async () => m.body ?? null,
      remote: true,
    };
    // An upload: its bytes follow as pieces with this call's id.
    const isUpload = call.method === 'POST' && path === '/api/v1/attachments';
    let incoming: Incoming | null = null;
    if (isUpload && isU32(id)) {
      incoming = this.expect(deviceId, id);
      if (incoming)
        call.upload = { mime: typeof m.type === 'string' ? m.type : '', read: (limit) => this.read(incoming!, limit) };
    }
    const result = await this.d.core.handle(deviceId, call);
    if (incoming && isU32(id)) {
      // Whatever the answer, nothing more is wanted of this upload: free its slot and drop later pieces.
      this.clearTimer(incoming.timer);
      this.clearTimer(incoming.totalTimer);
      incoming.timer = incoming.totalTimer = null;
      incoming.dead = true;
      incoming.chunks = [];
      this.dropUpload(deviceId, id);
    }
    try {
      reply(encodeJson({ id, status: result.status, body: result.body }));
      const file = result.file;
      if (file && isU32(id)) {
        if (!file.data.length) return reply(encodeBytes(id, true, new Uint8Array(0)));
        for (let at = 0; at < file.data.length; at += PIECE)
          reply(encodeBytes(id, at + PIECE >= file.data.length, file.data.subarray(at, at + PIECE)));
      }
    } catch (e) {
      this.d.log.warn('relay_reply_failed', { error: e instanceof Error ? e.message : String(e) });
    }
  }

  // ---- Uploads, in pieces ----

  /** Makes room for an upload's pieces; null when this phone has too many open already. */
  private expect(deviceId: string, id: number): Incoming | null {
    let mine = this.uploads.get(deviceId);
    if (!mine) this.uploads.set(deviceId, (mine = new Map()));
    if (mine.has(id) || mine.size >= UPLOADS_OPEN) return null;
    const u: Incoming = {
      chunks: [],
      size: 0,
      limit: null,
      done: false,
      over: false,
      dead: false,
      settle: null,
      fail: null,
      timer: null,
      totalTimer: null,
    };
    u.timer = this.timer(
      () => this.end(deviceId, id, u, new LinkError(408, 'timeout', 'The file stopped arriving.')),
      UPLOAD_STALL_MS,
    );
    u.totalTimer = this.timer(
      () => this.end(deviceId, id, u, new LinkError(408, 'timeout', 'That upload took too long.')),
      UPLOAD_TOTAL_MS,
    );
    mine.set(id, u);
    return u;
  }

  /** The core asks for the bytes: they come when the last piece has, or null if they pass `limit`. */
  private read(u: Incoming, limit: number): Promise<Buffer | null> {
    u.limit = limit;
    if (u.size > limit) u.over = true;
    if (u.over) u.chunks = [];
    if (u.done) return Promise.resolve(u.over ? null : Buffer.concat(u.chunks));
    return new Promise((resolve, reject) => {
      u.settle = resolve;
      u.fail = reject;
    });
  }

  private piece(deviceId: string, id: number, last: boolean, data: Uint8Array): void {
    const mine = this.uploads.get(deviceId);
    const u = mine?.get(id);
    if (!u) return;
    this.clearTimer(u.timer);
    u.timer = null;
    if (!u.dead && !u.over) {
      // Counted as it arrives: past the cap nothing more is kept. Before the core has asked, the
      // cap is the largest file there is; it gives its own when it asks.
      u.size += data.length;
      if (u.size > (u.limit ?? MAX_UPLOAD_HOLD)) {
        u.over = true;
        u.chunks = [];
      } else u.chunks.push(Buffer.from(data));
    }
    if (!last) {
      u.timer = this.timer(
        () => this.end(deviceId, id, u, new LinkError(408, 'timeout', 'The file stopped arriving.')),
        UPLOAD_STALL_MS,
      );
      return;
    }
    this.clearTimer(u.totalTimer);
    u.totalTimer = null;
    u.done = true;
    if (u.dead) this.dropUpload(deviceId, id);
    const settle = u.settle;
    u.settle = u.fail = null;
    settle?.(u.over ? null : Buffer.concat(u.chunks));
  }

  /** Gives an upload up. */
  private end(deviceId: string, id: number, u: Incoming, why: Error): void {
    this.clearTimer(u.timer);
    this.clearTimer(u.totalTimer);
    u.timer = u.totalTimer = null;
    u.dead = true;
    u.done = true;
    u.chunks = [];
    this.dropUpload(deviceId, id);
    const fail = u.fail;
    u.settle = u.fail = null;
    fail?.(why);
  }

  // ---- Events ----

  /** Opens (or reopens) a phone's event stream over its lane, from `since`. */
  private watch(deviceId: string, since: unknown): void {
    this.streams.get(deviceId)?.();
    this.streams.delete(deviceId);
    let off: (() => void) | null = null;
    let closed = false;
    const close = () => {
      closed = true;
      off?.();
      if (this.streams.get(deviceId) === close) this.streams.delete(deviceId);
    };
    const sink: EventSink = {
      write: (line) => {
        // The lane is gone (the phone left, or the relay dropped): the stream ends with it.
        if (!this.client.push(deviceId, encodeJson({ event: JSON.parse(line) as unknown }))) close();
      },
      // The relay closes a socket that falls behind; nothing is queued here.
      backlog: () => 0,
      end: close,
      destroy: close,
    };
    try {
      off = this.d.core.subscribe(
        deviceId,
        typeof since === 'number' && Number.isSafeInteger(since) ? since : null,
        sink,
      );
      // The lane went while what it missed was being sent.
      if (closed) off();
      else this.streams.set(deviceId, close);
    } catch {
      // Too many phones are watching: this one asks again when it next connects.
      this.d.log.info('relay_stream_refused', {});
    }
  }
}

/** What is held of an upload before the core has said its own limit: one file's most, and a little. */
const MAX_UPLOAD_HOLD = 21 * 1024 * 1024;
