// The Desktop link server (docs/contracts.md, section 3): HTTPS with the link's own pinned
// certificate, one-time pairing tokens, per-phone keys, the /api/v1 calls and the event stream.
// It knows nothing about chats itself: every call goes to a LinkApi (electron/link/service.ts),
// which runs the desktop's own checked handlers. No Electron imports.
import https from 'node:https';
import type http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Devices, DeviceInfo } from '../remote/devices';
import type { LinkCert } from './cert';

export const LINK_VERSION = 1;
export const DEFAULT_LINK_PORT = 47821;
const TOKEN_MS = 10 * 60 * 1000;
const MAX_JSON_BYTES = 64 * 1024;
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const CALLS_PER_MINUTE = 120;
const PAIR_FAILURES_PER_MINUTE = 5;
/** Wrong device keys from one address before it's refused for a minute (paired phones still get in). */
const AUTH_FAILURES_PER_MINUTE = 10;
const RING = 2000;
/** What the replay ring may hold in all; the oldest lines go first. */
const RING_BYTES = 8 * 1024 * 1024;
/** A bigger event is sent as a `reload` of its chat instead. */
const MAX_EVENT_BYTES = 256 * 1024;
/** Event streams open at once (one per phone). */
const MAX_STREAMS = 10;
/** A phone this far behind on its stream is dropped; it reconnects with `since`. */
const STREAM_BACKLOG_BYTES = 2 * 1024 * 1024;
/** Uploads read at once, per phone and in all, and what one phone may send an hour. */
const UPLOADS_PER_DEVICE = 2;
const UPLOADS_IN_ALL = 4;
const UPLOAD_BYTES_PER_HOUR = 500 * 1024 * 1024;
/** Connections at once, in all and from one address. */
const MAX_CONNECTIONS = 64;
const CONNECTIONS_PER_ADDRESS = 16;
const PING_MS = 25_000;
export const UPLOAD_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/markdown',
] as const;

/** The file extension each type is stored with; the first is used when a name has none of them. */
const EXTENSIONS: Record<(typeof UPLOAD_TYPES)[number], string[]> = {
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
  'image/gif': ['gif'],
  'application/pdf': ['pdf'],
  'text/plain': ['txt'],
  'text/markdown': ['md', 'markdown'],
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

/** What the server asks of the desktop. Each throws LinkError (or anything else, which is a 500). */
export interface LinkApi {
  hello(): unknown;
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
  startHuddle(chatId: string, body: unknown): Promise<unknown>;
  profiles(): Promise<unknown>;
  /** The Brain: the knowledge graph (trimmed for a phone), each project's last two weeks, the assistant's budget. */
  brain(): Promise<unknown>;
  /** One node of the graph: the start of its text, its outline, what it links to. */
  brainNode(id: string): Promise<unknown>;
  /** A question for the Brain's assistant (on the PC's Claude API key). */
  brainAsk(body: unknown): Promise<unknown>;
}

export interface LinkServerDeps {
  cert: LinkCert;
  devices: Devices;
  api: LinkApi;
  log: { info(e: string, d?: Record<string, unknown>): void; warn(e: string, d?: Record<string, unknown>): void };
  pcName(): string;
  pcId(): string;
  /** A phone just paired: the desktop says so. */
  onPaired?(device: DeviceInfo): void;
  /** The last run's highest seq, if it was saved. */
  lastSeq?(): number;
  now?(): number;
}

interface Stream {
  res: http.ServerResponse;
  deviceId: string;
}

/** A failure budget: `until` is when a lockout ends. */
interface Budget {
  count: number;
  since: number;
  until: number;
}

export interface PairingOffer {
  url: string;
  token: string;
  hosts: string[];
  port: number;
  fingerprint: string;
  pcName: string;
  expiresAt: number;
}

const ID = /^[0-9]{1,15}$/;
const json = (data: unknown) => JSON.stringify({ ok: true, data: data ?? null });

export class LinkServer {
  private server: https.Server | null = null;
  private readonly streams = new Set<Stream>();
  private token: { value: string; expires: number } | null = null;
  private readonly pairFailures = new Map<string, Budget>();
  private readonly authFailures = new Map<string, Budget>();
  private readonly calls = new Map<string, { count: number; since: number }>();
  private readonly uploadBytes = new Map<string, { bytes: number; since: number }>();
  private readonly uploading = new Map<string, number>();
  /** Requests in progress, by phone, so removing a phone stops them. */
  private readonly active = new Map<string, Set<http.IncomingMessage>>();
  private readonly perAddress = new Map<string, number>();
  private readonly ring: string[] = [];
  private ringBytes = 0;
  /**
   * Starts above this run's start time in microseconds and above the last run's highest (see
   * deps.lastSeq), so a phone's `since` from an earlier run is always too old.
   */
  private seq: number;
  private firstSeq: number;
  private ping: NodeJS.Timeout | null = null;

  constructor(private readonly deps: LinkServerDeps) {
    this.seq = Math.max(this.now() * 1000, (deps.lastSeq?.() ?? 0) + 1_000_000);
    this.firstSeq = this.seq + 1;
  }

  /** The highest seq so far, for the next run to start above. */
  get lastSeq(): number {
    return this.seq;
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  /** Phones with the event stream open now. */
  get watching(): number {
    return this.streams.size;
  }

  get listening(): boolean {
    return this.server?.listening ?? false;
  }

  async listen(host: string, port: number): Promise<number> {
    await this.close();
    const server = https.createServer(
      { key: this.deps.cert.keyPem, cert: this.deps.cert.certPem, minVersion: 'TLSv1.2', handshakeTimeout: 10_000 },
      (req, res) =>
        void this.handle(req, res).catch(() =>
          this.fail(res, new LinkError(500, 'failed', 'Something went wrong on the PC.')),
        ),
    );
    server.headersTimeout = 20_000;
    server.requestTimeout = 120_000;
    server.maxConnections = MAX_CONNECTIONS;
    server.on('connection', (socket: Socket) => {
      const ip = socket.remoteAddress ?? '';
      const n = (this.perAddress.get(ip) ?? 0) + 1;
      if (n > CONNECTIONS_PER_ADDRESS) return void socket.destroy();
      this.perAddress.set(ip, n);
      socket.once('close', () => {
        const left = (this.perAddress.get(ip) ?? 1) - 1;
        if (left > 0) this.perAddress.set(ip, left);
        else this.perAddress.delete(ip);
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => resolve());
    });
    this.server = server;
    this.ping = setInterval(() => {
      this.write({ kind: 'ping' }, false);
      this.sweep();
    }, PING_MS);
    this.ping.unref();
    return (server.address() as AddressInfo).port;
  }

  async close(): Promise<void> {
    if (this.ping) clearInterval(this.ping);
    this.ping = null;
    for (const s of this.streams) s.res.end();
    this.streams.clear();
    const s = this.server;
    this.server = null;
    if (s) await new Promise<void>((r) => s.close(() => r()));
  }

  /** A new pairing code; any earlier one stops working. */
  offer(hosts: string[], port: number): PairingOffer {
    const value = randomBytes(32).toString('base64url');
    const expiresAt = this.now() + TOKEN_MS;
    this.token = { value, expires: expiresAt };
    const pcName = this.deps.pcName().slice(0, 60);
    const q = new URLSearchParams({
      v: String(LINK_VERSION),
      h: hosts.join(','),
      p: String(port),
      fp: this.deps.cert.fingerprint,
      t: value,
      n: pcName,
    });
    return {
      url: `nightport://pair?${q}`,
      token: value,
      hosts,
      port,
      fingerprint: this.deps.cert.fingerprint,
      pcName,
      expiresAt,
    };
  }

  cancelOffer(): void {
    this.token = null;
  }

  /** Drops a removed phone's open streams, and stops its requests in progress (an upload, say). */
  dropDevice(id: string): void {
    for (const s of this.streams)
      if (s.deviceId === id) {
        s.res.end();
        this.streams.delete(s);
      }
    for (const req of this.active.get(id) ?? []) req.destroy();
    this.active.delete(id);
  }

  /** Forgets budgets nobody has used for two minutes. */
  private sweep(): void {
    const now = this.now();
    for (const map of [this.pairFailures, this.authFailures])
      for (const [k, b] of map) if (b.until <= now && now - b.since > 120_000) map.delete(k);
    for (const [k, c] of this.calls) if (now - c.since > 120_000) this.calls.delete(k);
    for (const [k, u] of this.uploadBytes) if (now - u.since > 3_600_000) this.uploadBytes.delete(k);
  }

  /** One event to every phone, kept for reconnects. */
  publish(chatId: string | null, event: Record<string, unknown>): void {
    this.write({ chatId, event }, true);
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
      if (s.res.writableLength > STREAM_BACKLOG_BYTES) {
        this.streams.delete(s);
        s.res.destroy();
        continue;
      }
      s.res.write(line);
    }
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

  /** A failure; the `max`th within a minute locks the address out for a minute from now. */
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

  private send(res: http.ServerResponse, status: number, body: string): void {
    if (res.headersSent) return void res.end();
    // A body over its limit isn't read to the end: answer, then close the connection.
    const cut = (res.req as (http.IncomingMessage & { overLimit?: boolean }) | undefined)?.overLimit === true;
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...(cut ? { connection: 'close' } : {}),
    });
    if (cut) res.once('finish', () => res.req?.socket.destroy());
    res.end(body);
  }

  private fail(res: http.ServerResponse, e: LinkError): void {
    this.send(res, e.status, JSON.stringify({ ok: false, error: e.message, code: e.code }));
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'https://link');
    const ip = req.socket.remoteAddress ?? '';
    const path = url.pathname;
    try {
      if (!path.startsWith('/api/v1/')) throw notFound();
      if (path === '/api/v1/pair') return this.send(res, 200, json(await this.pair(req, ip)));
      // A paired phone always gets in; wrong keys from one address are counted, and locked out.
      const key = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(req.headers.authorization ?? '')?.[1];
      const found = key ? this.deps.devices.check(key) : null;
      if (!found) {
        if (this.locked(this.authFailures, ip))
          throw new LinkError(429, 'rate_limited', 'Too many tries. Wait a minute.');
        this.failed(this.authFailures, ip, AUTH_FAILURES_PER_MINUTE);
        throw new LinkError(401, 'unpaired', 'This phone is not paired with the PC, or its pairing was removed.');
      }
      const device = found.device;
      if (this.limited(this.calls, device.id, CALLS_PER_MINUTE))
        throw new LinkError(429, 'rate_limited', 'Too many requests. Wait a minute.');
      if (path === '/api/v1/events' && req.method === 'GET') return this.events(req, res, url, device);
      const mine = this.active.get(device.id) ?? new Set();
      this.active.set(device.id, mine.add(req));
      res.once('close', () => mine.delete(req));
      // Still paired once the body is in: a phone removed meanwhile changes nothing.
      const stillPaired = () => {
        if (!this.deps.devices.check(key!))
          throw new LinkError(401, 'unpaired', 'This phone is not paired with the PC, or its pairing was removed.');
      };
      const data = await this.route(req, url, path, device.id, stillPaired);
      return this.send(res, 200, json(data));
    } catch (e) {
      if (e instanceof LinkError) return this.fail(res, e);
      this.deps.log.warn('link_failed', { path, error: e instanceof Error ? e.message : String(e) });
      return this.fail(res, new LinkError(500, 'failed', 'Something went wrong on the PC.'));
    }
  }

  private async pair(req: http.IncomingMessage, ip: string): Promise<unknown> {
    if (req.method !== 'POST') throw notFound();
    if (this.locked(this.pairFailures, ip)) throw new LinkError(429, 'rate_limited', 'Too many tries. Wait a minute.');
    // Spent on the first try, right or wrong: one pairing per code.
    const t = this.token;
    this.token = null;
    let body: { token?: unknown; deviceName?: unknown; platform?: unknown };
    try {
      body = (await readJsonBody(req)) as typeof body;
    } catch (e) {
      this.failed(this.pairFailures, ip, PAIR_FAILURES_PER_MINUTE);
      throw e;
    }
    body ??= {};
    const given = typeof body.token === 'string' ? Buffer.from(body.token) : Buffer.alloc(0);
    const ok =
      t !== null &&
      this.now() < t.expires &&
      given.length === Buffer.byteLength(t.value) &&
      timingSafeEqual(given, Buffer.from(t.value));
    if (!ok) {
      this.failed(this.pairFailures, ip, PAIR_FAILURES_PER_MINUTE);
      this.deps.log.warn('link_pair_refused', { ip });
      throw new LinkError(401, 'unpaired', 'That pairing code is wrong or has expired. Show a new one on the PC.');
    }
    const name = typeof body.deviceName === 'string' ? body.deviceName.trim() : '';
    // oxlint-disable-next-line no-control-regex -- control characters are what this refuses
    if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name))
      throw invalid('Give the phone a name of 1 to 60 characters.');
    if (body.platform !== 'android' && body.platform !== 'ios') throw invalid('The platform must be android or ios.');
    const { device, key } = this.deps.devices.pair(name);
    this.deps.devices.check(key);
    this.deps.log.info('link_paired', { device: name, platform: body.platform, ip });
    this.deps.onPaired?.(device);
    return { deviceId: device.id, deviceKey: key, pcName: this.deps.pcName().slice(0, 60), pcId: this.deps.pcId() };
  }

  private events(req: http.IncomingMessage, res: http.ServerResponse, url: URL, device: DeviceInfo): void {
    const others = [...this.streams].filter((s) => s.deviceId !== device.id).length;
    if (others >= MAX_STREAMS)
      throw new LinkError(429, 'rate_limited', 'Too many phones are watching. Try again soon.');
    res.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    res.flushHeaders();
    // One stream per phone: a reconnect replaces the old one.
    for (const s of this.streams)
      if (s.deviceId === device.id) {
        this.streams.delete(s);
        s.res.end();
      }
    const raw = url.searchParams.get('since');
    const since = raw !== null && /^\d{1,16}$/.test(raw) ? Number(raw) : null;
    if (since === null || since < this.firstSeq - 1 || since > this.seq)
      res.write(`${JSON.stringify({ seq: this.seq, kind: 'reset' })}\n`);
    else for (const line of this.ring.slice(this.ring.length - (this.seq - since))) res.write(line);
    const stream: Stream = { res, deviceId: device.id };
    this.streams.add(stream);
    req.on('close', () => this.streams.delete(stream));
  }

  private async route(
    req: http.IncomingMessage,
    url: URL,
    path: string,
    deviceId: string,
    stillPaired: () => void,
  ): Promise<unknown> {
    const api = this.deps.api;
    const readJson = async (r: http.IncomingMessage) => {
      const b = await readJsonBody(r);
      stillPaired();
      return b;
    };
    const get = req.method === 'GET';
    const post = req.method === 'POST';
    const parts = path.slice('/api/v1/'.length).split('/');
    const id = (s: string | undefined) => {
      if (!s || !ID.test(s)) throw notFound();
      return s;
    };
    const q = (k: string) => url.searchParams.get(k);
    const [a, b, c] = parts;
    if (parts.length === 1) {
      if (get && a === 'hello') return api.hello();
      if (get && a === 'projects') return api.projects();
      if (get && a === 'chats') {
        const pid = q('projectId');
        return api.chats(pid === null ? null : id(pid));
      }
      if (post && a === 'chats') return api.createChat(await readJson(req));
      if (get && a === 'huddles') return api.huddles();
      if (get && a === 'profiles') return api.profiles();
      if (get && a === 'brain') return api.brain();
      if (post && a === 'attachments') return this.upload(req, url, deviceId, stillPaired);
    }
    if (parts.length === 3 && a === 'chats') {
      const chatId = id(b);
      if (get && c === 'messages') {
        const before = q('before');
        const limitRaw = q('limit');
        const limit = limitRaw === null ? 50 : Number(limitRaw);
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalid('limit must be 1 to 100.');
        return api.messages(chatId, before === null ? null : id(before), limit);
      }
      if (post && c === 'send') return api.send(chatId, await readJson(req));
      if (post && c === 'stop') return api.stop(chatId);
      if (post && c === 'permission') return api.permission(chatId, await readJson(req));
      if (post && c === 'huddle') return api.startHuddle(chatId, await readJson(req));
    }
    if (parts.length === 3 && a === 'huddles' && post && c === 'say') return api.huddleSay(id(b), await readJson(req));
    if (parts.length === 2 && a === 'brain') {
      if (get && b === 'node') {
        // Graph ids carry paths (d:3:README.md): any printable text up to 1200 characters.
        const nodeId = q('id') ?? '';
        if (!nodeId || nodeId.length > 1200 || /[\u0000-\u001f\u007f]/.test(nodeId)) throw invalid('Say which node.');
        return api.brainNode(nodeId);
      }
      if (post && b === 'ask') return api.brainAsk(await readJson(req));
    }
    throw notFound();
  }

  private async upload(
    req: http.IncomingMessage,
    url: URL,
    deviceId: string,
    stillPaired: () => void,
  ): Promise<unknown> {
    const chatId = url.searchParams.get('chatId') ?? '';
    if (!ID.test(chatId)) throw invalid('Say which chat the file is for.');
    const mime = (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (!(UPLOAD_TYPES as readonly string[]).includes(mime))
      throw new LinkError(400, 'invalid', "That kind of file can't be sent. Send PNG, JPEG, WebP, GIF, PDF or text.");
    const name = storedName(url.searchParams.get('name') ?? '', mime as (typeof UPLOAD_TYPES)[number]);
    if (!name) throw invalid('Give the file a plain name of 1 to 120 characters.');
    // A budget for what's read into memory at once, and for what one phone sends an hour.
    const now = this.now();
    let used = this.uploadBytes.get(deviceId);
    if (!used || now - used.since > 3_600_000) this.uploadBytes.set(deviceId, (used = { bytes: 0, since: now }));
    const declared = Number(req.headers['content-length'] ?? 0);
    if (used.bytes + (Number.isFinite(declared) ? declared : 0) > UPLOAD_BYTES_PER_HOUR)
      throw new LinkError(429, 'rate_limited', 'That is a lot of files for one hour. Try again later.');
    const mineNow = this.uploading.get(deviceId) ?? 0;
    const allNow = [...this.uploading.values()].reduce((a, b) => a + b, 0);
    if (mineNow >= UPLOADS_PER_DEVICE || allNow >= UPLOADS_IN_ALL)
      throw new LinkError(409, 'busy', 'Other files are still being sent. Try again in a moment.');
    this.uploading.set(deviceId, mineNow + 1);
    try {
      const data = await readBody(req, MAX_UPLOAD_BYTES);
      if (data === null) throw new LinkError(413, 'too_large', 'That file is over 20 MB.');
      if (!data.length) throw invalid('That file is empty.');
      used.bytes += data.length;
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

/** How far past its limit a body is still read (and dropped), so the phone gets a clean 413. */
const DRAIN_BYTES = 1024 * 1024;

/**
 * A request body, or null when it is over the limit. A little over is read and dropped, so the
 * answer arrives cleanly; far over, the rest isn't waited for: the request is marked, and the
 * answer closes the connection.
 */
function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const cut = () => {
      (req as http.IncomingMessage & { overLimit?: boolean }).overLimit = true;
      req.removeAllListeners('data');
      req.removeAllListeners('end');
      req.pause();
      resolve(null);
    };
    if (Number(req.headers['content-length'] ?? 0) > limit + DRAIN_BYTES) return cut();
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit + DRAIN_BYTES) return cut();
      if (size > limit) chunks.length = 0;
      else chunks.push(chunk);
    });
    req.on('end', () => resolve(size > limit ? null : Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const type = (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
  if (type !== 'application/json') throw invalid('Send JSON.');
  const body = await readBody(req, MAX_JSON_BYTES);
  if (body === null) throw new LinkError(413, 'too_large', 'That request is too large.');
  try {
    return JSON.parse(body.toString('utf8') || 'null');
  } catch {
    throw invalid();
  }
}
