// The few parts of the ws package (already installed with the build tools) the fake relay uses.
declare module 'ws' {
  import type { EventEmitter } from 'node:events';
  export interface WebSocket extends EventEmitter {
    send(data: string | Uint8Array): void;
    close(code?: number, reason?: string): void;
    terminate(): void;
    on(event: 'message', fn: (data: unknown, isBinary: boolean) => void): this;
    on(event: 'close', fn: () => void): this;
  }
  export class WebSocketServer extends EventEmitter {
    constructor(opts: { port: number; host?: string });
    clients: Set<WebSocket>;
    address(): unknown;
    close(cb?: () => void): void;
    on(event: 'connection', fn: (ws: WebSocket) => void): this;
    once(event: 'listening', fn: () => void): this;
  }
}
