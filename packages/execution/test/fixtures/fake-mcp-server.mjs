// A stdio MCP server for runner tests. Tools: echo (returns its text), fail
// (isError result), slow (answers after 5s, for cancellation). It writes the
// environment it was started with to FAKE_MCP_ENV_OUT so tests can check
// which variables a runner hands to tool servers.
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

if (process.env.FAKE_MCP_ENV_OUT) writeFileSync(process.env.FAKE_MCP_ENV_OUT, JSON.stringify(Object.keys(process.env)));
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const tools = [
  { name: 'echo', description: 'Echo text back', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
  { name: 'fail', description: 'Always fails', inputSchema: { type: 'object', properties: {} } },
  { name: 'slow', description: 'Answers late', inputSchema: { type: 'object', properties: {} } },
];
createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  if (message.method === 'initialize') send({ id: message.id, result: { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } });
  else if (message.method === 'tools/list') send({ id: message.id, result: { tools } });
  else if (message.method === 'tools/call') {
    const { name, arguments: args } = message.params;
    if (name === 'echo') send({ id: message.id, result: { content: [{ type: 'text', text: `echo:${args.text}` }] } });
    else if (name === 'fail') send({ id: message.id, result: { content: [{ type: 'text', text: 'it broke' }], isError: true } });
    else if (name === 'slow') setTimeout(() => send({ id: message.id, result: { content: [{ type: 'text', text: 'late' }] } }), 5000);
    else send({ id: message.id, error: { code: -32602, message: `unknown tool ${name}` } });
  } else send({ id: message.id, error: { code: -32601, message: 'Method not found' } });
});
