// A stdio MCP server for runner tests. Tools: echo (returns its text), fail
// (isError result), slow (answers after 5s, for cancellation). It writes the
// environment it was started with to FAKE_MCP_ENV_OUT so tests can check
// which variables a runner hands to tool servers. FAKE_MCP_LOG, when set, gets
// one line per request method; FAKE_MCP_LIST_FAILS=N answers the first N
// tools/list requests with an error.
import { appendFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

if (process.env.FAKE_MCP_ENV_OUT) writeFileSync(process.env.FAKE_MCP_ENV_OUT, JSON.stringify(Object.keys(process.env)));
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const tools = [
  { name: 'echo', description: 'Echo text back', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
  { name: 'fail', description: 'Always fails', inputSchema: { type: 'object', properties: {} } },
  { name: 'slow', description: 'Answers late', inputSchema: { type: 'object', properties: {} } },
];
let listFailures = Number(process.env.FAKE_MCP_LIST_FAILS ?? 0);
createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  if (process.env.FAKE_MCP_LOG) appendFileSync(process.env.FAKE_MCP_LOG, `${message.method}\n`);
  if (message.method === 'tools/list' && listFailures > 0) {
    listFailures -= 1;
    send({ id: message.id, error: { code: -32000, message: 'not ready' } });
  } else if (message.method === 'initialize') send({ id: message.id, result: { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } });
  else if (message.method === 'tools/list') send({ id: message.id, result: { tools } });
  else if (message.method === 'tools/call') {
    const { name, arguments: args } = message.params;
    if (name === 'echo') send({ id: message.id, result: { content: [{ type: 'text', text: `echo:${args.text}` }] } });
    else if (name === 'fail') send({ id: message.id, result: { content: [{ type: 'text', text: 'it broke' }], isError: true } });
    else if (name === 'slow') setTimeout(() => send({ id: message.id, result: { content: [{ type: 'text', text: 'late' }] } }), 5000);
    else send({ id: message.id, error: { code: -32602, message: `unknown tool ${name}` } });
  } else send({ id: message.id, error: { code: -32601, message: 'Method not found' } });
});
