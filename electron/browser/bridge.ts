// Nightport's end of the browser link: one HTTP server on 127.0.0.1 with two doors.
//   /ext/...  the Nightport extension: it asks for the next step (a long poll) and posts the result.
//             Only with the pairing key, and only from the extension's own origin.
//   /mcp      the models' tools (Streamable HTTP MCP, stateless): only with this run's MCP key, and
//             never from a web page (any Origin header is refused).
// Both check the Host header, so a web page can't reach them through DNS rebinding.
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  BROWSER_PORTS,
  EXTENSION_ORIGIN,
  POPUP_REQUESTS,
  answerText,
  helloText,
  popupPath,
  requestText,
  stepText,
  type BrowserCommand,
  type BrowserResult,
  type BrowserTool,
  type PopupRequest,
} from './protocol';

const POLL_MS = 25_000;
const STEP_MS = 45_000;
const MAX_BODY = 8 * 1024 * 1024;
/** Seen within this long: connected. The extension polls again at once, so 2 polls' worth. */
const SEEN_MS = 2 * POLL_MS + 5_000;

/** How far a signed request's time may be from Nightport's clock. */
const SKEW_MS = 2 * 60_000;
export const sign = (key: string, text: string) => createHmac('sha256', key).update(text).digest('hex');

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export interface BridgeOptions {
  /** The pairing key the extension shows Nightport (read each request: Reset pairing changes it). */
  token(): string;
  /** Ports to try; the first free one is used. */
  ports?: readonly number[];
  /** The MCP door's handler, given a Web Request with the body already read. */
  mcp(req: Request): Promise<Response>;
  /** What I press in the extension's popup; what it throws is shown there. */
  popup?(name: PopupRequest, body: Record<string, unknown>): Promise<unknown>;
  /** The extension version in the folder on disk: an older one that's running reloads itself. */
  extension?: string;
  log?(event: string, data?: Record<string, unknown>): void;
}

interface Waiting {
  res: http.ServerResponse;
  /** The extension's nonce for this request: the step handed back is signed with it. */
  nonce: string;
  timer: NodeJS.Timeout;
}

export class BrowserBridge {
  private server: http.Server | null = null;
  readonly mcpKey = randomBytes(32).toString('base64url');
  private queue: BrowserCommand[] = [];
  private waiting: Waiting | null = null;
  private readonly pending = new Map<string, { resolve(r: BrowserResult): void; timer: NodeJS.Timeout }>();
  private lastSeen = 0;
  /** Nonces seen in the last few minutes: a signed request can't be sent twice. */
  private readonly nonces = new Map<string, number>();
  private agent = '';
  private extVersion = '';
  port = 0;

  constructor(private readonly o: BridgeOptions) {}

  async start(): Promise<number> {
    if (this.server) return this.port;
    for (const p of this.o.ports ?? BROWSER_PORTS) {
      const server = http.createServer((req, res) => void this.serve(req, res));
      const ok = await new Promise<boolean>((resolve) => {
        server.once('error', () => resolve(false));
        server.listen(p, '127.0.0.1', () => resolve(true));
      });
      if (ok) {
        this.server = server;
        this.port = (server.address() as AddressInfo).port;
        return this.port;
      }
    }
    throw new Error('Nightport could not find a free port for the browser link.');
  }

  async stop(): Promise<void> {
    this.release();
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.resolve({ id, ok: false, error: 'Nightport stopped the browser link.' });
    }
    this.pending.clear();
    this.queue = [];
    const s = this.server;
    this.server = null;
    if (s) await new Promise<void>((r) => s.close(() => r()));
  }

  /** Whether the extension asked for work recently, and what it said it was. */
  status(): { connected: boolean; lastSeen: number; agent: string; extensionVersion: string } {
    return {
      connected: Date.now() - this.lastSeen < SEEN_MS,
      lastSeen: this.lastSeen,
      agent: this.agent,
      extensionVersion: this.extVersion,
    };
  }

  /** Drops the extension's waiting request (Reset pairing): it has to come back with the new key. */
  release(): void {
    if (this.waiting) {
      clearTimeout(this.waiting.timer);
      this.waiting.res.writeHead(204).end();
      this.waiting = null;
    }
    this.lastSeen = 0;
  }

  /** One step in the browser; its result, or why it couldn't run. */
  run(
    action: BrowserTool | 'pick_element',
    args: Record<string, unknown>,
    timeoutMs = STEP_MS,
  ): Promise<BrowserResult> {
    const id = randomUUID();
    if (!this.status().connected)
      return Promise.resolve({
        id,
        ok: false,
        error:
          "the user's browser isn't connected: the Nightport extension isn't running or isn't paired (Settings, Extra tools).",
      });
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.queue = this.queue.filter((c) => c.id !== id);
        resolve({ id, ok: false, error: 'The browser took too long to answer.' });
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      this.queue.push({ id, action, args });
      this.hand();
    });
  }

  /** Gives the next step to the extension's waiting request, if both are there. */
  private hand(): void {
    if (!this.waiting || !this.queue.length) return;
    const cmd = JSON.stringify(this.queue.shift()!);
    const w = this.waiting;
    this.waiting = null;
    clearTimeout(w.timer);
    w.res
      .writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      .end(JSON.stringify({ cmd, sig: sign(this.o.token(), stepText(w.nonce, cmd)) }));
  }

  private host(req: http.IncomingMessage): boolean {
    const h = req.headers.host ?? '';
    return h === `127.0.0.1:${this.port}` || h === `localhost:${this.port}`;
  }

  private async body(req: http.IncomingMessage): Promise<string | null> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX_BODY) return null;
      chunks.push(c as Buffer);
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  /** The extension's signed request: its nonce when the signature, time and nonce check out. */
  private signed(req: http.IncomingMessage, path: string): string | null {
    const token = this.o.token();
    const m = /^(\d{10,16})\.([A-Za-z0-9_-]{16,64})\.([0-9a-f]{64})$/.exec(
      String(req.headers['x-nightport-auth'] ?? ''),
    );
    if (!token || !m) return null;
    const ts = Number(m[1]);
    const now = Date.now();
    if (Math.abs(now - ts) > SKEW_MS) return null;
    if (!same(m[3]!, sign(token, requestText(ts, m[2]!, path)))) return null;
    for (const [n, t] of this.nonces) if (now - t > 2 * SKEW_MS) this.nonces.delete(n);
    if (this.nonces.has(m[2]!)) return null;
    this.nonces.set(m[2]!, now);
    return m[2]!;
  }

  private bearer(req: http.IncomingMessage): string {
    const a = req.headers.authorization ?? '';
    return a.startsWith('Bearer ') ? a.slice(7) : '';
  }

  private async serve(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (!this.host(req)) return void res.writeHead(421).end();
      if (url.pathname === '/mcp') return await this.serveMcp(req, res);
      if (url.pathname.startsWith('/ext/')) return await this.serveExt(req, res, url.pathname);
      res.writeHead(404).end();
    } catch (e) {
      this.o.log?.('browser_link_error', { error: e instanceof Error ? e.message : String(e) });
      if (!res.headersSent) res.writeHead(500).end();
    }
  }

  private async serveExt(req: http.IncomingMessage, res: http.ServerResponse, path: string): Promise<void> {
    const origin = req.headers.origin ?? '';
    const cors = { 'access-control-allow-origin': EXTENSION_ORIGIN, vary: 'origin' };
    if (origin !== EXTENSION_ORIGIN) return void res.writeHead(403).end();
    if (req.method === 'OPTIONS')
      return void res
        .writeHead(204, {
          ...cors,
          'access-control-allow-headers': 'x-nightport-auth, content-type',
          'access-control-allow-methods': 'POST',
        })
        .end();
    const popup = POPUP_REQUESTS.find((n) => path === `/ext/popup/${n}`);
    // The popup's words are part of what it signs, so they are read before the signature is checked.
    const words = popup && req.method === 'POST' ? await this.body(req) : '';
    if (words === null) return void res.writeHead(413, cors).end();
    const nonce = this.signed(req, popup ? popupPath(path, createHash('sha256').update(words).digest('hex')) : path);
    if (!nonce) {
      this.o.log?.('browser_link_refused');
      return void res.writeHead(401, cors).end();
    }
    this.lastSeen = Date.now();
    // A POST, not a GET: Chrome leaves the Origin header off an extension's GET, and only the
    // extension's own origin is let in.
    if (path === '/ext/next' && req.method === 'POST') {
      if (this.waiting) {
        clearTimeout(this.waiting.timer);
        this.waiting.res.writeHead(204).end();
      }
      const timer = setTimeout(() => {
        if (this.waiting?.res === res) this.waiting = null;
        res.writeHead(204, cors).end();
      }, POLL_MS);
      for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
      this.waiting = { res, timer, nonce };
      req.on('close', () => {
        if (this.waiting?.res === res) {
          clearTimeout(timer);
          this.waiting = null;
        }
      });
      this.hand();
      return;
    }
    if (popup && req.method === 'POST') {
      const answer = JSON.stringify(await this.popup(popup, words));
      return void res
        .writeHead(200, { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' })
        .end(JSON.stringify({ answer, sig: sign(this.o.token(), answerText(nonce, answer)) }));
    }
    if (path === '/ext/hello' && req.method === 'POST') {
      const raw = await this.body(req);
      try {
        const b = JSON.parse(raw ?? '{}') as { agent?: unknown; version?: unknown };
        this.agent = typeof b.agent === 'string' ? b.agent.slice(0, 200) : '';
        this.extVersion = typeof b.version === 'string' ? b.version.slice(0, 40) : '';
      } catch {
        // A hello without a body is still a hello.
      }
      const version = this.o.extension ?? '';
      return void res
        .writeHead(200, { ...cors, 'content-type': 'application/json' })
        .end(JSON.stringify({ ok: true, version, sig: sign(this.o.token(), helloText(nonce, version)) }));
    }
    if (path === '/ext/result' && req.method === 'POST') {
      const raw = await this.body(req);
      if (raw === null) return void res.writeHead(413, cors).end();
      let r: BrowserResult;
      try {
        r = JSON.parse(raw) as BrowserResult;
      } catch {
        return void res.writeHead(400, cors).end();
      }
      const p = typeof r.id === 'string' ? this.pending.get(r.id) : undefined;
      if (p) {
        this.pending.delete(r.id);
        clearTimeout(p.timer);
        p.resolve(r);
      }
      return void res.writeHead(204, cors).end();
    }
    res.writeHead(404, cors).end();
  }

  private async popup(name: PopupRequest, words: string): Promise<{ ok: unknown } | { error: string }> {
    try {
      const body: unknown = JSON.parse(words || '{}');
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('That request made no sense.');
      if (!this.o.popup) throw new Error("Nightport can't do that yet. Try again in a moment.");
      return { ok: (await this.o.popup(name, body as Record<string, unknown>)) ?? null };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }

  private async serveMcp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    // Models' tool clients send no Origin; a web page always does.
    if (req.headers.origin !== undefined) return void res.writeHead(403).end();
    if (!same(this.bearer(req), this.mcpKey)) return void res.writeHead(401).end();
    const raw = req.method === 'POST' ? await this.body(req) : '';
    if (raw === null) return void res.writeHead(413).end();
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const request = new Request(`http://127.0.0.1:${this.port}/mcp`, {
      method: req.method,
      headers,
      body: req.method === 'POST' ? raw : undefined,
    });
    const response = await this.o.mcp(request);
    const out: Record<string, string> = {};
    response.headers.forEach((v, k) => (out[k] = v));
    res.writeHead(response.status, out);
    if (response.body) {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(value);
      }
    }
    res.end();
  }
}
