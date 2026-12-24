// A local stand-in for the relay (design doc, section 6), for tests: it checks a token, gives each
// phone a lane on its PC's socket, and passes bytes. Like the real one it can't read them.
import { WebSocketServer, type WebSocket } from 'ws';

export interface FakeRelay {
  url: string;
  /** What the PC asked the relay to drop. */
  dropped: number[];
  /** Every binary message the relay passed, as it saw them (for "the relay can't read it" checks). */
  seen: Uint8Array[];
  /** Ends every socket with a close code, as the relay would. */
  kick(code: number): void;
  close(): Promise<void>;
}

export async function startFakeRelay(validToken = 'good-token'): Promise<FakeRelay> {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((r) => wss.once('listening', () => r()));
  const port = (wss.address() as { port: number }).port;
  let pc: WebSocket | null = null;
  const phones = new Map<number, { ws: WebSocket; device: string }>();
  const dropped: number[] = [];
  const seen: Uint8Array[] = [];
  let nextLane = 1;

  wss.on('connection', (ws) => {
    let role: 'pc' | 'phone' | null = null;
    let lane = 0;
    ws.on('message', (data, isBinary) => {
      if (!isBinary) {
        const m = JSON.parse(String(data)) as {
          type: string;
          token?: string;
          role?: string;
          device?: string;
          lane?: number;
        };
        if (m.type === 'auth') {
          if (m.token !== validToken) return ws.close(4401, 'not signed in');
          if (m.role === 'pc') {
            role = 'pc';
            pc = ws;
            ws.send(
              JSON.stringify({ type: 'ready', phones: [...phones].map(([l, p]) => ({ lane: l, device: p.device })) }),
            );
          } else {
            role = 'phone';
            lane = nextLane++;
            phones.set(lane, { ws, device: m.device! });
            ws.send(JSON.stringify({ type: 'ready', pc: pc !== null }));
            pc?.send(JSON.stringify({ type: 'phone', lane, device: m.device, on: true }));
          }
        } else if (m.type === 'drop' && role === 'pc' && typeof m.lane === 'number') {
          dropped.push(m.lane);
          phones.get(m.lane)?.ws.close(4403, 'dropped');
          phones.delete(m.lane);
        }
        return;
      }
      const bytes = new Uint8Array(data as Buffer);
      seen.push(bytes);
      if (role === 'pc') phones.get(bytes[0]!)?.ws.send(bytes.subarray(1));
      else if (role === 'phone' && pc) {
        const out = new Uint8Array(bytes.length + 1);
        out[0] = lane;
        out.set(bytes, 1);
        pc.send(out);
      }
    });
    ws.on('close', () => {
      if (role === 'phone') {
        phones.delete(lane);
        pc?.send(JSON.stringify({ type: 'phone', lane, on: false }));
      } else if (role === 'pc' && pc === ws) pc = null;
    });
  });

  return {
    url: `ws://127.0.0.1:${port}/v1/link`,
    dropped,
    seen,
    kick: (code) => {
      for (const c of wss.clients) c.close(code, 'kicked');
    },
    close: () =>
      new Promise((r) => {
        for (const c of wss.clients) c.terminate();
        wss.close(() => r());
      }),
  };
}
