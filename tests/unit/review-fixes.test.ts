import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpLive } from '../../electron/mcp/connect';
import { McpHub, connectionLost } from '../../electron/mcp/hub';
import type { ResolvedMcpServer } from '../../electron/mcp/servers';
import type { StartOptions } from '../../electron/providers/types';

const threads: { how: 'start' | 'resume'; id: string | null; model?: string }[] = [];
vi.mock('@openai/codex-sdk', () => ({
  Codex: class {
    private thread(id: string) {
      return {
        runStreamed: async () => ({
          events: (async function* () {
            yield { type: 'thread.started', thread_id: id };
            yield {
              type: 'turn.completed',
              usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 },
            };
          })(),
        }),
      };
    }
    startThread(o: { model?: string }) {
      threads.push({ how: 'start', id: null, model: o.model });
      return this.thread('thread-1');
    }
    resumeThread(id: string, o: { model?: string }) {
      threads.push({ how: 'resume', id, model: o.model });
      return this.thread(id);
    }
  },
}));
import { CodexSession } from '../../electron/subscriptions/codex';

afterEach(() => threads.splice(0));

describe('Codex', () => {
  it('remembers the chat after I change its model, effort or permissions', async () => {
    let done = 0;
    const s = new CodexSession({
      cwd: 'C:\\demo',
      model: 'a',
      permissionMode: 'default',
      scope: { projectId: 1 },
      preamble: '',
      denyRules: [],
      onEvent: (e: { kind: string }) => {
        if (e.kind === 'done') done++;
      },
    } as unknown as StartOptions);
    s.send('first');
    await vi.waitFor(() => expect(done).toBe(1));
    await s.setModel('b');
    s.send('second');
    await vi.waitFor(() => expect(done).toBe(2));
    expect(threads).toEqual([
      { how: 'start', id: null, model: 'a' },
      { how: 'resume', id: 'thread-1', model: 'b' },
    ]);
  });
});

describe('tool servers for Codex and Gemini chats', () => {
  const server = { name: 'art', transport: 'http', url: 'https://art.example/mcp' } as unknown as ResolvedMcpServer;
  const tool = { name: 'draw', description: '', inputSchema: {}, readOnly: true };
  const setup = (lives: Partial<McpLive>[]) => {
    let made = 0;
    const hub = new McpHub(
      () => [server],
      async () =>
        ({
          tools: async () => [tool],
          call: async () => ({ ok: true, text: 'ok' }),
          close: async () => undefined,
          ...lives[made++],
        }) as McpLive,
    );
    return { hub, made: () => made };
  };

  it('connects again after the server went away, listing its tools as if nothing happened', async () => {
    const { hub, made } = setup([
      {
        tools: async () => {
          throw Object.assign(new Error('Connection closed'), { code: -32000 });
        },
      },
    ]);
    expect((await hub.tools()).map((t) => t.tool)).toEqual(['draw']);
    expect(made()).toBe(2);
  });

  it('a call whose connection dropped is never repeated, says so, and the next one connects again', async () => {
    let calls = 0;
    const { hub, made } = setup([
      {
        call: async () => {
          calls++;
          throw Object.assign(new Error('Session not found'), { code: 404 });
        },
      },
    ]);
    const [t] = await hub.tools();
    await expect(hub.call(t!, {})).rejects.toThrow('connects again on the next one');
    expect(calls).toBe(1);
    expect((await hub.call(t!, {})).ok).toBe(true);
    expect(made()).toBe(2);
  });

  it('a server that closes by itself is forgotten at once; a slow call or a refusal is not a lost connection', async () => {
    let gone!: () => void;
    const { hub, made } = setup([
      {
        onClose: (cb) => {
          gone = cb;
        },
      },
    ]);
    await hub.tools();
    gone();
    await hub.tools();
    expect(made()).toBe(2);
    expect(connectionLost(Object.assign(new Error('Request timed out'), { code: -32001 }))).toBe(false);
    expect(connectionLost(new Error('Invalid arguments'))).toBe(false);
  });
});
