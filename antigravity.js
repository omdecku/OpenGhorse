(() => {
'use strict';

// Renderer side of the Antigravity runtime: it only turns the public ACP data the main process relays into native
// OpenGhost controls and transcript rows. It never chooses a provider or calls the model bridge, never sends chat
// history and never handles a token.
const PLAIN_SAFE_KINDS = new Set(['read', 'edit', 'delete', 'move', 'search', 'execute', 'think', 'fetch', 'switch_mode', 'other']);
const PLAIN_STATUSES = new Set(['pending', 'in_progress', 'completed', 'failed']);
const MAX_DIFF_ROWS = 120;

const text = (value, max = 500) => typeof value === 'string' ? value.slice(0, max) : '';
const bool = value => value === true;

function normalizeOptions(raw) {
 const out = [];
 if (!Array.isArray(raw)) return out;
 for (const item of raw.slice(0, 64)) {
  if (!item || typeof item !== 'object') continue;
  const id = text(item.id, 120).trim();
  if (!id || out.some(option => option.id === id)) continue;
  const name = (text(item.name, 200).trim() || id);
  const type = item.type === 'select' ? 'select' : item.type === 'boolean' ? 'boolean' : 'unknown';
  const category = text(item.category, 60);
  const description = text(item.description, 500);
  const currentValue = typeof item.currentValue === 'string' || typeof item.currentValue === 'boolean' ? item.currentValue : '';
  const choices = [];
  const addChoice = (entry, group = '') => {
   if (!entry || typeof entry !== 'object') return;
   const value = text(entry.value, 200);
   if (!value || choices.some(choice => choice.value === value)) return;
   choices.push({
    value,
    name: text(entry.name, 200).trim() || value,
    description: text(entry.description, 300),
    group: text(group, 120),
   });
  };
  for (const entry of Array.isArray(item.options) ? item.options.slice(0, 200) : []) {
   if (!entry || typeof entry !== 'object') continue;
   if (Array.isArray(entry.options)) {
    const group = text(entry.name, 120).trim() || text(entry.group, 120);
    for (const sub of entry.options.slice(0, 200)) addChoice(sub, group);
   } else addChoice(entry);
  }
  const selectable = type === 'select' && choices.length > 0 && typeof currentValue === 'string' && choices.some(choice => choice.value === currentValue);
  out.push({ id, name, description, category, type, currentValue, choices, readOnly: !selectable });
 }
 return out;
}

function optionChoices(option) {
 return Array.isArray(option?.choices) ? option.choices : [];
}

// What the permission card shows about the agent's own tool call. `options` stays the real list from the agent; the
// renderer never invents an option id, and selecting a remembered "always" variant is never automatic.
function describePermission(toolCall, options) {
 const call = toolCall && typeof toolCall === 'object' ? toolCall : {};
 const list = Array.isArray(options) ? options.filter(item => item && typeof item === 'object' && typeof item.optionId === 'string' && item.optionId && typeof item.name === 'string').slice(0, 16) : [];
 const allowOnce = list.find(item => item.kind === 'allow_once') || null;
 const reject = list.find(item => item.kind === 'reject_once') || list.find(item => item.kind === 'reject_always') || null;
 const kindName = PLAIN_SAFE_KINDS.has(call.kind) ? call.kind : 'other';
 const kind = kindName === 'execute' ? 'command' : kindName === 'fetch' ? 'web' : ['edit', 'delete', 'move', 'read', 'search'].includes(kindName) ? 'file' : 'command';
 const effect = kindName === 'delete' ? 'delete' : kindName === 'edit' || kindName === 'move' ? 'change' : kindName === 'fetch' ? 'online' : ['read', 'search', 'think'].includes(kindName) ? 'read' : 'run';
 const title = text(call.title, 240).trim() || text(call.name, 120).trim() || I18n.t('ag.permission.title');
 const places = [];
 const addPlace = path => {
  const clean = text(path, 1000).trim();
  if (!clean || places.some(place => place.label === clean) || places.length >= 3) return;
  places.push({ kind: 'file', label: clean, title: clean });
 };
 for (const location of Array.isArray(call.locations) ? call.locations.slice(0, 5) : []) addPlace(location?.path);
 let code = '';
 if (typeof call.rawInput?.command === 'string') code = call.rawInput.command;
 else if (typeof call.rawInput?.cmd === 'string') code = call.rawInput.cmd;
 else if (typeof call.rawInput === 'string') code = call.rawInput;
 const removed = [], added = [];
 for (const item of Array.isArray(call.content) ? call.content.slice(0, 10) : []) {
  if (!item || typeof item !== 'object' || item.type !== 'diff') continue;
  addPlace(item.path);
  if (typeof item.oldText === 'string' && item.oldText) removed.push(item.oldText);
  if (typeof item.newText === 'string' && item.newText) added.push(item.newText);
  if (!code && typeof item.newText === 'string') code = '';
 }
 const reveal = code ? 'command' : (removed.length || added.length ? 'changes' : '');
 return {
  info: {
   kind,
   effect,
   title,
   places,
   code,
   removed: removed.join('\n'),
   added: added.join('\n'),
   reveal,
   allowLabel: I18n.t('ag.permission.allowOnce'),
   denyLabel: I18n.t('ag.permission.denyOnce'),
   allowable: !!allowOnce,
  },
  allowOptionId: allowOnce?.optionId || '',
  rejectOptionId: reject?.optionId || '',
  options: list,
 };
}

function statusOf(ag) {
 const status = typeof ag?.status === 'string' ? ag.status : 'idle';
 const keys = {
  idle: 'ag.status.idle',
  connecting: 'ag.status.connecting',
  ready: 'ag.status.ready',
  working: 'ag.status.working',
  awaiting_permission: 'ag.status.awaiting',
  stopping: 'ag.status.stopping',
  stopped: 'ag.status.stopped',
  limit: 'ag.status.limit',
  error: 'ag.status.error',
  cli_missing: 'ag.status.cliMissing',
  cli_unsupported: 'ag.status.cliUnsupported',
  auth_required: 'ag.status.authRequired',
  new_session_required: 'ag.status.newSession',
  session_expired: 'ag.status.expired',
 };
 return {
  status,
  text: I18n.t(keys[status] || keys.idle),
  detail: text(ag?.message, 500),
  action: ['cli_missing', 'auth_required', 'error'].includes(status) ? 'retry'
   : ['new_session_required', 'session_expired'].includes(status) ? 'fresh'
   : status === 'cli_unsupported' ? 'help' : '',
 };
}

function canSend(ag) {
 return ['ready', 'limit', 'stopped'].includes(ag?.status || 'idle');
}

function acceptEvent(ag, data) {
 if (!data || typeof data !== 'object' || typeof data.seq !== 'number' || !Number.isFinite(data.seq)) return false;
 if (data.seq <= (ag.seq || 0)) return false;
 ag.seq = data.seq;
 return true;
}

function sanitizeOp(op) {
 const out = {};
 const id = text(op?.toolCallId, 200);
 if (id) out.toolCallId = id;
 if (typeof op?.title === 'string') out.title = text(op.title, 300);
 if (typeof op?.name === 'string') out.name = text(op.name, 100);
 if (typeof op?.kind === 'string') out.kind = text(op.kind, 40);
 if (typeof op?.status === 'string') out.status = PLAIN_STATUSES.has(op.status) ? op.status : 'pending';
 if (Array.isArray(op?.locations)) out.locations = op.locations.slice(0, 5).filter(item => item && typeof item.path === 'string').map(item => ({ path: text(item.path, 1000), ...(Number.isInteger(item.line) && item.line > 0 ? { line: item.line } : {}) }));
 if (Array.isArray(op?.content)) {
  out.content = [];
  for (const item of op.content.slice(0, 10)) {
   if (!item || typeof item !== 'object') continue;
   if (item.type === 'diff') out.content.push({ type: 'diff', path: text(item.path, 1000), oldText: text(item.oldText, 20000), newText: text(item.newText, 20000) });
   else if (item.type === 'content' && item.content?.type === 'text') out.content.push({ type: 'content', content: { type: 'text', text: text(item.content.text, 8000) } });
  }
 }
 if (op?.rawInput && typeof op.rawInput === 'object') {
  const raw = {};
  for (const key of ['command', 'cmd', 'path', 'description', 'cwd', 'url', 'query']) if (typeof op.rawInput[key] === 'string') raw[key] = text(op.rawInput[key], 4000);
  if (Object.keys(raw).length) out.rawInput = raw;
 }
 return out;
}

function applyToolOp(entry, op) {
 const clean = sanitizeOp(op);
 if (!clean.toolCallId) return null;
 entry.agOps ||= [];
 const at = entry.agOps.findIndex(item => item.toolCallId === clean.toolCallId);
 const next = { ...(at >= 0 ? entry.agOps[at] : {}), ...clean };
 if (at >= 0) entry.agOps[at] = next;
 else entry.agOps.push(next);
 if (entry.agOps.length > 200) entry.agOps.shift();
 return next;
}

// A compact line diff for the operation card. Only text nodes are made from these rows; agent data is never HTML.
function diffRows(was, now, limit = MAX_DIFF_ROWS) {
 const a = String(was || '').replace(/\r\n?/g, '\n').split('\n');
 const b = String(now || '').replace(/\r\n?/g, '\n').split('\n');
 const out = [];
 const n = a.length, m = b.length;
 if (n * m > 250000) {
  for (const line of a) out.push({ kind: 'del', text: line });
  for (const line of b) out.push({ kind: 'add', text: line });
  return out.slice(0, limit);
 }
 const table = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
 for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
 let i = 0, j = 0;
 while (i < n || j < m) {
  if (i < n && j < m && a[i] === b[j]) { out.push({ kind: 'same', text: a[i] }); i++; j++; }
  else if (j < m && (i === n || table[i][j + 1] >= table[i + 1][j])) out.push({ kind: 'add', text: b[j++] });
  else out.push({ kind: 'del', text: a[i++] });
  if (out.length >= limit) break;
 }
 return out;
}

function opStatusLabel(status) {
 const key = `ag.op.${PLAIN_STATUSES.has(status) ? status : 'pending'}`;
 return I18n.t(key);
}

// Builds the operation, plan and thought block for one assistant entry. Rebuilt from the entry's plain data, with
// textContent everywhere, so untrusted agent strings cannot become markup.
function extras(entry) {
 const root = document.createElement('div');
 root.className = 'ag-extras';
 const render = () => {
  const nodes = [];
  if (entry.agThought && typeof entry.agThought === 'string') {
   const details = document.createElement('details');
   details.className = 'ag-thought';
   const summary = document.createElement('summary');
   summary.textContent = I18n.t('ag.thought');
   const body = document.createElement('div');
   body.className = 'ag-thought-text';
   body.textContent = entry.agThought;
   details.append(summary, body);
   nodes.push(details);
  }
  if (Array.isArray(entry.agPlan) && entry.agPlan.length) {
   const plan = document.createElement('div');
   plan.className = 'ag-plan';
   plan.setAttribute('role', 'group');
   plan.setAttribute('aria-label', I18n.t('ag.plan'));
   for (const item of entry.agPlan) {
    const row = document.createElement('div');
    const status = ['completed', 'in_progress', 'pending'].includes(item.status) ? item.status : 'pending';
    row.className = `ag-plan-row is-${status}`;
    const dot = document.createElement('span');
    dot.className = 'ag-plan-dot';
    dot.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = item.content || '';
    row.append(dot, label);
    plan.append(row);
   }
   nodes.push(plan);
  }
  if (Array.isArray(entry.agOps) && entry.agOps.length) {
   const list = document.createElement('div');
   list.className = 'ag-ops';
   list.setAttribute('role', 'group');
   list.setAttribute('aria-label', I18n.t('ag.ops'));
   for (const op of entry.agOps) {
    const row = document.createElement('div');
    const status = PLAIN_STATUSES.has(op.status) ? op.status : 'pending';
    row.className = `ag-op is-${status}`;
    row.dataset.op = op.toolCallId || '';
    const head = document.createElement('div');
    head.className = 'ag-op-head';
    const dot = document.createElement('span');
    dot.className = 'ag-op-dot';
    dot.setAttribute('aria-hidden', 'true');
    const title = document.createElement('span');
    title.className = 'ag-op-title';
    title.textContent = op.title || op.name || I18n.t('ag.op');
    const state = document.createElement('span');
    state.className = 'ag-op-state';
    state.textContent = opStatusLabel(status);
    head.append(dot, title, state);
    row.append(head);
    const paths = Array.isArray(op.locations) ? op.locations.map(item => item.path).filter(Boolean) : [];
    if (paths.length) {
     const line = document.createElement('div');
     line.className = 'ag-op-paths';
     line.textContent = paths.join('\n');
     row.append(line);
    }
    const command = typeof op.rawInput?.command === 'string' ? op.rawInput.command : typeof op.rawInput?.cmd === 'string' ? op.rawInput.cmd : '';
    if (command) {
     const pre = document.createElement('pre');
     pre.className = 'ag-op-code';
     pre.textContent = command;
     row.append(pre);
    }
    const content = Array.isArray(op.content) ? op.content : [];
    for (const item of content) {
     if (item?.type === 'content' && item.content?.text) {
      const pre = document.createElement('pre');
      pre.className = 'ag-op-code is-output';
      pre.textContent = item.content.text;
      row.append(pre);
     } else if (item?.type === 'diff') {
      const box = document.createElement('div');
      box.className = 'ag-diff';
      if (item.path) {
       const file = document.createElement('div');
       file.className = 'ag-diff-file';
       file.textContent = item.path;
       box.append(file);
      }
      const rows = diffRows(item.oldText, item.newText);
      const shown = Array.isArray(rows) ? rows : [];
      for (const line of shown) {
       const div = document.createElement('div');
       div.className = `ag-diff-line is-${line.kind}`;
       div.textContent = `${line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '} ${line.text}`;
       box.append(div);
      }
      if (shown.length >= MAX_DIFF_ROWS && (String(item.oldText || '').split('\n').length + String(item.newText || '').split('\n').length > MAX_DIFF_ROWS)) {
       const more = document.createElement('div');
       more.className = 'ag-diff-more';
       more.textContent = I18n.t('ag.diff.more');
       box.append(more);
      }
      row.append(box);
     }
    }
    list.append(row);
   }
   nodes.push(list);
  }
  root.replaceChildren(...nodes);
  root.hidden = !nodes.length;
 };
 render();
 return { el: root, render };
}

function createController(chat) {
 const bridge = window.openghost?.antigravity || null;
 if (bridge?.onEvent) bridge.onEvent(data => { try { chat?.onAntigravityEvent?.(data); } catch {} });
 const call = (name, payload) => {
  if (!bridge || typeof bridge[name] !== 'function') return Promise.resolve({ ok: false, code: 'unavailable' });
  try { return Promise.resolve(bridge[name](payload)).catch(error => ({ ok: false, code: 'ipc', message: text(error?.message, 300) })); }
  catch (error) { return Promise.resolve({ ok: false, code: 'ipc', message: text(error?.message, 300) }); }
 };
 return {
  available: !!bridge,
  status: () => call('status', undefined),
  open(chatId, options = {}) {
   const request = { chatId };
   if (typeof options.sessionId === 'string' && options.sessionId) request.sessionId = options.sessionId;
   if (options.fresh === true) request.fresh = true;
   if (options.retry === true) request.retry = true;
   return call('open', request);
  },
  prompt(chatId, promptText, turnId) { return call('prompt', { chatId, text: String(promptText ?? ''), turnId }); },
  setOption(chatId, configId, value) { return call('setOption', { chatId, configId, value }); },
  answerPermission(chatId, permissionId, decision) { return call('answerPermission', { chatId, permissionId, decision }); },
  cancel(chatId) { return call('cancel', { chatId }); },
  close(chatId) { return call('close', { chatId }); },
 };
}

function syncInterface(chat) {
 const main = chat?.main;
 if (!main || typeof main.querySelector !== 'function') return;
 const conv = chat.active;
 const on = !!chat.isAntigravity?.(conv);
 const ag = on && chat.agState ? chat.agState(conv) : null;
 main.classList.toggle('is-antigravity', on);

 const offer = main.querySelector('.ag-offer');
 if (offer) {
  const input = main.querySelector('.composer-input');
  const files = main.querySelector('.attachments-row');
  const ws = window.workspaceMode?.mode || 'ghost';
  const desktop = !!window.openghost?.desktop || !!window.openghost?.antigravity;
  const show = !on && !!chat.isDraft && !(input?.value || '').trim() && !(files?.childElementCount || 0) && !window.openghost?.quick && ws !== 'chat' && desktop;
  offer.hidden = !show;
 }

 const statusEl = main.querySelector('.ag-status');
 if (statusEl) {
  statusEl.hidden = !on;
  if (on && ag) {
   const state = statusOf(ag);
   let detail = state.detail;
   if (ag.pendingOption) detail = I18n.t('ag.status.connecting');
   if (!detail) {
    if (state.status === 'auth_required') detail = I18n.t('ag.login.hint');
    else if (state.status === 'cli_missing') detail = I18n.t('ag.cliMissing.hint');
    else if (state.status === 'cli_unsupported') detail = I18n.t('ag.cliUnsupported.hint');
    else if (state.status === 'new_session_required' || state.status === 'session_expired') detail = I18n.t('ag.newSession.hint');
   }
   statusEl.dataset.state = state.status;
   const label = statusEl.querySelector('.ag-status-text');
   const words = `${state.text}${detail ? ` — ${detail}` : ''}`;
   if (label && label.textContent !== words) label.textContent = words;
   statusEl.setAttribute('aria-label', `${I18n.t('ag.name')}: ${words}`);
   statusEl.title = [I18n.t('ag.name'), detail, I18n.t('ag.note.plan')].filter(Boolean).join('\n');
   const action = statusEl.querySelector('.ag-status-action');
   if (action) {
    const mode = state.action;
    const usable = mode === 'fresh' || mode === 'retry';
    action.hidden = !usable || !!ag.pendingOption;
    action.dataset.action = usable ? mode : '';
    action.textContent = mode === 'fresh' ? I18n.t('ag.action.fresh') : mode === 'retry' ? I18n.t('ag.action.retry') : '';
    action.onclick = mode === 'fresh' ? () => chat.agNewSession?.() : mode === 'retry' ? () => chat.agRecheck?.() : null;
   }
  }
 }

 const config = main.querySelector('.ag-config');
 if (config) {
  config.hidden = !on || !(ag?.options?.length);
  if (on && ag) {
   const options = Array.isArray(ag.options) ? ag.options : [];
   const disabled = !!ag.pendingOption || !['ready', 'working', 'awaiting_permission', 'limit', 'stopped'].includes(ag.status);
   const sig = JSON.stringify({ options, disabled, pending: ag.pendingOption || '' });
   if (config.__sig !== sig) {
    config.__sig = sig;
    const nodes = [];
    for (const option of options) {
     const wrap = document.createElement('label');
     wrap.className = `ag-option${option.readOnly ? ' is-readonly' : ''}`;
     const name = document.createElement('span');
     name.className = 'ag-option-name';
     name.textContent = option.name;
     wrap.append(name);
     if (option.readOnly || option.type !== 'select') {
      const value = document.createElement('span');
      value.className = 'ag-option-value';
      const current = typeof option.currentValue === 'boolean' ? String(option.currentValue) : (optionChoices(option).find(choice => choice.value === option.currentValue)?.name || String(option.currentValue ?? ''));
      value.textContent = current;
      wrap.append(value);
     } else {
      const select = document.createElement('select');
      select.className = 'ag-option-select';
      select.dataset.configId = option.id;
      select.setAttribute('aria-label', option.name);
      select.disabled = disabled;
      let currentGroup = null, groupEl = null;
      for (const choice of option.choices) {
       let target = select;
       if (choice.group) {
        if (choice.group !== currentGroup) {
         currentGroup = choice.group;
         groupEl = document.createElement('optgroup');
         groupEl.label = choice.group;
         select.append(groupEl);
        }
        target = groupEl;
       }
       const opt = document.createElement('option');
       opt.value = choice.value;
       opt.textContent = choice.name;
       target.append(opt);
      }
      select.value = option.currentValue;
      wrap.append(select);
     }
     nodes.push(wrap);
    }
    config.replaceChildren(...nodes);
    config.onchange = event => {
     const select = event.target.closest?.('.ag-option-select');
     if (!select || select.disabled) return;
     chat.agSetOption?.(select.dataset.configId, select.value);
    };
   }
  }
 }

 const add = main.querySelector('.composer-add');
 if (add) {
  if (add.hasAttribute('disabled') !== on) add.toggleAttribute('disabled', on);
  add.setAttribute('aria-disabled', String(on));
  add.tabIndex = on ? -1 : 0;
  add.title = on ? I18n.t('ag.attachments.disabled') : '';
  add.setAttribute('aria-label', I18n.t(on ? 'ag.attachments.disabled' : 'attach.add'));
 }
}

window.Antigravity = {
 normalizeOptions,
 optionChoices,
 describePermission,
 statusOf,
 canSend,
 acceptEvent,
 sanitizeOp,
 applyToolOp,
 diffRows,
 extras,
 syncInterface,
 createController,
};
})();
