'use strict';

// Antigravity is an external runtime, not a model provider: OpenGhost launches the user's own unmodified official
// `agy acp` process, speaks the public Agent Client Protocol (JSON-RPC 2.0, newline-delimited) over stdio, and renders
// what that process reports. No Google API is called here, no credentials are read or copied, and no prompt, system
// instruction, tool schema or chat history from OpenGhost is ever sent to it.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DEFAULTS = {
 handshakeTimeoutMs: 180000,
 turnIdleTimeoutMs: 1800000,
 cancelGraceMs: 5000,
 closeGraceMs: 800,
 maxLineBytes: 1024 * 1024,
 maxStderr: 8192,
 maxPromptChars: 200000,
 maxTurnChars: 4 * 1024 * 1024,
};
// Environment variables that could switch the user's Antigravity sign-in to a paid API key, ADC, Vertex/enterprise
// project, custom endpoint or another account mode. They are never passed to the runtime child.
const BLOCKED_ENV = /^(?:GEMINI_|GOOGLE_|CLOUDSDK_|GCLOUD_|VERTEX_AI_|AGY_|ANTIGRAVITY_)/i;
const SUPPORTED_UPDATE = 'Update the official Antigravity CLI: this version does not support ACP.';

const plain = value => !!value && typeof value === 'object' && !Array.isArray(value);
const cleanText = (value, max = 500) => typeof value === 'string'
 ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max)
 : '';

function executable(file, platform) {
 try {
  if (!file || !path.isAbsolute(file)) return false;
  const stat = fs.statSync(file);
  if (!stat.isFile()) return false;
  if (platform === 'win32') return /\.exe$/i.test(file);
  fs.accessSync(file, fs.constants.X_OK);
  return true;
 } catch {
  return false;
 }
}

// Finds the official Antigravity CLI binary. On Windows only a real .exe is trusted (no shell shims, .cmd/.bat files,
// bare command names or relative PATH entries). No bundled binary and no third-party ACP launcher is used.
function findCli({ env = process.env, platform = process.platform, home = os.homedir(), exists = executable } = {}) {
 const p = platform === 'win32' ? path.win32 : path.posix;
 const candidates = [];
 const push = file => { if (file && !candidates.includes(file)) candidates.push(file); };
 const names = platform === 'win32' ? ['agy.exe'] : ['agy'];
 const pathEnv = env.PATH || env.Path || env.path || '';
 for (const dir of String(pathEnv).split(platform === 'win32' ? ';' : ':')) {
  if (!dir || !p.isAbsolute(dir)) continue;
  for (const name of names) push(p.join(dir, name));
 }
 if (platform === 'win32') {
  const local = env.LOCALAPPDATA || p.join(home, 'AppData', 'Local');
  const profile = env.USERPROFILE || home;
  push(p.join(local, 'agy', 'bin', 'agy.exe'));
  push(p.join(local, 'Programs', 'agy', 'agy.exe'));
  push(p.join(profile, '.local', 'bin', 'agy.exe'));
  push(p.join(profile, '.agy', 'bin', 'agy.exe'));
 } else if (platform === 'darwin') {
  push('/opt/homebrew/bin/agy');
  push('/usr/local/bin/agy');
  push(p.join(home, '.local', 'bin', 'agy'));
 } else {
  push('/usr/local/bin/agy');
  push('/usr/bin/agy');
  push(p.join(home, '.local', 'bin', 'agy'));
 }
 return candidates.find(file => exists(file, platform)) || '';
}

// A child environment without Google/API/enterprise overrides; Windows auto-update is pinned off with the literal
// lowercase value (duplicate case variants are removed first by the blocked prefix).
function scrubEnv(env = process.env, platform = process.platform) {
 const out = {}, seen = new Set();
 for (const [name, value] of Object.entries(env || {})) {
  if (typeof value !== 'string') continue;
  if (BLOCKED_ENV.test(name)) continue;
  const lower = name.toLowerCase();
  if (seen.has(lower)) continue;
  seen.add(lower);
  out[name] = value;
 }
 if (platform === 'win32') out.AGY_CLI_DISABLE_AUTO_UPDATE = 'true';
 return out;
}

function sanitizeLocations(raw) {
 if (!Array.isArray(raw)) return undefined;
 return raw.slice(0, 5).filter(plain).map(item => {
  const out = { path: cleanText(item.path, 1000) };
  if (Number.isInteger(item.line) && item.line > 0) out.line = item.line;
  return out;
 }).filter(item => item.path);
}

function sanitizeContent(raw) {
 if (!Array.isArray(raw)) return undefined;
 const out = [];
 for (const item of raw.slice(0, 10)) {
  if (!plain(item)) continue;
  if (item.type === 'diff') {
   out.push({ type: 'diff', path: cleanText(item.path, 1000), oldText: cleanText(item.oldText, 20000), newText: cleanText(item.newText, 20000) });
  } else if (item.type === 'content' && plain(item.content) && item.content.type === 'text') {
   out.push({ type: 'content', content: { type: 'text', text: cleanText(item.content.text, 8000) } });
  } else if (item.type === 'terminal' && typeof item.terminalId === 'string') {
   out.push({ type: 'terminal', terminalId: cleanText(item.terminalId, 200) });
  }
 }
 return out;
}

function sanitizeRawInput(raw) {
 if (typeof raw === 'string') return { command: cleanText(raw, 4000) };
 if (!plain(raw)) return undefined;
 const out = {};
 for (const key of ['command', 'cmd', 'path', 'description', 'cwd', 'url', 'query']) {
  if (typeof raw[key] === 'string') out[key] = cleanText(raw[key], 4000);
 }
 return Object.keys(out).length ? out : undefined;
}

function mergeToolOp(previous, update) {
 const op = previous ? { ...previous } : {};
 const id = cleanText(update.toolCallId, 200);
 if (id) op.toolCallId = id;
 if (typeof update.title === 'string') op.title = cleanText(update.title, 300);
 if (typeof update.name === 'string') op.name = cleanText(update.name, 100);
 if (typeof update.kind === 'string') op.kind = cleanText(update.kind, 40);
 if (typeof update.status === 'string') op.status = cleanText(update.status, 30);
 if (Array.isArray(update.locations)) op.locations = sanitizeLocations(update.locations);
 if (Array.isArray(update.content)) op.content = sanitizeContent(update.content);
 if ('rawInput' in update && update.rawInput !== null && update.rawInput !== undefined) op.rawInput = sanitizeRawInput(update.rawInput);
 return op;
}

function sanitizePlan(entries) {
 if (!Array.isArray(entries)) return [];
 return entries.slice(0, 100).filter(plain).map(entry => ({
  content: cleanText(entry.content, 1000),
  status: cleanText(entry.status, 30),
  priority: cleanText(entry.priority, 30),
 })).filter(entry => entry.content);
}

function sanitizeOptions(raw) {
 if (!Array.isArray(raw)) return [];
 return raw.slice(0, 64).filter(plain).map(option => {
  const id = cleanText(option.id, 120);
  if (!id) return null;
  const out = { id, name: cleanText(option.name, 200) || id, type: cleanText(option.type, 30) || 'select' };
  if (typeof option.description === 'string') out.description = cleanText(option.description, 500);
  if (typeof option.category === 'string') out.category = cleanText(option.category, 60);
  if (typeof option.currentValue === 'string' || typeof option.currentValue === 'boolean') out.currentValue = option.currentValue;
  if (Array.isArray(option.options)) {
   out.options = option.options.slice(0, 200).map(entry => {
    if (!plain(entry)) return null;
    if (Array.isArray(entry.options)) {
     return {
      group: cleanText(entry.group, 60),
      name: cleanText(entry.name, 120) || cleanText(entry.group, 60),
      options: entry.options.slice(0, 200).filter(plain).map(sub => ({
       value: typeof sub.value === 'string' ? sub.value : '',
       name: cleanText(sub.name, 200),
       ...(typeof sub.description === 'string' ? { description: cleanText(sub.description, 300) } : {}),
      })).filter(sub => sub.value),
     };
    }
    return {
     value: typeof entry.value === 'string' ? entry.value : '',
     name: cleanText(entry.name, 200),
     ...(typeof entry.description === 'string' ? { description: cleanText(entry.description, 300) } : {}),
    };
   }).filter(entry => entry && (entry.value || (Array.isArray(entry.options) && entry.options.length)));
  }
  return out;
 }).filter(Boolean);
}

function optionValues(option) {
 const out = [];
 for (const entry of Array.isArray(option?.options) ? option.options : []) {
  if (Array.isArray(entry?.options)) {
   for (const sub of entry.options) if (sub && typeof sub.value === 'string') out.push(sub.value);
  } else if (entry && typeof entry.value === 'string') out.push(entry.value);
 }
 return out;
}

function sanitizePermissionOptions(raw) {
 if (!Array.isArray(raw)) return [];
 const out = [];
 for (const item of raw.slice(0, 16)) {
  if (!plain(item)) continue;
  const optionId = cleanText(item.optionId, 200);
  const name = cleanText(item.name, 200);
  const kind = cleanText(item.kind, 40);
  if (!optionId || !name) continue;
  if (out.some(entry => entry.optionId === optionId)) continue;
  out.push({ optionId, name, kind });
 }
 return out;
}

function rpcError(error, fallback = 'Antigravity request failed') {
 const code = Number(error?.code) || 0;
 const message = cleanText(error?.message, 500) || fallback;
 const data = plain(error?.data) ? error.data : {};
 const status = Number(data.status || data.httpStatus || data.statusCode) || 0;
 const lower = message.toLowerCase();
 let category = 'error';
 let outCode = 'rpc_error';
 if (code === -32000 || code === 401 || status === 401 || /authentication required|not authenticated|sign.?in required/.test(lower)) {
  category = 'auth';
  outCode = 'auth_required';
 } else if (code === -32002 || /session not found|session expired/.test(lower)) {
  category = 'session_expired';
  outCode = 'session_expired';
 } else if (code === 403 || code === 429 || status === 403 || status === 429 || /quota|rate.?limit|resource.?exhausted|usage limit|credits? exhausted|tos_violation|account.*disabled|access.*suspended|forbidden/.test(lower)) {
  category = 'limit';
  outCode = 'limit';
 }
 return { code: outCode, category, message, rpcCode: code };
}

function toolCallMerge(previous, update) {
 const op = previous ? { ...previous } : {};
 const id = cleanText(update?.toolCallId, 200);
 if (id) op.toolCallId = id;
 if (typeof update?.title === 'string') op.title = cleanText(update.title, 300);
 if (typeof update?.name === 'string') op.name = cleanText(update.name, 100);
 if (typeof update?.kind === 'string') op.kind = cleanText(update.kind, 40);
 if (typeof update?.status === 'string') op.status = cleanText(update.status, 30);
 if (Array.isArray(update?.locations)) op.locations = sanitizeLocations(update.locations);
 if (Array.isArray(update?.content)) op.content = sanitizeContent(update.content);
 if ('rawInput' in (update || {}) && update.rawInput !== null && update.rawInput !== undefined) op.rawInput = sanitizeRawInput(update.rawInput);
 return op;
}

function createManager(options = {}) {
 const opt = { ...DEFAULTS, ...options };
 const platform = opt.platform || process.platform;
 const spawnCli = opt.spawnCli || ((cmd, args, opts) => spawn(cmd, args, opts));
 const findCliFn = opt.findCli || (() => findCli({ env: opt.baseEnv || process.env, platform, home: opt.home || os.homedir() }));
 const readIndex = opt.readIndex || (async () => null);
 const chatsDir = opt.chatsDir || '';
 const sessions = new Map();
 const seqs = new Map();

 function fail(code, message) {
  return Object.assign(new Error(message), { code, oneOf: code });
 }

 async function resolveFolder(chatId) {
  const index = await readIndex();
  const record = (Array.isArray(index?.chats) ? index.chats : []).find(chat => chat?.id === chatId);
  if (!record) return { error: 'chat_not_found' };
  if (record.runtime !== 'antigravity') return { error: 'not_antigravity' };
  if (typeof record.space === 'string' && record.space) {
   if (!chatsDir || record.space === '.' || record.space === '..' || /[\\/]/.test(record.space) || /[\u0000-\u001f]/.test(record.space)) return { error: 'folder_missing' };
   const root = path.resolve(chatsDir);
   const dir = path.resolve(root, record.space);
   if (!dir.startsWith(root + path.sep)) return { error: 'folder_missing' };
   try {
    await fs.promises.mkdir(dir, { recursive: true });
    const real = await fs.promises.realpath(dir);
    if (!(await fs.promises.stat(real)).isDirectory()) return { error: 'folder_missing' };
    return { cwd: real };
   } catch {
    return { error: 'folder_missing' };
   }
  }
  if (typeof record.folder !== 'string' || !path.isAbsolute(record.folder)) return { error: 'folder_missing' };
  try {
   const real = await fs.promises.realpath(record.folder);
   if (!(await fs.promises.stat(real)).isDirectory()) return { error: 'folder_missing' };
   return { cwd: real };
  } catch {
   return { error: 'folder_missing' };
  }
 }

 function emit(session, type, payload = {}) {
  if (!session.sender || session.sender.isDestroyed?.()) return;
  const seq = (seqs.get(session.key) || 0) + 1;
  seqs.set(session.key, seq);
  try {
   session.sender.send('antigravity:event', {
    window: session.owner,
    chatId: session.chatId,
    sessionId: session.sessionId || null,
    seq,
    type,
    ...payload,
   });
  } catch {}
 }

 function emitState(session, status, extra = {}) {
  session.status = status;
  emit(session, 'state', { status, ...extra });
 }

 function sendRaw(session, message) {
  const child = session.child;
  if (!child?.stdin || child.stdin.destroyed || !child.stdin.writable) throw fail(-32099, 'Antigravity CLI is not running');
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
 }

 function request(session, method, params) {
  return new Promise((resolve, reject) => {
   if (!session.child || session.closing) { reject(fail(-32099, 'Antigravity CLI is not running')); return; }
   const id = session.nextId++;
   session.pending.set(id, { resolve, reject, method });
   try {
    sendRaw(session, { id, method, params });
   } catch (error) {
    session.pending.delete(id);
    reject(error);
   }
  });
 }

 function killTree(child) {
  if (!child || !child.pid) return;
  try {
   if (platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', shell: false })
     .on('error', () => { try { child.kill(); } catch {} });
   } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} }
   }
  } catch {
   try { child.kill(); } catch {}
  }
 }

 // Drops this chat's own child process. Listeners already attached to it check against session.child, so a late exit
 // can never touch a newer session in the same chat or another chat.
 function killOwnChild(session) {
  const child = session.child;
  if (!child) return;
  session.child = null;
  try { child.stdin?.end(); } catch {}
  killTree(child);
  for (const pending of session.pending.values()) pending.reject(fail(-32099, 'Antigravity CLI stopped'));
  session.pending.clear();
 }

 function clearTimer(timer) {
  if (timer) clearTimeout(timer);
  return null;
 }

 function clearTurnTimers(turn) {
  if (!turn) return;
  turn.idleTimer = clearTimer(turn.idleTimer);
  turn.cancelTimer = clearTimer(turn.cancelTimer);
 }

 function clearSessionTimers(session) {
  session.handshakeTimer = clearTimer(session.handshakeTimer);
 }

 function resetIdle(session) {
  const active = session.activeTurn;
  if (!active) return;
  active.idleTimer = clearTimer(active.idleTimer);
  if (!(opt.turnIdleTimeoutMs > 0)) return;
  active.idleTimer = setTimeout(() => {
   if (session.activeTurn !== active) return;
   finishTurn(session, { turnId: active.id, error: { category: 'error', code: 'turn_timeout', message: 'Antigravity stopped answering. The turn was stopped.' } });
   killOwnChild(session);
  }, opt.turnIdleTimeoutMs);
 }

 function cancelPermissions(session) {
  if (!session.permissions.size) return;
  const list = [...session.permissions.values()];
  session.permissions.clear();
  for (const permission of list) {
   if (session.child) {
    try { sendRaw(session, { id: permission.rpcId, result: { outcome: { outcome: 'cancelled' } } }); } catch {}
   }
   emit(session, 'permission_resolved', { permissionId: permission.permissionId, decision: 'cancel' });
  }
 }

 function startProcess(session, { wantSessionId = '' } = {}) {
  if (session.closing) return Promise.resolve({ ok: false, code: 'closed' });
  const cli = findCliFn();
  if (!cli) {
   session.phase = 'dead';
   emitState(session, 'cli_missing');
   return Promise.resolve({ ok: true, status: 'cli_missing' });
  }
  let child;
  try {
   child = spawnCli(cli, ['acp'], {
    cwd: session.cwd,
    env: scrubEnv(opt.baseEnv || process.env, platform),
    shell: false,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    ...(platform === 'win32' ? {} : { detached: true }),
   });
  } catch (error) {
   const missing = error?.code === 'ENOENT' || error?.code === 'EACCES';
   session.phase = 'dead';
   emitState(session, missing ? 'cli_missing' : 'error', { code: missing ? 'cli_missing' : 'spawn_failed', message: cleanText(error?.message, 300) || 'The Antigravity CLI could not be started.' });
   return Promise.resolve({ ok: true, status: session.status });
  }
  session.child = child;
  session.phase = 'starting';
  session.starting = true;
  session.loading = false;
  session.stderr = '';
  session.stdoutBuffer = Buffer.alloc(0);
  session.startPromise = null;
  emitState(session, 'connecting');

  child.stdout?.on('data', chunk => onStdout(session, child, chunk));
  child.stderr?.on('data', chunk => onStderr(session, chunk));
  child.stdin?.on('error', () => {});
  child.on('error', error => onChildGone(session, child, { error }));
  child.on('exit', (code, signal) => onChildGone(session, child, { code, signal }));
  // A spawn failure can be reported on the next tick; the handshake timeout covers a process that never answers.
  session.handshakeTimer = setTimeout(() => {
   if (session.child !== child || !session.starting) return;
   if (session.closing) return;
   clearSessionTimers(session);
   session.starting = false;
   session.phase = 'dead';
   session.child = null;
   for (const pending of session.pending.values()) pending.reject(Object.assign(fail(-32099, 'Antigravity CLI did not answer in time'), { handled: true }));
   session.pending.clear();
   killTree(child);
   emitState(session, 'error', { code: 'handshake_timeout', message: 'Antigravity CLI did not answer the ACP handshake in time (timed out).' });
  }, opt.handshakeTimeoutMs);

  const start = (async () => {
   try {
    const init = await request(session, 'initialize', {
     protocolVersion: 1,
     clientCapabilities: {},
     clientInfo: { name: 'OpenGhost', version: String(opt.version || '1.0.0') },
    });
    if (!plain(init) || init.protocolVersion !== 1) {
     throw Object.assign(new Error(SUPPORTED_UPDATE), { unsupported: true });
    }
    session.capabilities = plain(init.agentCapabilities) ? init.agentCapabilities : {};
    session.loadSession = session.capabilities.loadSession === true;
    session.authMethods = Array.isArray(init.authMethods) ? init.authMethods.filter(plain).map(item => ({ id: cleanText(item.id, 80), name: cleanText(item.name, 120) })).filter(item => item.id) : [];
    session.phase = 'initialized';
    if (wantSessionId) {
     if (!session.loadSession) {
      clearSessionTimers(session);
      session.starting = false;
      session.phase = 'dead';
      killOwnChild(session);
      emitState(session, 'new_session_required');
      return { ok: true, status: 'new_session_required' };
     }
     session.loading = true;
     try {
      const loaded = await request(session, 'session/load', { sessionId: wantSessionId, cwd: session.cwd, mcpServers: [] });
      session.loading = false;
      session.sessionId = wantSessionId;
      session.configOptions = sanitizeOptions(loaded?.configOptions);
      clearSessionTimers(session);
      session.starting = false;
      session.phase = 'ready';
      emit(session, 'options', { configOptions: session.configOptions });
      emitState(session, 'ready');
      return { ok: true, status: 'ready', sessionId: session.sessionId };
     } catch (error) {
      session.loading = false;
      if (error?.handled) return { ok: true, status: session.status };
      const classified = rpcError(error, 'The Antigravity session could not be loaded');
      clearSessionTimers(session);
      session.starting = false;
      session.phase = 'dead';
      killOwnChild(session);
      if (classified.category === 'session_expired') emitState(session, 'session_expired', { code: 'session_expired', message: classified.message });
      else if (classified.category === 'auth') emitState(session, 'auth_required', { code: 'auth_required', message: 'Authentication required. Sign in with the official Antigravity CLI, then check again.' });
      else emitState(session, 'error', { code: classified.code, message: classified.message });
      return { ok: true, status: session.status };
     }
    }
    const created = await request(session, 'session/new', { cwd: session.cwd, mcpServers: [] });
    const sid = cleanText(created?.sessionId, 256);
    if (!plain(created) || !sid) throw Object.assign(new Error('Antigravity returned no session id.'), { protocol: true });
    session.sessionId = sid;
    session.configOptions = sanitizeOptions(created.configOptions);
    clearSessionTimers(session);
    session.starting = false;
    session.phase = 'ready';
    emit(session, 'session', { sessionId: sid });
    emit(session, 'options', { configOptions: session.configOptions });
    emitState(session, 'ready');
    return { ok: true, status: 'ready', sessionId: sid };
   } catch (error) {
    if (error?.handled) return { ok: true, status: session.status };
    clearSessionTimers(session);
    session.starting = false;
    if (session.closing) return { ok: false, code: 'closed' };
    const stderr = cleanText(session.stderr, 500);
    const unsupported = !!error?.unsupported || error?.childExit && /unknown (?:command|subcommand)|acp.*(?:not|unknown)|invalid (?:command|subcommand)|unexpected argument|unrecognized/i.test(stderr);
    session.phase = 'dead';
    killOwnChild(session);
    if (unsupported) emitState(session, 'cli_unsupported', { code: 'cli_unsupported', message: SUPPORTED_UPDATE });
    else {
     const classified = rpcError(error);
     if (classified.category === 'auth') emitState(session, 'auth_required', { code: 'auth_required', message: 'Authentication required. Sign in with the official Antigravity CLI, then check again.' });
     else if (classified.category === 'limit') emitState(session, 'limit', { code: 'limit', message: classified.message });
     else emitState(session, 'error', { code: classified.code, message: classified.message || (stderr ? `Antigravity CLI: ${stderr.split('\n').filter(Boolean).pop()}` : 'Antigravity CLI could not be started.') });
    }
    return { ok: true, status: session.status };
   }
  })();
  session.startPromise = start;
  return start;
 }

 function onStderr(session, chunk) {
  const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk || '');
  session.stderr = (session.stderr + text).slice(-opt.maxStderr);
 }

 function protocolFailure(session, message) {
  if (session.closing) return;
  const active = session.activeTurn;
  if (session.starting) {
   clearSessionTimers(session);
   session.starting = false;
   session.phase = 'dead';
   const child = session.child;
   session.child = null;
   killTree(child);
   for (const pending of session.pending.values()) pending.reject(Object.assign(fail(-32099, message), { handled: true }));
   session.pending.clear();
   emitState(session, 'error', { code: 'protocol', message });
   return;
  }
  session.phase = 'dead';
  const child = session.child;
  session.child = null;
  killTree(child);
  if (active) {
   finishTurn(session, { turnId: active.id, error: { category: 'protocol', code: 'protocol', message } });
  } else {
   cancelPermissions(session);
   emitState(session, 'error', { code: 'protocol', message });
  }
  for (const pending of session.pending.values()) pending.reject(Object.assign(fail(-32099, message), { handled: true }));
  session.pending.clear();
 }

 function onStdout(session, child, chunk) {
  if (session.child !== child) return;
  const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk || ''), 'utf8');
  session.stdoutBuffer = Buffer.concat([session.stdoutBuffer, data]);
  for (;;) {
   const at = session.stdoutBuffer.indexOf(0x0a);
   if (at < 0) {
    if (session.stdoutBuffer.length > opt.maxLineBytes) protocolFailure(session, 'Antigravity sent a line larger than the allowed buffer.');
    return;
   }
   const raw = session.stdoutBuffer.subarray(0, at);
   session.stdoutBuffer = session.stdoutBuffer.subarray(at + 1);
   const line = raw.toString('utf8').replace(/\r$/, '');
   if (!line.trim()) continue;
   if (line.length > opt.maxLineBytes) { protocolFailure(session, 'Antigravity sent a line larger than the allowed buffer.'); return; }
   let message;
   try { message = JSON.parse(line); } catch { protocolFailure(session, 'Antigravity sent malformed JSON.'); return; }
   handleMessage(session, child, message);
   if (session.closing) return;
  }
 }

 function respondError(session, child, id, code, message) {
  if (session.child !== child) return;
  try { sendRaw(session, { id, error: { code, message } }); } catch {}
 }

 function respondCancelled(session, child, id) {
  if (session.child !== child) return;
  try { sendRaw(session, { id, result: { outcome: { outcome: 'cancelled' } } }); } catch {}
 }

 function handleMessage(session, child, message) {
  if (!plain(message) || message.jsonrpc !== '2.0') { protocolFailure(session, 'Antigravity sent an invalid JSON-RPC message.'); return; }
  if (typeof message.method === 'string') {
   if (message.id !== undefined && message.id !== null) handleAgentRequest(session, child, message);
   else handleNotification(session, message);
   return;
  }
  if (!('id' in message)) { protocolFailure(session, 'Antigravity sent a JSON-RPC message without a method or id.'); return; }
  const pending = session.pending.get(message.id);
  if (!pending) return; // Late or unknown response: ignored, never applied to a newer turn.
  session.pending.delete(message.id);
  if (message.error !== undefined) pending.reject(message.error);
  else pending.resolve(plain(message.result) ? message.result : {});
 }

 function handleAgentRequest(session, child, message) {
  if (message.method === 'session/request_permission') {
   const params = plain(message.params) ? message.params : {};
   const options = sanitizePermissionOptions(params.options);
   const active = session.activeTurn;
   if (session.closing || session.loading || !active || active.cancelled || !params.sessionId || params.sessionId !== session.sessionId || !options.length) {
    respondCancelled(session, child, message.id);
    return;
   }
   const rawCall = plain(params.toolCall) ? params.toolCall : {};
   const id = cleanText(rawCall.toolCallId, 200);
   const known = id ? session.toolCalls.get(id) : null;
   const toolCall = mergeToolOp(known, { ...rawCall, ...(id ? { toolCallId: id } : {}) });
   if (!toolCall.title && !toolCall.name) toolCall.title = 'Antigravity asks for permission';
   const permissionId = `p${++session.permissionCounter}`;
   const permission = { permissionId, rpcId: message.id, options, turnId: active.id, toolCall };
   session.permissions.set(permissionId, permission);
   emit(session, 'permission', { turnId: active.id, permissionId, toolCall, options });
   emitState(session, 'awaiting_permission', { permissionId });
   return;
  }
  respondError(session, child, message.id, -32601, 'Method not supported');
 }

 function handleNotification(session, message) {
  if (message.method !== 'session/update') return;
  const params = plain(message.params) ? message.params : {};
  if (!session.sessionId || params.sessionId !== session.sessionId) return;
  const update = plain(params.update) ? params.update : null;
  if (!update || typeof update.sessionUpdate !== 'string') return;
  if (session.loading) return; // session/load replays history; the local transcript already owns the visible record.
  if (update.sessionUpdate === 'config_option_update') {
   if (Array.isArray(update.configOptions)) {
    session.configOptions = sanitizeOptions(update.configOptions);
    emit(session, 'options', { configOptions: session.configOptions });
   }
   return;
  }
  const active = session.activeTurn;
  if (!active || session.closing) return;
  const turnId = active.id;
  if (update.sessionUpdate === 'agent_message_chunk') {
   const delta = update.content?.type === 'text' ? cleanText(update.content.text, 200000) : '';
   if (!delta) return;
   active.textLength = (active.textLength || 0) + delta.length;
   if (active.textLength > opt.maxTurnChars) {
    finishTurn(session, { turnId, error: { category: 'protocol', code: 'output_too_large', message: 'Antigravity sent more text than the chat can hold.' } });
    killOwnChild(session);
    return;
   }
   emit(session, 'text', { turnId, delta });
   resetIdle(session);
   return;
  }
  if (update.sessionUpdate === 'agent_thought_chunk') {
   const delta = update.content?.type === 'text' ? cleanText(update.content.text, 200000) : '';
   if (!delta) return;
   active.thoughtLength = (active.thoughtLength || 0) + delta.length;
   if (active.thoughtLength > opt.maxTurnChars) return;
   emit(session, 'thought', { turnId, delta });
   resetIdle(session);
   return;
  }
  if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
   const id = cleanText(update.toolCallId, 200);
   if (!id) return;
   const op = mergeToolOp(session.toolCalls.get(id), update);
   session.toolCalls.set(id, op);
   if (session.toolCalls.size > 200) {
    const oldest = session.toolCalls.keys().next().value;
    if (oldest !== undefined) session.toolCalls.delete(oldest);
   }
   emit(session, 'tool', { turnId, toolCallId: id, op });
   resetIdle(session);
   return;
  }
  if (update.sessionUpdate === 'plan') {
   emit(session, 'plan', { turnId, entries: sanitizePlan(update.entries) });
   resetIdle(session);
  }
  // Other supported or unknown session updates are ignored without disturbing the turn.
 }

 function onChildGone(session, child, info) {
  if (session.child !== child) return;
  session.child = null;
  const wasStarting = session.starting;
  session.loading = false;
  const error = Object.assign(fail(-32099, 'Antigravity CLI stopped'), { childExit: true, exitCode: info?.code, spawnError: info?.error });
  if (session.closing) {
   for (const pending of session.pending.values()) pending.reject(error);
   session.pending.clear();
   return;
  }
  if (wasStarting) {
   for (const pending of session.pending.values()) pending.reject(error);
   session.pending.clear();
   return; // startProcess' catch maps the handshake failure once.
  }
  const active = session.activeTurn;
  session.phase = 'dead';
  if (active) {
   const message = info?.error ? (cleanText(info.error.message, 300) || 'Antigravity CLI stopped.') : 'Antigravity CLI stopped unexpectedly.';
   finishTurn(session, { turnId: active.id, error: { category: 'error', code: 'cli_exited', message } });
  } else {
   cancelPermissions(session);
   if (info?.error) {
    const missing = info.error.code === 'ENOENT' || info.error.code === 'EACCES';
    emitState(session, missing ? 'cli_missing' : 'error', { code: missing ? 'cli_missing' : 'cli_exited', message: cleanText(info.error.message, 300) || 'Antigravity CLI stopped.' });
   } else {
    emitState(session, 'error', { code: 'cli_exited', message: 'Antigravity CLI stopped unexpectedly.' });
   }
  }
  for (const pending of session.pending.values()) pending.reject(Object.assign(fail(-32099, 'Antigravity CLI stopped'), { handled: true }));
  session.pending.clear();
 }

 function finishTurn(session, { turnId, stopReason, error } = {}) {
  const active = session.activeTurn;
  if (!active || (turnId && active.id !== turnId)) return;
  clearTurnTimers(active);
  session.activeTurn = null;
  cancelPermissions(session);
  if (error) {
   emit(session, 'error', { turnId: active.id, code: error.code || 'error', category: error.category || 'error', message: error.message || 'Antigravity request failed.' });
   if (error.category === 'auth') emitState(session, 'auth_required', { code: 'auth_required', message: 'Authentication required. Sign in with the official Antigravity CLI, then check again.' });
   else if (error.category === 'limit') emitState(session, 'limit', { code: 'limit', message: error.message || 'Antigravity limit reached.' });
   else if (error.category === 'session_expired') emitState(session, 'session_expired', { code: 'session_expired', message: error.message || 'The Antigravity session is no longer available.' });
   else emitState(session, 'error', { code: error.code || 'error', message: error.message || 'Antigravity request failed.' });
   return;
  }
  const reason = typeof stopReason === 'string' ? stopReason : 'end_turn';
  emit(session, 'turn_end', { turnId: active.id, stopReason: reason });
  emitState(session, reason === 'cancelled' ? 'stopped' : 'ready');
 }

 function newSession(owner, sender, chatId, cwd) {
  return {
   key: `${owner}|${chatId}`, owner, sender, chatId, cwd,
   child: null, phase: 'idle', status: 'idle', starting: false, closing: false,
   sessionId: '', configOptions: [], capabilities: {}, authMethods: [], loadSession: false,
   nextId: 1, pending: new Map(), activeTurn: null, permissions: new Map(), permissionCounter: 0,
   toolCalls: new Map(), stdoutBuffer: Buffer.alloc(0), stderr: '', handshakeTimer: null, startPromise: null,
  };
 }

 function closeSession(session, { graceful = false } = {}) {
  if (!session) return Promise.resolve();
  if (session.closing) return session.closePromise || Promise.resolve();
  session.closing = true;
  session.starting = false;
  clearSessionTimers(session);
  if (session.activeTurn) clearTurnTimers(session.activeTurn);
  const closePromise = (async () => {
   const child = session.child;
   if (child) {
    if (session.activeTurn && session.sessionId) {
     try { sendRaw(session, { method: 'session/cancel', params: { sessionId: session.sessionId } }); } catch {}
    }
    for (const permission of [...session.permissions.values()]) {
     try { sendRaw(session, { id: permission.rpcId, result: { outcome: { outcome: 'cancelled' } } }); } catch {}
    }
    session.permissions.clear();
    if (graceful && session.sessionId && session.capabilities?.sessionCapabilities?.close) {
     const id = session.nextId++;
     try {
      sendRaw(session, { id, method: 'session/close', params: { sessionId: session.sessionId } });
     } catch {}
     await new Promise(resolve => {
      const timer = setTimeout(resolve, opt.closeGraceMs);
      session.pending.set(id, { resolve: () => { clearTimeout(timer); resolve(); }, reject: () => { clearTimeout(timer); resolve(); }, method: 'session/close' });
     });
    }
    killOwnChild(session);
   }
   session.phase = 'dead';
  })();
  session.closePromise = closePromise;
  return closePromise;
 }

 function findOwned(owner, chatId) {
  return sessions.get(`${owner}|${chatId}`) || null;
 }

 async function open(owner, sender, request = {}) {
  const chatId = typeof request?.chatId === 'string' ? request.chatId : '';
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(chatId)) return { ok: false, code: 'chat_not_found' };
  const rawSessionId = typeof request?.sessionId === 'string' ? request.sessionId.trim() : '';
  const sessionId = rawSessionId && !/[\u0000-\u001f]/.test(rawSessionId) && rawSessionId.length <= 256 ? rawSessionId : '';
  const fresh = request?.fresh === true;
  const retry = request?.retry === true;
  const key = `${owner}|${chatId}`;
  const existing = sessions.get(key);
  if (existing) {
   if (existing.closing) return { ok: false, code: 'busy' };
   if (!fresh && !retry) {
    if (existing.status === 'ready' && existing.child) return { ok: true, status: 'ready', sessionId: existing.sessionId };
    if (existing.startPromise) {
     const reply = await existing.startPromise.catch(() => ({ ok: true, status: existing.status }));
     return { ok: true, status: existing.status, sessionId: existing.sessionId, ...(reply?.code ? { code: reply.code } : {}) };
    }
    if (['cli_missing', 'cli_unsupported', 'auth_required', 'new_session_required', 'session_expired', 'error'].includes(existing.status)) {
     return { ok: true, status: existing.status, sessionId: existing.sessionId };
    }
   }
   if (existing.activeTurn) return { ok: false, code: 'busy' };
   await closeSession(existing);
   sessions.delete(key);
  }
  const folder = await resolveFolder(chatId);
  if (folder.error) return { ok: false, code: folder.error };
  const session = newSession(owner, sender, chatId, folder.cwd);
  sessions.set(key, session);
  session.startPromise = startProcess(session, { wantSessionId: fresh ? '' : sessionId || existing?.sessionId || '' });
  if (typeof sender?.once === 'function') sender.once('destroyed', () => { closeOwner(owner); });
  const reply = await session.startPromise;
  return { ...reply, status: session.status, sessionId: session.sessionId };
 }

 async function prompt(owner, sender, request = {}) {
  const chatId = typeof request?.chatId === 'string' ? request.chatId : '';
  const text = typeof request?.text === 'string' ? request.text : '';
  const turnId = typeof request?.turnId === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(request.turnId) ? request.turnId : `t${Date.now().toString(36)}`;
  if (!chatId || !text.trim() || text.length > opt.maxPromptChars) return { ok: false, code: 'bad_request' };
  const session = findOwned(owner, chatId);
  if (!session || session.closing) return { ok: false, code: 'not_open' };
  if (session.phase !== 'ready' || ['auth_required', 'cli_missing', 'cli_unsupported', 'new_session_required', 'session_expired', 'connecting', 'stopping'].includes(session.status)) {
   return { ok: false, code: 'not_ready', status: session.status };
  }
  if (session.activeTurn) return { ok: false, code: 'busy' };
  const id = session.nextId++;
  const active = { id: turnId, requestId: id, startedAt: Date.now(), cancelled: false, idleTimer: null, cancelTimer: null, textLength: 0, thoughtLength: 0 };
  session.activeTurn = active;
  session.pending.set(id, {
   method: 'session/prompt',
   resolve: result => {
    if (session.activeTurn !== active) return;
    if (!plain(result)) { finishTurn(session, { turnId, error: { category: 'protocol', code: 'protocol', message: 'Antigravity sent an invalid prompt result.' } }); return; }
    finishTurn(session, { turnId, stopReason: result.stopReason });
   },
   reject: error => {
    if (session.closing || session.activeTurn !== active) return;
    const classified = rpcError(error);
    if (classified.category === 'session_expired') finishTurn(session, { turnId, error: { category: 'session_expired', code: 'session_expired', message: classified.message } });
    else finishTurn(session, { turnId, error: classified });
   },
  });
  try {
   sendRaw(session, { id, method: 'session/prompt', params: { sessionId: session.sessionId, prompt: [{ type: 'text', text }] } });
  } catch (error) {
   session.pending.delete(id);
   session.activeTurn = null;
   clearTurnTimers(active);
   const classified = rpcError(error);
   emit(session, 'error', { turnId, code: classified.code, category: classified.category, message: classified.message });
   emitState(session, classified.category === 'auth' ? 'auth_required' : 'error', { code: classified.code, message: classified.message });
   return { ok: false, code: 'write_failed' };
  }
  emitState(session, 'working');
  resetIdle(session);
  return { ok: true, turnId };
 }

 async function setOption(owner, sender, payload = {}) {
  const chatId = typeof payload?.chatId === 'string' ? payload.chatId : '';
  const configId = typeof payload?.configId === 'string' ? payload.configId : '';
  const value = payload?.value;
  if (!chatId || !configId || (typeof value !== 'string' && typeof value !== 'boolean')) return { ok: false, code: 'bad_request' };
  const session = findOwned(owner, chatId);
  if (!session || session.closing || session.phase !== 'ready') return { ok: false, code: 'not_ready' };
  const option = session.configOptions.find(item => item.id === configId);
  if (!option) return { ok: false, code: 'invalid_option' };
  if (option.type !== 'select') return { ok: false, code: 'invalid_option' };
  if (!optionValues(option).includes(value)) return { ok: false, code: 'invalid_value' };
  let result;
  try {
   result = await request(session, 'session/set_config_option', { sessionId: session.sessionId, configId, value });
  } catch (error) {
   const classified = rpcError(error);
   if (classified.category === 'auth') { emitState(session, 'auth_required', { code: 'auth_required', message: classified.message }); }
   return { ok: false, code: classified.code, message: classified.message };
  }
  if (session.closing) return { ok: false, code: 'closed' };
  if (!plain(result) || !Array.isArray(result.configOptions)) {
   emitState(session, 'error', { code: 'protocol', message: 'Antigravity returned an invalid configuration update.' });
   return { ok: false, code: 'protocol' };
  }
  session.configOptions = sanitizeOptions(result.configOptions);
  emit(session, 'options', { configOptions: session.configOptions });
  return { ok: true, configOptions: session.configOptions };
 }

 async function answerPermission(owner, sender, request = {}) {
  const chatId = typeof request?.chatId === 'string' ? request.chatId : '';
  const permissionId = typeof request?.permissionId === 'string' ? request.permissionId : '';
  const decision = request?.decision === 'allow' || request?.decision === 'deny' || request?.decision === 'cancel' ? request.decision : 'cancel';
  const session = findOwned(owner, chatId);
  const permission = session?.permissions.get(permissionId);
  if (!session || !permission || session.closing) return { ok: false, code: 'late' };
  session.permissions.delete(permissionId);
  let outcome;
  if (decision === 'allow') {
   const option = permission.options.find(item => item.kind === 'allow_once');
   outcome = option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' };
  } else if (decision === 'deny') {
   const option = permission.options.find(item => item.kind === 'reject_once') || permission.options.find(item => item.kind === 'reject_always');
   outcome = option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' };
  } else {
   outcome = { outcome: 'cancelled' };
  }
  try { sendRaw(session, { id: permission.rpcId, result: { outcome } }); } catch { return { ok: false, code: 'closed' }; }
  emit(session, 'permission_resolved', { permissionId, decision: outcome.outcome === 'cancelled' ? 'cancel' : decision });
  if (session.activeTurn && !session.permissions.size) emitState(session, 'working');
  else if (!session.activeTurn && session.status === 'awaiting_permission') emitState(session, 'ready');
  return { ok: true };
 }

 async function cancel(owner, sender, request = {}) {
  const chatId = typeof request?.chatId === 'string' ? request.chatId : '';
  const session = findOwned(owner, chatId);
  if (!session || session.closing) return { ok: false, code: 'not_open' };
  const active = session.activeTurn;
  if (!active || active.cancelled) return { ok: true };
  active.cancelled = true;
  cancelPermissions(session);
  emitState(session, 'stopping');
  if (session.sessionId) {
   try { sendRaw(session, { method: 'session/cancel', params: { sessionId: session.sessionId } }); } catch {}
  }
  active.cancelTimer = setTimeout(() => {
   if (session.activeTurn !== active) return;
   finishTurn(session, { turnId: active.id, stopReason: 'cancelled' });
   killOwnChild(session);
  }, opt.cancelGraceMs);
  return { ok: true };
 }

 async function close(owner, sender, request = {}) {
  const chatId = typeof request?.chatId === 'string' ? request.chatId : '';
  const key = `${owner}|${chatId}`;
  const session = sessions.get(key);
  if (!session) return { ok: true };
  sessions.delete(key);
  await closeSession(session, { graceful: true });
  return { ok: true };
 }

 function closeOwner(owner) {
  const list = [];
  for (const [key, session] of [...sessions]) {
   if (session.owner !== owner) continue;
   sessions.delete(key);
   list.push(closeSession(session, { graceful: false }));
  }
  return Promise.allSettled(list);
 }

 function closeAll() {
  const list = [];
  for (const [key, session] of [...sessions]) {
   sessions.delete(key);
   list.push(closeSession(session, { graceful: false }));
  }
  return Promise.allSettled(list);
 }

 return { open, prompt, setOption, answerPermission, cancel, close, closeOwner, closeAll };
}

function register({ ipcMain, fromApp, readIndex, chatsDir, version }) {
 const manager = createManager({ readIndex, chatsDir, version });
 const owned = new Set();
 const guard = (fn) => async (event, request) => {
  if (!fromApp(event)) return { ok: false, code: 'not_allowed' };
  const owner = event.sender.id;
  if (!owned.has(owner) && typeof event.sender.once === 'function') {
   owned.add(owner);
   event.sender.once('destroyed', () => { owned.delete(owner); manager.closeOwner(owner); });
  }
  try {
   return await fn(owner, event.sender, plain(request) ? request : {});
  } catch {
   return { ok: false, code: 'error' };
  }
 };
 ipcMain.handle('antigravity:status', event => fromApp(event) ? { installed: !!findCli({ env: process.env, platform: process.platform, home: os.homedir() }) } : { installed: false });
 ipcMain.handle('antigravity:open', guard(manager.open));
 ipcMain.handle('antigravity:prompt', guard(manager.prompt));
 ipcMain.handle('antigravity:set-option', guard(manager.setOption));
 ipcMain.handle('antigravity:answer-permission', guard(manager.answerPermission));
 ipcMain.handle('antigravity:cancel', guard(manager.cancel));
 ipcMain.handle('antigravity:close', guard(manager.close));
 return manager;
}

module.exports = { findCli, scrubEnv, sanitizeOptions, createManager, register };
