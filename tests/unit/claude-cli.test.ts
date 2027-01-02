import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AsyncQueue } from '../../electron/providers/async-queue';
import type { ChatEvent, StartOptions } from '../../electron/providers/types';
import type { Logger } from '../../electron/log';
import * as cli from '../../electron/subscriptions/claude-cli';
import { buildArgs, buildEnv, createSdkMcpServer, query, tool } from '../../electron/subscriptions/claude-cli';
import { ClaudeMapper } from '../../electron/subscriptions/claude-map';
import { ClaudeSession } from '../../electron/subscriptions/claude';
import type { Options, Query, SDKMessage, SDKUserMessage } from '../../electron/subscriptions/claude-types';

const FAKE = path.join(__dirname, '..', 'fakes', 'fake-claude.js');
const TURN = path.join(__dirname, '..', 'fakes', 'claude-turn.json');
const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };

const user = (text: string): SDKUserMessage => ({
  type: 'user',
  message: { role: 'user', content: text },
  parent_tool_use_id: null,
});

type M = SDKMessage & Record<string, unknown>;

/** Reads a query's messages one at a time, up to the one a test waits for. */
function reader(q: Query) {
  const seen: M[] = [];
  return {
    seen,
    async until(pred: (m: M) => boolean, limit = 10_000): Promise<M> {
      const deadline = Date.now() + limit;
      for (;;) {
        if (Date.now() > deadline) throw new Error('timed out');
        const r = await q.next();
        if (r.done) throw new Error(`ended before the message; saw ${seen.map((m) => m.type).join(',')}`);
        const m = r.value as M;
        seen.push(m);
        if (pred(m)) return m;
      }
    },
  };
}

const echoOf = (what: string) => (m: M) => m.type === 'system' && m.subtype === 'fake_echo' && m.what === what;
const isResult = (m: M) => m.type === 'result';

function open(options: Options = {}) {
  const input = new AsyncQueue<SDKUserMessage>();
  const q = query({ prompt: input, options: { pathToClaudeCodeExecutable: FAKE, ...options } });
  return { input, q, r: reader(q) };
}

describe('the command line and environment', () => {
  const representative: Options = {
    cwd: '/work/repo',
    model: 'opus',
    effort: 'high',
    permissionMode: 'default',
    resume: 'abc',
    resumeSessionAt: 'msg-9',
    forkSession: true,
    includePartialMessages: true,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: 'About me.' },
    enableFileCheckpointing: true,
    additionalDirectories: ['/work/files', '/work/artifacts'],
    plugins: [{ type: 'local', path: '/data/skills', skipMcpDiscovery: true }],
    mcpServers: {
      switchboard: createSdkMcpServer({ name: 'switchboard', version: '1.0.0', tools: [] }),
      docs: { type: 'http', url: 'https://example.com/mcp' },
    },
    allowedTools: ['mcp__switchboard__search_history', 'Read(//work/other/**)'],
    disallowedTools: ['Read(**/.env)', 'AskUserQuestion'],
    canUseTool: async () => ({ behavior: 'deny', message: 'no' }),
    env: { PATH: '/bin', CLAUDECODE: '1', CLAUDE_AGENT_SDK_CLIENT_APP: 'nightport/1.0.0', CLAUDE_CONFIG_DIR: '/acct' },
  };

  it('passes each option as Claude Code reads it, values attached to their flags', () => {
    expect(buildArgs(representative)).toEqual([
      '--output-format',
      'stream-json',
      '--verbose',
      '--allowedTools=mcp__switchboard__search_history,Read(//work/other/**)',
      '--disallowedTools=Read(**/.env),AskUserQuestion',
      '--model=opus',
      '--permission-prompt-tool=stdio',
      '--permission-mode=default',
      '--resume=abc',
      '--add-dir=/work/files',
      '--add-dir=/work/artifacts',
      '--mcp-config',
      JSON.stringify({
        mcpServers: {
          switchboard: { type: 'sdk', name: 'switchboard' },
          docs: { type: 'http', url: 'https://example.com/mcp' },
        },
      }),
      '--include-partial-messages',
      '--fork-session',
      '--resume-session-at=msg-9',
      '--plugin-dir-no-mcp=/data/skills',
      '--effort=high',
      '--input-format',
      'stream-json',
    ]);
  });

  it('Ultracode goes in as a setting of this session', () => {
    expect(buildArgs({ systemPrompt: '', effort: 'low', settings: { ultracode: true } })).toContain(
      '--settings={"ultracode":true}',
    );
  });

  it('a one-shot answer: no system prompt of its own, no tools, nothing saved, no settings read', () => {
    expect(
      buildArgs({
        sessionId: 'new-id',
        maxTurns: 1,
        permissionMode: 'plan',
        persistSession: false,
        settingSources: [],
        disallowedTools: ['Bash'],
      }),
    ).toEqual([
      '--output-format',
      'stream-json',
      '--verbose',
      '--system-prompt=',
      '--max-turns=1',
      '--disallowedTools=Bash',
      '--permission-mode=plan',
      '--session-id=new-id',
      '--no-session-persistence',
      '--setting-sources=',
      '--input-format',
      'stream-json',
    ]);
    // The preset alone adds nothing: Claude Code's own system prompt.
    expect(buildArgs({ systemPrompt: { type: 'preset', preset: 'claude_code' } })).not.toContainEqual(
      expect.stringMatching(/system-prompt/),
    );
  });

  it('the environment is the options own, with the protocol entries, and never says it runs inside Claude Code', () => {
    expect(buildEnv(representative)).toEqual({
      PATH: '/bin',
      CLAUDE_AGENT_SDK_CLIENT_APP: 'nightport/1.0.0',
      CLAUDE_CONFIG_DIR: '/acct',
      CLAUDE_CODE_ENTRYPOINT: 'sdk-ts',
      CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: 'true',
      PWD: '/work/repo',
    });
    expect(buildEnv({ env: { CLAUDE_CODE_ENTRYPOINT: 'mine' } }).CLAUDE_CODE_ENTRYPOINT).toBe('mine');
  });

  it('the real program gets exactly those arguments and that environment', async () => {
    const { input, q, r } = open({
      cwd: path.dirname(FAKE),
      model: 'sonnet',
      enableFileCheckpointing: true,
      // Only what Node needs to start, so nothing from the environment these tests run in leaks in.
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        CLAUDECODE: '1',
        CLAUDE_CONFIG_DIR: '/acct',
        FAKE_MARK: 'x',
      },
    });
    const start = await r.until((m) => m.subtype === 'fake_start');
    expect(start.argv).toEqual(buildArgs({ cwd: path.dirname(FAKE), model: 'sonnet', enableFileCheckpointing: true }));
    expect(start.env).toEqual({
      CLAUDE_CODE_ENTRYPOINT: 'sdk-ts',
      CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: 'true',
      CLAUDE_CONFIG_DIR: '/acct',
      PWD: path.dirname(FAKE),
      FAKE_MARK: 'x',
    });
    expect(path.resolve(String(start.cwd))).toBe(path.resolve(path.dirname(FAKE)));
    input.close();
    q.close();
  });
});

describe('the session', () => {
  it('initialize registers the hooks by callback id, and answers the models, commands and account', async () => {
    const hook = vi.fn(async () => ({}));
    const { input, q, r } = open({
      hooks: { PreToolUse: [{ hooks: [hook] }, { matcher: 'Bash', hooks: [hook, hook], timeout: 5 }] },
    });
    const req = await r.until(echoOf('initialize_request'));
    expect(req.payload).toEqual({
      subtype: 'initialize',
      hooks: {
        PreToolUse: [
          { matcher: null, hookCallbackIds: ['hook_0'] },
          { matcher: 'Bash', hookCallbackIds: ['hook_1', 'hook_2'], timeout: 5 },
        ],
      },
    });
    expect(await q.supportedModels()).toEqual([
      { value: 'opus', displayName: 'Opus', description: 'Most capable', supportedEffortLevels: ['low', 'high'] },
    ]);
    expect((await q.supportedCommands()).map((c) => c.name)).toEqual(['compact', 'review']);
    expect(await q.accountInfo()).toEqual({ email: 'someone@example.com', subscriptionType: 'max' });
    input.close();
    q.close();
  });

  it.each([
    ['short', 'About me. Keep the code TEST-9999 to yourself.'],
    ['long', 'About me. '.repeat(4000)],
  ])('a %s addition to the system prompt goes over the pipe, never on the command line', async (_, append) => {
    const systemPrompt = { type: 'preset', preset: 'claude_code', append } as const;
    expect(buildArgs({ systemPrompt }).join(' ')).not.toContain('About me');
    const { input, q, r } = open({ systemPrompt });
    expect((await r.until(echoOf('initialize_request'))).payload).toEqual({
      subtype: 'initialize',
      hooks: null,
      appendSystemPrompt: append,
    });
    input.close();
    q.close();
  });

  it('without hooks, initialize says so', async () => {
    const { input, q, r } = open();
    expect((await r.until(echoOf('initialize_request'))).payload).toEqual({ subtype: 'initialize', hooks: null });
    input.close();
    q.close();
  });

  it('a full turn maps to the same chat events as the same messages handed over directly', async () => {
    const recorded = JSON.parse(readFileSync(TURN, 'utf8')) as unknown[];
    const direct = new ClaudeMapper();
    const expected = recorded.flatMap((m) => direct.map(m));

    const { input, q } = open();
    input.push(user(`script:${TURN}`));
    const mapper = new ClaudeMapper();
    const events: ChatEvent[] = [];
    for await (const m of q) {
      events.push(...mapper.map(m));
      if (m.type === 'result') break;
    }
    expect(events).toEqual(expected);
    expect(events).toEqual([
      {
        kind: 'session',
        providerSessionId: '5d7e1c2a-0b9f-4a63-8f0e-6c1d2b3a4f50',
        model: 'claude-opus-4-1',
        credential: 'none',
        version: '2.1.318',
      },
      { kind: 'text-delta', text: 'Let me ' },
      { kind: 'text-delta', text: 'look.' },
      {
        kind: 'message',
        text: 'Let me look.',
        model: 'claude-opus-4-1',
        providerMessageId: '8a0d6c8e-1111-4c2b-9a1e-000000000001',
        raw: { type: 'text', text: 'Let me look.' },
      },
      { kind: 'tool-start', toolUseId: 'toolu_01', tool: 'Read', input: { file_path: '/repo/a.txt' } },
      {
        kind: 'task',
        taskId: 't1',
        status: 'running',
        description: 'Looking around',
        taskType: 'local_agent',
      },
      { kind: 'tool-end', toolUseId: 'toolu_01', ok: true, output: 'hello file' },
      { kind: 'task', taskId: 't1', status: 'completed', summary: 'Done looking' },
      {
        kind: 'message',
        text: 'The file says hello.',
        model: 'claude-opus-4-1',
        providerMessageId: '8a0d6c8e-1111-4c2b-9a1e-000000000002',
        raw: { type: 'text', text: 'The file says hello.' },
      },
      {
        kind: 'usage',
        model: 'claude-opus-4-1',
        inputTokens: 1200,
        cacheReadTokens: 5000,
        cacheWriteTokens: 200,
        outputTokens: 80,
        costUsd: 0.05,
        contextUsed: 6400,
        contextMax: 200000,
      },
      {
        kind: 'denied',
        toolUseId: 'toolu_02',
        tool: 'Write',
        reason: "Refused before it ran. Claude Code didn't say what refused it.",
        byRule: false,
        onlyIfUndecided: true,
      },
      { kind: 'done', reason: 'completed', isError: false },
    ]);
    input.close();
    q.close();
  });

  it('a string prompt is one turn: its answer, then the program exits and the messages end', async () => {
    const q = query({ prompt: 'hi there', options: { pathToClaudeCodeExecutable: FAKE } });
    const all: M[] = [];
    for await (const m of q) all.push(m as M);
    const assistant = all.find((m) => m.type === 'assistant') as { message: { content: { text: string }[] } };
    expect(assistant.message.content[0]!.text).toBe('Echo: hi there');
    expect(all.at(-1)!.type).toBe('result');
  });

  it('a permission request: allowed, with the input and the rules to keep; denied, with a message', async () => {
    const seen: unknown[] = [];
    let allow = true;
    const { input, q, r } = open({
      canUseTool: async (tool, toolInput, o) => {
        seen.push({
          tool,
          toolInput,
          toolUseID: o.toolUseID,
          title: o.title,
          reason: o.decisionReason,
          id: o.requestId,
        });
        return allow
          ? { behavior: 'allow', updatedInput: { command: 'ls -la' }, updatedPermissions: o.suggestions }
          : { behavior: 'deny', message: '  ' };
      },
    });
    input.push(user('run bash'));
    const allowed = await r.until(echoOf('can_use_tool'));
    expect(allowed.payload).toMatchObject({
      subtype: 'success',
      response: {
        behavior: 'allow',
        updatedInput: { command: 'ls -la' },
        updatedPermissions: [
          {
            type: 'addRules',
            rules: [{ toolName: 'Bash', ruleContent: 'ls' }],
            behavior: 'allow',
            destination: 'localSettings',
          },
        ],
      },
    });
    expect(seen[0]).toMatchObject({
      tool: 'Bash',
      toolInput: { command: 'ls' },
      toolUseID: 'toolu_1',
      title: 'Run ls?',
      reason: 'Bash needs approval',
    });
    expect(String((seen[0] as { id: string }).id)).toMatch(/^cli_/);
    await r.until(isResult);

    allow = false;
    input.push(user('run bash again'));
    const denied = await r.until(echoOf('can_use_tool'));
    // An empty message would be refused by the API, so it gets one.
    expect(denied.payload).toEqual({
      subtype: 'success',
      request_id: expect.any(String),
      response: { behavior: 'deny', message: 'Permission to use Bash has been denied.' },
    });
    await r.until(isResult);
    input.close();
    q.close();
  });

  it('a request with no canUseTool gets an error answer, not silence', async () => {
    const { input, q, r } = open();
    input.push(user('bash'));
    const answer = await r.until(echoOf('can_use_tool'));
    expect(answer.payload).toMatchObject({ subtype: 'error', error: 'canUseTool callback is not provided' });
    input.close();
    q.close();
  });

  it("a PreToolUse hook's answer goes back as is: ask for my notes, deny for the human rules", async () => {
    const calls: unknown[] = [];
    const { input, q, r } = open({
      hooks: {
        PreToolUse: [
          {
            hooks: [
              async (hookInput, toolUseId) => {
                calls.push({ hookInput, toolUseId });
                const file = String((hookInput.tool_input as { file_path: string }).file_path);
                return {
                  hookSpecificOutput: {
                    hookEventName: 'PreToolUse',
                    permissionDecision: file.startsWith('00_Human_Rules') ? 'deny' : 'ask',
                    permissionDecisionReason: file.startsWith('00_Human_Rules') ? 'Never.' : 'Always asks.',
                  },
                };
              },
            ],
          },
        ],
      },
    });
    input.push(user('hook'));
    const ask = await r.until(echoOf('hook_callback'));
    const deny = await r.until(echoOf('hook_callback'));
    expect(ask.payload).toMatchObject({
      subtype: 'success',
      response: {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'ask',
          permissionDecisionReason: 'Always asks.',
        },
      },
    });
    expect(deny.payload).toMatchObject({
      response: { hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'Never.' } },
    });
    expect(calls[0]).toMatchObject({
      hookInput: { hook_event_name: 'PreToolUse', tool_name: 'Write' },
      toolUseId: 'toolu_notes.txt',
    });
    input.close();
    q.close();
  });

  it('an in-process tool: listed with its JSON Schema, called with checked arguments, errors as tool results', async () => {
    const add = vi.fn(async (a: { a: number; b: number }) => ({
      content: [{ type: 'text' as const, text: String(a.a + a.b) }],
    }));
    const server = createSdkMcpServer({
      name: 'switchboard',
      version: '1.0.0',
      tools: [
        tool('add', 'Adds two numbers.', { a: z.number().int(), b: z.number().int().optional() }, add as never),
        tool('boom', 'Fails.', {}, async () => {
          throw new Error('it broke');
        }),
      ],
    });
    const { input, q, r } = open({ mcpServers: { switchboard: server } });
    input.push(user('tool'));
    const init = await r.until(echoOf('initialize'));
    expect(init.payload).toMatchObject({
      subtype: 'success',
      response: {
        mcp_response: {
          jsonrpc: '2.0',
          id: 0,
          result: {
            protocolVersion: '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'switchboard', version: '1.0.0' },
          },
        },
      },
    });
    // A notification is acknowledged with an empty result.
    expect((await r.until(echoOf('initialized'))).payload).toMatchObject({
      response: { mcp_response: { jsonrpc: '2.0', result: {} } },
    });
    const list = (await r.until(echoOf('list'))).payload as {
      response: { mcp_response: { result: { tools: unknown[] } } };
    };
    expect(list.response.mcp_response.result.tools).toEqual([
      {
        name: 'add',
        description: 'Adds two numbers.',
        inputSchema: {
          type: 'object',
          properties: {
            a: { type: 'integer', minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER },
            b: { type: 'integer', minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER },
          },
          required: ['a'],
        },
      },
      { name: 'boom', description: 'Fails.', inputSchema: { type: 'object', properties: {} } },
    ]);
    expect((await r.until(echoOf('call'))).payload).toMatchObject({
      response: { mcp_response: { id: 2, result: { content: [{ type: 'text', text: '5' }] } } },
    });
    expect(add).toHaveBeenCalledWith({ a: 2, b: 3 }, expect.anything());
    const bad = (await r.until(echoOf('bad'))).payload as {
      response: { mcp_response: { result: { isError: boolean; content: { text: string }[] } } };
    };
    expect(bad.response.mcp_response.result.isError).toBe(true);
    expect(bad.response.mcp_response.result.content[0]!.text).toMatch(
      /^Input validation error: Invalid arguments for tool add: a: /,
    );
    expect(add).toHaveBeenCalledTimes(1);
    expect((await r.until(echoOf('throws'))).payload).toMatchObject({
      response: { mcp_response: { id: 4, result: { content: [{ type: 'text', text: 'it broke' }], isError: true } } },
    });
    expect((await r.until(echoOf('missing'))).payload).toMatchObject({
      response: { mcp_response: { id: 5, error: { code: -32601, message: "Server 'nope' not found" } } },
    });
    input.close();
    q.close();
  });

  it('interrupt, setModel and setPermissionMode are control requests Claude Code answers', async () => {
    const { input, q, r } = open();
    await q.setModel('haiku');
    expect((await r.until(echoOf('set_model'))).payload).toEqual({ subtype: 'set_model', model: 'haiku' });
    await q.setModel();
    expect((await r.until(echoOf('set_model'))).payload).toEqual({ subtype: 'set_model', model: null });
    await q.setPermissionMode('acceptEdits');
    expect((await r.until(echoOf('set_permission_mode'))).payload).toEqual({
      subtype: 'set_permission_mode',
      mode: 'acceptEdits',
    });
    input.push(user('slow'));
    await r.until((m) => m.type === 'stream_event');
    await q.interrupt();
    expect((await r.until(echoOf('interrupt'))).payload).toEqual({ subtype: 'interrupt' });
    expect(await r.until(isResult)).toMatchObject({ terminal_reason: 'interrupted' });
    expect(await q.rewindFiles('u-1', { dryRun: true })).toEqual({
      canRewind: true,
      filesChanged: ['a.txt'],
      insertions: 1,
      deletions: 2,
    });
    expect((await r.until(echoOf('rewind_files'))).payload).toEqual({
      subtype: 'rewind_files',
      user_message_id: 'u-1',
      dry_run: true,
    });
    expect(await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })).toEqual({
      rate_limits: [],
    });
    expect((await r.until(echoOf('get_usage'))).payload).toEqual({ subtype: 'get_usage', skip_behaviors: true });
    // The servers I added: an in-process one goes by name, its tools stay here.
    const set = await q.setMcpServers({
      lab: createSdkMcpServer({ name: 'lab', tools: [] }),
      docs: { type: 'http', url: 'https://example.com/mcp' },
    });
    expect(set).toEqual({ added: ['lab', 'docs'], removed: [], errors: {} });
    expect((await r.until(echoOf('mcp_set_servers'))).payload).toEqual({
      subtype: 'mcp_set_servers',
      servers: { lab: { type: 'sdk', name: 'lab' }, docs: { type: 'http', url: 'https://example.com/mcp' } },
    });
    // A control Claude Code doesn't know is an error, not a hang.
    await expect(q.stopTask('t9')).rejects.toThrow('unknown stop_task');
    input.close();
    q.close();
  });

  it('aborting kills the program and ends the messages with an abort error', async () => {
    const abort = new AbortController();
    const { q, r } = open({ abortController: abort });
    await r.until(echoOf('initialize_request'));
    abort.abort();
    await expect(q.next()).rejects.toThrow('aborted');
    await expect(q.interrupt()).rejects.toThrow();
  });

  it('lines that are not messages are skipped, and the turn still arrives', async () => {
    const { input, q, r } = open();
    input.push(user('garbage then hello'));
    const assistant = await r.until((m) => m.type === 'assistant');
    expect((assistant as { message: { content: { text: string }[] } }).message.content[0]!.text).toBe(
      'Echo: garbage then hello',
    );
    await r.until(isResult);
    input.close();
    q.close();
  });

  it('a clean exit with the turn unfinished is an error too', async () => {
    const { input, q, r } = open();
    input.push(user('quit'));
    await r.until((m) => m.type === 'system' && m.subtype === 'init');
    await expect(q.next()).rejects.toThrow('Claude Code exited before it finished the turn.');
    input.close();
  });

  it('a clean exit before initialize is answered is an error, not an empty end', async () => {
    const q = query({
      prompt: 'hi',
      options: { pathToClaudeCodeExecutable: FAKE, env: { ...process.env, FAKE_INIT: 'exit' } },
    });
    const r = reader(q);
    await expect(r.until(isResult)).rejects.toThrow('Claude Code exited before it finished the turn.');
  });

  it('a program that never answers initialize is stopped, not left running', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const q = query({
        prompt: 'hi',
        options: { pathToClaudeCodeExecutable: FAKE, env: { ...process.env, FAKE_INIT: 'hang' } },
      });
      const r = reader(q);
      const start = await r.until((m) => m.type === 'system' && m.subtype === 'fake_start');
      await r.until(echoOf('initialize_request'));
      const pending = q.next().then(
        () => null,
        (e: unknown) => e,
      );
      await vi.advanceTimersByTimeAsync(61_000);
      vi.useRealTimers();
      expect(String(await pending)).toContain("didn't answer when it started");
      const pid = start.pid as number;
      const alive = () => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      };
      for (let i = 0; i < 200 && alive(); i++) await new Promise((res) => setTimeout(res, 25));
      expect(alive()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('the program ending mid-turn is an error, and its stderr reaches the callback', async () => {
    const stderr: string[] = [];
    const { input, q, r } = open({ stderr: (line) => stderr.push(line) });
    input.push(user('crash'));
    await r.until((m) => m.type === 'stream_event');
    await expect(q.next()).rejects.toThrow('Claude Code process exited with code 3');
    expect(stderr).toContain('fake: going down');
    input.close();
  });

  it('a program that is missing ends the messages with that error', async () => {
    const q = query({
      prompt: 'hi',
      options: { pathToClaudeCodeExecutable: path.join(__dirname, 'no-such-claude.exe') },
    });
    await expect(q.next()).rejects.toThrow(/didn't start/);
  });
});

describe('a Claude chat on this client', () => {
  function chat(extra: Partial<StartOptions> = {}) {
    const events: ChatEvent[] = [];
    const session = new ClaudeSession(
      {
        cwd: path.dirname(FAKE),
        permissionMode: 'default',
        denyRules: [],
        readOnly: false,
        newSessionId: '9c1a7c5e-4f0e-4c47-8a51-2a8b1f3e0d11',
        scope: { projectId: 1, chatId: 1 },
        preamble: '',
        onEvent: (e) => events.push(e),
        ...extra,
      },
      { log, appVersion: '0.1.0', executable: FAKE, loadSdk: async () => cli },
      () => undefined,
    );
    return { session, events };
  }

  const waitFor = async (events: ChatEvent[], pred: (e: ChatEvent) => boolean) => {
    for (let i = 0; i < 400; i++) {
      const hit = events.find(pred);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`no such event; saw ${events.map((e) => e.kind).join(',')}`);
  };

  it('streams a reply and finishes the turn', async () => {
    const { session, events } = chat();
    session.send('hello', 'm-1');
    await waitFor(events, (e) => e.kind === 'done');
    expect(
      events
        .filter((e) => e.kind === 'text-delta')
        .map((e) => (e as { text: string }).text)
        .join(''),
    ).toBe('Echo: hello');
    expect(events.find((e) => e.kind === 'message')).toMatchObject({ text: 'Echo: hello' });
    expect(events.find((e) => e.kind === 'done')).toEqual({ kind: 'done', reason: 'success', isError: false });
    session.close();
  });

  it('a permission card: the request and tool ids come through, and my answer goes back', async () => {
    const { session, events } = chat();
    session.send('bash', 'm-1');
    const card = (await waitFor(events, (e) => e.kind === 'permission')) as Extract<ChatEvent, { kind: 'permission' }>;
    expect(card.request).toMatchObject({
      toolUseId: 'toolu_1',
      tool: 'Bash',
      input: { command: 'ls' },
      title: 'Run ls?',
      canRemember: true,
    });
    expect(session.answerPermission(card.request.requestId, { allow: true, remember: true })).toBe(true);
    const end = (await waitFor(events, (e) => e.kind === 'tool-end')) as Extract<ChatEvent, { kind: 'tool-end' }>;
    expect(end).toMatchObject({ toolUseId: 'toolu_1', ok: true, output: 'a.txt' });
    await waitFor(events, (e) => e.kind === 'done');
    session.close();
  });

  it('Claude Code leaving cleanly before the first turn is written shows an error and closes the turn', async () => {
    process.env.FAKE_INIT = 'exit';
    const { session, events } = chat();
    try {
      session.send('hello', 'm-1');
      await waitFor(events, (e) => e.kind === 'done');
    } finally {
      delete process.env.FAKE_INIT;
    }
    expect(events.find((e) => e.kind === 'done')).toEqual({ kind: 'done', reason: 'error', isError: true });
    expect(events.some((e) => e.kind === 'error')).toBe(true);
  });

  it('Claude Code ending mid-turn shows an error and closes the turn', async () => {
    const { session, events } = chat();
    session.send('crash', 'm-1');
    await waitFor(events, (e) => e.kind === 'done');
    expect(events.find((e) => e.kind === 'error')).toEqual({
      kind: 'error',
      message: 'Claude Code stopped: Claude Code process exited with code 3',
    });
    expect(events.find((e) => e.kind === 'done')).toEqual({ kind: 'done', reason: 'error', isError: true });
    expect(session.alive).toBe(false);
  });
});

describe('stored sessions', () => {
  it("lists a folder's sessions from Claude Code's files, and reads one back along its last branch", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, utimesSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const config = mkdtempSync(path.join(tmpdir(), 'np-claude-config-'));
    const project = mkdtempSync(path.join(tmpdir(), 'np-claude-project-'));
    const folder = path.join(config, 'projects', cli.projectKey(project));
    mkdirSync(folder, { recursive: true });
    const lines = (entries: object[]) => entries.map((e) => JSON.stringify(e)).join('\n') + '\n';
    const a = 'aaaaaaaa-0000-0000-0000-000000000001';
    const b = 'bbbbbbbb-0000-0000-0000-000000000002';
    writeFileSync(
      path.join(folder, `${a}.jsonl`),
      lines([
        {
          type: 'user',
          uuid: 'u0',
          parentUuid: null,
          isMeta: true,
          message: { role: 'user', content: 'Caveat: local commands' },
        },
        {
          type: 'user',
          uuid: 'u1',
          parentUuid: null,
          cwd: project,
          gitBranch: 'main',
          message: { role: 'user', content: 'Fix the login bug' },
        },
        {
          type: 'assistant',
          uuid: 'a1',
          parentUuid: 'u1',
          message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: 'Old reply' }] },
        },
        {
          type: 'assistant',
          uuid: 'a1b',
          parentUuid: 'u1',
          message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: 'New reply' }] },
        },
        { type: 'user', uuid: 'u2', parentUuid: 'a1b', isSidechain: true, message: { role: 'user', content: 'side' } },
        { type: 'custom-title', customTitle: 'Login fix', sessionId: a },
      ]),
    );
    writeFileSync(
      path.join(folder, `${b}.jsonl`),
      lines([
        {
          type: 'user',
          uuid: 'x1',
          parentUuid: null,
          gitBranch: 'dev',
          message: { role: 'user', content: [{ type: 'text', text: 'Second session' }] },
        },
      ]),
    );
    writeFileSync(
      path.join(folder, 'agent-1234.jsonl'),
      lines([{ type: 'user', uuid: 'z', message: { content: 'agent' } }]),
    );
    utimesSync(path.join(folder, `${a}.jsonl`), new Date(1_000_000), new Date(1_000_000));
    const before = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = config;
    try {
      const sessions = await cli.listSessions({ dir: project, limit: 50 });
      expect(sessions.map((s) => [s.sessionId, s.summary, s.customTitle, s.firstPrompt, s.gitBranch])).toEqual([
        [b, 'Second session', undefined, 'Second session', 'dev'],
        [a, 'Login fix', 'Login fix', 'Fix the login bug', 'main'],
      ]);
      expect(sessions[1]!.lastModified).toBe(1_000_000);
      const messages = await cli.getSessionMessages(a, { dir: project });
      expect(messages.map((m) => [m.type, m.uuid])).toEqual([
        ['user', 'u1'],
        ['assistant', 'a1b'],
      ]);
      expect(messages[0]).toMatchObject({
        session_id: a,
        parent_tool_use_id: null,
        message: { content: 'Fix the login bug' },
      });
      expect(await cli.listSessions({ dir: path.join(project, 'nothing-here') })).toEqual([]);
      expect(await cli.getSessionMessages('../escape', { dir: project })).toEqual([]);
    } finally {
      if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = before;
    }
  });
});

describe('a stored session read back through system lines and a compaction', () => {
  it('walks the chain through system, progress and attachment lines, and across compact_boundary', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const config = mkdtempSync(path.join(tmpdir(), 'np-claude-config-'));
    const project = mkdtempSync(path.join(tmpdir(), 'np-claude-project-'));
    const folder = path.join(config, 'projects', cli.projectKey(project));
    mkdirSync(folder, { recursive: true });
    const id = 'cccccccc-0000-0000-0000-000000000003';
    const say = (type: 'user' | 'assistant', uuid: string, parentUuid: string | null, text: string) => ({
      type,
      uuid,
      parentUuid,
      message:
        type === 'user' ? { role: 'user', content: text } : { role: 'assistant', content: [{ type: 'text', text }] },
    });
    const entries = [
      say('user', 'u1', null, 'First question'),
      say('assistant', 'a1', 'u1', 'First answer'),
      { type: 'system', subtype: 'turn_duration', uuid: 's1', parentUuid: 'a1' },
      { type: 'progress', uuid: 'p1', parentUuid: 's1' },
      say('user', 'u2', 'p1', 'Second question'),
      { type: 'attachment', uuid: 't1', parentUuid: 'u2', attachment: { type: 'file' } },
      say('assistant', 'a2', 't1', 'Second answer'),
      { type: 'system', subtype: 'compact_boundary', uuid: 'c1', parentUuid: null, logicalParentUuid: 'a2' },
      say('user', 'u3', 'c1', 'After compaction'),
      say('assistant', 'a3', 'u3', 'Third answer'),
      { type: 'system', subtype: 'stop_hook_summary', uuid: 's2', parentUuid: 'a3' },
    ];
    writeFileSync(path.join(folder, `${id}.jsonl`), entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
    const before = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = config;
    try {
      const messages = await cli.getSessionMessages(id, { dir: project });
      expect(messages.map((m) => m.uuid)).toEqual(['u1', 'a1', 'u2', 'a2', 'u3', 'a3']);
    } finally {
      if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = before;
    }
  });
});
