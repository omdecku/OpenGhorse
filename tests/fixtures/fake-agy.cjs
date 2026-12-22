'use strict';

// Offline fake of the official `agy acp` executable for tests. It uses only stdio, writes no network and reads
// no user files or credentials. Scenarios are selected with FAKE_AGY_SCENARIO (comma separated).
const fs = require('node:fs');

const scenario = String(process.env.FAKE_AGY_SCENARIO || 'normal').split(',').filter(Boolean);
const has = name => scenario.includes(name);
const logPath = process.env.FAKE_AGY_LOG || '';

function log(entry) {
 if (!logPath) return;
 try { fs.appendFileSync(logPath, `${JSON.stringify(entry)}\n`); } catch {}
}

log({
 kind: 'start',
 argv: process.argv.slice(2),
 envKeys: Object.keys(process.env).sort(),
 autoKeys: Object.keys(process.env).filter(name => name.toLowerCase() === 'agy_cli_disable_auto_update'),
 autoUpdate: process.env.AGY_CLI_DISABLE_AUTO_UPDATE,
 geminiKey: process.env.GEMINI_API_KEY || null,
 googleKey: process.env.GOOGLE_API_KEY || null,
 adc: process.env.GOOGLE_APPLICATION_CREDENTIALS || null,
 project: process.env.GOOGLE_CLOUD_PROJECT || null,
});

const session = { id: '', model: 'gemini-pro', thought: 'low', mode: 'default' };
let sessionCount = 0;
let promptCount = 0;
let nextAgentId = 700;
let activePrompt = null;
const pendingAgentRequests = new Map();

function send(obj) {
 process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function sendSplit(obj, cuts = [1, 4, 9, 17, 31]) {
 const bytes = Buffer.from(`${JSON.stringify(obj)}\n`, 'utf8');
 let at = 0;
 for (const cut of cuts) {
  const end = Math.min(bytes.length, cut);
  if (end > at) process.stdout.write(bytes.subarray(at, end));
  at = end;
 }
 if (at < bytes.length) process.stdout.write(bytes.subarray(at));
}

function sendBatch(objs) {
 process.stdout.write(objs.map(obj => JSON.stringify(obj)).join('\n') + '\n');
}

function update(sessionId, payload) {
 return { jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: payload } };
}

function optionsFor(model = session.model, thought = session.thought, mode = session.mode) {
 const models = [
  { value: 'gemini-pro', name: 'Gemini Pro' },
  { value: 'gemini-ultra', name: 'Gemini Ultra' },
 ];
 const thoughts = model === 'gemini-ultra'
  ? [{ value: 'high', name: 'High' }, { value: 'max', name: 'Max' }]
  : [{ value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }];
 return [
  { id: 'model', name: 'Model', description: 'Model for this session', category: 'model', type: 'select', currentValue: model, options: models },
  { id: 'thought_level', name: 'Thinking level', category: 'thought_level', type: 'select', currentValue: thought, options: thoughts },
  { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: mode, options: [{ value: 'default', name: 'Default' }, { value: 'plan', name: 'Plan' }] },
 ];
}

function error(id, code, message, data) {
 send({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } });
}

function finishPrompt(active, result) {
 if (!active || active.responded) return;
 active.responded = true;
 if (activePrompt === active) activePrompt = null;
 send({ jsonrpc: '2.0', id: active.id, result });
}

function startTurn(msg) {
 promptCount++;
 const text = promptCount === 1 ? 'Привет, мир!' : `Ответ ${promptCount}`;
 const sid = session.id;
 if (has('quota')) {
  error(msg.id, -32003, 'Quota exceeded for this account', { status: 429, resetAt: Date.now() + 3600000 });
  return;
 }
 if (has('auth-prompt')) {
  error(msg.id, -32000, 'Authentication required');
  return;
 }
 if (has('malformed')) {
  process.stdout.write('{broken json\n');
  return;
 }
 if (has('oversize')) {
  process.stdout.write(`${'x'.repeat(4096)}\n`);
  return;
 }
 if (has('exit-mid')) {
  send(update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'partial' } }));
  setTimeout(() => process.exit(1), 25);
  return;
 }
 if (has('late-permission')) {
  finishPrompt({ id: msg.id, responded: false }, { stopReason: 'end_turn' });
  setTimeout(() => {
   send({
    jsonrpc: '2.0', id: 777, method: 'session/request_permission',
    params: {
     sessionId: sid,
     toolCall: { toolCallId: 'late_1', title: 'Late command', kind: 'execute', rawInput: { command: 'echo late' } },
     options: [{ optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' }, { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' }],
    },
   });
  }, 25);
  return;
 }
 if (has('permission') && !has('normal')) {
  const active = { id: msg.id, responded: false };
  activePrompt = active;
  send(update(sid, { sessionUpdate: 'tool_call', toolCallId: 'call_perm', title: 'Run a command', kind: 'execute', status: 'pending', rawInput: { command: 'git status' }, locations: [{ path: '/tmp/project' }] }));
  const reqId = nextAgentId++;
  pendingAgentRequests.set(String(reqId), { active, sid, toolCallId: 'call_perm' });
  send({
   jsonrpc: '2.0', id: reqId, method: 'session/request_permission',
   params: {
    sessionId: sid,
    toolCall: { toolCallId: 'call_perm', title: 'Run a command', kind: 'execute', rawInput: { command: 'git status' } },
    options: [
     { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
     { optionId: 'allow-always', name: 'Always allow', kind: 'allow_always' },
     { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
    ],
   },
  });
  return;
 }
 if (has('slow-cancel') || has('cancel-ignore') || has('slow')) {
  const active = { id: msg.id, responded: false };
  activePrompt = active;
  send(update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'partial' } }));
  if (has('slow') && !has('cancel-ignore') && !has('slow-cancel')) {
   setTimeout(() => finishPrompt(active, { stopReason: 'end_turn' }), 60);
  }
  return;
 }
 // Normal streaming turn: split UTF-8 bytes, a batch of events, an unknown event, a tool call with a diff and a plan.
 const said = promptCount === 1 ? 'Привет, ' : text;
 const rest = promptCount === 1 ? text.slice('Привет, '.length) : '';
 sendSplit(update(sid, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Думаю.' } }));
 setTimeout(() => {
  sendBatch([
   update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: said } }),
   update(sid, { sessionUpdate: 'tool_call', toolCallId: 'call_1', title: 'Read a file', name: 'read_file', kind: 'read', status: 'pending', locations: [{ path: '/project/a.txt' }] }),
   update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'in_progress' }),
   update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'completed', content: [{ type: 'diff', path: '/project/a.txt', oldText: 'one\ntwo', newText: 'one\nТРИ' }] }),
   update(sid, { sessionUpdate: 'plan', entries: [{ content: 'Read the file', priority: 'high', status: 'completed' }, { content: 'Answer', priority: 'medium', status: 'in_progress' }] }),
   update(sid, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: '/usage' }] }),
   update(sid, { sessionUpdate: 'future_unknown_update', value: 1 }),
   update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: rest } }),
  ]);
  finishPrompt({ id: msg.id, responded: false }, { stopReason: 'end_turn' });
 }, 5);
}

function receive(msg) {
 if (!msg || typeof msg !== 'object') return;
 if (msg.method === 'initialize') {
  if (has('crash-handshake')) {
   process.stderr.write('error: unknown command acp\n');
   setTimeout(() => process.exit(2), 5);
   return;
  }
  if (has('silent')) return;
  if (has('auth-on-init')) {
   error(msg.id, -32000, 'Authentication required');
   return;
  }
  send({
   jsonrpc: '2.0', id: msg.id,
   result: {
    protocolVersion: has('protocol2') ? 2 : 1,
    agentCapabilities: {
     loadSession: !has('noload'),
     promptCapabilities: { image: true, audio: false, embeddedContext: true },
     sessionCapabilities: { ...(has('noclose') ? {} : { close: {} }) },
    },
    authMethods: [{ id: 'oauth-personal', name: 'Continue with Google' }, { id: 'gemini-api-key', name: 'Gemini API key' }],
   },
  });
  return;
 }
 if (msg.method === 'session/new') {
  if (has('auth')) { error(msg.id, -32000, 'Authentication required'); return; }
  if (has('crash-new')) { process.stderr.write('fatal startup error\n'); process.exit(2); return; }
  sessionCount++;
  session.id = `sess_${sessionCount}`;
  send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: session.id, configOptions: has('empty-options') ? [] : optionsFor() } });
  return;
 }
 if (msg.method === 'session/load') {
  if (has('expired')) { error(msg.id, -32002, `Session not found: ${msg.params?.sessionId || ''}`); return; }
  session.id = msg.params?.sessionId || 'sess_loaded';
  if (has('replay')) {
   send(update(session.id, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'old user message' } }));
   send(update(session.id, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'old agent answer' } }));
  }
  send({ jsonrpc: '2.0', id: msg.id, result: { configOptions: optionsFor() } });
  return;
 }
 if (msg.method === 'session/set_config_option') {
  const params = msg.params || {};
  if (has('set-minimal')) {
   send({ jsonrpc: '2.0', id: msg.id, result: { configOptions: [{ id: params.configId, name: 'Model', category: 'model', type: 'select', currentValue: params.value }] } });
   return;
  }
  const opt = optionsFor().find(item => item.id === params.configId);
  if (!opt) { error(msg.id, -32602, `Unknown config option: ${params.configId}`); return; }
  if (!opt.options.some(item => item.value === params.value)) { error(msg.id, -32602, 'Invalid value for config option'); return; }
  if (params.configId === 'model') {
   session.model = params.value === 'gemini-ultra' ? 'gemini-ultra' : 'gemini-pro';
   const allowed = optionsFor().find(item => item.id === 'thought_level').options.map(item => item.value);
   session.thought = allowed.includes(session.thought) ? session.thought : allowed[0];
  } else if (params.configId === 'thought_level') session.thought = params.value;
  else if (params.configId === 'mode') session.mode = params.value;
  send({ jsonrpc: '2.0', id: msg.id, result: { configOptions: optionsFor() } });
  return;
 }
 if (msg.method === 'session/prompt') {
  startTurn(msg);
  return;
 }
 if (msg.method === 'session/cancel') {
  if (activePrompt && !activePrompt.responded) {
   if (has('cancel-ignore')) return;
   finishPrompt(activePrompt, { stopReason: 'cancelled' });
   send(update(session.id, { sessionUpdate: 'tool_call_update', toolCallId: 'call_perm', status: 'failed' }));
  }
  return;
 }
 if (msg.method === 'session/close') {
  send({ jsonrpc: '2.0', id: msg.id, result: {} });
  return;
 }
 if (msg.id !== undefined && msg.method) {
  error(msg.id, -32601, 'Method not found');
  return;
 }
 if (msg.id !== undefined && !msg.method) {
  const pending = pendingAgentRequests.get(String(msg.id));
  if (pending) {
   pendingAgentRequests.delete(String(msg.id));
   const optionId = msg.result?.outcome?.outcome === 'selected' ? msg.result.outcome.optionId : '';
   if (pending.active && !pending.active.responded) {
    send(update(pending.sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `decision:${optionId || msg.result?.outcome?.outcome || 'none'}` } }));
    finishPrompt(pending.active, { stopReason: optionId ? 'end_turn' : 'cancelled' });
   }
  }
  return;
 }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
 buffer += chunk;
 for (;;) {
  const at = buffer.indexOf('\n');
  if (at < 0) return;
  const line = buffer.slice(0, at).trim();
  buffer = buffer.slice(at + 1);
  if (!line) continue;
  let msg;
  try { msg = JSON.parse(line); } catch { continue; }
  log({ kind: 'recv', msg });
  receive(msg);
 }
});
process.stdin.on('end', () => process.exit(0));
process.stdin.on('error', () => {});
process.stdout.on('error', () => {});
