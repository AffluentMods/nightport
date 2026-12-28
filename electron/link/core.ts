// The Desktop link's routes, limits and event stream, with no transport in them (docs/contracts.md,
// section 3). The HTTPS server (server.ts) is one front; a relay is another. Each front finds out
// which phone is calling and hands the call here as (deviceId, call); the answer is {status, body}.
// Limits are counted per phone, since behind a relay every phone arrives from one address. Pairing
// is counted per `source` (an address, or whatever names where a try came from) until there is a
// phone to count against. Events are published here, and kept for reconnects, whether or not any
// front is listening. No Electron imports.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Devices, DeviceInfo } from '../remote/devices';

export const LINK_VERSION = 1;
/** The phone API's version, as `hello` reports it (3: workspace files, slash commands, folders,
 * models, queue, real file uploads; 4: a chat's usage, its running tasks, Ultra, what each model
 * takes). */
export const LINK_API_VERSION = 4;
/** Chats one broadcast from a phone may go to. */
export const BROADCAST_CHATS = 12;
const TOKEN_MS = 10 * 60 * 1000;
export const MAX_JSON_BYTES = 64 * 1024;
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const CALLS_PER_MINUTE = 120;
/** Calls one phone may have in progress at once. */
const CALLS_AT_ONCE = 16;
const PAIR_FAILURES_PER_MINUTE = 5;
/** Wrong device keys from one source before it's refused for a minute (paired phones still get in). */
const AUTH_FAILURES_PER_MINUTE = 10;
/** Wrong device keys given for one paired phone's id before that id is refused for a minute. */
const DEVICE_KEY_FAILURES_PER_MINUTE = 10;
const RING = 2000;
/** What the replay ring may hold in all; the oldest lines go first. */
const RING_BYTES = 8 * 1024 * 1024;
/** A bigger event is sent as a `reload` of its chat instead. */
const MAX_EVENT_BYTES = 256 * 1024;
/** Event streams open at once (one per phone). */
const MAX_STREAMS = 10;
/** A phone this far behind on its stream is dropped; it reconnects with `since`. */
export const STREAM_BACKLOG_BYTES = 2 * 1024 * 1024;
/** Uploads read at once, per phone and in all, and what one phone may send an hour. */
const UPLOADS_PER_DEVICE = 2;
const UPLOADS_IN_ALL = 4;
const UPLOAD_BYTES_PER_HOUR = 500 * 1024 * 1024;
const PING_MS = 25_000;
export const UPLOAD_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'application/json',
  'text/csv',
] as const;

/** The file extension each type is stored with; the first is used when a name has none of them. */
const EXTENSIONS: Record<(typeof UPLOAD_TYPES)[number], string[]> = {
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
  'image/gif': ['gif'],
  'application/pdf': ['pdf'],
  'text/plain': [
    'txt',
    'log',
    'tsv',
    'jsonl',
    'yaml',
    'yml',
    'toml',
    'xml',
    'html',
    'htm',
    'css',
    'scss',
    'js',
    'jsx',
    'mjs',
    'cjs',
    'ts',
    'tsx',
    'dart',
    'py',
    'lua',
    'luau',
    'rs',
    'cs',
    'go',
    'java',
    'kt',
    'c',
    'cpp',
    'cc',
    'h',
    'hpp',
    'rb',
    'php',
    'sh',
    'ps1',
    'sql',
    'ini',
    'cfg',
    'vue',
    'svelte',
    'swift',
    'svg',
    'r',
  ],
  'text/markdown': ['md', 'markdown'],
  'application/json': ['json'],
  'text/csv': ['csv'],
};

/** Whether the bytes are what the type says (by their first bytes, or valid UTF-8 for text). */
export function bytesMatch(mime: string, data: Buffer): boolean {
  const starts = (sig: number[], at = 0) => sig.every((b, i) => data[at + i] === b);
  switch (mime) {
    case 'image/png':
      return starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'image/jpeg':
      return starts([0xff, 0xd8, 0xff]);
    case 'image/gif':
      return data.subarray(0, 6).toString('latin1') === 'GIF87a' || data.subarray(0, 6).toString('latin1') === 'GIF89a';
    case 'image/webp':
      return data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP';
    case 'application/pdf':
      return data.subarray(0, 5).toString('latin1') === '%PDF-';
    case 'text/plain':
    case 'text/markdown':
    case 'application/json':
    case 'text/csv':
      if (data.includes(0)) return false;
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(data);
        return true;
      } catch {
        return false;
      }
    default:
      return false;
  }
}

/** Windows device names, which can't be files, whatever their extension. */
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/**
 * The name a file is stored under: the phone's name, with the extension its type is stored with
 * (so what's stored, what was sent and what the bytes are all agree). Null if it can't be a name.
 */
export function storedName(raw: string, mime: (typeof UPLOAD_TYPES)[number]): string | null {
  const name = raw.trim();
  // oxlint-disable-next-line no-control-regex -- control characters are what this refuses
  if (!name || name.length > 120 || /[\\/:*?"<>|\u0000-\u001f]/.test(name) || name.startsWith('.')) return null;
  if (/[. ]$/.test(name)) return null;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (!base.trim() || RESERVED.test(base.split('.')[0]!.trim())) return null;
  const allowed = EXTENSIONS[mime];
  return allowed.includes(ext) ? name : `${name}.${allowed[0]}`;
}

/** A failure with the status and code the contract names, and one plain sentence. */
export class LinkError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const invalid = (m = 'That request is not valid.') => new LinkError(400, 'invalid', m);
export const notFound = (m = 'Not found.') => new LinkError(404, 'not_found', m);
const unpaired = () =>
  new LinkError(401, 'unpaired', 'This phone is not paired with the PC, or its pairing was removed.');
const tooMany = (m = 'Too many tries. Wait a minute.') => new LinkError(429, 'rate_limited', m);

/** What the link asks of the desktop. Each throws LinkError (or anything else, which is a 500). */
export interface LinkApi {
  hello(): unknown;
  /** A chat that is only the PC's own (Ask Nightport's, a skill draft's): for a phone it isn't there. */
  hidden?(chatId: string): boolean;
  projects(): Promise<unknown>;
  chats(projectId: string | null): Promise<unknown>;
  messages(chatId: string, before: string | null, limit: number): Promise<unknown>;
  send(chatId: string, body: unknown): Promise<unknown>;
  stop(chatId: string): Promise<unknown>;
  permission(chatId: string, body: unknown): Promise<unknown>;
  createChat(body: unknown): Promise<unknown>;
  upload(chatId: string, name: string, mime: string, data: Buffer): Promise<unknown>;
  huddles(): Promise<unknown>;
  huddleSay(id: string, body: unknown): Promise<unknown>;
  /** Ends a huddle whose rounds are over: its final handoff is written, or its agreed plan starts. */
  huddleFinish(id: string): Promise<unknown>;
  startHuddle(chatId: string, body: unknown): Promise<unknown>;
  profiles(): Promise<unknown>;
  /** The Brain: the knowledge graph (trimmed for a phone), each project's last two weeks, the assistant's budget. */
  brain(): Promise<unknown>;
  /** One node of the graph: the start of its text, its outline, what it links to. */
  brainNode(id: string): Promise<unknown>;
  /** A question for the Brain's assistant (on the PC's Claude API key). */
  brainAsk(body: unknown): Promise<unknown>;
  /**
   * A file a chat on this PC owns (an attachment or something it made), or its preview. `remote`:
   * the call came from outside the home network, where the smaller caps apply.
   */
  file(id: string, o: { preview: boolean; remote: boolean }): Promise<LinkFile>;
  /** One message to several chats, by the desktop's own broadcast. */
  broadcast(body: unknown): Promise<unknown>;
  /** A chat's own files or workspace files (contract 3 when scope === 'workspace'). */
  files(chatId: string, opts?: { scope?: string | null; dir?: string | null; query?: string | null }): Promise<unknown>;
  /** Sidebar folders / groups (contract 3). */
  folders?(): Promise<unknown>;
  /** Available models per provider and profiles (contract 3). */
  models?(): Promise<unknown>;
  /** Slash commands available in a chat (contract 3). */
  commands?(chatId: string): Promise<unknown>;
  /** A chat's usage: how full its context is, and its AI's plan limits (contract 4). */
  usage?(chatId: string): Promise<unknown>;
  /** What a chat is doing now: its turn, its subagents and commands (contract 4). */
  tasks?(chatId: string): Promise<unknown>;
  /** One of those tasks in full, and stopping it (contract 4). */
  taskDetail?(chatId: string, taskId: string): Promise<unknown>;
  taskStop?(chatId: string, body: unknown): Promise<unknown>;
  /** Updates a chat's model, effort, Ultra (contract 4) or profile. Permission modes stay desktop-only. */
  setOptions?(chatId: string, body: unknown): Promise<unknown>;
  /** Updates a chat's sidebar folder or starred state (contract 3). */
  organize?(chatId: string, body: unknown): Promise<unknown>;
  /** Current queued messages for a chat (contract 3). */
  queue?(chatId: string): Promise<unknown>;
  queueEdit?(chatId: string, qid: string, body: unknown): Promise<unknown>;
  queueDelete?(chatId: string, qid: string): Promise<unknown>;
  queueSendNow?(chatId: string, qid: string): Promise<unknown>;
  queueHold?(chatId: string, qid: string, body: unknown): Promise<unknown>;
  queueMove?(chatId: string, qid: string, body: unknown): Promise<unknown>;
  queueSendNext?(chatId: string): Promise<unknown>;
  /** Changes the order of queued messages in a chat. */
  queueReorder?(chatId: string, body: unknown): Promise<unknown>;
  /** Pins or unpins a project. */
  pinProject?(projectId: string, body: unknown): Promise<unknown>;
  /** Read-only list of git changes in a chat's working folder (secret files excluded). */
  changes?(chatId: string): Promise<unknown>;
  /** Read-only unified diff for one changed file (size-capped, secret files refused). */
  changeDiff?(chatId: string, path: string): Promise<unknown>;
  /** Active skills available when starting a new chat (phone-safe metadata only). */
  skills?(): Promise<unknown>;
  /** Plan usage across connected accounts on this PC (phone-safe labels only). */
  accountUsage?(refresh: boolean): Promise<unknown>;
}

/** A file on its way to a phone. */
export interface LinkFile {
  name: string;
  mime: string;
  data: Buffer;
}

/** Whether a phone may say yes to a permission request from outside the home network. */
export type MayApproveRemote = (deviceId: string) => boolean;

/** One call from a phone, whichever way it arrived. */
export interface LinkCall {
  /** The caller's own number for it, passed back by a front that needs one (the relay). */
  id?: string | number;
  method: string;
  /** From /api/v1/ on, without the query. */
  path: string;
  query?: Record<string, string>;
  /** The JSON body, read only if the route takes one (so a route without a body never waits for it). */
  json?: () => Promise<unknown>;
  /** A file's bytes, for POST /api/v1/attachments. `read` gives null when it is over `limit`. */
  upload?: { mime: string; declaredBytes?: number; read(limit: number): Promise<Buffer | null> };
  /** The call came over the relay: from outside the home network. */
  remote?: boolean;
}

export type LinkBody = { ok: true; data: unknown } | { ok: false; error: string; code: string };

export interface LinkResult {
  status: number;
  body: LinkBody;
  /** A file to send after the answer (a download): the body then says its name, type and size. */
  file?: LinkFile;
}

/** Where a phone's event lines go. */
export interface EventSink {
  write(line: string): void;
  /** Bytes written and not yet taken by the phone. */
  backlog(): number;
  /** The stream is over (replaced, or the phone was removed). */
  end(): void;
  /** The phone fell too far behind: dropped without a goodbye. */
  destroy(): void;
}

export interface LinkCoreDeps {
  devices: Devices;
  api: LinkApi;
  log: { info(e: string, d?: Record<string, unknown>): void; warn(e: string, d?: Record<string, unknown>): void };
  pcName(): string;
  pcId(): string;
  /** This PC's public identity key (X25519, base64url), told to a phone as it pairs; null if there is none. */
  pcIdentityKey?(): string | null;
  /** A phone just paired: the desktop says so. */
  onPaired?(device: DeviceInfo): void;
  /** The last run's highest seq, if it was saved. */
  lastSeq?(): number;
  now?(): number;
}

/** A failure budget: `until` is when a lockout ends. */
interface Budget {
  count: number;
  since: number;
  until: number;
}

interface Stream {
  sink: EventSink;
  deviceId: string;
}

const ID = /^[0-9]{1,15}$/;
/**
 * A file's id: a message attachment's number, `c<chatId>.<base64url>` for a file in the chat's
 * own folder, or `w<chatId>.<base64url>` for a file strictly inside the chat's workspace (v3).
 */
const FILE_ID = /^([0-9]{1,15}|[cw][0-9]{1,15}\.[A-Za-z0-9_-]{1,1400})$/;

/** A route's answer that is a file, not JSON. */
class Download {
  constructor(readonly file: LinkFile) {}
}
export const okBody = (data: unknown): LinkBody => ({ ok: true, data: data ?? null });
export const errorResult = (e: LinkError): LinkResult => ({
  status: e.status,
  body: { ok: false, error: e.message, code: e.code },
});
const FAILED = new LinkError(500, 'failed', 'Something went wrong on the PC.');

export class LinkCore {
  private token: { value: string; expires: number } | null = null;
  private readonly pairFailures = new Map<string, Budget>();
  private readonly authFailures = new Map<string, Budget>();
  private readonly keyFailures = new Map<string, Budget>();
  private readonly calls = new Map<string, { count: number; since: number }>();
  private readonly inFlight = new Map<string, number>();
  private readonly uploadBytes = new Map<string, { bytes: number; since: number }>();
  private readonly uploading = new Map<string, number>();
  private readonly streams = new Set<Stream>();
  private readonly revokeHooks = new Set<(deviceId: string) => void>();
  private readonly ring: string[] = [];
  private ringBytes = 0;
  /**
   * Starts above this run's start time in microseconds and above the last run's highest (see
   * deps.lastSeq), so a phone's `since` from an earlier run is always too old.
   */
  private seq: number;
  private firstSeq: number;
  private ping: NodeJS.Timeout | null = null;

  constructor(private readonly deps: LinkCoreDeps) {
    this.seq = Math.max(this.now() * 1000, (deps.lastSeq?.() ?? 0) + 1_000_000);
    this.firstSeq = this.seq + 1;
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  /** The highest seq so far, for the next run to start above. */
  get lastSeq(): number {
    return this.seq;
  }

  /** Phones with the event stream open now. */
  get watching(): number {
    return this.streams.size;
  }

  /** Keeps open streams alive and forgets old budgets. Idempotent. */
  start(): void {
    if (this.ping) return;
    this.ping = setInterval(() => {
      this.write({ kind: 'ping' }, false);
      this.sweep();
    }, PING_MS);
    this.ping.unref();
  }

  /** Ends every stream. The replay ring is kept: a front that starts again serves from it. */
  stop(): void {
    if (this.ping) clearInterval(this.ping);
    this.ping = null;
    for (const s of this.streams) s.sink.end();
    this.streams.clear();
  }

  // ---- Budgets ----

  /** Forgets budgets nobody has used for two minutes. */
  private sweep(): void {
    const now = this.now();
    for (const map of [this.pairFailures, this.authFailures, this.keyFailures])
      for (const [k, b] of map) if (b.until <= now && now - b.since > 120_000) map.delete(k);
    for (const [k, c] of this.calls) if (now - c.since > 120_000) this.calls.delete(k);
    for (const [k, u] of this.uploadBytes) if (now - u.since > 3_600_000) this.uploadBytes.delete(k);
  }

  /** Counts a call; true once there have been more than `max` this minute. */
  private limited(map: Map<string, { count: number; since: number }>, key: string, max: number): boolean {
    const now = this.now();
    let e = map.get(key);
    if (!e || now - e.since > 60_000) {
      e = { count: 0, since: now };
      map.set(key, e);
    }
    e.count++;
    return e.count > max;
  }

  /** Locked out: too many failures, and the minute since the last of them isn't up. */
  private locked(map: Map<string, Budget>, key: string): boolean {
    const e = map.get(key);
    return !!e && e.until > this.now();
  }

  /** A failure; the `max`th within a minute locks the key out for a minute from now. */
  private failed(map: Map<string, Budget>, key: string, max: number): void {
    const now = this.now();
    let e = map.get(key);
    if (!e || (now - e.since > 60_000 && e.until <= now)) {
      e = { count: 0, since: now, until: 0 };
      map.set(key, e);
    }
    e.count++;
    if (e.count >= max) e.until = now + 60_000;
  }

  // ---- Pairing (counted per source: there is no phone yet) ----

  /** A new pairing code, good for 10 minutes; any earlier one stops working. */
  newToken(): { value: string; expiresAt: number } {
    const value = randomBytes(32).toString('base64url');
    const expiresAt = this.now() + TOKEN_MS;
    this.token = { value, expires: expiresAt };
    return { value, expiresAt };
  }

  cancelToken(): void {
    this.token = null;
  }

  /**
   * The start of a pairing try from `source`: refused if that source is locked out. The code is
   * spent here, on the first try, right or wrong: one pairing per code.
   */
  beginPair(source: string): { value: string; expires: number } | null {
    if (this.locked(this.pairFailures, source)) throw tooMany();
    const t = this.token;
    this.token = null;
    return t;
  }

  /** A pairing try that could not even be read counts as a failure. */
  pairFailed(source: string): void {
    this.failed(this.pairFailures, source, PAIR_FAILURES_PER_MINUTE);
  }

  /** The rest of a pairing try: the code checked, the phone named and given its key. */
  finishPair(source: string, t: { value: string; expires: number } | null, raw: unknown): unknown {
    const body = (raw && typeof raw === 'object' ? raw : {}) as {
      token?: unknown;
      deviceName?: unknown;
      platform?: unknown;
    };
    const given = typeof body.token === 'string' ? Buffer.from(body.token) : Buffer.alloc(0);
    const ok =
      t !== null &&
      this.now() < t.expires &&
      given.length === Buffer.byteLength(t.value) &&
      timingSafeEqual(given, Buffer.from(t.value));
    if (!ok) {
      this.pairFailed(source);
      this.deps.log.warn('link_pair_refused', { source });
      throw new LinkError(401, 'unpaired', 'That pairing code is wrong or has expired. Show a new one on the PC.');
    }
    const name = typeof body.deviceName === 'string' ? body.deviceName.trim() : '';
    // oxlint-disable-next-line no-control-regex -- control characters are what this refuses
    if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name))
      throw invalid('Give the phone a name of 1 to 60 characters.');
    if (body.platform !== 'android' && body.platform !== 'ios') throw invalid('The platform must be android or ios.');
    const identity = (body as { identityKey?: unknown }).identityKey;
    if (identity !== undefined && (typeof identity !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(identity)))
      throw invalid('The identity key must be 32 bytes, base64url.');
    const { device, key } = this.deps.devices.pair(name, typeof identity === 'string' ? identity : undefined);
    this.deps.devices.check(key);
    this.deps.log.info('link_paired', { device: name, platform: body.platform, source });
    this.deps.onPaired?.(device);
    // The PC's public identity key goes back with the pairing, over the pinned connection: it is
    // what the phone checks the PC against when it later comes through the relay.
    const pcIdentityKey = this.deps.pcIdentityKey?.() ?? null;
    return {
      deviceId: device.id,
      deviceKey: key,
      pcName: this.deps.pcName().slice(0, 60),
      pcId: this.deps.pcId(),
      ...(pcIdentityKey ? { pcIdentityKey } : {}),
    };
  }

  /** A whole pairing try with its body already in hand (a front with no body to read). */
  pair(source: string, body: unknown): LinkResult {
    try {
      return { status: 200, body: okBody(this.finishPair(source, this.beginPair(source), body)) };
    } catch (e) {
      return this.failure(e, 'pair');
    }
  }

  // ---- Which phone is calling ----

  /**
   * The phone a device key belongs to. A paired phone always gets in; wrong keys are counted
   * against where they came from, and that source is refused for a minute after too many.
   */
  authenticate(key: string | undefined, source: string): DeviceInfo {
    const found = key ? this.deps.devices.check(key) : null;
    if (found) return found.device;
    if (this.locked(this.authFailures, source)) throw tooMany();
    this.failed(this.authFailures, source, AUTH_FAILURES_PER_MINUTE);
    throw unpaired();
  }

  /**
   * The same, for a front that already knows which phone it should be (the relay names the lane's
   * phone before its key arrives): wrong keys count against that phone's id, not an address.
   */
  authenticateDevice(deviceId: string, key: string | undefined): DeviceInfo {
    if (this.locked(this.keyFailures, deviceId)) throw tooMany();
    const found = key ? this.deps.devices.check(key) : null;
    if (found && found.device.id === deviceId) return found.device;
    this.failed(this.keyFailures, deviceId, DEVICE_KEY_FAILURES_PER_MINUTE);
    throw unpaired();
  }

  /** Counts one call against the phone's minute. A front calls this before reading a body. */
  admit(deviceId: string): void {
    if (this.limited(this.calls, deviceId, CALLS_PER_MINUTE)) throw tooMany('Too many requests. Wait a minute.');
  }

  // ---- Removing a phone ----

  /** Runs when a phone is removed or dropped, so every front can close what it has open for it. */
  onRevoke(hook: (deviceId: string) => void): () => void {
    this.revokeHooks.add(hook);
    return () => this.revokeHooks.delete(hook);
  }

  /** Removes a phone: its key stops working and everything open for it is closed. False if it wasn't paired. */
  revoke(deviceId: string): boolean {
    const was = this.deps.devices.revoke(deviceId);
    this.dropDevice(deviceId);
    return was;
  }

  /** Ends a phone's open streams and tells every front to stop what it has in progress for it. */
  dropDevice(deviceId: string): void {
    for (const s of this.streams)
      if (s.deviceId === deviceId) {
        this.streams.delete(s);
        s.sink.end();
      }
    for (const hook of this.revokeHooks) {
      try {
        hook(deviceId);
      } catch (e) {
        this.deps.log.warn('link_revoke_hook_failed', { error: e instanceof Error ? e.message : String(e) });
      }
    }
  }

  // ---- Events ----

  /** One event to every phone, kept for reconnects. Works with no front listening. */
  publish(chatId: string | null, event: Record<string, unknown>): void {
    this.write({ chatId, event }, true);
  }

  /**
   * An event only for the phones listening now, with no `seq`: it says how things stand, and a phone
   * that comes back asks for that anew instead of reading what it was.
   */
  tell(chatId: string, event: Record<string, unknown>): void {
    if (this.streams.size) this.write({ chatId, event }, false);
  }

  private write(body: Record<string, unknown>, keep: boolean): void {
    let line: string;
    if (keep) {
      this.seq++;
      line = `${JSON.stringify({ seq: this.seq, ...body })}\n`;
      // Too big to keep or send: the phone fetches that chat again instead.
      if (Buffer.byteLength(line) > MAX_EVENT_BYTES)
        line = `${JSON.stringify({ seq: this.seq, chatId: body.chatId ?? null, event: { kind: 'reload' } })}\n`;
      this.ring.push(line);
      this.ringBytes += Buffer.byteLength(line);
      while (this.ring.length > RING || this.ringBytes > RING_BYTES) {
        this.ringBytes -= Buffer.byteLength(this.ring.shift()!);
        this.firstSeq++;
      }
    } else line = `${JSON.stringify(body)}\n`;
    for (const s of this.streams) {
      // A phone that isn't reading is dropped rather than queued for: it reconnects with `since`.
      if (s.sink.backlog() > STREAM_BACKLOG_BYTES) {
        this.streams.delete(s);
        s.sink.destroy();
        continue;
      }
      s.sink.write(line);
    }
  }

  /** Whether another phone's stream can be opened (one per phone; a reconnect replaces its own). */
  canSubscribe(deviceId: string): void {
    const others = [...this.streams].filter((s) => s.deviceId !== deviceId).length;
    if (others >= MAX_STREAMS) throw tooMany('Too many phones are watching. Try again soon.');
  }

  /**
   * Opens a phone's event stream: what it missed since `since` (or a `reset` when that is too old
   * or unknown), then every event as it happens. Returns what closes it.
   */
  subscribe(deviceId: string, since: number | null, sink: EventSink): () => void {
    this.canSubscribe(deviceId);
    // One stream per phone: a reconnect replaces the old one.
    for (const s of this.streams)
      if (s.deviceId === deviceId) {
        this.streams.delete(s);
        s.sink.end();
      }
    if (since === null || since < this.firstSeq - 1 || since > this.seq)
      sink.write(`${JSON.stringify({ seq: this.seq, kind: 'reset' })}\n`);
    else for (const line of this.ring.slice(this.ring.length - (this.seq - since))) sink.write(line);
    const stream: Stream = { sink, deviceId };
    this.streams.add(stream);
    return () => void this.streams.delete(stream);
  }

  // ---- The calls ----

  private failure(e: unknown, path: string): LinkResult {
    if (e instanceof LinkError) return errorResult(e);
    this.deps.log.warn('link_failed', { path, error: e instanceof Error ? e.message : String(e) });
    return errorResult(FAILED);
  }

  /**
   * One call from a paired phone. Never throws: the answer is the status and body the contract
   * names. `admitted` is for a front that already counted the call (before reading its body).
   */
  async handle(deviceId: string, call: LinkCall, admitted = false): Promise<LinkResult> {
    const mine = this.inFlight.get(deviceId) ?? 0;
    try {
      if (!this.deps.devices.has(deviceId)) throw unpaired();
      if (!admitted) this.admit(deviceId);
      if (mine >= CALLS_AT_ONCE) throw tooMany('Too many requests at once. Try again in a moment.');
    } catch (e) {
      return this.failure(e, call.path);
    }
    this.inFlight.set(deviceId, mine + 1);
    try {
      const data = await this.route(deviceId, call);
      if (data instanceof Download)
        return {
          status: 200,
          body: okBody({ name: data.file.name, mime: data.file.mime, bytes: data.file.data.length }),
          file: data.file,
        };
      return { status: 200, body: okBody(data) };
    } catch (e) {
      return this.failure(e, call.path);
    } finally {
      const left = (this.inFlight.get(deviceId) ?? 1) - 1;
      if (left > 0) this.inFlight.set(deviceId, left);
      else this.inFlight.delete(deviceId);
    }
  }

  private async route(deviceId: string, call: LinkCall): Promise<unknown> {
    const api = this.deps.api;
    const path = call.path;
    if (!path.startsWith('/api/v1/')) throw notFound();
    // Still paired once the body is in: a phone removed meanwhile changes nothing.
    const stillPaired = () => {
      if (!this.deps.devices.has(deviceId)) throw unpaired();
    };
    const readJson = async () => {
      const b = call.json ? await call.json() : null;
      stillPaired();
      return b;
    };
    const get = call.method === 'GET';
    const post = call.method === 'POST';
    const parts = path.slice('/api/v1/'.length).split('/');
    const id = (s: string | undefined) => {
      if (!s || !ID.test(s)) throw notFound();
      return s;
    };
    const q = (k: string) => call.query?.[k] ?? null;
    const [a, b, c, d, e] = parts;
    if (parts.length === 1) {
      if (get && a === 'hello') return api.hello();
      if (get && a === 'projects') return api.projects();
      if (get && a === 'folders') {
        if (!api.folders) throw notFound();
        return api.folders();
      }
      if (get && a === 'models') {
        if (!api.models) throw notFound();
        return api.models();
      }
      if (get && a === 'skills') {
        if (!api.skills) throw notFound();
        return api.skills();
      }
      if (get && a === 'chats') {
        const pid = q('projectId');
        return api.chats(pid === null ? null : id(pid));
      }
      if (post && a === 'chats') return api.createChat(await readJson());
      if (get && a === 'huddles') return api.huddles();
      if (get && a === 'profiles') return api.profiles();
      if (get && a === 'brain') return api.brain();
      if (post && a === 'attachments') return this.upload(deviceId, call, stillPaired);
      if (post && a === 'broadcast') return api.broadcast(await readJson());
    }
    if (parts.length === 2 && a === 'usage' && get && b === 'accounts') {
      if (!api.accountUsage) throw notFound();
      const r = q('refresh');
      return api.accountUsage(r === '1' || r === 'true');
    }
    if (parts.length === 3 && a === 'projects' && post && c === 'pin') {
      if (!api.pinProject) throw notFound();
      return api.pinProject(id(b), await readJson());
    }
    // A file a chat owns or a file strictly inside its workspace, or its preview (version 2/3).
    if (get && a === 'attachments' && (parts.length === 2 || (parts.length === 3 && c === 'preview'))) {
      if (!b || !FILE_ID.test(b)) throw notFound();
      return new Download(await api.file(b, { preview: parts.length === 3, remote: call.remote === true }));
    }
    if (parts.length >= 3 && a === 'chats' && api.hidden?.(id(b))) throw notFound();
    if (parts.length === 3 && a === 'chats') {
      const chatId = id(b);
      if (get && c === 'messages') {
        const before = q('before');
        const limitRaw = q('limit');
        const limit = limitRaw === null ? 50 : Number(limitRaw);
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalid('limit must be 1 to 100.');
        return api.messages(chatId, before === null ? null : id(before), limit);
      }
      if (get && c === 'files') return api.files(chatId, { scope: q('scope'), dir: q('dir'), query: q('q') });
      if (get && c === 'commands') {
        if (!api.commands) throw notFound();
        return api.commands(chatId);
      }
      if (get && c === 'queue') {
        if (!api.queue) throw notFound();
        return api.queue(chatId);
      }
      if (get && c === 'usage') {
        if (!api.usage) throw notFound();
        return api.usage(chatId);
      }
      if (get && c === 'tasks') {
        if (!api.tasks) throw notFound();
        return api.tasks(chatId);
      }
      if (get && c === 'changes') {
        if (!api.changes) throw notFound();
        return api.changes(chatId);
      }
      if (post && c === 'send') return api.send(chatId, await readJson());
      if (post && c === 'stop') return api.stop(chatId);
      if (post && c === 'options') {
        if (!api.setOptions) throw notFound();
        return api.setOptions(chatId, await readJson());
      }
      if (post && c === 'organize') {
        if (!api.organize) throw notFound();
        return api.organize(chatId, await readJson());
      }
      if (post && c === 'permission') {
        const answer = await readJson();
        // From outside the home network, a phone may say yes only if its switch on the PC allows it.
        // No is always taken.
        if (
          call.remote &&
          (answer as { allow?: unknown } | null)?.allow === true &&
          this.deps.devices.get(deviceId)?.approveRemote !== true
        )
          throw new LinkError(
            403,
            'forbidden',
            "This phone may not approve from outside your network. Approve on the PC, or turn that on for this phone in the PC's Settings, Devices and phone.",
          );
        return api.permission(chatId, answer);
      }
      if (post && c === 'huddle') return api.startHuddle(chatId, await readJson());
    }
    if (parts.length === 4 && a === 'chats' && c === 'tasks') {
      const chatId = id(b);
      if (get && d === 'detail' && api.taskDetail) return api.taskDetail(chatId, q('id') ?? '');
      if (post && d === 'stop' && api.taskStop) return api.taskStop(chatId, await readJson());
    }
    if (parts.length === 4 && a === 'chats' && c === 'changes' && get && d === 'diff') {
      if (!api.changeDiff) throw notFound();
      return api.changeDiff(id(b), q('path') ?? '');
    }
    if (parts.length === 4 && a === 'chats' && c === 'queue' && post) {
      if (d === 'send-next') {
        if (!api.queueSendNext) throw notFound();
        return api.queueSendNext(id(b));
      }
      if (d === 'reorder') {
        if (!api.queueReorder) throw notFound();
        return api.queueReorder(id(b), await readJson());
      }
    }
    if (parts.length === 5 && a === 'chats' && c === 'queue' && post) {
      const chatId = id(b);
      const qid = id(d);
      if (e === 'edit' && api.queueEdit) return api.queueEdit(chatId, qid, await readJson());
      if (e === 'delete' && api.queueDelete) return api.queueDelete(chatId, qid);
      if (e === 'send-now' && api.queueSendNow) return api.queueSendNow(chatId, qid);
      if (e === 'hold' && api.queueHold) return api.queueHold(chatId, qid, await readJson());
      if (e === 'move' && api.queueMove) return api.queueMove(chatId, qid, await readJson());
    }
    if (parts.length === 3 && a === 'huddles' && post && c === 'say') return api.huddleSay(id(b), await readJson());
    if (parts.length === 3 && a === 'huddles' && post && c === 'finish') return api.huddleFinish(id(b));
    if (parts.length === 2 && a === 'brain') {
      if (get && b === 'node') {
        // Graph ids carry paths (d:3:README.md): any printable text up to 1200 characters.
        const nodeId = q('id') ?? '';
        // oxlint-disable-next-line no-control-regex -- control characters are what this refuses
        if (!nodeId || nodeId.length > 1200 || /[\u0000-\u001f\u007f]/.test(nodeId)) throw invalid('Say which node.');
        return api.brainNode(nodeId);
      }
      if (post && b === 'ask') return api.brainAsk(await readJson());
    }
    throw notFound();
  }

  private async upload(deviceId: string, call: LinkCall, stillPaired: () => void): Promise<unknown> {
    const chatId = call.query?.chatId ?? '';
    if (!ID.test(chatId)) throw invalid('Say which chat the file is for.');
    const mime = (call.upload?.mime ?? '').split(';')[0]!.trim().toLowerCase();
    if (!call.upload || !(UPLOAD_TYPES as readonly string[]).includes(mime))
      throw new LinkError(
        400,
        'invalid',
        "That kind of file can't be sent. Send PNG, JPEG, WebP, GIF, PDF, Markdown, JSON, CSV or UTF-8 text.",
      );
    const name = storedName(call.query?.name ?? '', mime as (typeof UPLOAD_TYPES)[number]);
    if (!name) throw invalid('Give the file a plain name of 1 to 120 characters.');
    // A budget for what's read into memory at once, and for what one phone sends an hour.
    const now = this.now();
    let used = this.uploadBytes.get(deviceId);
    if (!used || now - used.since > 3_600_000) this.uploadBytes.set(deviceId, (used = { bytes: 0, since: now }));
    const declared = Number(call.upload.declaredBytes ?? 0);
    if (
      used.bytes >= UPLOAD_BYTES_PER_HOUR ||
      used.bytes + (Number.isFinite(declared) ? declared : 0) > UPLOAD_BYTES_PER_HOUR
    )
      throw new LinkError(429, 'rate_limited', 'That is a lot of files for one hour. Try again later.');
    const mineNow = this.uploading.get(deviceId) ?? 0;
    const allNow = [...this.uploading.values()].reduce((x, y) => x + y, 0);
    if (mineNow >= UPLOADS_PER_DEVICE || allNow >= UPLOADS_IN_ALL)
      throw new LinkError(409, 'busy', 'Other files are still being sent. Try again in a moment.');
    this.uploading.set(deviceId, mineNow + 1);
    try {
      const data = await call.upload.read(MAX_UPLOAD_BYTES);
      if (data === null) {
        used.bytes += MAX_UPLOAD_BYTES;
        if (used.bytes > UPLOAD_BYTES_PER_HOUR)
          throw new LinkError(429, 'rate_limited', 'That is a lot of files for one hour. Try again later.');
        throw new LinkError(413, 'too_large', 'That file is over 20 MB.');
      }
      if (!data.length) throw invalid('That file is empty.');
      used.bytes += data.length;
      // With no length given up front (the relay), the hour's budget is checked as the bytes land.
      if (used.bytes > UPLOAD_BYTES_PER_HOUR)
        throw new LinkError(429, 'rate_limited', 'That is a lot of files for one hour. Try again later.');
      if (!bytesMatch(mime, data)) throw invalid("That file isn't the kind it says it is.");
      stillPaired();
      return await this.deps.api.upload(chatId, name, mime, data);
    } finally {
      const left = (this.uploading.get(deviceId) ?? 1) - 1;
      if (left > 0) this.uploading.set(deviceId, left);
      else this.uploading.delete(deviceId);
    }
  }
}
