'use strict';

// Offline acceptance checks for the Antigravity ACP runtime: trusted CLI discovery, environment scrubbing, the
// official `agy acp` JSON-RPC transport, one-session lifecycle and cross-window isolation. A local fake CLI child
// stands in for agy; no network, no account, no credentials and no installed application profile are used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const Antigravity = require('../desktop/antigravity');
const ROOT = path.resolve(__dirname, '..');
const FIXTURE = path.join(__dirname, 'fixtures', 'fake-agy.cjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-antigravity-acp-'));
const projectDir = path.join(tmp, 'project');
const otherDir = path.join(tmp, 'other');
const chatsDir = path.join(tmp, 'chats');
fs.mkdirSync(projectDir, { recursive: true });
fs.mkdirSync(otherDir, { recursive: true });
fs.mkdirSync(chatsDir, { recursive: true });

let passed = 0;
let failed = 0;
async function test(name, fn) {
 try {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
 } catch (error) {
  failed++;
  console.log(`FAIL ${name}`);
  console.log(String(error?.stack || error).split('\n').map(line => `     ${line}`).join('\n'));
 }
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(predicate, ms = 3000, label = 'condition') {
 const end = Date.now() + ms;
 while (Date.now() < end) {
  if (predicate()) return true;
  await pause(5);
 }
 throw new Error(`timed out waiting for ${label}`);
}

function makeSender(id) {
 return {
  id,
  events: [],
  sent: [],
  destroyed: false,
  send(channel, payload) {
   this.sent.push({ channel, payload });
   if (channel === 'antigravity:event') this.events.push(payload);
  },
  isDestroyed() { return this.destroyed; },
  once() { return this; },
 };
}

const chatRecords = [
 { id: 'chat-one', title: 'One', folder: projectDir, runtime: 'antigravity', created: 1, updated: 1 },
 { id: 'chat-two', title: 'Two', folder: otherDir, runtime: 'antigravity', created: 1, updated: 1 },
 { id: 'chat-normal', title: 'Normal', folder: projectDir, runtime: undefined, created: 1, updated: 1 },
 { id: 'chat-home', title: 'Home', folder: 'C:\\unused', space: 'home-space', runtime: 'antigravity', created: 1, updated: 1 },
 { id: 'chat-traversal', title: 'Bad', folder: projectDir, space: '..\\outside', runtime: 'antigravity', created: 1, updated: 1 },
];

function harness(options = {}) {
 const scenario = options.scenario || 'normal';
 const logFile = path.join(tmp, `log-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.jsonl`);
 const spawned = [];
 const baseEnv = {
  PATH: process.env.PATH || '',
  SYSTEMROOT: process.env.SYSTEMROOT || '',
  GEMINI_API_KEY: 'secret-gemini',
  GOOGLE_API_KEY: 'secret-google',
  GOOGLE_APPLICATION_CREDENTIALS: 'C:\\secret-adc.json',
  GOOGLE_CLOUD_PROJECT: 'secret-project',
  GOOGLE_CLOUD_LOCATION: 'us-central1',
  GOOGLE_GENAI_USE_VERTEXAI: 'true',
  AGY_ADC_AUTH: 'true',
  AGY_CLI_DISABLE_AUTO_UPDATE: 'false',
  agy_cli_disable_auto_update: 'false',
  OPENGHOST_TEST_MARKER: 'kept',
 };
 const manager = Antigravity.createManager({
  platform: process.platform,
  version: '1.6.2',
  baseEnv,
  findCli: options.findCli || (() => path.join(tmp, 'fake-agy.exe')),
  chatsDir,
  readIndex: async () => ({ chats: chatRecords }),
  handshakeTimeoutMs: options.handshakeTimeoutMs ?? 2500,
  turnIdleTimeoutMs: options.turnIdleTimeoutMs ?? 4000,
  cancelGraceMs: options.cancelGraceMs ?? 250,
  closeGraceMs: options.closeGraceMs ?? 120,
  maxLineBytes: options.maxLineBytes ?? 1024 * 1024,
  spawnCli(cmd, args, opts) {
   spawned.push({ cmd, args, opts });
   return spawn(process.execPath, [FIXTURE, ...args], {
    ...opts,
    env: {
     ...opts.env,
     FAKE_AGY_SCENARIO: scenario,
     FAKE_AGY_LOG: logFile,
    },
   });
  },
 });
 const sender = makeSender(options.senderId ?? 1);
 const logs = () => {
  if (!fs.existsSync(logFile)) return [];
  return fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
 };
 const recv = kind => logs().filter(entry => entry.kind === 'recv' && (!kind || entry.msg?.method === kind || (kind === 'response' && !entry.msg?.method)));
 const events = () => sender.events;
 const last = type => [...sender.events].reverse().find(event => event.type === type);
 const states = () => sender.events.filter(event => event.type === 'state').map(event => event.status);
 return { manager, sender, spawned, logs, recv, events: sender.events, last, states, logFile };
}

async function main() {
 await test('findCli picks a trusted official binary only and rejects script shims', () => {
  const exists = names => file => names.includes(file);
  assert.equal(Antigravity.findCli({ platform: 'win32', env: { PATH: 'C:\\bin;C:\\tools' }, home: 'C:\\Users\\A', exists: exists(['C:\\bin\\agy.exe']) }), 'C:\\bin\\agy.exe');
  assert.equal(Antigravity.findCli({ platform: 'win32', env: { PATH: 'C:\\bin' }, home: 'C:\\Users\\A', exists: exists(['C:\\bin\\agy.cmd', 'C:\\bin\\agy.bat']) }), '');
  assert.equal(Antigravity.findCli({ platform: 'win32', env: { PATH: 'agy;.\\bin;relative\\dir' }, home: 'C:\\Users\\A', exists: file => file === 'agy' || file.startsWith('relative') || file === '.\\bin\\agy.exe' }), '');
  assert.equal(Antigravity.findCli({ platform: 'win32', env: { PATH: '', LOCALAPPDATA: 'C:\\Users\\A\\AppData\\Local' }, home: 'C:\\Users\\A', exists: exists(['C:\\Users\\A\\AppData\\Local\\agy\\bin\\agy.exe']) }), 'C:\\Users\\A\\AppData\\Local\\agy\\bin\\agy.exe');
  assert.equal(Antigravity.findCli({ platform: 'linux', env: { PATH: '' }, home: '/home/a', exists: exists(['/home/a/.local/bin/agy']) }), '/home/a/.local/bin/agy');
  assert.equal(Antigravity.findCli({ platform: 'darwin', env: { PATH: '/opt/homebrew/bin' }, home: '/Users/a', exists: exists(['/opt/homebrew/bin/agy']) }), '/opt/homebrew/bin/agy');
  assert.equal(Antigravity.findCli({ platform: 'linux', env: { PATH: '' }, home: '/home/a', exists: () => false }), '');
 });

 await test('scrubEnv removes Google/API/enterprise switches and pins the Windows auto-updater off', () => {
  const env = Antigravity.scrubEnv({
   PATH: 'C:\\bin',
   GEMINI_API_KEY: 'secret',
   GOOGLE_API_KEY: 'secret',
   GOOGLE_APPLICATION_CREDENTIALS: 'adc.json',
   GOOGLE_CLOUD_PROJECT: 'p',
   GOOGLE_CLOUD_LOCATION: 'l',
   GOOGLE_GENAI_USE_VERTEXAI: 'true',
   GOOGLE_GENAI_USE_ENTERPRISE: 'true',
   GOOGLE_GEMINI_BASE_URL: 'https://proxy',
   AGY_ADC_AUTH: 'true',
   agy_cli_disable_auto_update: 'false',
   AGY_CLI_DISABLE_AUTO_UPDATE: 'false',
   AGY_CLI_GRAPHICS: 'kitty',
   KEEP_ME: 'yes',
  }, 'win32');
  for (const key of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_LOCATION', 'GOOGLE_GENAI_USE_VERTEXAI', 'GOOGLE_GENAI_USE_ENTERPRISE', 'GOOGLE_GEMINI_BASE_URL', 'AGY_ADC_AUTH', 'AGY_CLI_GRAPHICS']) {
   assert.ok(!Object.keys(env).some(name => name.toLowerCase() === key.toLowerCase()), `${key} must be scrubbed`);
  }
  assert.equal(env.KEEP_ME, 'yes');
  assert.equal(env.PATH, 'C:\\bin');
  const autoKeys = Object.keys(env).filter(name => name.toLowerCase() === 'agy_cli_disable_auto_update');
  assert.deepEqual(autoKeys, ['AGY_CLI_DISABLE_AUTO_UPDATE']);
  assert.equal(env.AGY_CLI_DISABLE_AUTO_UPDATE, 'true');
 });

 await test('missing CLI reports cli_missing without spawning anything', async () => {
  const h = harness({ findCli: () => '', scenario: 'normal' });
  const reply = await h.manager.open(1, h.sender, { chatId: 'chat-one' });
  assert.equal(reply.ok, true);
  assert.equal(reply.status, 'cli_missing');
  assert.equal(h.spawned.length, 0);
  assert.equal(h.last('state').status, 'cli_missing');
  assert.equal(h.last('state').chatId, 'chat-one');
  await h.manager.closeAll();
 });

 await test('chat folder is resolved by main from the saved chat, not from renderer input', async () => {
  const h = harness();
  const normal = await h.manager.open(1, h.sender, { chatId: 'chat-normal' });
  assert.equal(normal.ok, false);
  assert.equal(normal.code, 'not_antigravity');
  const unknown = await h.manager.open(1, h.sender, { chatId: 'no-such-chat' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, 'chat_not_found');
  const traversal = await h.manager.open(1, h.sender, { chatId: 'chat-traversal' });
  assert.equal(traversal.ok, false);
  assert.equal(traversal.code, 'folder_missing');
  const reply = await h.manager.open(1, h.sender, { chatId: 'chat-home' });
  assert.equal(reply.ok, true);
  assert.equal(reply.status, 'ready');
  const newReq = h.recv('session/new')[0].msg;
  assert.equal(newReq.params.cwd, fs.realpathSync(path.join(chatsDir, 'home-space')));
  assert.deepEqual(newReq.params.mcpServers, []);
  await h.manager.closeAll();
 });

 await test('open performs initialize and session/new with a trusted argv, scrubbed env and canonical cwd', async () => {
  const h = harness();
  const reply = await h.manager.open(1, h.sender, { chatId: 'chat-one' });
  assert.equal(reply.ok, true);
  assert.equal(reply.status, 'ready');
  assert.equal(reply.sessionId, 'sess_1');
  assert.equal(h.spawned.length, 1);
  const { cmd, args, opts } = h.spawned[0];
  assert.equal(cmd, path.join(tmp, 'fake-agy.exe'));
  assert.deepEqual(args, ['acp']);
  assert.equal(opts.shell, false);
  assert.equal(opts.windowsHide, true);
  assert.equal(opts.cwd, fs.realpathSync(projectDir));
  assert.ok(!opts.env.GEMINI_API_KEY);
  assert.equal(opts.env.AGY_CLI_DISABLE_AUTO_UPDATE, 'true');
  assert.equal(opts.env.OPENGHOST_TEST_MARKER, 'kept');
  const start = h.logs().find(entry => entry.kind === 'start');
  assert.deepEqual(start.argv, ['acp']);
  assert.equal(start.autoUpdate, 'true');
  assert.deepEqual(start.autoKeys, [start.autoKeys[0]]);
  assert.equal(start.autoKeys.length, 1);
  assert.equal(start.geminiKey, null);
  assert.equal(start.googleKey, null);
  assert.equal(start.adc, null);
  assert.equal(start.project, null);
  assert.ok(!start.envKeys.some(key => /^(GEMINI_API_KEY|GOOGLE_|AGY_ADC_AUTH|AGY_CLI_GRAPHICS)/i.test(key)));
  const init = h.recv('initialize')[0].msg;
  assert.equal(init.params.protocolVersion, 1);
  assert.deepEqual(init.params.clientCapabilities, {});
  assert.equal(init.params.clientInfo.name, 'OpenGhost');
  assert.equal(init.params.clientInfo.version, '1.6.2');
  const newReq = h.recv('session/new')[0].msg;
  assert.equal(newReq.params.cwd, fs.realpathSync(projectDir));
  assert.deepEqual(newReq.params.mcpServers, []);
  assert.equal(newReq.params.systemPrompt, undefined);
  assert.equal(newReq.params._meta, undefined);
  assert.ok(!JSON.stringify(newReq).includes('GEMINI_API_KEY'));
  assert.ok(h.last('session').sessionId === 'sess_1');
  assert.ok(h.last('options').configOptions.some(option => option.id === 'model'));
  assert.equal(h.last('state').seq > 0, true);
  const seqs = h.events.map(event => event.seq);
  assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
  assert.ok(h.events.every(event => event.chatId === 'chat-one' && event.window === 1));
  await h.manager.closeAll();
 });

 await test('one prompt yields ordered text, tool updates and plan, and a second message keeps the session', async () => {
  const h = harness({ scenario: 'normal', turnIdleTimeoutMs: 8000 });
  await h.manager.open(1, h.sender, { chatId: 'chat-one' });
  const first = await h.manager.prompt(1, h.sender, { chatId: 'chat-one', text: 'Скажи привет', turnId: 'turn-1' });
  assert.equal(first.ok, true);
  assert.equal(first.turnId, 'turn-1');
  const busy = await h.manager.prompt(1, h.sender, { chatId: 'chat-one', text: 'второе', turnId: 'turn-busy' });
  assert.equal(busy.ok, false);
  assert.equal(busy.code, 'busy');
  await waitFor(() => h.last('turn_end')?.turnId === 'turn-1', 3000, 'turn 1 end');
  const turnEvents = h.events.filter(event => event.turnId === 'turn-1');
  const text = turnEvents.filter(event => event.type === 'text').map(event => event.delta).join('');
  assert.equal(text, 'Привет, мир!');
  const thought = turnEvents.filter(event => event.type === 'thought').map(event => event.delta).join('');
  assert.equal(thought, 'Думаю.');
  const tools = turnEvents.filter(event => event.type === 'tool');
  assert.ok(tools.length >= 3);
  const completed = [...tools].reverse().find(event => event.op.status === 'completed');
  assert.equal(completed.op.toolCallId, 'call_1');
  assert.equal(completed.op.title, 'Read a file');
  assert.ok(completed.op.content.some(item => item.type === 'diff' && item.newText.includes('ТРИ')));
  const plan = turnEvents.find(event => event.type === 'plan');
  assert.equal(plan.entries.length, 2);
  assert.equal(h.last('turn_end').stopReason, 'end_turn');
  const promptMsgs = h.recv('session/prompt').map(entry => entry.msg);
  assert.equal(promptMsgs.length, 1);
  const params = promptMsgs[0].params;
  assert.equal(params.sessionId, 'sess_1');
  assert.deepEqual(params.prompt, [{ type: 'text', text: 'Скажи привет' }]);
  assert.ok(!('system' in params) && !('tools' in params) && !('messages' in params) && !('mcpServers' in params));
  assert.ok(!JSON.stringify(params).includes('OpenGhost system'));
  assert.equal(h.spawned.length, 1);
  const second = await h.manager.prompt(1, h.sender, { chatId: 'chat-one', text: 'Ещё раз', turnId: 'turn-2' });
  assert.equal(second.ok, true);
  await waitFor(() => h.last('turn_end')?.turnId === 'turn-2', 3000, 'turn 2 end');
  const text2 = h.events.filter(event => event.type === 'text' && event.turnId === 'turn-2').map(event => event.delta).join('');
  assert.equal(text2, 'Ответ 2');
  assert.equal(h.recv('session/new').length, 1);
  assert.equal(h.recv('session/prompt').length, 2);
  assert.equal(h.recv('session/prompt')[1].msg.params.sessionId, 'sess_1');
  assert.equal(h.spawned.length, 1);
  await h.manager.closeAll();
 });

 await test('config options come from the agent, replace stale choices and refuse undeclared values', async () => {
  const h = harness({ scenario: 'normal' });
  await h.manager.open(1, h.sender, { chatId: 'chat-one' });
  const before = h.last('options').configOptions;
  assert.equal(before.find(option => option.id === 'model').currentValue, 'gemini-pro');
  const bad = await h.manager.setOption(1, h.sender, { chatId: 'chat-one', configId: 'not_a_real_option', value: 'x' });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'invalid_option');
  const badValue = await h.manager.setOption(1, h.sender, { chatId: 'chat-one', configId: 'model', value: 'not-a-model' });
  assert.equal(badValue.ok, false);
  assert.equal(badValue.code, 'invalid_value');
  assert.equal(h.recv('session/set_config_option').length, 0);
  const changed = await h.manager.setOption(1, h.sender, { chatId: 'chat-one', configId: 'model', value: 'gemini-ultra' });
  assert.equal(changed.ok, true);
  const after = h.last('options').configOptions;
  assert.equal(after.find(option => option.id === 'model').currentValue, 'gemini-ultra');
  assert.deepEqual(after.find(option => option.id === 'thought_level').options.map(item => item.value), ['high', 'max']);
  assert.equal(after.find(option => option.id === 'model').options.some(item => item.value === 'gemini-pro'), true);
  await h.manager.closeAll();
 });

 await test('permission requests map real option ids; another chat or window cannot answer them', async () => {
  const h = harness({ scenario: 'permission,slow-cancel' });
  const senderB = makeSender(2);
  await h.manager.open(1, h.sender, { chatId: 'chat-one' });
  await h.manager.open(2, senderB, { chatId: 'chat-two' });
  await h.manager.prompt(1, h.sender, { chatId: 'chat-one', text: 'Run it', turnId: 'turn-p' });
  await waitFor(() => h.last('permission'), 3000, 'permission event');
  const permission = h.last('permission');
  assert.equal(permission.chatId, 'chat-one');
  assert.ok(permission.permissionId);
  assert.equal(permission.toolCall.title, 'Run a command');
  assert.ok(permission.options.every(item => item.optionId !== 'allow-always' || item.kind === 'allow_always'));
  const wrongChat = await h.manager.answerPermission(1, h.sender, { chatId: 'chat-two', permissionId: permission.permissionId, decision: 'allow' });
  assert.equal(wrongChat.ok, false);
  assert.equal(wrongChat.code, 'late');
  const wrongWindow = await h.manager.answerPermission(2, senderB, { chatId: 'chat-one', permissionId: permission.permissionId, decision: 'allow' });
  assert.equal(wrongWindow.ok, false);
  assert.equal(wrongWindow.code, 'late');
  const allowed = await h.manager.answerPermission(1, h.sender, { chatId: 'chat-one', permissionId: permission.permissionId, decision: 'allow' });
  assert.equal(allowed.ok, true);
  await waitFor(() => h.last('turn_end')?.turnId === 'turn-p', 3000, 'permission turn end');
  const response = h.logs().find(entry => entry.kind === 'recv' && entry.msg?.id !== undefined && !entry.msg?.method && entry.msg?.result?.outcome?.outcome === 'selected' && entry.msg.result.outcome.optionId === 'allow-once');
  assert.ok(response, 'the selected option must be the agent-declared allow_once id');
  assert.ok(!h.logs().some(entry => entry.kind === 'recv' && entry.msg?.result?.outcome?.optionId === 'allow-always'));
  const text = h.events.filter(event => event.type === 'text' && event.turnId === 'turn-p').map(event => event.delta).join('');
  assert.equal(text, 'decision:allow-once');
  assert.equal(senderB.events.some(event => event.chatId === 'chat-one'), false);
  const duplicate = await h.manager.answerPermission(1, h.sender, { chatId: 'chat-one', permissionId: permission.permissionId, decision: 'deny' });
  assert.equal(duplicate.ok, false);
  await h.manager.closeAll();
 });

 await test('deny selects the real reject option and never an allow variant', async () => {
  const h = harness({ scenario: 'permission' });
  await h.manager.open(1, h.sender, { chatId: 'chat-one' });
  await h.manager.prompt(1, h.sender, { chatId: 'chat-one', text: 'Run it', turnId: 'turn-d' });
  await waitFor(() => h.last('permission'), 3000, 'permission event');
  const denied = await h.manager.answerPermission(1, h.sender, { chatId: 'chat-one', permissionId: h.last('permission').permissionId, decision: 'deny' });
  assert.equal(denied.ok, true);
  await waitFor(() => h.last('turn_end')?.turnId === 'turn-d', 3000, 'deny end');
  const response = h.logs().find(entry => entry.kind === 'recv' && !entry.msg?.method && entry.msg.result?.outcome?.optionId === 'reject-once');
  assert.ok(response);
  await h.manager.closeAll();
 });

 await test('cancel stops a streaming turn and a pending permission with cancelled outcomes', async () => {
  const h = harness({ scenario: 'permission' });
  await h.manager.open(1, h.sender, { chatId: 'chat-one' });
  await h.manager.prompt(1, h.sender, { chatId: 'chat-one', text: 'Run it', turnId: 'turn-c' });
  await waitFor(() => h.last('permission'), 3000, 'permission event');
  const cancelled = await h.manager.cancel(1, h.sender, { chatId: 'chat-one' });
  assert.equal(cancelled.ok, true);
  await waitFor(() => h.last('turn_end')?.turnId === 'turn-c', 3000, 'cancel turn end');
  assert.equal(h.last('turn_end').stopReason, 'cancelled');
  assert.ok(h.events.some(event => event.type === 'permission_resolved' && event.decision === 'cancel'));
  const response = h.logs().find(entry => entry.kind === 'recv' && !entry.msg?.method && entry.msg.result?.outcome?.outcome === 'cancelled');
  assert.ok(response, 'pending permission must be answered with the cancelled outcome');
  await h.manager.closeAll();
 });

 await test('cancel with an unresponsive child kills only its own process after the grace period', async () => {
  const h = harness({ scenario: 'cancel-ignore', cancelGraceMs: 120 });
  const senderB = makeSender(2);
  await h.manager.open(1, h.sender, { chatId: 'chat-one' });
  h.manager.setScenarioForTest?.('normal');
  // Spawn a second, healthy session through a separate manager sharing the environment.
  const hB = harness({ scenario: 'normal', senderId: 2 });
  await hB.manager.open(2, hB.sender, { chatId: 'chat-two' });
  await h.manager.prompt(1, h.sender, { chatId: 'chat-one', text: 'Long task', turnId: 'turn-kill' });
  await waitFor(() => h.events.some(event => event.type === 'text' && event.turnId === 'turn-kill'), 2000, 'partial streaming');
  await h.manager.cancel(1, h.sender, { chatId: 'chat-one' });
  await waitFor(() => h.last('turn_end')?.turnId === 'turn-kill', 3000, 'forced cancel end');
  assert.equal(h.last('turn_end').stopReason, 'cancelled');
  const stillWorks = await hB.manager.prompt(2, hB.sender, { chatId: 'chat-two', text: 'Healthy', turnId: 'turn-b' });
  assert.equal(stillWorks.ok, true);
  await waitFor(() => hB.last('turn_end')?.turnId === 'turn-b', 3000, 'healthy turn end');
  assert.equal(hB.last('turn_end').stopReason, 'end_turn');
  assert.equal(hB.events.some(event => event.chatId === 'chat-one'), false);
  await h.manager.closeAll();
  await hB.manager.closeAll();
 });

 await test('authentication required surfaces a login state and stops without retry or fallback', async () => {
  const h = harness({ scenario: 'auth' });
  const reply = await h.manager.open(1, h.sender, { chatId: 'chat-one' });
  assert.equal(reply.ok, true);
  assert.equal(reply.status, 'auth_required');
  assert.equal(h.last('state').status, 'auth_required');
  await pause(150);
  assert.equal(h.recv('session/new').length, 1);
  assert.equal(h.recv('authenticate').length, 0);
  assert.equal(h.logs().some(entry => entry.kind === 'recv' && entry.msg?.method === 'authenticate'), false);
  assert.equal(h.spawned.length, 1);
  await h.manager.closeAll();
 });

 await test('quota/limit errors stop the turn and are never retried automatically', async () => {
  const h = harness({ scenario: 'quota' });
  await h.manager.open(1, h.sender, { chatId: 'chat-one' });
  await h.manager.prompt(1, h.sender, { chatId: 'chat-one', text: 'Hello', turnId: 'turn-q' });
  await waitFor(() => h.last('error')?.turnId === 'turn-q', 3000, 'quota error');
  const error = h.last('error');
  assert.equal(error.category, 'limit');
  assert.equal(error.code, 'limit');
  assert.match(error.message, /quota/i);
  assert.equal(h.last('turn_end'), undefined);
  await pause(250);
  assert.equal(h.recv('session/prompt').length, 1);
  assert.equal(h.spawned.length, 1);
  assert.ok(!/reset in \d/i.test(error.message));
  assert.equal(h.last('state').status, 'limit');
  // A new manual message is allowed (no automatic continuation, but user action is fine) and still only one prompt was sent before it.
  await h.manager.prompt(1, h.sender, { chatId: 'chat-one', text: 'Again', turnId: 'turn-q2' });
  await waitFor(() => h.last('error')?.turnId === 'turn-q2', 3000, 'second quota error');
  assert.equal(h.recv('session/prompt').length, 2);
  await h.manager.closeAll();
 });

 await test('session/load is used only with capability; replay updates are ignored; expired sessions ask for a new one', async () => {
  const loaded = harness({ scenario: 'replay' });
  const reply = await loaded.manager.open(1, loaded.sender, { chatId: 'chat-one', sessionId: 'sess_old' });
  assert.equal(reply.status, 'ready');
  const loadReq = loaded.recv('session/load')[0].msg;
  assert.equal(loadReq.params.sessionId, 'sess_old');
  assert.equal(loadReq.params.cwd, fs.realpathSync(projectDir));
  assert.deepEqual(loadReq.params.mcpServers, []);
  assert.equal(loaded.events.filter(event => event.type === 'text' || event.type === 'thought').length, 0, 'history replay must not enter the local transcript');
  assert.equal(loaded.recv('session/new').length, 0);
  await loaded.manager.closeAll();

  const expired = harness({ scenario: 'expired' });
  const expiredReply = await expired.manager.open(1, expired.sender, { chatId: 'chat-one', sessionId: 'sess_gone' });
  assert.equal(expiredReply.status, 'session_expired');
  assert.equal(expired.last('state').status, 'session_expired');
  assert.equal(expired.recv('session/new').length, 0);
  const fresh = await expired.manager.open(1, expired.sender, { chatId: 'chat-one', sessionId: 'sess_gone', fresh: true });
  assert.equal(fresh.status, 'ready');
  assert.equal(fresh.sessionId, 'sess_1');
  assert.equal(expired.recv('session/new').length, 1);
  assert.equal(expired.recv('session/prompt').length, 0, 'new session must not replay hidden history');
  await expired.manager.closeAll();

  const noload = harness({ scenario: 'noload' });
  const noloadReply = await noload.manager.open(1, noload.sender, { chatId: 'chat-one', sessionId: 'sess_old' });
  assert.equal(noloadReply.status, 'new_session_required');
  assert.equal(noload.recv('session/load').length, 0);
  assert.equal(noload.recv('session/new').length, 0);
  const noloadFresh = await noload.manager.open(1, noload.sender, { chatId: 'chat-one', sessionId: 'sess_old', fresh: true });
  assert.equal(noloadFresh.status, 'ready');
  assert.equal(noload.recv('session/new').length, 1);
  await noload.manager.closeAll();
 });

 await test('protocol mismatch and non-ACP CLI exit are visible blockers without retries', async () => {
  const proto = harness({ scenario: 'protocol2' });
  const protoReply = await proto.manager.open(1, proto.sender, { chatId: 'chat-one' });
  assert.equal(protoReply.status, 'cli_unsupported');
  assert.equal(proto.last('state').status, 'cli_unsupported');
  assert.equal(proto.recv('session/new').length, 0);
  await proto.manager.closeAll();

  const crash = harness({ scenario: 'crash-handshake' });
  const crashReply = await crash.manager.open(1, crash.sender, { chatId: 'chat-one' });
  assert.equal(crashReply.status, 'cli_unsupported');
  assert.match(crash.last('state').message || '', /Update|обнов/i);
  assert.equal(crash.spawned.length, 1);
  await crash.manager.closeAll();
 });

 await test('malformed JSON and oversized lines fail visibly, reject pending work and stop the child', async () => {
  const malformed = harness({ scenario: 'malformed' });
  await malformed.manager.open(1, malformed.sender, { chatId: 'chat-one' });
  await malformed.manager.prompt(1, malformed.sender, { chatId: 'chat-one', text: 'Hi', turnId: 'turn-bad' });
  await waitFor(() => malformed.last('error')?.turnId === 'turn-bad', 3000, 'malformed error');
  assert.equal(malformed.last('error').category, 'protocol');
  assert.equal(malformed.last('state').status, 'error');
  await malformed.manager.closeAll();

  const oversize = harness({ scenario: 'oversize', maxLineBytes: 2048 });
  await oversize.manager.open(1, oversize.sender, { chatId: 'chat-one' });
  await oversize.manager.prompt(1, oversize.sender, { chatId: 'chat-one', text: 'Hi', turnId: 'turn-big' });
  await waitFor(() => oversize.last('error')?.turnId === 'turn-big', 3000, 'oversize error');
  assert.equal(oversize.last('error').category, 'protocol');
  await oversize.manager.closeAll();
 });

 await test('handshake timeout is separate from a long turn, and an exit mid-turn rejects pending work', async () => {
  const silent = harness({ scenario: 'silent', handshakeTimeoutMs: 120 });
  const reply = await silent.manager.open(1, silent.sender, { chatId: 'chat-one' });
  assert.equal(reply.ok, true);
  assert.equal(reply.status, 'error');
  assert.match(silent.last('state').message || '', /timeout|timed out/i);
  await silent.manager.closeAll();

  const exit = harness({ scenario: 'exit-mid', turnIdleTimeoutMs: 5000 });
  await exit.manager.open(1, exit.sender, { chatId: 'chat-one' });
  await exit.manager.prompt(1, exit.sender, { chatId: 'chat-one', text: 'Hi', turnId: 'turn-exit' });
  await waitFor(() => exit.last('error')?.turnId === 'turn-exit', 3000, 'exit error');
  assert.equal(exit.last('error').code, 'cli_exited');
  assert.equal(exit.last('state').status, 'error');
  await exit.manager.closeAll();

  const slow = harness({ scenario: 'slow', handshakeTimeoutMs: 120, turnIdleTimeoutMs: 5000 });
  await slow.manager.open(1, slow.sender, { chatId: 'chat-one' });
  const started = await slow.manager.prompt(1, slow.sender, { chatId: 'chat-one', text: 'Hi', turnId: 'turn-slow' });
  assert.equal(started.ok, true);
  await waitFor(() => slow.last('turn_end')?.turnId === 'turn-slow', 3000, 'slow turn finishes');
  assert.equal(slow.last('turn_end').stopReason, 'end_turn');
  await slow.manager.closeAll();
 });

 await test('a late permission request after the turn ends is answered cancelled, not shown', async () => {
  const h = harness({ scenario: 'late-permission' });
  await h.manager.open(1, h.sender, { chatId: 'chat-one' });
  await h.manager.prompt(1, h.sender, { chatId: 'chat-one', text: 'Hi', turnId: 'turn-late' });
  await waitFor(() => h.last('turn_end')?.turnId === 'turn-late', 3000, 'turn end');
  await waitFor(() => h.logs().some(entry => entry.kind === 'recv' && entry.msg?.id === 777 && entry.msg?.result?.outcome?.outcome === 'cancelled'), 3000, 'cancelled late permission');
  assert.equal(h.last('permission'), undefined);
  await h.manager.closeAll();
 });

 await test('close rejects pending work, does not hang and leaves other windows and chats running', async () => {
  const h = harness({ scenario: 'slow-cancel' });
  const senderB = makeSender(2);
  const hB = harness({ scenario: 'normal', senderId: 2 });
  await h.manager.open(1, h.sender, { chatId: 'chat-one' });
  await hB.manager.open(2, hB.sender, { chatId: 'chat-two' });
  await h.manager.prompt(1, h.sender, { chatId: 'chat-one', text: 'Long', turnId: 'turn-close' });
  await waitFor(() => h.events.some(event => event.type === 'text'), 2000, 'partial');
  await h.manager.close(1, h.sender, { chatId: 'chat-one' });
  assert.equal(h.recv('session/close').length, 1);
  const again = await h.manager.prompt(1, h.sender, { chatId: 'chat-one', text: 'After', turnId: 'turn-after' });
  assert.equal(again.ok, false);
  assert.equal(again.code, 'not_open');
  const healthy = await hB.manager.prompt(2, hB.sender, { chatId: 'chat-two', text: 'Still here', turnId: 'turn-b' });
  assert.equal(healthy.ok, true);
  await waitFor(() => hB.last('turn_end')?.turnId === 'turn-b', 3000, 'healthy end');
  await h.manager.closeAll();
  await hB.manager.closeAll();
 });

 await test('static guard: the runtime never adds a raw API bridge, proxy, credential reader or retry loop', () => {
  const source = fs.readFileSync(path.join(ROOT, 'desktop', 'antigravity.js'), 'utf8');
  const forbidden = [
   /require\(\s*['"](?:node:)?(?:http|https|http2|tls|dgram|net)['"]\s*\)/,
   /\bfetch\s*\(/,
   /cloudcode-pa\.googleapis\.com/,
   /gemini-api-key/,
   /agent-platform/,
   /--dangerously-skip-permissions/,
   /--agent\b/,
   /\/usage\b/,
   /\.gemini/,
   /_meta\.apiKey/,
   /\bauthenticate\b\s*[,)]/,
   /shell\s*:\s*true/,
   /exec\(\s*['"`]/,
  ];
  for (const pattern of forbidden) assert.ok(!pattern.test(source), `desktop/antigravity.js must not match ${pattern}`);
  assert.match(source, /\['acp'\]/);
  assert.match(source, /mcpServers:\s*\[\]/);
  const main = fs.readFileSync(path.join(ROOT, 'desktop', 'main.js'), 'utf8');
  assert.match(main, /Antigravity\.register/);
  assert.match(main, /AntigravityRuntime\.closeAll/);
  assert.match(main, /AntigravityRuntime\.closeOwner/);
  const preload = fs.readFileSync(path.join(ROOT, 'desktop', 'preload.js'), 'utf8');
  const from = preload.indexOf('antigravity: {');
  assert.ok(from >= 0);
  const bridge = preload.slice(from, preload.indexOf('},', from + 12));
  assert.ok(!/spawn|argv|jsonrpc|method/i.test(bridge));
  assert.match(bridge, /invoke\('antigravity:open'/);
  assert.match(bridge, /invoke\('antigravity:prompt'/);
  assert.match(bridge, /invoke\('antigravity:set-option'/);
  assert.match(bridge, /invoke\('antigravity:answer-permission'/);
  assert.match(bridge, /invoke\('antigravity:cancel'/);
  assert.match(bridge, /invoke\('antigravity:close'/);
 });

 console.log(`\n${passed} of ${passed + failed} passed`);
 try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
 process.exit(failed ? 1 : 0);
}

main().catch(error => {
 console.error(error);
 process.exit(1);
});
