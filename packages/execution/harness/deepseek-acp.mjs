// Deterministic ACP peer. Require both config confirmations and the selected MCP bridge.
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';

const sessionId = 'deepseek-session';
const model = JSON.stringify(['deepseek-official', 'deepseek-v4-pro']);
const configOptions = [
  { id: 'model', currentValue: 'default', options: [{ options: [{ value: model }] }] },
  { id: 'reasoning_effort', currentValue: 'low', options: [{ value: 'high' }] },
];
function send(frame) { console.log(JSON.stringify({ jsonrpc: '2.0', ...frame })); }
function update(update) { send({ method: 'session/update', params: { sessionId, update } }); }
let promptId;
let denied;
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result } = JSON.parse(line);
  const respond = result => send({ id, result });
  if (method === 'initialize') {
    assert.equal(params.protocolVersion, 1);
    respond({ protocolVersion: 1 });
  } else if (method === 'session/new') {
    assert.deepEqual(params.mcpServers, [{ name: 'tm8', command: process.execPath, args: ['bridge'],
      env: [{ name: 'TEST', value: 'test-grant' }] }]);
    respond({ sessionId, configOptions });
  } else if (method === 'session/set_config_option') {
    configOptions.find(o => o.id === params.configId).currentValue = params.value;
    respond({ configOptions });
  } else if (method === 'session/prompt') {
    assert.equal(params.sessionId, sessionId);
    assert.deepEqual(configOptions.map(o => o.currentValue), [model, 'high']);
    promptId = id;
    const text = params.prompt[0].text;
    update({ sessionUpdate: 'agent_message_chunk', messageId: 'answer', content: { type: 'text', text: 'Hello' } });
    if (text.endsWith('wait')) continue;
    denied = text.endsWith('unapproved');
    const title = denied ? 'mcp__tm8__other' : 'mcp__tm8__repo_read_file';
    update({ sessionUpdate: 'tool_call', toolCallId: 'read1', title, rawInput: { path: 'a.ts' } });
    send({ id: 'permission', method: 'session/request_permission', params: {
      sessionId, toolCall: { toolCallId: 'read1' },
      options: [{ kind: 'allow_once', optionId: 'ok' }, { kind: 'reject_once', optionId: 'no' }],
    } });
  } else if (id === 'permission') {
    assert.equal(result.outcome.optionId, denied ? 'no' : 'ok');
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'read1', status: denied ? 'failed' : 'completed',
      content: [{ type: 'content', content: { type: 'text', text: denied ? 'denied' : 'ok' } }] });
    send({ id: promptId, result: { stopReason: 'end_turn' } });
  } else if (method === 'session/cancel') {
    send({ id: promptId, result: { stopReason: 'cancelled' } });
  } else if (method === 'session/close') respond({});
}
