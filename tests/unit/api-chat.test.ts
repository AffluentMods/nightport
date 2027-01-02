import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ApiProvider,
  ApiSession,
  anthropicMaxTokens,
  anthropicMessages,
  openAiBase,
  openAiMessages,
  sse,
  type ApiTarget,
  type Turn,
} from '../../electron/providers/api-chat';
import { readGuard } from '../../electron/providers/read-guard';
import type { ChatEvent, StartOptions } from '../../electron/providers/types';
import { apiTargetFor } from '../../electron/chat/api-target';

// The API engine: both wire shapes, the tool loop, and that the key goes nowhere but the request.
const KEY = 'sk-test-never-shown-0000';

const sseBody = (events: { event?: string; data: unknown }[]) =>
  events.map((e) => `${e.event ? `event: ${e.event}\n` : ''}data: ${JSON.stringify(e.data)}\n\n`).join('') +
  'data: [DONE]\n\n';

interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/** A fetch that answers each request with the next canned SSE body, and records what was sent. */
function fakeFetch(replies: string[]) {
  const calls: Call[] = [];
  const impl = async (url: string, init: RequestInit) => {
    calls.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
    });
    const next = replies.shift();
    if (next === undefined) throw new Error('no more replies');
    if (next.startsWith('HTTP ')) {
      const [, status, ...rest] = next.split(' ');
      return new Response(rest.join(' '), { status: Number(status) });
    }
    return new Response(next, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  return { impl, calls };
}

const openAiText = (...parts: string[]) =>
  sseBody([
    ...parts.map((p) => ({ data: { choices: [{ delta: { content: p } }] } })),
    { data: { choices: [], usage: { prompt_tokens: 11, completion_tokens: 5 } } },
  ]);

const openAiToolCall = (id: string, name: string, args: string) =>
  sseBody([
    { data: { choices: [{ delta: { tool_calls: [{ index: 0, id, function: { name, arguments: '' } }] } }] } },
    // Arguments arrive in pieces.
    { data: { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(0, 5) } }] } }] } },
    { data: { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(5) } }] } }] } },
    { data: { choices: [], usage: { prompt_tokens: 20, completion_tokens: 3 } } },
  ]);

const anthropicText = (text: string) =>
  sseBody([
    { event: 'message_start', data: { message: { usage: { input_tokens: 9 } } } },
    { event: 'content_block_start', data: { index: 0, content_block: { type: 'text' } } },
    { event: 'content_block_delta', data: { index: 0, delta: { type: 'text_delta', text } } },
    { event: 'message_delta', data: { usage: { output_tokens: 4 } } },
    { event: 'message_stop', data: {} },
  ]);

const anthropicToolUse = (id: string, name: string, args: string) =>
  sseBody([
    { event: 'message_start', data: { message: { usage: { input_tokens: 30 } } } },
    { event: 'content_block_start', data: { index: 0, content_block: { type: 'text' } } },
    { event: 'content_block_delta', data: { index: 0, delta: { type: 'text_delta', text: 'Looking.' } } },
    { event: 'content_block_start', data: { index: 1, content_block: { type: 'tool_use', id, name } } },
    { event: 'content_block_delta', data: { index: 1, delta: { type: 'input_json_delta', partial_json: args } } },
    { event: 'message_delta', data: { usage: { output_tokens: 7 } } },
  ]);

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-api-'));
  mkdirSync(path.join(dir, 'src'));
  writeFileSync(path.join(dir, 'src', 'main.ts'), 'export const port = 4242;\n');
  writeFileSync(path.join(dir, '.env'), `KEY=${KEY}\n`);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const target = (kind: ApiTarget['kind'], more: Partial<ApiTarget> = {}): ApiTarget => ({
  kind,
  baseUrl: null,
  key: KEY,
  model: 'test-model',
  effort: null,
  label: 'Test profile',
  ...more,
});

/** Runs one turn and resolves with every event once it's done. */
function runTurn(t: ApiTarget, replies: string[], text = 'What port?', extra: Partial<StartOptions> = {}) {
  const fetch = fakeFetch(replies);
  const events: ChatEvent[] = [];
  return new Promise<{ events: ChatEvent[]; calls: Call[]; session: ApiSession }>((resolve) => {
    const session = new ApiSession(
      {
        cwd: dir,
        model: null,
        effort: null,
        permissionMode: 'default',
        resume: null,
        onEvent: (e) => {
          events.push(e);
          if (e.kind === 'busy' && !e.busy) resolve({ events, calls: fetch.calls, session });
        },
        ...extra,
      } as StartOptions,
      {
        target: t,
        guard: readGuard(['Read(**/.env)'], null),
        // Project access granted, unless a test turns it off (cwd '') or changes it (workspace).
        workspace: extra.workspace ?? (() => ('cwd' in extra && !extra.cwd ? null : dir)),
        fetch: fetch.impl,
      },
    );
    session.send(text);
  });
}

const kinds = (events: ChatEvent[]) => events.map((e) => e.kind).filter((k) => k !== 'session');

describe('sse', () => {
  it('splits events across chunk boundaries and skips non-JSON lines', async () => {
    const text = 'event: a\ndata: {"x":1}\n\n: keep-alive\n\ndata: {"y":\ndata: 2}\r\n\r\ndata: [DONE]\n\n';
    const enc = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < text.length; i += 7) c.enqueue(enc.encode(text.slice(i, i + 7)));
        c.close();
      },
    });
    const out = [];
    for await (const e of sse(stream)) out.push(e);
    expect(out).toEqual([
      { event: 'a', data: { x: 1 } },
      { event: 'message', data: { y: 2 } },
    ]);
  });
});

describe('wire shapes', () => {
  const turns: Turn[] = [
    { role: 'user', text: 'hi', images: [{ mime: 'image/png', data: 'AAAA' }] },
    { role: 'assistant', text: '', calls: [{ id: 'c1', name: 'read_file', args: { path: 'a' } }] },
    { role: 'tool', callId: 'c1', name: 'read_file', output: 'contents' },
    { role: 'user', text: 'and?' },
  ];

  it('writes OpenAI-style messages with tool calls and images', () => {
    expect(openAiMessages('sys', turns)).toEqual([
      { role: 'system', content: 'sys' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'hi' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
        ],
      },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a"}' } }],
      },
      { role: 'tool', tool_call_id: 'c1', content: 'contents' },
      { role: 'user', content: 'and?' },
    ]);
  });

  it('writes Anthropic messages that alternate, tool results in the user turn', () => {
    const m = anthropicMessages(turns) as { role: string; content: { type: string }[] }[];
    expect(m.map((x) => x.role)).toEqual(['user', 'assistant', 'user']);
    expect(m[0]!.content.map((b) => b.type)).toEqual(['image', 'text']);
    expect(m[1]!.content.map((b) => b.type)).toEqual(['tool_use']);
    expect(m[2]!.content.map((b) => b.type)).toEqual(['tool_result', 'text']);
  });

  it('posts each kind to its own address', () => {
    expect(openAiBase({ kind: 'gemini', baseUrl: null })).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai',
    );
    expect(openAiBase({ kind: 'ollama', baseUrl: 'http://10.0.0.5:11434' })).toBe('http://10.0.0.5:11434/v1');
    expect(openAiBase({ kind: 'openai', baseUrl: null })).toBe('https://api.openai.com/v1');
    expect(openAiBase({ kind: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1' })).toBe(
      'https://openrouter.ai/api/v1',
    );
  });
});

describe('ApiSession', () => {
  it('streams an OpenAI-style reply as deltas, then the message, usage and done', async () => {
    const { events, calls } = await runTurn(target('openai', { effort: 'high' }), [openAiText('It is ', '4242.')]);
    expect(kinds(events)).toEqual(['busy', 'text-delta', 'text-delta', 'message', 'usage', 'done', 'busy']);
    expect(events.find((e) => e.kind === 'message')).toMatchObject({ text: 'It is 4242.', author: 'codex' });
    expect(events.find((e) => e.kind === 'usage')).toMatchObject({ inputTokens: 11, outputTokens: 5, costUsd: 0 });
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(calls[0]!.body).toMatchObject({ model: 'test-model', stream: true, reasoning_effort: 'high' });
    // Only read tools are offered.
    const names = (calls[0]!.body.tools as { function: { name: string } }[]).map((t) => t.function.name);
    expect(names.sort()).toEqual(['list_files', 'read_file', 'search_files']);
  });

  it('runs a read tool in the project and sends the result back (OpenAI shape)', async () => {
    const { events, calls } = await runTurn(target('openai-compatible', { baseUrl: 'https://example.test/v1' }), [
      openAiToolCall('call_1', 'read_file', '{"path":"src/main.ts"}'),
      openAiText('Port 4242.'),
    ]);
    expect(events.find((e) => e.kind === 'tool-start')).toMatchObject({
      toolUseId: 'call_1',
      tool: 'read_file',
      input: { path: 'src/main.ts' },
    });
    expect(events.find((e) => e.kind === 'tool-end')).toMatchObject({
      ok: true,
      output: expect.stringContaining('4242'),
    });
    const second = calls[1]!.body.messages as { role: string; content: unknown; tool_call_id?: string }[];
    expect(second.at(-1)).toMatchObject({
      role: 'tool',
      tool_call_id: 'call_1',
      content: expect.stringContaining('4242'),
    });
    expect(events.find((e) => e.kind === 'usage')).toMatchObject({ inputTokens: 31, outputTokens: 8 });
    // No key header for a connection without one is covered below; this one has one.
    expect(calls[0]!.url).toBe('https://example.test/v1/chat/completions');
  });

  it('runs the tool loop on Anthropic, and the read rules still hold', async () => {
    const { events, calls } = await runTurn(target('anthropic'), [
      anthropicToolUse('toolu_1', 'read_file', '{"path":".env"}'),
      anthropicText('That file is off limits.'),
    ]);
    expect(calls[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(calls[0]!.headers['x-api-key']).toBe(KEY);
    const end = events.find((e) => e.kind === 'tool-end');
    expect(end).toMatchObject({ ok: false });
    // The secret never went to the model, nor into any event.
    expect(JSON.stringify(calls[1]!.body)).not.toContain(KEY);
    expect(JSON.stringify(events)).not.toContain(KEY);
    const msg = events.find((e) => e.kind === 'message');
    expect(msg).toMatchObject({ text: 'Looking.\n\nThat file is off limits.', author: 'claude' });
  });

  it('turns a refused key into one plain sentence, without the key', async () => {
    const { events } = await runTurn(target('gemini'), [`HTTP 401 {"error":{"message":"API key not valid"}}`]);
    const err = events.find((e) => e.kind === 'error');
    // Our own sentence only: what the provider said is never shown (a proxy can echo the key).
    expect(err).toMatchObject({ message: 'Test profile refused the key.' });
    expect(JSON.stringify(events)).not.toContain('API key not valid');
    expect(events.find((e) => e.kind === 'done')).toMatchObject({ isError: true });
    expect(JSON.stringify(events)).not.toContain(KEY);
  });

  it('sends no key header for a local Ollama with no key, and offers no tools without a folder', async () => {
    const { calls } = await runTurn(target('ollama', { key: null }), [openAiText('hi')], 'hello', { cwd: '' });
    expect(calls[0]!.url).toBe('http://127.0.0.1:11434/v1/chat/completions');
    expect(calls[0]!.headers.authorization).toBeUndefined();
    expect(calls[0]!.body.tools).toBeUndefined();
  });

  it('stops asking for tools after the limit, so a reply always comes', async () => {
    const loops = Array.from({ length: 12 }, (_, i) => openAiToolCall(`c${i}`, 'list_files', '{"path":"."}  '));
    const { events, calls } = await runTurn(target('openai'), [...loops, openAiText('Done.')]);
    expect(calls).toHaveLength(13);
    expect(calls[12]!.body.tools).toBeUndefined();
    expect(events.find((e) => e.kind === 'message')).toMatchObject({ text: 'Done.' });
  });

  it('never runs a call it did not offer: past the limit, the turn just ends', async () => {
    const loops = Array.from({ length: 13 }, (_, i) => openAiToolCall(`c${i}`, 'list_files', '{"path":"."}  '));
    const { events, calls } = await runTurn(target('openai'), loops);
    expect(calls).toHaveLength(13);
    expect(events.filter((e) => e.kind === 'tool-end')).toHaveLength(12);
    expect(events.find((e) => e.kind === 'done')).toMatchObject({ isError: false });
  });

  it('says when a reply was cut off at the length limit, and never runs half a tool call', async () => {
    const cut = sseBody([
      { data: { choices: [{ delta: { content: 'Half an ans' } }] } },
      {
        data: {
          choices: [
            { delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'read_file', arguments: '{"pa' } }] } },
          ],
        },
      },
      { data: { choices: [{ delta: {}, finish_reason: 'length' }] } },
    ]);
    const { events, calls } = await runTurn(target('openai'), [cut]);
    expect(calls).toHaveLength(1);
    expect(events.some((e) => e.kind === 'tool-start')).toBe(false);
    expect(events.some((e) => e.kind === 'notice' && /length limit/.test(e.text))).toBe(true);
  });

  it('an empty reply is an error I can retry, and never goes back to the server as an empty turn', async () => {
    const { events } = await runTurn(target('openai'), [openAiText('')]);
    expect(events.some((e) => e.kind === 'message')).toBe(false);
    expect(events.some((e) => e.kind === 'error' && /empty reply/.test(e.message))).toBe(true);
    expect(
      openAiMessages('s', [
        { role: 'user', text: 'hi' },
        { role: 'assistant', text: '', calls: [] },
      ]),
    ).toHaveLength(2);
  });

  it('gives Claude 4 and later room for long answers', () => {
    expect(anthropicMaxTokens('claude-opus-5-6')).toBe(32_000);
    expect(anthropicMaxTokens('claude-3-5-haiku-20241022')).toBe(8192);
  });

  it('without project access, offers no tools and runs none, whatever the model sends', async () => {
    const { events, calls } = await runTurn(
      target('openai'),
      [openAiToolCall('c1', 'read_file', '{"path":"src/main.ts"}')],
      'What port?',
      { cwd: '' },
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body.tools).toBeUndefined();
    expect(events.some((e) => e.kind === 'tool-start')).toBe(false);
    expect(JSON.stringify(events)).not.toContain('4242');
  });

  it('access turned off during a reply stops the next tool call; an unknown tool is never run', async () => {
    // Asked twice a step (tools and the system prompt) and once a call: off just before call 3 (the 9th).
    let asked = 0;
    const { events } = await runTurn(
      target('openai'),
      [
        openAiToolCall('c1', 'read_file', '{"path":"src/main.ts"}'),
        openAiToolCall('c2', 'write_file', '{"path":"x"}  '),
        openAiToolCall('c3', 'read_file', '{"path":"src/main.ts"}'),
        openAiText('ok'),
      ],
      'go',
      { workspace: () => (++asked === 9 ? null : dir) },
    );
    const ends = events.filter((e) => e.kind === 'tool-end') as { ok: boolean; output: string }[];
    expect(ends[0]).toMatchObject({ ok: true, output: expect.stringContaining('4242') });
    expect(ends[1]).toMatchObject({ ok: false, output: "Not run: there's no tool called write_file." });
    expect(ends[2]).toMatchObject({ ok: false, output: 'Not run: project access is off.' });
  });

  it('shows our own sentence for an error inside the stream, never the provider text', async () => {
    const leak = sseBody([{ data: { error: { message: `echo ${KEY}` } } }]);
    const { events } = await runTurn(target('openai'), [leak]);
    expect(events.find((e) => e.kind === 'error')).toMatchObject({
      message: 'Test profile reported an error while answering. Try again.',
    });
    expect(JSON.stringify(events)).not.toContain(KEY);
  });

  it('stops a reply whose stream breaks a limit, with a plain sentence', async () => {
    const huge = `data: ${'x'.repeat(1024 * 1024 + 10)}`;
    const { events } = await runTurn(target('openai'), [huge]);
    expect(events.find((e) => e.kind === 'error')).toMatchObject({
      message: 'Test profile sent one message over the size limit, so the reply was stopped.',
    });
  });

  it('keeps earlier history and the new model for the next request', async () => {
    const { calls } = await runTurn(target('openai'), [openAiText('ok')], 'third', {
      model: 'other-model',
      history: [
        { role: 'user', content: 'first' },
        { role: 'assistant', content: 'second' },
      ],
    });
    const msgs = calls[0]!.body.messages as { role: string; content: unknown }[];
    expect(msgs.slice(1)).toEqual([
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'second' },
      { role: 'user', content: 'third' },
    ]);
    expect(calls[0]!.body.model).toBe('other-model');
  });
});

describe('ApiProvider and the chat target', () => {
  it('refuses to start without a profile', () => {
    expect(() => new ApiProvider().start({ onEvent: () => {} } as unknown as StartOptions)).toThrow(
      /Choose another one/,
    );
  });

  it('builds the target from profile, connection and key, and says what is missing', () => {
    const conn = { id: 'c', kind: 'anthropic' as const, label: 'Work key', baseUrl: null };
    const profile = { id: 'p', connectionId: 'c', model: 'm1', effort: 'low' as const, name: 'Sage' };
    const profiles = {
      getProfile: (id: string) => {
        if (id !== 'p') throw new Error('gone');
        return profile;
      },
      bareConnection: () => conn,
    } as unknown as Parameters<typeof apiTargetFor>[0];
    expect(apiTargetFor(profiles, { getConnection: () => KEY }, 'p')).toEqual({
      kind: 'anthropic',
      baseUrl: null,
      key: KEY,
      model: 'm1',
      effort: 'low',
      label: 'Sage',
    });
    expect(() => apiTargetFor(profiles, { getConnection: () => KEY }, null)).toThrow(/was removed/);
    expect(() => apiTargetFor(profiles, { getConnection: () => KEY }, 'x')).toThrow(/was removed/);
    expect(() => apiTargetFor(profiles, { getConnection: () => null }, 'p')).toThrow(/has no key/);
  });
});
