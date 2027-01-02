// The PC's side of the relay (design doc, section 6): one outbound WebSocket that carries every
// paired phone, each on its own lane. The relay only passes bytes: every lane is a Noise KK session
// (noise.ts) made from keys exchanged by QR, so the relay can't read or change what passes. The
// first sealed message on a lane is the phone's device key, checked as the home-network link checks
// its Authorization header. Never throws into the app; reconnects with backoff. No Electron imports.
import type { Logger } from '../log';
import { SealedChannel, decodeInner, encodeJson, handshakeFrame, readHandshakeFrame, type Inner } from './frame';
import { Handshake, linkPrologue, type KeyPair } from './noise';

/** The parts of a WebSocket this uses (the WHATWG one in Electron's Node; a stand-in in tests). */
export interface RelaySocket {
  binaryType: string;
  readonly readyState: number;
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
  onopen: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

/** Close codes the relay uses. */
export const RELAY_CLOSE = {
  notSignedIn: 4401,
  noPro: 4402,
  signedOut: 4403,
  noSuchPc: 4404,
  replaced: 4409,
  tooMuchData: 4413,
  tooManyConnections: 4429,
} as const;

/** Codes after which trying again can't help until something changes (sign-in, plan, another PC). */
const FINAL = new Set<number>([RELAY_CLOSE.noPro, RELAY_CLOSE.signedOut, RELAY_CLOSE.noSuchPc, RELAY_CLOSE.replaced]);

export type RelayState = 'off' | 'connecting' | 'online' | 'waiting' | 'stopped';

export interface RelayStatus {
  state: RelayState;
  /** Phones with a sealed, checked session. */
  phones: number;
  /** Why it stopped, in plain words, when it did. */
  reason: string | null;
}

export interface RelayDeps {
  url: string;
  pcId: string;
  /** The account's sign-in token for the relay, or null when signed out. */
  token(): Promise<string | null>;
  /** This PC's identity key for the link. */
  pcKey: KeyPair;
  /** A paired phone's identity key, or null for a phone this PC doesn't have. */
  identityKey(deviceId: string): Uint8Array | null;
  /** The phone's device key, checked as the home-network link checks it. */
  checkDeviceKey(deviceId: string, key: string): boolean;
  /** One whole inner message from a checked phone; `reply` sends one back on its lane. */
  onMessage(deviceId: string, inner: Inner, reply: (message: Uint8Array) => void): void;
  /** False for a lane that isn't a phone's (another PC of mine): it isn't counted as one. */
  isPhone?(deviceId: string): boolean;
  /** A phone's lane ended (gone, dropped, replaced or socket closed), so streams and uploads can free up. */
  onLaneClosed?(deviceId: string): void;
  log: Pick<Logger, 'info' | 'warn'>;
  /** Tests: a stand-in socket and clock. */
  connect?(url: string): RelaySocket;
  now?(): number;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(t: unknown): void;
}

/** The relay's sign-in lasts 55 minutes; renew a few minutes before. */
export const RENEW_EVERY_MS = 50 * 60 * 1000;
/** At most this many active lanes at once (caps memory even against a hostile relay). */
const MAX_LANES = 16;
const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000, 60_000];
const OPEN = 1;

interface Lane {
  lane: number;
  deviceId: string;
  handshake: Handshake | null;
  channel: SealedChannel | null;
  checked: boolean;
}

export class RelayClient {
  private socket: RelaySocket | null = null;
  private lanes = new Map<number, Lane>();
  private state: RelayState = 'off';
  private reason: string | null = null;
  private attempt = 0;
  private retry: unknown = null;
  private renew: unknown = null;
  private wanted = false;

  constructor(private readonly d: RelayDeps) {}

  status(): RelayStatus {
    const phones = [...this.lanes.values()].filter((l) => l.checked && this.d.isPhone?.(l.deviceId) !== false).length;
    return { state: this.state, phones, reason: this.reason };
  }

  /** Connects, and keeps reconnecting until stop(). */
  start(): void {
    this.wanted = true;
    this.reason = null;
    if (this.socket || this.retry) return;
    void this.open();
  }

  stop(): void {
    this.wanted = false;
    this.clear();
    this.state = 'off';
    const s = this.socket;
    this.socket = null;
    this.clearLanes();
    try {
      s?.close(1000, 'off');
    } catch {
      // Already gone.
    }
  }

  /** Removing a phone: its lane closes now, sealed, and the relay is told to drop it. */
  revoke(deviceId: string): void {
    let had = false;
    for (const l of Array.from(this.lanes.values())) {
      if (l.deviceId !== deviceId) continue;
      had = true;
      if (l.channel) this.sendLane(l.lane, l.channel.sealClose());
      this.sendText({ type: 'drop', lane: l.lane });
      this.lanes.delete(l.lane);
    }
    if (had) this.d.onLaneClosed?.(deviceId);
  }

  /** Sends an inner message to a phone with a checked session (an event, say). False if it has none. */
  push(deviceId: string, message: Uint8Array): boolean {
    const l = [...this.lanes.values()].find((x) => x.deviceId === deviceId && x.checked && x.channel);
    if (!l) return false;
    return this.sealTo(l, message);
  }

  // ---- The socket ----

  private timer(fn: () => void, ms: number): unknown {
    return (this.d.setTimer ?? setTimeout)(fn, ms);
  }

  private clear(): void {
    const clear = this.d.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
    if (this.retry) clear(this.retry);
    if (this.renew) clear(this.renew);
    this.retry = null;
    this.renew = null;
  }

  private async open(): Promise<void> {
    this.retry = null;
    if (!this.wanted) return;
    let token: string | null = null;
    try {
      token = await this.d.token();
    } catch {
      // Not signed out: the account service couldn't be asked just now (no network after a sleep, say).
      if (this.wanted) this.later();
      return;
    }
    if (!this.wanted) return;
    if (!token) return this.halt('Sign in to use the phone app away from home.');
    this.state = 'connecting';
    let s: RelaySocket;
    try {
      s = this.d.connect ? this.d.connect(this.d.url) : (new WebSocket(this.d.url) as unknown as RelaySocket);
    } catch {
      return this.later();
    }
    s.binaryType = 'arraybuffer';
    this.socket = s;
    s.onopen = () => {
      // The token goes in the first message, never in the URL.
      this.sendText({ type: 'auth', token, role: 'pc', pc: this.d.pcId });
      this.renew = this.timer(() => void this.renewToken(), RENEW_EVERY_MS);
    };
    s.onmessage = (ev) => {
      if (this.socket !== s) return;
      try {
        if (typeof ev.data === 'string') this.onText(ev.data);
        else this.onBinary(toBytes(ev.data));
      } catch (e) {
        this.d.log.warn('relay_message_failed', { error: e instanceof Error ? e.message : String(e) });
      }
    };
    s.onerror = () => undefined;
    s.onclose = (ev) => {
      if (this.socket !== s) return;
      this.socket = null;
      this.clearLanes();
      this.clear();
      this.d.log.info('relay_closed', { code: ev.code });
      if (!this.wanted) return;
      if (FINAL.has(ev.code)) return this.halt(closeReason(ev.code));
      this.later();
    };
  }

  private async renewToken(): Promise<void> {
    let token: string | null;
    try {
      token = await this.d.token();
    } catch {
      // Asked again in a minute; if the relay closes meanwhile, connecting starts over by itself.
      this.renew = this.timer(() => void this.renewToken(), 60_000);
      return;
    }
    if (!token) return this.halt('Sign in to use the phone app away from home.');
    this.sendText({ type: 'renew', token });
    this.renew = this.timer(() => void this.renewToken(), RENEW_EVERY_MS);
  }

  /** Stops trying until start() is called again (signed out, no plan, another PC took over). */
  private halt(reason: string): void {
    this.clear();
    this.state = 'stopped';
    this.reason = reason;
    const s = this.socket;
    this.socket = null;
    this.clearLanes();
    try {
      s?.close(1000, 'stopped');
    } catch {
      // Already gone.
    }
    this.wanted = false;
  }

  private later(): void {
    this.state = 'waiting';
    const ms = BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)]!;
    this.attempt++;
    // A little jitter so many PCs don't all come back at once after the relay restarts.
    this.retry = this.timer(() => void this.open(), ms + Math.floor(Math.random() * 250));
  }

  private sendText(v: unknown): void {
    if (this.socket?.readyState === OPEN) this.socket.send(JSON.stringify(v));
  }

  private sendLane(lane: number, frame: Uint8Array): void {
    if (this.socket?.readyState !== OPEN) return;
    const out = new Uint8Array(frame.length + 1);
    out[0] = lane;
    out.set(frame, 1);
    this.socket.send(out);
  }

  private clearLanes(): void {
    if (!this.lanes.size) return;
    const devices = new Set([...this.lanes.values()].map((l) => l.deviceId));
    this.lanes.clear();
    for (const id of devices) this.d.onLaneClosed?.(id);
  }

  private notifyClosed(deviceId: string): void {
    if (![...this.lanes.values()].some((x) => x.deviceId === deviceId)) this.d.onLaneClosed?.(deviceId);
  }

  // ---- Relay messages ----

  private onText(text: string): void {
    const raw = JSON.parse(text) as unknown;
    if (!raw || typeof raw !== 'object') return;
    const m = raw as {
      type?: string;
      phones?: { lane: number; device: string }[];
      lane?: number;
      device?: string;
      on?: boolean;
    };
    if (m.type === 'ready') {
      this.state = 'online';
      this.attempt = 0;
      this.clearLanes();
      for (const p of Array.isArray(m.phones) ? m.phones : []) {
        if (p && typeof p.lane === 'number' && typeof p.device === 'string') this.addLane(p.lane, p.device);
      }
    } else if (
      this.state === 'online' &&
      m.type === 'phone' &&
      typeof m.lane === 'number' &&
      typeof m.device === 'string'
    ) {
      if (m.on) this.addLane(m.lane, m.device);
      else {
        const old = this.lanes.get(m.lane);
        if (old) {
          this.lanes.delete(m.lane);
          this.notifyClosed(old.deviceId);
        }
      }
    }
  }

  private addLane(lane: number, deviceId: string): void {
    if (!Number.isInteger(lane) || lane < 0 || lane > 255) return;
    const rs = this.d.identityKey(deviceId);
    // A phone this PC doesn't know (or removed) gets no session: drop its lane.
    if (!rs) {
      this.sendText({ type: 'drop', lane });
      return;
    }
    // Replace any existing lane on the same number or for the same phone (at most one lane per phone).
    const sameLane = this.lanes.get(lane);
    if (sameLane) this.dropLane(sameLane, 'replaced');
    for (const other of Array.from(this.lanes.values())) {
      if (other.deviceId === deviceId) this.dropLane(other, 'replaced');
    }
    if (this.lanes.size >= MAX_LANES) {
      this.sendText({ type: 'drop', lane });
      return;
    }
    let handshake: Handshake;
    try {
      handshake = new Handshake({
        pattern: 'KK',
        initiator: false,
        prologue: linkPrologue(this.d.pcId, deviceId),
        s: this.d.pcKey,
        rs,
      });
    } catch {
      this.sendText({ type: 'drop', lane });
      return;
    }
    this.lanes.set(lane, { lane, deviceId, handshake, channel: null, checked: false });
  }

  private onBinary(bytes: Uint8Array): void {
    if (bytes.length < 2) return;
    const l = this.lanes.get(bytes[0]!);
    if (!l) return;
    const frame = bytes.subarray(1);
    try {
      if (l.handshake) {
        l.handshake.readMessage(readHandshakeFrame(frame));
        this.sendLane(l.lane, handshakeFrame(l.handshake.writeMessage(new TextEncoder().encode('{"ok":true}'))));
        const r = l.handshake.result();
        l.channel = new SealedChannel(r.send, r.receive, this.d.now);
        l.handshake = null;
        return;
      }
      const message = l.channel!.open(frame);
      if (message === 'closed') {
        this.lanes.delete(l.lane);
        this.notifyClosed(l.deviceId);
        return;
      }
      if (message === null) return;
      const inner = decodeInner(message);
      if (!l.checked) {
        // The first sealed message is the device key; nothing else counts before it.
        const key =
          inner.kind === 'json' && inner.value && typeof inner.value === 'object'
            ? (inner.value as { deviceKey?: unknown }).deviceKey
            : undefined;
        if (typeof key !== 'string' || !this.d.checkDeviceKey(l.deviceId, key))
          return this.dropLane(l, 'wrong device key');
        l.checked = true;
        this.sealTo(l, encodeJson({ ok: true }));
        return;
      }
      this.d.onMessage(l.deviceId, inner, (reply) => void this.sealTo(l, reply));
      if (l.channel!.needsRekey()) this.dropLane(l, 'rekey');
    } catch (e) {
      this.dropLane(l, e instanceof Error ? e.message : 'bad frame');
    }
  }

  private sealTo(l: Lane, message: Uint8Array): boolean {
    if (!l.channel || !this.lanes.has(l.lane)) return false;
    if (l.channel.needsRekey()) {
      this.dropLane(l, 'rekey');
      return false;
    }
    for (const f of l.channel.seal(message)) this.sendLane(l.lane, f);
    if (l.channel.needsRekey()) this.dropLane(l, 'rekey');
    return true;
  }

  /** Ends one phone's session: sealed close if it got that far, and the relay drops the lane. */
  private dropLane(l: Lane, why: string): void {
    this.d.log.info('relay_lane_dropped', { why });
    try {
      if (l.channel) this.sendLane(l.lane, l.channel.sealClose());
    } catch {
      // Already closed.
    }
    this.sendText({ type: 'drop', lane: l.lane });
    this.lanes.delete(l.lane);
    this.notifyClosed(l.deviceId);
  }
}

function toBytes(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data as Buffer[]));
  throw new Error('unexpected relay data');
}

function closeReason(code: number): string {
  switch (code) {
    case RELAY_CLOSE.noPro:
      return "This relay isn't open to your account.";
    case RELAY_CLOSE.signedOut:
      return 'Signed out. Sign in again to use the phone app away from home.';
    case RELAY_CLOSE.noSuchPc:
      return "This computer isn't on your account any more. Turn the phone app away from home off and on again.";
    case RELAY_CLOSE.replaced:
      return 'Another copy of Nightport on this computer took over the connection.';
    default:
      return 'The connection closed.';
  }
}
