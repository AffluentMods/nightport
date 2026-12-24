// A stand-in for the `claude` program, speaking its stream-json control protocol: one JSON object
// per line on stdin and stdout. What it does is chosen by the words in each user message, so a
// test can drive every part of the protocol. Its first line says how it was started.
// Run with Node: node fake-claude.js <the arguments Claude Code would get>.
const readline = require('node:readline');

const out = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const SESSION = '11111111-2222-3333-4444-555555555555';
let model = 'claude-opus-4-1';
let permissionMode = 'default';
let next = 0;
const waiting = new Map();
let interrupted = null;

/** A request to the client; resolves with its answer. */
function ask(request) {
  const id = `cli_${++next}`;
  out({ type: 'control_request', request_id: id, request });
  return new Promise((resolve) => waiting.set(id, resolve));
}

const echo = (what, payload) => out({ type: 'system', subtype: 'fake_echo', what, payload });

const ENV_KEYS = [
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING',
  'CLAUDE_CONFIG_DIR',
  'CLAUDE_AGENT_SDK_CLIENT_APP',
  'CLAUDECODE',
  'PWD',
  'FAKE_MARK',
];
out({
  type: 'system',
  subtype: 'fake_start',
  argv: process.argv.slice(2),
  env: Object.fromEntries(ENV_KEYS.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]])),
  cwd: process.cwd(),
  pid: process.pid,
});

const init = () =>
  out({
    type: 'system',
    subtype: 'init',
    session_id: SESSION,
    model,
    apiKeySource: 'none',
    claude_code_version: '9.9.9-fake',
    permissionMode,
  });

const result = (extra = {}) =>
  out({
    type: 'result',
    subtype: 'success',
    is_error: false,
    session_id: SESSION,
    result: 'ok',
    modelUsage: {
      [model]: {
        inputTokens: 100,
        outputTokens: 20,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
        costUSD: 0.01,
      },
    },
    ...extra,
  });

async function turn(text) {
  if (text.includes('quit')) {
    init();
    setTimeout(() => process.exit(0), 20);
    return;
  }
  if (text.includes('crash')) {
    init();
    out({
      type: 'stream_event',
      event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Half' } },
      parent_tool_use_id: null,
    });
    process.stderr.write('fake: going down\n');
    setTimeout(() => process.exit(3), 20);
    return;
  }
  if (text.includes('garbage')) {
    process.stdout.write('[SandboxDebug] not json at all\n');
    process.stdout.write('{"type":"assistant", this is broken\n');
    process.stdout.write('\n');
  }
  if (text.includes('script:')) {
    // A recorded turn, written out as is.
    const turnFile = text.slice(text.indexOf('script:') + 'script:'.length).trim();
    for (const m of require(turnFile)) out(m);
    return;
  }
  init();
  if (text.includes('bash')) {
    out({
      type: 'assistant',
      message: { model, content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }] },
      parent_tool_use_id: null,
      uuid: 'a-1',
      session_id: SESSION,
    });
    const answer = await ask({
      subtype: 'can_use_tool',
      tool_name: 'Bash',
      input: { command: 'ls' },
      tool_use_id: 'toolu_1',
      permission_suggestions: [
        {
          type: 'addRules',
          rules: [{ toolName: 'Bash', ruleContent: 'ls' }],
          behavior: 'allow',
          destination: 'localSettings',
        },
      ],
      title: 'Run ls?',
      decision_reason: 'Bash needs approval',
    });
    echo('can_use_tool', answer);
    const ok = answer.subtype === 'success' && answer.response.behavior === 'allow';
    out({
      type: 'user',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'toolu_1',
            content: ok ? 'a.txt' : answer.response.message,
            is_error: !ok,
          },
        ],
      },
      parent_tool_use_id: null,
      session_id: SESSION,
    });
    result();
    return;
  }
  if (text.includes('hook')) {
    for (const file of ['notes.txt', '00_Human_Rules/rules.md']) {
      const answer = await ask({
        subtype: 'hook_callback',
        callback_id: 'hook_0',
        input: {
          hook_event_name: 'PreToolUse',
          session_id: SESSION,
          cwd: process.cwd(),
          tool_name: 'Write',
          tool_input: { file_path: file, content: 'x' },
          tool_use_id: `toolu_${file}`,
        },
        tool_use_id: `toolu_${file}`,
      });
      echo('hook_callback', answer);
    }
    result();
    return;
  }
  if (text.includes('tool')) {
    const server = 'switchboard';
    const mcp = (message) => ask({ subtype: 'mcp_message', server_name: server, message });
    echo(
      'initialize',
      await mcp({
        jsonrpc: '2.0',
        id: 0,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'claude-code', version: '9.9.9' },
        },
      }),
    );
    echo('initialized', await mcp({ jsonrpc: '2.0', method: 'notifications/initialized' }));
    echo('list', await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }));
    echo(
      'call',
      await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'add', arguments: { a: 2, b: 3 } } }),
    );
    echo(
      'bad',
      await mcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'add', arguments: { a: 'two' } } }),
    );
    echo('throws', await mcp({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'boom', arguments: {} } }));
    echo(
      'missing',
      await ask({
        subtype: 'mcp_message',
        server_name: 'nope',
        message: { jsonrpc: '2.0', id: 5, method: 'tools/list' },
      }),
    );
    result();
    return;
  }
  if (text.includes('slow')) {
    out({
      type: 'stream_event',
      event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Thinking' } },
      parent_tool_use_id: null,
    });
    await new Promise((resolve) => (interrupted = resolve));
    result({
      subtype: 'error_during_execution',
      is_error: true,
      result: '',
      errors: [],
      terminal_reason: 'interrupted',
    });
    return;
  }
  // A plain answer, streamed.
  const reply = `Echo: ${text}`;
  for (const piece of [reply.slice(0, 4), reply.slice(4)])
    out({
      type: 'stream_event',
      event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } },
      parent_tool_use_id: null,
      session_id: SESSION,
    });
  out({
    type: 'assistant',
    message: { model, content: [{ type: 'text', text: reply }] },
    parent_tool_use_id: null,
    uuid: 'a-2',
    session_id: SESSION,
  });
  result();
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const m = JSON.parse(line);
  if (m.type === 'control_response') {
    const r = waiting.get(m.response.request_id);
    waiting.delete(m.response.request_id);
    r?.(m.response);
    return;
  }
  if (m.type === 'control_request') {
    const req = m.request;
    const reply = (response) =>
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
    switch (req.subtype) {
      case 'initialize':
        echo('initialize_request', req);
        // FAKE_INIT: "exit" leaves cleanly before answering, "hang" never answers.
        if (process.env.FAKE_INIT === 'exit') process.exit(0);
        if (process.env.FAKE_INIT === 'hang') return;
        return reply({
          commands: [
            { name: 'compact', description: 'Compact the chat', argumentHint: '', builtin: true },
            { name: 'review', description: 'Review a change', argumentHint: '[pr]' },
          ],
          models: [
            { value: 'opus', displayName: 'Opus', description: 'Most capable', supportedEffortLevels: ['low', 'high'] },
          ],
          account: { email: 'someone@example.com', subscriptionType: 'max' },
          output_style: 'default',
          available_output_styles: ['default'],
        });
      case 'set_model':
        model = req.model ?? 'default';
        echo('set_model', req);
        return reply({});
      case 'set_permission_mode':
        permissionMode = req.mode;
        echo('set_permission_mode', req);
        return reply({});
      case 'interrupt':
        echo('interrupt', req);
        reply({});
        interrupted?.();
        interrupted = null;
        return;
      case 'mcp_set_servers':
        echo('mcp_set_servers', req);
        return reply({ added: Object.keys(req.servers), removed: [], errors: {} });
      case 'rewind_files':
        echo('rewind_files', req);
        return reply({ canRewind: true, filesChanged: ['a.txt'], insertions: 1, deletions: 2 });
      case 'get_usage':
        echo('get_usage', req);
        return reply({ rate_limits: [] });
      default:
        return out({
          type: 'control_response',
          response: { subtype: 'error', request_id: m.request_id, error: `unknown ${req.subtype}` },
        });
    }
  }
  if (m.type === 'user') {
    const c = m.message.content;
    const text =
      typeof c === 'string'
        ? c
        : c
            .filter((b) => b.type === 'text')
            .map((b) => b.text)
            .join('\n');
    void turn(text);
  }
});
rl.on('close', () => process.exit(0));
