import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { AcpConnection } from '../../electron/subscriptions/acp';

/** An agent that answers only what `answer` answers. */
function agent(answer: (m: { id: number; method: string }) => object | null) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
  child.stdin.on('data', (d: Buffer) => {
    for (const line of d.toString().split('\n').filter(Boolean)) {
      const m = JSON.parse(line) as { id: number; method: string };
      const r = answer(m);
      if (r) child.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: m.id, ...r })}\n`);
    }
  });
  return new AcpConnection(child as unknown as ChildProcess, {
    notification: () => undefined,
    request: async () => null,
  });
}

describe('asking an agent', () => {
  it('one that never answers a step of starting fails instead of waiting for ever', async () => {
    const conn = agent((m) => (m.method === 'initialize' ? { result: { ok: 1 } } : null));
    expect(await conn.request('initialize', {}, 5000)).toEqual({ ok: 1 });
    await expect(conn.request('session/new', {}, 40)).rejects.toThrow('no answer to session/new');
  });
});
