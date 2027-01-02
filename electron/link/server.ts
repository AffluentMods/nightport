// The Desktop link's HTTPS front (docs/contracts.md, section 3): the link's own pinned
// certificate, connection caps, reading bodies, and the event stream as a response. Which phone is
// calling is settled here from its key; the routes, the limits per phone, pairing and the events
// themselves are in core.ts, which knows nothing about HTTPS. No Electron imports.
import https from 'node:https';
import type http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import type { Devices, DeviceInfo } from '../remote/devices';
import type { ComputersFront } from '../computers/service';
import type { LinkCert } from './cert';
import type { TypedPairing } from './typed-pairing';
import {
  LINK_VERSION,
  LinkCore,
  LinkError,
  MAX_JSON_BYTES,
  errorResult,
  invalid,
  notFound,
  okBody,
  type LinkApi,
  type LinkBody,
  type LinkCall,
} from './core';

export {
  LINK_VERSION,
  LinkError,
  MAX_UPLOAD_BYTES,
  UPLOAD_TYPES,
  bytesMatch,
  invalid,
  notFound,
  storedName,
  type LinkApi,
} from './core';

export const DEFAULT_LINK_PORT = 47821;
/** Connections at once, in all and from one address (before a phone has said who it is). */
const MAX_CONNECTIONS = 64;
const CONNECTIONS_PER_ADDRESS = 16;

export interface LinkServerDeps {
  cert: LinkCert;
  devices: Devices;
  api: LinkApi;
  log: { info(e: string, d?: Record<string, unknown>): void; warn(e: string, d?: Record<string, unknown>): void };
  pcName(): string;
  pcId(): string;
  /** A phone just paired: the desktop says so. */
  onPaired?(device: DeviceInfo): void;
  onFirstUse?(device: DeviceInfo): void;
  /** The last run's highest seq, if it was saved. */
  lastSeq?(): number;
  now?(): number;
  /** My other PCs (electron/computers): two calls of their own, which no phone's key opens. Left out: none. */
  computers?: Pick<ComputersFront, 'handle'>;
  /** Whether phones are served too. False: only computers are, and a phone finds nothing here. */
  phones?: boolean;
  /** Pairing by a typed code. Left out, its calls are unknown here, as on an older PC. */
  typed?: TypedPairing;
  /** The core to serve. Left out, the server makes its own and runs it while it listens. */
  core?: LinkCore;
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

export class LinkServer {
  private server: https.Server | null = null;
  readonly core: LinkCore;
  private readonly ownCore: boolean;
  /** Requests in progress, by phone, so removing a phone stops them. */
  private readonly active = new Map<string, Set<http.IncomingMessage>>();
  private readonly perAddress = new Map<string, number>();
  private readonly offRevoke: () => void;

  constructor(private readonly deps: LinkServerDeps) {
    this.ownCore = !deps.core;
    this.core = deps.core ?? new LinkCore(deps);
    this.offRevoke = this.core.onRevoke((id) => {
      for (const req of this.active.get(id) ?? []) req.destroy();
      this.active.delete(id);
    });
  }

  /** The highest seq so far, for the next run to start above. */
  get lastSeq(): number {
    return this.core.lastSeq;
  }

  /** Phones with the event stream open now. */
  get watching(): number {
    return this.core.watching;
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
          this.fail(res, new LinkError(500, 'failed', 'Something went wrong on your computer.')),
        ),
    );
    server.headersTimeout = 20_000;
    server.requestTimeout = 120_000;
    // A phone reuses a quiet connection for up to 15 seconds. Node lets go after 6, and what the phone sends in
    // that same moment is lost: so the phone is always the one to hang up first.
    server.keepAliveTimeout = 30_000;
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
    if (this.ownCore) this.core.start();
    return (server.address() as AddressInfo).port;
  }

  /** Stops listening and ends this front's streams. A core it was given keeps running for other fronts. */
  async close(): Promise<void> {
    if (this.ownCore) this.core.stop();
    for (const end of this.streamEnds) end();
    this.streamEnds.clear();
    const s = this.server;
    this.server = null;
    if (s) await new Promise<void>((r) => s.close(() => r()));
  }

  /** Lets go of the core's revoke hook, when the server is done with for good. */
  dispose(): void {
    this.offRevoke();
  }

  /** A new pairing code; any earlier one stops working. */
  offer(hosts: string[], port: number): PairingOffer {
    const { value, expiresAt } = this.core.newToken();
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
    this.core.cancelToken();
  }

  /** Drops a removed phone's open streams, and stops its requests in progress (an upload, say). */
  dropDevice(id: string): void {
    this.core.dropDevice(id);
  }

  /** One event to every phone, kept for reconnects. */
  publish(chatId: string | null, event: Record<string, unknown>): void {
    this.core.publish(chatId, event);
  }

  /** What ends each stream this front has open. */
  private readonly streamEnds = new Set<() => void>();

  private send(res: http.ServerResponse, status: number, body: LinkBody): void {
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
    res.end(JSON.stringify(body));
  }

  private fail(res: http.ServerResponse, e: LinkError): void {
    const r = errorResult(e);
    this.send(res, r.status, r.body);
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const ip = req.socket.remoteAddress ?? '';
    let path = '';
    try {
      let url: URL;
      try {
        url = new URL(req.url ?? '/', 'https://link');
      } catch {
        throw invalid('Bad request URL.');
      }
      path = url.pathname;
      if (!path.startsWith('/api/v1/')) throw notFound();
      if (this.deps.computers && path.startsWith('/api/v1/computers/')) {
        if (req.method !== 'POST') throw notFound();
        const r = await this.deps.computers.handle(path, ip, await readJsonBody(req));
        return this.send(res, r.status, r.body);
      }
      // As if nothing listened: any answer would tell a phone something about its pairing.
      if (this.deps.phones === false) return void req.socket.destroy();
      if (path === '/api/v1/pair') {
        if (req.method !== 'POST') throw notFound();
        // Pairing is counted per address: there is no phone to count against yet.
        const token = this.core.beginPair(ip);
        let body: unknown;
        try {
          body = await readJsonBody(req);
        } catch (e) {
          this.core.pairFailed(ip);
          throw e;
        }
        return this.send(res, 200, okBody(this.core.finishPair(ip, token, body)));
      }
      const { typed } = this.deps;
      if (typed && path.startsWith('/api/v1/pair/code/')) {
        this.core.typedCall(ip);
        if (req.method !== 'POST') throw notFound();
        const body = await readJsonBody(req);
        if (path === '/api/v1/pair/code/start') return this.send(res, 200, okBody(typed.start(ip, body)));
        if (path === '/api/v1/pair/code/prove') return this.send(res, 200, okBody(typed.prove(ip, body)));
        if (path !== '/api/v1/pair/code/finish') throw notFound();
        const done = typed.finish(body);
        return this.send(res, done ? 200 : 202, okBody(done));
      }
      const key = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(req.headers.authorization ?? '')?.[1];
      const device = this.core.authenticate(key, ip);
      // Counted before any body is read; from here on every limit is the phone's own.
      this.core.admit(device.id);
      if (path === '/api/v1/events' && req.method === 'GET') return this.events(req, res, url, device);
      const mine = this.active.get(device.id) ?? new Set();
      this.active.set(device.id, mine.add(req));
      res.once('close', () => mine.delete(req));
      const call: LinkCall = {
        method: req.method ?? 'GET',
        path,
        query: Object.fromEntries(url.searchParams),
        json: () => readJsonBody(req),
        upload: {
          mime: req.headers['content-type'] ?? '',
          declaredBytes: Number(req.headers['content-length'] ?? 0),
          read: (limit) => readBody(req, limit),
        },
      };
      const result = await this.core.handle(device.id, call, true);
      if (result.file) {
        // A download: the bytes themselves, named in a header (never as a path).
        res.writeHead(200, {
          'content-type': result.file.mime,
          'content-length': result.file.data.length,
          'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(result.file.name)}`,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        });
        return void res.end(result.file.data);
      }
      return this.send(res, result.status, result.body);
    } catch (e) {
      if (e instanceof LinkError) return this.fail(res, e);
      this.deps.log.warn('link_failed', { path, error: e instanceof Error ? e.message : String(e) });
      return this.fail(res, new LinkError(500, 'failed', 'Something went wrong on your computer.'));
    }
  }

  private events(req: http.IncomingMessage, res: http.ServerResponse, url: URL, device: DeviceInfo): void {
    // Refused before the headers go out, so the phone gets a plain 429.
    this.core.canSubscribe(device.id);
    res.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    res.flushHeaders();
    const raw = url.searchParams.get('since');
    const since = raw !== null && /^\d{1,16}$/.test(raw) ? Number(raw) : null;
    const end = () => void res.end();
    const off = this.core.subscribe(device.id, since, {
      write: (line) => void res.write(line),
      backlog: () => res.writableLength,
      end,
      destroy: () => void res.destroy(),
    });
    this.streamEnds.add(end);
    req.on('close', () => {
      this.streamEnds.delete(end);
      off();
    });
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
