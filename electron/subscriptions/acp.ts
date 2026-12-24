// A client for the Agent Client Protocol (ACP): JSON-RPC 2.0, one message per line, over an agent's
// stdin and stdout. Nightport asks (initialize, session/new, session/prompt), the agent tells it
// what happens (session/update) and asks it in turn (session/request_permission). No Electron imports.
import type { ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';

type Json = Record<string, unknown>;

/** An error the agent answered with. */
export class AcpError extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message);
  }
}

export interface AcpHandlers {
  /** A notification from the agent (session/update). */
  notification(method: string, params: Json): void;
  /** A request from the agent; what it resolves to is the answer, what it throws an error. */
  request(method: string, params: Json): Promise<unknown>;
}

export class AcpConnection {
  private nextId = 1;
  private readonly waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  private closedWith: Error | null = null;

  constructor(
    private readonly child: ChildProcess,
    private readonly handlers: AcpHandlers,
  ) {
    child.stdin!.on('error', () => undefined);
    createInterface({ input: child.stdout! }).on('line', (line) => this.line(line));
    const end = (why: string) => this.fail(new Error(why));
    child.on('error', (e) => end(e.message));
    child.on('close', (code) => end(`exit code ${code}`));
  }

  private write(m: Json): void {
    if (this.closedWith || !this.child.stdin?.writable) return;
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  }

  /** With `timeoutMs`, a request the agent never answers fails instead of waiting for ever. */
  request<T = Json>(method: string, params: Json, timeoutMs?: number): Promise<T> {
    if (this.closedWith) return Promise.reject(this.closedWith);
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs
        ? setTimeout(() => {
            if (this.waiting.delete(id))
              reject(new Error(`no answer to ${method} in ${Math.round(timeoutMs / 1000)} seconds`));
          }, timeoutMs)
        : undefined;
      this.waiting.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.write({ id, method, params });
    });
  }

  notify(method: string, params: Json): void {
    this.write({ method, params });
  }

  /** Every request still waiting fails with this (the agent went away). */
  private fail(e: Error): void {
    if (this.closedWith) return;
    this.closedWith = e;
    for (const w of this.waiting.values()) w.reject(e);
    this.waiting.clear();
  }

  private line(raw: string): void {
    const line = raw.trim();
    if (!line.startsWith('{')) return;
    let m: Json;
    try {
      m = JSON.parse(line) as Json;
    } catch {
      return;
    }
    const method = typeof m.method === 'string' ? m.method : null;
    const params = m.params && typeof m.params === 'object' ? (m.params as Json) : {};
    if (!method) {
      const w = typeof m.id === 'number' ? this.waiting.get(m.id) : undefined;
      if (!w) return;
      this.waiting.delete(m.id as number);
      if (m.error && typeof m.error === 'object') {
        const err = m.error as Json;
        w.reject(new AcpError(String(err.message ?? 'error'), typeof err.code === 'number' ? err.code : -1));
      } else w.resolve(m.result ?? null);
      return;
    }
    if (m.id === undefined || m.id === null) {
      this.handlers.notification(method, params);
      return;
    }
    const id = m.id;
    this.handlers.request(method, params).then(
      (result) => this.write({ id, result: result ?? null }),
      (e: unknown) => this.write({ id, error: { code: -32603, message: e instanceof Error ? e.message : String(e) } }),
    );
  }
}
