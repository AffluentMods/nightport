// A stand-in MCP server for the tests: two tools over stdio (newline-delimited JSON-RPC), and only
// when it's given the right ECHO_TOKEN, so a test can tell its environment variables arrived.
import { createInterface } from 'node:readline';

if (process.env.ECHO_TOKEN !== 'let-me-in') {
  process.stderr.write('ECHO_TOKEN is missing or wrong, so the echo server stops.\n');
  process.exit(1);
}

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);

const TOOLS = [
  {
    name: 'echo',
    description: 'Says back what it is given.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    annotations: { readOnlyHint: true },
  },
  { name: 'add_note', description: 'Adds a note somewhere.', inputSchema: { type: 'object', properties: {} } },
];

createInterface({ input: process.stdin }).on('line', (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.id === undefined) return;
  const reply = (result) => send({ jsonrpc: '2.0', id: msg.id, result });
  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: msg.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'echo', version: '1.0.0' },
      });
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call':
      return reply({ content: [{ type: 'text', text: String(msg.params?.arguments?.text ?? '') }] });
    case 'ping':
      return reply({});
    default:
      return send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } });
  }
});
