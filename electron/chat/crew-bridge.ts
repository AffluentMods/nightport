// A pipe from Codex's tool server (stdio-server.cjs, a Node process Codex starts) back to Nightport,
// so a Codex chat can list the chats it can reach and message one, as a Claude chat does in
// process. Each Codex session registers a random key and passes it to its own tool server; a call
// names the key and acts as that chat only. Only list_chats, message_chat, usage and start_huddle go through here, and
// a message still waits for my OK on a card in the Codex chat. No Electron imports.
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/**
 * One chat's crew calls: the tool and its arguments in, the text the model gets back out. `gone` fires
 * when the caller stopped waiting (its tool call timed out, its turn was stopped, its program ended).
 */
export type CrewCall = (tool: string, args: Record<string, unknown>, gone: AbortSignal) => Promise<string>;

export interface CrewReply {
  ok: boolean;
  text?: string;
  error?: string;
}

const MAX_REQUEST = 64 * 1024;

export class CrewBridge {
  private server: net.Server | null = null;
  private readonly calls = new Map<string, CrewCall>();
  readonly address: string;
  /** macOS and Linux: the folder the socket is in, which only I may open. */
  private folder: string | null = null;

  constructor(address?: string) {
    const id = randomBytes(8).toString('hex');
    this.address =
      address ??
      (process.platform === 'win32'
        ? `\\\\.\\pipe\\nightport-crew-${id}`
        : path.join(os.tmpdir(), `nightport-crew-${id}`, 'pipe'));
    if (!address && process.platform !== 'win32') this.folder = path.dirname(this.address);
  }

  start(): Promise<void> {
    if (this.server) return Promise.resolve();
    const server = net.createServer((socket) => this.serve(socket));
    this.server = server;
    return new Promise((resolve, reject) => {
      // Closed to everybody else before the socket is there. It fails when somebody made that folder first.
      if (this.folder) mkdirSync(this.folder, { mode: 0o700 });
      server.once('error', reject);
      server.listen(this.address, () => {
        server.off('error', reject);
        resolve();
      });
    });
  }

  /** A key for one chat's calls, until unregister. */
  register(call: CrewCall): string {
    const key = randomBytes(24).toString('hex');
    this.calls.set(key, call);
    return key;
  }

  unregister(key: string): void {
    this.calls.delete(key);
  }

  close(): void {
    this.calls.clear();
    this.server?.close();
    if (this.server && this.folder) rmSync(this.folder, { recursive: true, force: true });
    this.server = null;
  }

  /** One request per connection: a JSON line in ({key, tool, args}), a JSON line out. */
  private serve(socket: net.Socket): void {
    let buf = '';
    let done = false;
    const gone = new AbortController();
    const reply = (r: CrewReply) => {
      if (done) return;
      done = true;
      socket.end(`${JSON.stringify(r)}\n`);
    };
    socket.setEncoding('utf8');
    socket.on('error', () => undefined);
    socket.on('close', () => {
      if (!done) gone.abort();
      done = true;
    });
    socket.on('data', (chunk: string) => {
      if (done) return;
      buf += chunk;
      if (buf.length > MAX_REQUEST) return reply({ ok: false, error: 'Request too large.' });
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      let req: { key?: unknown; tool?: unknown; args?: unknown };
      try {
        req = JSON.parse(buf.slice(0, nl)) as typeof req;
      } catch {
        return reply({ ok: false, error: 'Bad request.' });
      }
      const call = typeof req.key === 'string' ? this.calls.get(req.key) : undefined;
      if (!call) return reply({ ok: false, error: 'This chat is no longer connected to Nightport.' });
      if (typeof req.tool !== 'string') return reply({ ok: false, error: 'Bad request.' });
      const args = req.args && typeof req.args === 'object' ? (req.args as Record<string, unknown>) : {};
      call(req.tool, args, gone.signal).then(
        (text) => reply({ ok: true, text }),
        (e: unknown) => reply({ ok: false, error: e instanceof Error ? e.message : String(e) }),
      );
    });
  }
}

/** The tool server's side: one call to Nightport over the pipe. */
export function crewRequest(
  address: string,
  key: string,
  tool: string,
  args: Record<string, unknown>,
  timeoutMs = 11 * 60_000,
): Promise<CrewReply> {
  return new Promise((resolve) => {
    let buf = '';
    let settled = false;
    const finish = (r: CrewReply) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(r);
    };
    const socket = net.connect(address, () => socket.write(`${JSON.stringify({ key, tool, args })}\n`));
    const timer = setTimeout(() => finish({ ok: false, error: 'Nightport took too long to answer.' }), timeoutMs);
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      buf += chunk;
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      try {
        finish(JSON.parse(buf.slice(0, nl)) as CrewReply);
      } catch {
        finish({ ok: false, error: 'Nightport sent a reply that could not be read.' });
      }
    });
    socket.on('error', () => finish({ ok: false, error: 'Nightport is not running, or this chat was closed.' }));
    socket.on('close', () => finish({ ok: false, error: 'Nightport closed the connection.' }));
  });
}
