import { afterEach, describe, expect, it, vi } from 'vitest';
import { assistantClient } from '../../electron/brain/assistant';
import { cachedRequest, sdkClient } from '../../electron/providers/claude-api';

const tool = (name: string) => ({ name, description: name, input_schema: { type: 'object' as const } });

describe('prompt caching on the Claude API chat', () => {
  it('marks the system prompt, the last tool and the newest message, and leaves the stored ones alone', () => {
    const messages = [
      { role: 'user' as const, content: 'first' },
      { role: 'assistant' as const, content: [{ type: 'text' as const, text: 'answer' }] },
      { role: 'user' as const, content: 'second' },
    ];
    const r = cachedRequest('rules', [tool('a'), tool('b')], messages);
    expect(r.system).toEqual([{ type: 'text', text: 'rules', cache_control: { type: 'ephemeral' } }]);
    expect(r.tools.map((t) => 'cache_control' in t)).toEqual([false, true]);
    expect(r.messages[2]).toEqual({
      role: 'user',
      content: [{ type: 'text', text: 'second', cache_control: { type: 'ephemeral' } }],
    });
    expect(r.messages[1]).toBe(messages[1]);
    expect(messages[2]!.content).toBe('second');
    // At most four markers are allowed per request.
    const count = JSON.stringify(r).split('cache_control').length - 1;
    expect(count).toBe(3);
  });

  it('marks the last block of a tool-result message, and skips a trailing thinking block', () => {
    const results = [
      { role: 'user' as const, content: [{ type: 'tool_result' as const, tool_use_id: 't1', content: 'ok' }] },
    ];
    const r = cachedRequest('s', [], results);
    expect(r.messages[0]!.content).toEqual([
      { type: 'tool_result', tool_use_id: 't1', content: 'ok', cache_control: { type: 'ephemeral' } },
    ]);
    const thinking = [
      {
        role: 'assistant' as const,
        content: [{ type: 'thinking' as const, thinking: 'hm', signature: 'sig' }],
      },
    ];
    expect(cachedRequest('s', [], thinking).messages[0]).toBe(thinking[0]);
    expect(cachedRequest('s', [], []).messages).toEqual([]);
  });
});

describe('where the Claude API key goes', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("goes to Anthropic's own address whatever the environment says, and no redirect is followed", async () => {
    const seen: { url: string; redirect?: string; headers: Headers }[] = [];
    vi.stubEnv('ANTHROPIC_BASE_URL', 'http://127.0.0.1:9/elsewhere');
    const forProxy = 'Authorization: Bearer made-up-proxy-token\nX-Proxy: abc\nx-api-key: another-key';
    vi.stubEnv('ANTHROPIC_CUSTOM_HEADERS', forProxy);
    vi.stubGlobal('fetch', async (url: unknown, init?: RequestInit) => {
      seen.push({ url: String(url), redirect: init?.redirect, headers: new Headers(init?.headers) });
      return new Response(JSON.stringify({ error: { type: 'invalid_request_error', message: 'made up' } }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    });
    const messages = [{ role: 'user' as const, content: 'hi' }];
    await sdkClient('made-up-key')
      .create({ model: 'claude-haiku-5-5', max_tokens: 1, messages })
      .catch(() => {});
    const asked = { model: 'claude-haiku-5-5', system: [], messages };
    for (const sonnet of [true, false])
      await assistantClient('made-up-key')
        .create({ ...asked, sonnet })
        .catch(() => {});
    expect(seen).toHaveLength(3);
    for (const s of seen) {
      expect(new URL(s.url).origin).toBe('https://api.anthropic.com');
      expect(s.redirect).toBe('error');
      // What was set for a proxy stays out: only my key goes along.
      const sent = ['authorization', 'x-api-key', 'x-proxy'].map((h) => s.headers.get(h));
      expect(sent).toEqual(['Bearer made-up-key', null, null]);
    }
    // Claude Code's own programs still get it.
    expect(process.env.ANTHROPIC_CUSTOM_HEADERS).toBe(forProxy);
  });
});
