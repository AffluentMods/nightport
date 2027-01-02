// Phone access: a small HTTP server on the PC's Tailscale address. It serves the same page the
// window shows, takes the window's IPC calls as JSON (POST /api/call) and streams the two kinds of
// event the window gets (GET /api/events, one JSON object per line). Every /api request needs a
// paired phone's key; calls go through the same validation and handlers as the window's.
// No Electron imports, so it is tested on plain Node.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile } from 'node:fs/promises';
import type { Logger } from '../log';
import type { Result } from '../shared/types';
import { APP_ORIGIN, PROD_CSP, contentTypeFor, resolveAppPath } from '../security-policy';
import type { DeviceInfo, Devices } from './devices';
import {
  DESKTOP_ONLY,
  MAX_CALL_BYTES,
  PHONE_CHANNELS,
  bearer,
  decodeWire,
  encodeWire,
  hostAllowed,
  remoteAllowed,
} from './wire';

/** Runs one IPC channel's handler on input the phone sent; undefined for a channel that doesn't exist. */
export type RemoteCall = (channel: string, raw: unknown) => Promise<Result<unknown>> | undefined;

export interface RemoteServerDeps {
  call: RemoteCall;
  devices: Devices;
  /** The built page's folder; null in dev builds, where the page comes from Vite. */
  rendererRoot: string | null;
  log: Logger;
  /** A phone used its key for the first time. */
  onFirstConnect?(device: DeviceInfo): void;
}

const MAX_FAILURES = 20;
const FAILURE_WINDOW_MS = 60_000;
/** How many addresses the failed-try count keeps at most. */
const MAX_FAILURE_IPS = 1000;
const KEEPALIVE_MS = 25_000;
/** A phone whose stream falls this far behind is dropped; it reconnects and catches up. */
const MAX_BACKLOG = 8 * 1024 * 1024;

const SECURITY_HEADERS = {
  'content-security-policy': PROD_CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
};

/**
 * What makes the phone's Chrome offer "Install app" (its own icon and window, no address bar):
 * a manifest with a name, a start page, standalone display and 192 and 512 px icons (public/),
 * on a page served over HTTPS (my reverse proxy). Over plain http it can only add a shortcut.
 */
const MANIFEST = JSON.stringify({
  id: '/',
  name: 'Nightport',
  short_name: 'Nightport',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  background_color: '#191919',
  theme_color: '#191919',
  icons: [
    { src: '/pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
  ],
});

/** Put into the page's <head> for the phone only (the PC window has no use for them). */
const PHONE_HEAD =
  '<link rel="manifest" href="/manifest.webmanifest">' +
  '<meta name="theme-color" content="#191919">' +
  '<meta name="mobile-web-app-capable" content="yes">' +
  '<link rel="apple-touch-icon" href="/pwa-192.png">';

/** The page with the phone's head tags added. */
export function withPhoneHead(html: string): string {
  return html.includes('rel="manifest"') ? html : html.replace('</head>', `${PHONE_HEAD}</head>`);
}

interface Stream {
  res: http.ServerResponse;
  deviceId: string;
}

export class RemoteServer {
  private server: http.Server | null = null;
  private readonly streams = new Set<Stream>();
  private readonly failures = new Map<string, { count: number; since: number }>();
  private keepalive: NodeJS.Timeout | null = null;
  host: string | null = null;
  port: number | null = null;
  /** The Host my reverse proxy sends (nightport.example.com), also allowed; null without one. */
  proxyHost: string | null = null;

  constructor(private readonly deps: RemoteServerDeps) {}

  get listening(): boolean {
    return this.server !== null;
  }

  /** Starts listening on host:port (port 0 picks a free one, for tests). */
  async start(host: string, port: number): Promise<void> {
    if (this.server) return;
    const server = http.createServer((req, res) => {
      this.handle(req, res).catch((e: unknown) => {
        this.deps.log.error('remote_failed', { error: e instanceof Error ? (e.stack ?? e.message) : String(e) });
        if (!res.headersSent)
          this.send(res, 500, { ok: false, error: 'Something went wrong. The details are in the log.' });
        else res.destroy();
      });
    });
    server.headersTimeout = 20_000;
    server.requestTimeout = 120_000;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve();
      });
    });
    this.server = server;
    this.host = host;
    this.port = (server.address() as AddressInfo).port;
    this.keepalive = setInterval(() => {
      for (const s of this.streams) this.write(s, '\n');
    }, KEEPALIVE_MS);
    this.deps.log.info('remote_listening', { host, port: this.port });
  }

  async stop(): Promise<void> {
    if (this.keepalive) clearInterval(this.keepalive);
    this.keepalive = null;
    for (const s of this.streams) s.res.destroy();
    this.streams.clear();
    const server = this.server;
    this.server = null;
    this.host = null;
    this.port = null;
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  /** Sends an event (chat:event, city:delta) to every connected phone. */
  broadcast(channel: string, payload: unknown): void {
    if (this.streams.size === 0) return;
    const line = `${JSON.stringify({ channel, payload: encodeWire(payload) })}\n`;
    for (const s of this.streams) this.write(s, line);
  }

  /** Drops a phone's open streams (after its pairing is removed). */
  disconnect(deviceId: string): void {
    for (const s of this.streams) {
      if (s.deviceId === deviceId) {
        s.res.destroy();
        this.streams.delete(s);
      }
    }
  }

  /** How many phones have an event stream open now. */
  connectedDevices(): string[] {
    return [...new Set([...this.streams].map((s) => s.deviceId))];
  }

  private write(s: Stream, text: string): void {
    if (s.res.writableLength > MAX_BACKLOG) {
      s.res.destroy();
      this.streams.delete(s);
      return;
    }
    s.res.write(text);
  }

  private send(res: http.ServerResponse, status: number, body: unknown): void {
    const text = JSON.stringify(body);
    res.writeHead(status, {
      ...SECURITY_HEADERS,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    });
    res.end(text);
  }

  private tooManyFailures(ip: string): boolean {
    const f = this.failures.get(ip);
    if (!f) return false;
    if (Date.now() - f.since > FAILURE_WINDOW_MS) {
      this.failures.delete(ip);
      return false;
    }
    return f.count >= MAX_FAILURES;
  }

  private failed(ip: string): void {
    // Bounded: many addresses guessing once each can't grow it without end.
    if (this.failures.size >= MAX_FAILURE_IPS) {
      const now = Date.now();
      for (const [k, v] of this.failures) if (now - v.since > FAILURE_WINDOW_MS) this.failures.delete(k);
      if (this.failures.size >= MAX_FAILURE_IPS) this.failures.delete(this.failures.keys().next().value!);
    }
    const f = this.failures.get(ip);
    if (!f || Date.now() - f.since > FAILURE_WINDOW_MS) this.failures.set(ip, { count: 1, since: Date.now() });
    else f.count++;
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (!this.host || !this.port || !hostAllowed(req.headers.host, this.host, this.port, this.proxyHost)) {
      res.writeHead(421).end();
      return;
    }
    const url = new URL(req.url ?? '/', `http://${this.host}:${this.port}`);
    if (url.pathname.startsWith('/api/')) return this.api(req, res, url.pathname);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    if (url.pathname === '/manifest.webmanifest') {
      res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'application/manifest+json' });
      res.end(MANIFEST);
      return;
    }
    return this.file(res, url.pathname);
  }

  /** The page's own files, exactly as the window's app:// handler serves them. */
  private async file(res: http.ServerResponse, pathname: string): Promise<void> {
    const root = this.deps.rendererRoot;
    if (!root) {
      res.writeHead(503, { ...SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
      res.end('Phone access needs the built app. This is a development build, whose page comes from Vite.');
      return;
    }
    const file = resolveAppPath(root, `${APP_ORIGIN}${pathname}`);
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    try {
      let body: Buffer = await readFile(file);
      if (file.endsWith('index.html')) body = Buffer.from(withPhoneHead(body.toString('utf8')), 'utf8');
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'content-type': contentTypeFor(file),
        // Vite names its bundles by content, so they can be kept; the page itself is checked each time.
        'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  }

  private async api(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): Promise<void> {
    const ip = req.socket.remoteAddress ?? '';
    const key = bearer(req.headers.authorization);
    // A paired phone's key always gets in: behind a proxy every caller shares one address, and a
    // stranger's wrong guesses must not lock the real phones out. The keys are long and random, so
    // the limit is there to slow guessing, not to stop it alone.
    const found = key ? this.deps.devices.check(key) : null;
    if (!found) {
      if (this.tooManyFailures(ip)) return this.send(res, 429, { ok: false, error: 'Too many tries. Wait a minute.' });
      this.failed(ip);
      this.deps.log.warn('remote_unauthorized', { ip, path: pathname });
      return this.send(res, 401, { ok: false, error: 'This phone is not paired, or its pairing was removed.' });
    }
    if (found.first) {
      this.deps.log.info('remote_paired', { device: found.device.name, ip });
      this.deps.onFirstConnect?.(found.device);
    }

    if (pathname === '/api/events' && req.method === 'GET') {
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'content-type': 'application/x-ndjson; charset=utf-8',
        'cache-control': 'no-store',
        'x-accel-buffering': 'no',
      });
      res.flushHeaders();
      const stream: Stream = { res, deviceId: found.device.id };
      this.streams.add(stream);
      res.write(`${JSON.stringify({ channel: 'remote:hello', payload: { device: found.device.name } })}\n`);
      req.on('close', () => this.streams.delete(stream));
      return;
    }

    if (pathname === '/api/call' && req.method === 'POST') {
      const body = await readBody(req, MAX_CALL_BYTES);
      if (body === null) return this.send(res, 413, { ok: false, error: 'That is too large to send from the phone.' });
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        return this.send(res, 400, { ok: false, error: 'Invalid request.' });
      }
      const { channel, input } = (parsed ?? {}) as { channel?: unknown; input?: unknown };
      if (typeof channel !== 'string' || !/^[A-Za-z]+:[A-Za-z]+$/.test(channel))
        return this.send(res, 400, { ok: false, error: 'Invalid request.' });
      // A channel in neither list doesn't exist for the phone.
      if (!PHONE_CHANNELS.has(channel) && !DESKTOP_ONLY.has(channel))
        return this.send(res, 404, { ok: false, error: 'Unknown call.' });
      if (!remoteAllowed(channel)) {
        this.deps.log.warn('remote_refused', { channel, device: found.device.name });
        return this.send(res, 403, { ok: false, error: 'That can only be done on your computer.' });
      }
      const decoded = decodeWire(input);
      // Security: remote clients may switch model or effort, never escalate permission mode or file edits.
      if (
        channel === 'chats:setOptions' &&
        decoded &&
        typeof decoded === 'object' &&
        ('permissionMode' in decoded || 'allowEdits' in decoded) &&
        ((decoded as Record<string, unknown>).permissionMode !== undefined ||
          (decoded as Record<string, unknown>).allowEdits !== undefined)
      ) {
        this.deps.log.warn('remote_refused', { channel, field: 'permissionMode', device: found.device.name });
        return this.send(res, 403, { ok: false, error: 'Permission mode can only be changed on your computer.' });
      }
      const pending = this.deps.call(channel, decoded);
      if (!pending) return this.send(res, 404, { ok: false, error: 'Unknown call.' });
      const result = await pending;
      return this.send(res, 200, encodeWire(result));
    }

    return this.send(res, 404, { ok: false, error: 'Not found.' });
  }
}

/** The request body as text, or null when it is over the limit. */
function readBody(req: http.IncomingMessage, limit: number): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > limit) {
      req.resume();
      resolve(null);
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk: Buffer) => {
      if (over) return;
      size += chunk.length;
      if (size > limit) {
        over = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(over ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
