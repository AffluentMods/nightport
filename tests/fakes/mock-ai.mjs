// A stand-in for the AI companies' servers, on this PC only. It asks for the steps in `script`, one each time it is
// called, and then says "done". So the real Codex and Claude programs run their real tools, with no account and no cost.
import http from 'node:http';

const sse = (res, events) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const e of events) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  res.end();
};

export async function mockAi(script) {
  const asked = [];
  let n = 0;
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const url = req.url.split('?')[0];
    if (req.method === 'POST' && url.endsWith('/responses')) {
      const q = JSON.parse(body);
      asked.push({ url, tools: (q.tools ?? []).map((t) => t.name ?? t.type), input: q.input });
      const step = script[n++];
      const item = step
        ? { id: `i${n}`, call_id: `c${n}`, status: 'completed', ...step }
        : {
            id: `i${n}`,
            type: 'message',
            role: 'assistant',
            status: 'completed',
            content: [{ type: 'output_text', text: 'done', annotations: [] }],
          };
      const response = {
        id: `r${n}`,
        object: 'response',
        status: 'completed',
        output: [item],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
      };
      return sse(res, [
        { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
        { type: 'response.output_item.added', output_index: 0, item },
        { type: 'response.output_item.done', output_index: 0, item },
        { type: 'response.completed', response },
      ]);
    }
    if (req.method === 'POST' && url.endsWith('/messages')) {
      const q = JSON.parse(body);
      // Claude Code also asks small things on the side (a title): those carry no tools.
      const main = (q.tools ?? []).some((t) => t.name === 'Bash');
      if (main) asked.push({ url, messages: q.messages });
      const step = main ? script[n++] : null;
      const block = step
        ? { type: 'tool_use', id: `toolu_${n}`, name: step.name, input: {} }
        : { type: 'text', text: '' };
      const delta = step
        ? { type: 'input_json_delta', partial_json: JSON.stringify(step.input) }
        : { type: 'text_delta', text: 'done' };
      const message = {
        id: `m${n}`,
        type: 'message',
        role: 'assistant',
        model: q.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      };
      return sse(res, [
        { type: 'message_start', message },
        { type: 'content_block_start', index: 0, content_block: block },
        { type: 'content_block_delta', index: 0, delta },
        { type: 'content_block_stop', index: 0 },
        {
          type: 'message_delta',
          delta: { stop_reason: step ? 'tool_use' : 'end_turn', stop_sequence: null },
          usage: { output_tokens: 1 },
        },
        { type: 'message_stop' },
      ]);
    }
    res.writeHead(url.endsWith('/models') ? 200 : 404, { 'content-type': 'application/json' });
    res.end(url.endsWith('/models') ? '{"data":[],"models":[]}' : '{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    asked,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections();
        server.close(r);
      }),
  };
}

/** This process's environment without anything that belongs to a real account. */
export function cleanEnv(more = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env))
    if (
      !/^(ANTHROPIC|CLAUDE|OPENAI|CODEX|AWS|GEMINI|GOOGLE|NIGHTPORT|SWITCHBOARD|AZURE|GITHUB|GH_)|TOKEN|SECRET|API_KEY|PASSWORD/i.test(
        k,
      )
    )
      env[k] = v;
  return { ...env, ...more };
}
