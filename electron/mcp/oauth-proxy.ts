// Claude chats reach the MCP servers I signed in to with OAuth (Tripo, ElevenLabs) through this
// relay on 127.0.0.1, not with the token pasted into Claude Code's settings. Those tokens last
// minutes: handing each new one to a running chat changed its settings, so Claude Code reconnected
// the server, and a long job (a background agent mid-call) lost it and reported the sign-in gone.
// Here Claude Code's settings never change: every request gets the token as it is now, and a 401
// gets one refresh and one retry. Only servers configured in Nightport are reachable, only by name,
// only with this run's key; redirects are refused so a token never leaves its own server.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import type { Logger } from '../log';

export interface ProxiedServer {
  url: string;
  /** The server's own headers from Settings (never an Authorization one: those aren't proxied). */
  headers: Record<string, string>;
}

export interface OAuthProxyDeps {
  /** The server by its name, or null when it's gone or isn't one this relay serves. */
  server(name: string): ProxiedServer | null;
  /** Its access token as saved now. */
  token(name: string): string | null;
  /** Refreshes its token; resolves once a new one is saved (or the refresh failed). */
  refresh(name: string): Promise<void>;
  log: Logger;
  fetch?: typeof fetch;
}

/** Request headers that belong to this hop, or that the relay sets itself. */
const DROP_REQUEST = new Set([
  'host',
  'connection',
  'keep-alive',
  'content-length',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
  'proxy-authorization',
  'proxy-connection',
  'authorization',
  'accept-encoding',
]);
/** Response headers that belong to the hop (fetch has already undone any compression). */
const DROP_RESPONSE = new Set(['connection', 'keep-alive', 'content-length', 'content-encoding', 'transfer-encoding']);
/** A request body larger than this is refused: MCP requests are small JSON. */
const MAX_BODY = 8 * 1024 * 1024;

export class OAuthProxy {
  private server: http.Server | null = null;
  private port = 0;
  readonly key = randomBytes(32).toString('hex');
  /** One refresh at a time per server, shared by every request that met a 401. */
  private refreshing = new Map<string, Promise<void>>();

  constructor(private readonly deps: OAuthProxyDeps) {}

  async start(): Promise<void> {
    if (this.server) return;
    const server = http.createServer((req, res) => void this.serve(req, res));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    server.unref();
    this.server = server;
    this.port = (server.address() as AddressInfo).port;
  }

  close(): void {
    this.server?.close();
    this.server = null;
  }

  get running(): boolean {
    return this.server !== null;
  }

  /** Where it listens, or nothing. Its server is unref'd, so the process's own list of handles leaves it out. */
  get ports(): number[] {
    return this.server ? [this.port] : [];
  }

  /** What Claude Code is given for this server: the relay's address and key, the same for the whole run. */
  configFor(name: string): { type: 'http'; url: string; headers: Record<string, string> } {
    return {
      type: 'http',
      url: `http://127.0.0.1:${this.port}/mcp/${encodeURIComponent(name)}`,
      headers: { Authorization: `Bearer ${this.key}` },
    };
  }

  private allowed(req: IncomingMessage): boolean {
    const got = Buffer.from(req.headers.authorization ?? '');
    const want = Buffer.from(`Bearer ${this.key}`);
    return got.length === want.length && timingSafeEqual(got, want);
  }

  private async serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const fail = (status: number, message: string) => {
      if (res.headersSent) return void res.destroy();
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: message }));
    };
    // A wrong key is a 403, not a 401: a 401 would send Claude Code off to sign in by itself.
    if (!this.allowed(req)) return fail(403, 'Not allowed.');
    const m = /^\/mcp\/([^/?]+)/.exec(req.url ?? '');
    let name = '';
    try {
      name = m ? decodeURIComponent(m[1]!) : '';
    } catch {
      name = '';
    }
    const upstream = name ? this.deps.server(name) : null;
    if (!upstream) return fail(404, 'No such server.');

    let body: Uint8Array | undefined;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > MAX_BODY) return fail(413, 'Request too large.');
        chunks.push(c as Buffer);
      }
      body = new Uint8Array(Buffer.concat(chunks));
    }
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined || DROP_REQUEST.has(k.toLowerCase())) continue;
      headers[k] = Array.isArray(v) ? v.join(', ') : v;
    }
    Object.assign(headers, upstream.headers);

    const abort = new AbortController();
    res.on('close', () => abort.abort());
    const send = (token: string | null) =>
      (this.deps.fetch ?? fetch)(upstream.url, {
        method: req.method,
        headers: token ? { ...headers, Authorization: `Bearer ${token}` } : headers,
        body: body as BodyInit | undefined,
        redirect: 'error',
        signal: abort.signal,
      });

    let up: Response;
    try {
      const used = this.deps.token(name);
      up = await send(used);
      if (up.status === 401) {
        // Expired between refreshes: one refresh, then the same request once more.
        await up.body?.cancel().catch(() => undefined);
        await this.refreshOnce(name, used);
        up = await send(this.deps.token(name));
        if (up.status === 401) this.deps.log.warn('mcp_proxy_unauthorized', { name });
      }
    } catch (e) {
      if (abort.signal.aborted) return;
      this.deps.log.warn('mcp_proxy_failed', { name, error: e instanceof Error ? e.message.slice(0, 120) : 'unknown' });
      return fail(502, `${name} could not be reached.`);
    }

    const out: Record<string, string> = {};
    up.headers.forEach((v, k) => {
      if (!DROP_RESPONSE.has(k.toLowerCase())) out[k] = v;
    });
    res.writeHead(up.status, out);
    if (!up.body) return void res.end();
    const stream = Readable.fromWeb(up.body as import('node:stream/web').ReadableStream<Uint8Array>);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }

  /** Refreshes unless another request already got a new token since `used` was read. */
  private async refreshOnce(name: string, used: string | null): Promise<void> {
    if (this.deps.token(name) !== used) return;
    let p = this.refreshing.get(name);
    if (!p) {
      p = this.deps
        .refresh(name)
        .catch(() => undefined)
        .finally(() => this.refreshing.delete(name));
      this.refreshing.set(name, p);
    }
    await p;
  }
}
