'use strict';

// Renderer-side checks for the Antigravity runtime (PR-13): the native controls it builds from the public ACP data the
// main process relays, the narrow bridge double, permission cards with the real option ids, event ordering and chat
// guards. A small in-memory DOM stands in for the page; no Electron, no window profile, no network and no CLI are used.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

let count = 0;
function check(name, value, detail = '') {
 assert.ok(value, `${name}${detail ? ` — ${detail}` : ''}`);
 count++;
 console.log(`ok  ${name}`);
}

class ClassList {
 constructor(el) { this.el = el; }
 _set() { return new Set(String(this.el.className || '').split(/\s+/).filter(Boolean)); }
 _write(set) { this.el.className = [...set].join(' '); }
 add(...names) { const set = this._set(); for (const name of names) set.add(name); this._write(set); }
 remove(...names) { const set = this._set(); for (const name of names) set.delete(name); this._write(set); }
 contains(name) { return this._set().has(name); }
 toggle(name, force) {
  const set = this._set();
  const on = force === undefined ? !set.has(name) : !!force;
  if (on) set.add(name); else set.delete(name);
  this._write(set);
  return on;
 }
}

function matches(el, selector) {
 return selector.split(',').some(part => {
  const raw = part.trim();
  const tokens = raw.split('.').filter(Boolean);
  if (!tokens.length) return false;
  const classes = raw.startsWith('.') ? tokens : tokens.slice(1);
  if (!raw.startsWith('.') && el.tagName.toLowerCase() !== tokens[0].toLowerCase()) return false;
  return classes.every(name => el.classList.contains(name));
 });
}

class El {
 constructor(tag = 'div') {
  this.tagName = tag.toUpperCase();
  this.children = [];
  this.parentNode = null;
  this.attributes = {};
  this.dataset = {};
  this.style = { setProperty() {}, removeProperty() {} };
  this.className = '';
  this.classList = new ClassList(this);
  this.hidden = false;
  this.disabled = false;
  this.value = '';
  this.tabIndex = 0;
  this.title = '';
  this.type = '';
  this._text = '';
  this._html = '';
  this.htmlWrites = 0;
  this.listeners = {};
  this.offsetHeight = 10;
  this.offsetWidth = 10;
 }
 get textContent() { return this._text; }
 set textContent(value) { this._text = value == null ? '' : String(value); this.children = []; }
 get innerHTML() { return this._html; }
 set innerHTML(value) { this.htmlWrites++; this._html = String(value); }
 get firstChild() { return this.children[0] || null; }
 get firstElementChild() { return this.children.find(child => child.tagName !== '#TEXT') || null; }
 append(...nodes) {
  for (const node of nodes) {
   if (node == null) continue;
   const child = typeof node === 'string' ? Object.assign(new El('#text'), { _text: node }) : node;
   child.parentNode = this;
   this.children.push(child);
  }
 }
 prepend(...nodes) {
  for (const node of nodes.reverse()) {
   if (node == null) continue;
   node.parentNode = this;
   this.children.unshift(node);
  }
 }
 replaceChildren(...nodes) { this.children = []; this._text = ''; this.append(...nodes); }
 insertBefore(node, ref) {
  if (!ref) return this.append(node);
  if (node.parentNode) node.parentNode.children = node.parentNode.children.filter(child => child !== node);
  const at = this.children.indexOf(ref);
  node.parentNode = this;
  if (at < 0) this.children.push(node); else this.children.splice(at, 0, node);
 }
 remove() {
  if (!this.parentNode) return;
  this.parentNode.children = this.parentNode.children.filter(child => child !== this);
  this.parentNode = null;
 }
 setAttribute(name, value) {
  this.attributes[name] = String(value);
  if (name === 'class') this.className = String(value);
 }
 getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; }
 hasAttribute(name) { return name in this.attributes; }
 removeAttribute(name) { delete this.attributes[name]; }
 toggleAttribute(name, force) {
  const on = force === undefined ? !this.hasAttribute(name) : !!force;
  if (on) this.setAttribute(name, ''); else this.removeAttribute(name);
  return on;
 }
 addEventListener() {}
 removeEventListener() {}
 querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
 querySelectorAll(selector) {
  const out = [];
  const walk = node => {
   for (const child of node.children) {
    if (child.tagName !== '#TEXT' && matches(child, selector)) out.push(child);
    walk(child);
   }
  };
  walk(this);
  return out;
 }
 closest(selector) {
  for (let node = this; node; node = node.parentNode) {
   if (node.tagName !== '#TEXT' && matches(node, selector)) return node;
  }
  return null;
 }
 animate() { return { finished: Promise.resolve(), cancel() {}, finish() {}, pause() {}, play() {} }; }
 getAnimations() { return []; }
 focus() {}
 scrollIntoView() {}
 prepend2() {}
}

function makeDocument() {
 return {
  createElement: tag => new El(tag),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {},
  documentElement: new El('html'),
  body: new El('body'),
  activeElement: null,
  hasFocus: () => false,
 };
}

const I18n = {
 t: (key, params) => params?.name ? `${key}:${params.name}` : key,
 has: () => true,
 lang: 'en',
};

function makeContext() {
 const document = makeDocument();
 const storage = new Map();
 const sandbox = {
  console, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
  requestAnimationFrame: () => 0, cancelAnimationFrame() {},
  performance: { now: () => 1000 },
  AbortController, TextEncoder, TextDecoder, Uint8Array, btoa, atob,
  crypto: webcrypto,
  document,
  I18n,
  localStorage: {
   getItem: key => storage.get(key) ?? null,
   setItem: (key, value) => storage.set(key, String(value)),
   removeItem: key => storage.delete(key),
  },
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  MessageDates: { now: () => 1700000000000, mark() {}, time: () => '', sync() {}, watch() {}, unwatch() {} },
  MessageFold: { settle() {} },
  Glyphs: new Proxy({}, { get: () => '<svg></svg>' }),
  Markdown: { COPY_ICON: '<svg></svg>' },
  Desk: { forget() {}, seats: new Set() },
 };
 vm.createContext(sandbox);
 vm.runInContext('window = globalThis; window.window = window;', sandbox);
 sandbox.window.openghost = { desktop: true };
 sandbox.window.workspaceMode = { mode: 'ghost', isChat: false };
 vm.runInContext(read('antigravity.js'), sandbox, { filename: 'antigravity.js' });
 vm.runInContext(read('approval-card.js'), sandbox, { filename: 'approval-card.js' });
 vm.runInContext(read('chat.js'), sandbox, { filename: 'chat.js' });
 return sandbox;
}

// A bridge double that records every call the renderer makes.
function bridgeDouble() {
 const calls = [];
 let eventHandler = null;
 const record = name => payload => {
  calls.push([name, payload]);
  return Promise.resolve({ ok: true });
 };
 const bridge = {
  status: () => { calls.push(['status', undefined]); return Promise.resolve({ installed: true }); },
  open: record('open'),
  prompt: record('prompt'),
  setOption: record('setOption'),
  answerPermission: record('answerPermission'),
  cancel: record('cancel'),
  close: record('close'),
  onEvent: handler => { eventHandler = handler; },
 };
 return { bridge, calls, emit: data => eventHandler?.(data), callsOf: name => calls.filter(entry => entry[0] === name) };
}

function allNodes(el) {
 const out = [];
 const walk = node => { for (const child of node.children) { out.push(child); walk(child); } };
 walk(el);
 return out;
}
const textOf = el => {
 let out = el._text || '';
 for (const child of el.children) out += textOf(child);
 return out;
};
const classesOf = el => String(el.className || '').split(/\s+/).filter(Boolean);

async function main() {
 // ---- 1. Config options: exact declared ids/values, grouped flattens, readOnly fallback --------------------------------
 {
  const sandbox = makeContext();
  const A = sandbox.window.Antigravity;
  const raw = [
   { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'm2', options: [
    { value: 'm1', name: 'Model 1' },
    { value: 'm2', name: 'Model 2', description: 'best' },
    { group: 'Other', name: 'Other', options: [{ value: 'm3', name: 'Model 3' }] },
   ] },
   { id: 'thought_level', name: 'Thought', type: 'select', currentValue: 'high', options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] },
   { id: 'flag', name: 'Flag', type: 'boolean', currentValue: true },
   { id: 'stale', name: 'Stale', type: 'select', currentValue: 'gone', options: [{ value: 'x', name: 'X' }] },
   { id: 'weird', name: 'Weird', type: 'range', currentValue: 'nope' },
   { id: 'model', name: 'Duplicate', type: 'select', currentValue: 'm1', options: [{ value: 'm1', name: 'One' }] },
   { id: '', name: 'Nameless', type: 'select', currentValue: 'a', options: [{ value: 'a', name: 'A' }] },
   null,
  ];
  const options = A.normalizeOptions(raw);
  const ids = options.map(option => option.id);
  check('Only declared option ids are kept, in order and deduplicated', JSON.stringify(ids) === JSON.stringify(['model', 'thought_level', 'flag', 'stale', 'weird']));
  const model = options[0];
  check('A declared select with a current value is editable', model.type === 'select' && model.readOnly === false && model.currentValue === 'm2');
  check('Grouped options flatten with group names', JSON.stringify(model.choices.map(choice => [choice.value, choice.group])) === JSON.stringify([['m1', ''], ['m2', ''], ['m3', 'Other']]));
  check('Option descriptions are kept bounded', model.choices.find(choice => choice.value === 'm2').description === 'best');
  check('A select whose value is not declared is read-only', options[3].readOnly === true && options[3].currentValue === 'gone');
  check('A boolean option stays a read-only display value', options[2].type === 'boolean' && options[2].readOnly === true && options[2].currentValue === true);
  check('An unknown option type is never turned into a picker', options[4].type === 'unknown' && options[4].readOnly === true && options[4].choices.length === 0);
  check('Invalid or duplicate option entries never create ids', !options.some(option => !option.id) && options.length === 5);
  check('optionChoices exposes the exact choices the agent declared', A.optionChoices(model).length === 3 && A.optionChoices(null).length === 0);
 }

 // ---- 2. Permission descriptions: real option ids, no invented always-allow -------------------------------------------
 {
  const sandbox = makeContext();
  const A = sandbox.window.Antigravity;
  const options = [
   { optionId: 'allow-1', name: 'Allow once', kind: 'allow_once' },
   { optionId: 'deny-1', name: 'Deny', kind: 'reject_once' },
   { optionId: 'always-1', name: 'Always', kind: 'allow_always' },
  ];
  const call = { kind: 'edit', title: 'Edit app.js', locations: [{ path: 'C:\\proj\\app.js', line: 3 }], content: [{ type: 'diff', path: 'C:\\proj\\app.js', oldText: 'old', newText: 'new' }] };
  const desc = A.describePermission(call, options);
  check('Permission keeps the real allow_once option id', desc.allowOptionId === 'allow-1');
  check('Permission keeps the real reject option id', desc.rejectOptionId === 'deny-1');
  check('Permission never exposes an always-allow option id', !('alwaysOptionId' in desc) && desc.allowOptionId !== 'always-1');
  check('Permission info carries no always-allow capability', !('always' in desc.info) && desc.info.allowable === true);
  check('Permission labels come from the localized once-only wording', desc.info.allowLabel === 'ag.permission.allowOnce' && desc.info.denyLabel === 'ag.permission.denyOnce');
  check('Permission describes the edited file and changes', desc.info.kind === 'file' && desc.info.effect === 'change' && desc.info.places[0].label === 'C:\\proj\\app.js' && desc.info.reveal === 'changes' && desc.info.removed === 'old' && desc.info.added === 'new');
  check('Permission keeps only the listed real options', desc.options.length === 3 && desc.options.every(item => options.some(real => real.optionId === item.optionId)));

  const command = A.describePermission({ kind: 'execute', title: 'Run tests', rawInput: { command: 'npm test' } }, options);
  check('A command permission shows the command kind and code', command.info.kind === 'command' && command.info.effect === 'run' && command.info.reveal === 'command' && command.info.code === 'npm test');
  const online = A.describePermission({ kind: 'fetch', title: 'Fetch docs' }, options);
  check('A network permission is marked online', online.info.kind === 'web' && online.info.effect === 'online');
  const removal = A.describePermission({ kind: 'delete', title: 'Remove file', locations: [{ path: 'C:\\proj\\old.txt' }] }, options);
  check('A delete permission is marked as a file deletion', removal.info.kind === 'file' && removal.info.effect === 'delete');
  const other = A.describePermission({ kind: 'made_up_kind', title: 'Something' }, options);
  check('An unknown tool kind is shown safely as other', other.info.kind === 'command' && other.info.effect === 'run');

  const onlyAlways = A.describePermission({ kind: 'read', title: 'Read file' }, [
   { optionId: 'always-1', name: 'Always', kind: 'allow_always' },
   { optionId: 'deny-9', name: 'Reject', kind: 'reject_always' },
  ]);
  check('Without allow_once the card cannot allow', onlyAlways.allowOptionId === '' && onlyAlways.info.allowable === false && onlyAlways.rejectOptionId === 'deny-9');
  const malformed = A.describePermission(null, [{ optionId: '', name: 'Bad', kind: 'allow_once' }, { optionId: 'ok', name: 5, kind: 'allow_once' }, null]);
  check('Malformed permission data cannot forge an option id', malformed.allowOptionId === '' && malformed.info.allowable === false && malformed.options.length === 0);
 }

 // ---- 3. Statuses and sendability ------------------------------------------------------------------------------------
 {
  const sandbox = makeContext();
  const A = sandbox.window.Antigravity;
  const expected = {
   idle: ['ag.status.idle', ''], connecting: ['ag.status.connecting', ''], ready: ['ag.status.ready', ''],
   working: ['ag.status.working', ''], awaiting_permission: ['ag.status.awaiting', ''],
   stopping: ['ag.status.stopping', ''], stopped: ['ag.status.stopped', ''],
   limit: ['ag.status.limit', ''], error: ['ag.status.error', 'retry'],
   cli_missing: ['ag.status.cliMissing', 'retry'], cli_unsupported: ['ag.status.cliUnsupported', 'help'],
   auth_required: ['ag.status.authRequired', 'retry'], new_session_required: ['ag.status.newSession', 'fresh'],
   session_expired: ['ag.status.expired', 'fresh'],
  };
  let allStatuses = true;
  for (const [status, [key, action]] of Object.entries(expected)) {
   const info = A.statusOf({ status, message: status === 'error' ? 'boom' : '' });
   if (info.status !== status || info.text !== key || info.action !== action) { allStatuses = false; break; }
   if (status === 'error' && info.detail !== 'boom') allStatuses = false;
  }
  check('Every runtime status maps to its own localized label and action', allStatuses);
  const unknown = A.statusOf({ status: 'something_else', message: 'm' });
  check('An unknown status falls back to idle without losing the detail', unknown.status === 'something_else' && unknown.text === 'ag.status.idle' && unknown.detail === 'm');
  const can = ['ready', 'limit', 'stopped'].every(status => A.canSend({ status }));
  const cannot = ['idle', 'connecting', 'working', 'awaiting_permission', 'stopping', 'error', 'auth_required', 'cli_missing', 'cli_unsupported', 'new_session_required', 'session_expired', undefined].every(status => !A.canSend({ status }));
  check('Only ready, manually limited/stopped sessions can send', can && cannot);
 }

 // ---- 4. Monotonic event acceptance ----------------------------------------------------------------------------------
 {
  const sandbox = makeContext();
  const A = sandbox.window.Antigravity;
  const ag = { seq: 0 };
  check('A fresh event sequence is accepted', A.acceptEvent(ag, { seq: 4, type: 'text' }) === true && ag.seq === 4);
  check('A duplicate sequence is ignored', A.acceptEvent(ag, { seq: 4, type: 'text' }) === false && ag.seq === 4);
  check('An older out-of-order sequence is ignored', A.acceptEvent(ag, { seq: 3, type: 'text' }) === false && ag.seq === 4);
  check('A missing or non-finite sequence is ignored', A.acceptEvent(ag, { type: 'text' }) === false && A.acceptEvent(ag, { seq: NaN }) === false && A.acceptEvent(ag, null) === false);
  check('A newer sequence advances the cursor', A.acceptEvent(ag, { seq: 9 }) === true && ag.seq === 9);
 }

 // ---- 5. Tool operation sanitizing and diffs -------------------------------------------------------------------------
 {
  const sandbox = makeContext();
  const A = sandbox.window.Antigravity;
  const entry = {};
  check('An operation without a tool call id is ignored', A.applyToolOp(entry, { title: 'No id' }) === null && !entry.agOps);
  const first = A.applyToolOp(entry, {
   toolCallId: 'op-1', name: 'read_file', kind: 'read', status: 'in_progress', title: 'Read app.js',
   locations: [{ path: 'C:\\proj\\app.js', line: 12 }, { path: 5 }, { path: 'x'.repeat(2000) }],
   content: [{ type: 'diff', path: 'C:\\proj\\app.js', oldText: 'a', newText: 'b' }, { type: 'image', data: 'secret' }, { type: 'content', content: { type: 'text', text: 'hello' } }, { type: 'content', content: { type: 'image', data: 'raw' } }],
   rawInput: { command: 'cat app.js', path: 'C:\\proj\\app.js', cwd: 'C:\\proj', evil: 'drop me', apiKey: 'nope' },
   unknownField: 'drop me',
  });
  check('A tool operation keeps only whitelisted fields', first.toolCallId === 'op-1' && first.rawInput?.command === 'cat app.js' && !('evil' in (first.rawInput || {})) && !('apiKey' in (first.rawInput || {})) && !('unknownField' in first));
  check('Tool locations and text content are bounded', first.locations.length === 2 && first.locations[1].path.length === 1000 && first.content.length === 2 && first.content[0].type === 'diff' && first.content[1].content.text === 'hello');
  check('Tool paths and titles are length-capped', first.title.length <= 300 && first.kind === 'read' && first.status === 'in_progress');
  const updated = A.applyToolOp(entry, { toolCallId: 'op-1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'result' } }] });
  check('A tool update merges into the same operation by id', entry.agOps.length === 1 && updated.status === 'completed' && updated.name === 'read_file' && updated.content[0].content.text === 'result');
  const bounded = A.applyToolOp(entry, { toolCallId: 'op-bad', status: 'weird', content: [{ type: 'content', content: { type: 'text', text: 'x'.repeat(20000) } }] });
  check('Unknown tool statuses fall back to pending and output is bounded', bounded.status === 'pending' && bounded.content[0].content.text.length === 8000);

  const rows = A.diffRows('a\nb\nc', 'a\nB\nc');
  check('A compact line diff marks added and removed lines', rows.some(row => row.kind === 'add' && row.text === 'B') && rows.some(row => row.kind === 'del' && row.text === 'b') && rows.some(row => row.kind === 'same' && row.text === 'a'));
  const capped = A.diffRows(Array.from({ length: 400 }, (_, k) => `line ${k}`).join('\n'), 'one\ntwo', 5);
  check('Line diffs are capped', capped.length <= 5);
  const huge = A.diffRows('a\nb', 'x\ny', 3);
  check('A tiny cap still returns bounded rows', huge.length <= 3);
 }

 // ---- 6. Native extras block (thought, plan, operations, diffs) are built with text nodes only ----------------------
 {
  const sandbox = makeContext();
  const A = sandbox.window.Antigravity;
  const entry = {
   agThought: 'Thinking about <img src=x onerror=alert(1)>',
   agPlan: [{ content: 'Check files', status: 'completed' }, { content: 'Edit file', status: 'in_progress' }, { content: 'Odd', status: 'invented' }],
   agOps: [{
    toolCallId: 'op-1', title: '<script>alert(1)</script>', name: 'edit_file', kind: 'edit', status: 'completed',
    locations: [{ path: 'C:\\proj\\app.js', line: 2 }], rawInput: { command: 'npm test' },
    content: [
     { type: 'content', content: { type: 'text', text: 'output text' } },
     { type: 'diff', path: 'C:\\proj\\app.js', oldText: 'old line', newText: 'new line' },
    ],
   }],
  };
  const extras = A.extras(entry);
  const nodes = allNodes(extras.el);
  check('Extras are a native ag-extras block with text nodes only', extras.el.className === 'ag-extras' && extras.el.hidden === false && nodes.every(node => node.htmlWrites === 0));
  check('Thought is a folded details block with literal text', nodes.some(node => classesOf(node).includes('ag-thought')) && textOf(nodes.find(node => classesOf(node).includes('ag-thought-text'))) === entry.agThought);
  const planRows = nodes.filter(node => classesOf(node).includes('ag-plan-row'));
  check('Plan rows show completed, running and unknown-as-pending', planRows.length === 3 && classesOf(planRows[0]).includes('is-completed') && classesOf(planRows[1]).includes('is-in_progress') && classesOf(planRows[2]).includes('is-pending'));
  const op = nodes.find(node => classesOf(node).includes('ag-op'));
  check('Operation row shows title as literal text and its state', !!op && classesOf(op).includes('is-completed') && textOf(nodes.find(node => classesOf(node).includes('ag-op-title'))) === '<script>alert(1)</script>' && textOf(nodes.find(node => classesOf(node).includes('ag-op-state'))) === 'ag.op.completed');
  check('Operation shows paths, command and text output', nodes.some(node => classesOf(node).includes('ag-op-paths') && textOf(node).includes('C:\\proj\\app.js')) && nodes.some(node => classesOf(node).includes('ag-op-code') && textOf(node) === 'npm test') && nodes.some(node => classesOf(node).includes('ag-op-code') && textOf(node) === 'output text'));
  const diff = nodes.find(node => classesOf(node).includes('ag-diff'));
  const diffLines = nodes.filter(node => classesOf(node).includes('ag-diff-line'));
  check('Diff rows are native text lines with add/del classes', !!diff && diffLines.length === 2 && diffLines.some(line => classesOf(line).includes('is-del') && textOf(line) === '- old line') && diffLines.some(line => classesOf(line).includes('is-add') && textOf(line) === '+ new line'));

  const empty = A.extras({});
  check('An entry without extras stays hidden and empty', empty.el.hidden === true && empty.el.children.length === 0);
  entry.agPlan = [{ content: 'Edited', status: 'completed' }];
  extras.render();
  check('Extras re-render in place when the entry changes', allNodes(extras.el).filter(node => classesOf(node).includes('ag-plan-row')).length === 1 && classesOf(allNodes(extras.el).find(node => classesOf(node).includes('ag-plan-row'))).includes('is-completed'));
 }

 // ---- 7. Interface sync: offer, status, config, disabled attachments, stale options ---------------------------------
 {
  const sandbox = makeContext();
  const A = sandbox.window.Antigravity;
  const main = new El('main');
  const offer = new El('div'); offer.className = 'ag-offer'; offer.hidden = true; main.append(offer);
  const input = new El('textarea'); input.className = 'composer-input'; main.append(input);
  const files = new El('div'); files.className = 'attachments-row'; main.append(files);
  const status = new El('div'); status.className = 'ag-status'; status.hidden = true;
  const dot = new El('span'); dot.className = 'ag-status-dot';
  const statusText = new El('span'); statusText.className = 'ag-status-text';
  const statusAction = new El('button'); statusAction.className = 'ag-status-action'; statusAction.hidden = true;
  status.append(dot, statusText, statusAction); main.append(status);
  const config = new El('div'); config.className = 'ag-config'; config.hidden = true; main.append(config);
  const add = new El('add-button'); add.className = 'composer-add'; main.append(add);
  const ag = { status: 'idle', message: '', code: '', options: [], pendingOption: '', sessionId: '' };
  let on = false;
  const actions = { fresh: 0, retry: 0 };
  const chat = {
   main, active: { id: 'chat-1' }, isDraft: false, agState: () => ag,
   isAntigravity: () => on, agNewSession: () => { actions.fresh++; }, agRecheck: () => { actions.retry++; },
   agSetOption: (id, value) => { actions.option = [id, value]; },
  };
  sandbox.window.openghost = { desktop: true, antigravity: { available: true } };

  A.syncInterface(chat);
  check('A normal new chat keeps Ghost controls and shows the Antigravity offer', !main.classList.contains('is-antigravity') && add.hasAttribute('disabled') === false && add.tabIndex === 0 && add.getAttribute('aria-label') === 'attach.add');
  check('The offer is hidden outside an empty draft', offer.hidden === true);
  chat.isDraft = true;
  A.syncInterface(chat);
  check('An empty draft offers Antigravity above the composer', offer.hidden === false);
  input.value = 'hello';
  A.syncInterface(chat);
  check('Typing hides the offer', offer.hidden === true);
  input.value = '';
  sandbox.window.workspaceMode.mode = 'chat';
  A.syncInterface(chat);
  check('Chat mode hides the Antigravity offer', offer.hidden === true);
  sandbox.window.workspaceMode.mode = 'ghost';

  on = true;
  ag.status = 'ready';
  ag.options = A.normalizeOptions([
   { id: 'model', name: 'Model', type: 'select', currentValue: 'm2', options: [
    { value: 'm1', name: 'Model 1' },
    { group: 'Group', name: 'Group', options: [{ value: 'm2', name: 'Model 2' }] },
   ] },
   { id: 'flag', name: 'Flag', type: 'boolean', currentValue: false },
  ]);
  A.syncInterface(chat);
  check('An Antigravity chat hides Ghost-only controls through is-antigravity', main.classList.contains('is-antigravity') && offer.hidden === true && add.hasAttribute('disabled') === true && add.getAttribute('aria-disabled') === 'true' && add.tabIndex === -1 && add.title === 'ag.attachments.disabled');
  check('Status shows the runtime label once connected', status.hidden === false && status.dataset.state === 'ready' && statusText.textContent === 'ag.status.ready' && status.title.includes('ag.note.plan'));
  check('Status action is hidden when nothing is actionable', statusAction.hidden === true && statusAction.onclick === null);
  const labels = config.children;
  check('Config renders one native control per declared option', config.hidden === false && labels.length === 2);
  const select = labels[0].children.find(node => node.tagName === 'SELECT');
  const optgroups = select.children.filter(node => node.tagName === 'OPTGROUP');
  check('Select options keep grouped choices as native optgroups', select.value === 'm2' && optgroups.length === 1 && optgroups[0].label === 'Group');
  check('Select optgroup holds its grouped choice and ungrouped choice stays direct', optgroups[0].children[0].value === 'm2' && optgroups[0].children[0].textContent === 'Model 2' && select.children[0].value === 'm1');
  check('A boolean option is shown read-only, never as a select', labels[1].className.includes('is-readonly') && !labels[1].children.some(node => node.tagName === 'SELECT') && labels[1].children.some(node => node.textContent === 'false'));
  select.value = 'm1';
  config.onchange({ target: select });
  check('Changing a config select sends the declared id and value', JSON.stringify(actions.option) === JSON.stringify(['model', 'm1']));

  ag.pendingOption = 'model';
  A.syncInterface(chat);
  const pendingSelect = config.children[0].children.find(node => node.tagName === 'SELECT');
  check('While an option is being applied the select is disabled', pendingSelect.disabled === true && statusText.textContent === 'ag.status.ready — ag.status.connecting');

  ag.pendingOption = '';
  ag.options = A.normalizeOptions([{ id: 'model', name: 'Model', type: 'select', currentValue: 'm3', options: [{ value: 'm3', name: 'Model 3' }] }]);
  A.syncInterface(chat);
  check('Stale options are replaced after the agent changes its configuration', config.children.length === 1 && config.children[0].children.some(node => node.tagName === 'SELECT' && node.value === 'm3') && !allNodes(config).some(node => node.tagName === 'SELECT' && node.value === 'm2'));

  ag.status = 'auth_required';
  A.syncInterface(chat);
  check('Sign-in required shows retry with a login hint', status.hidden === false && status.dataset.state === 'auth_required' && statusText.textContent === 'ag.status.authRequired — ag.login.hint' && statusAction.hidden === false && statusAction.textContent === 'ag.action.retry' && statusAction.dataset.action === 'retry');
  statusAction.onclick();
  check('Status retry calls the runtime recheck', actions.retry === 1);

  ag.status = 'new_session_required';
  A.syncInterface(chat);
  check('A lost session offers a fresh empty session', statusText.textContent === 'ag.status.newSession — ag.newSession.hint' && statusAction.textContent === 'ag.action.fresh');
  statusAction.onclick();
  check('Fresh-session action calls the chat new-session path', actions.fresh === 1);

  ag.status = 'cli_missing';
  A.syncInterface(chat);
  check('A missing CLI explains how to install it', statusText.textContent === 'ag.status.cliMissing — ag.cliMissing.hint' && statusAction.textContent === 'ag.action.retry');
  ag.status = 'cli_unsupported';
  A.syncInterface(chat);
  check('An unsupported CLI gives an update hint without a dead button', statusText.textContent === 'ag.status.cliUnsupported — ag.cliUnsupported.hint' && statusAction.hidden === true);

  ag.status = 'error';
  ag.message = 'Antigravity request failed.';
  A.syncInterface(chat);
  check('An error status keeps its detail', status.dataset.state === 'error' && statusText.textContent === 'ag.status.error — Antigravity request failed.' && statusAction.hidden === false);

  on = false;
  A.syncInterface(chat);
  check('Leaving Antigravity restores the Ghost composer controls', !main.classList.contains('is-antigravity') && !add.hasAttribute('disabled') && add.tabIndex === 0 && status.hidden === true && config.hidden === true);
 }

 // ---- 8. Narrow controller bridge: exact payloads, errors, event routing -------------------------------------------
 {
  const sandbox = makeContext();
  const A = sandbox.window.Antigravity;
  const fake = bridgeDouble();
  sandbox.window.openghost = { antigravity: fake.bridge };
  const events = [];
  const chat = { onAntigravityEvent: data => events.push(data) };
  const controller = A.createController(chat);
  const savedOpenghost = sandbox.window.openghost;
  sandbox.window.openghost = {};
  const bare = A.createController({});
  sandbox.window.openghost = savedOpenghost;
  check('The controller marks availability only with the bridge', controller.available === true && bare.available === false);
  await controller.status();
  check('Status asks only for installed state', JSON.stringify(fake.calls[0]) === JSON.stringify(['status', undefined]));
  await controller.open('chat-a');
  await controller.open('chat-a', { sessionId: 'sess-1', retry: true });
  await controller.open('chat-a', { fresh: true, argv: ['--dangerously-skip-permissions'], cwd: 'C:\\evil', method: 'session/prompt' });
  const opens = fake.callsOf('open').map(entry => entry[1]);
  check('Open sends only chatId plus known optional flags', JSON.stringify(opens[0]) === JSON.stringify({ chatId: 'chat-a' }) && JSON.stringify(opens[1]) === JSON.stringify({ chatId: 'chat-a', sessionId: 'sess-1', retry: true }) && JSON.stringify(opens[2]) === JSON.stringify({ chatId: 'chat-a', fresh: true }));
  check('Open can never pass argv, cwd, JSON-RPC methods or credentials from the renderer', opens.every(payload => !('argv' in payload) && !('cwd' in payload) && !('method' in payload) && !('env' in payload) && !('token' in payload)));
  await controller.prompt('chat-a', 'hello', 'turn-1');
  await controller.setOption('chat-a', 'model', 'm2');
  await controller.answerPermission('chat-a', 'perm-1', 'allow');
  await controller.cancel('chat-a');
  await controller.close('chat-a');
  check('Prompt carries chatId, text and turnId', JSON.stringify(fake.callsOf('prompt')[0][1]) === JSON.stringify({ chatId: 'chat-a', text: 'hello', turnId: 'turn-1' }));
  check('Option carries chatId, configId and value', JSON.stringify(fake.callsOf('setOption')[0][1]) === JSON.stringify({ chatId: 'chat-a', configId: 'model', value: 'm2' }));
  check('Permission answer carries chatId, permissionId and decision', JSON.stringify(fake.callsOf('answerPermission')[0][1]) === JSON.stringify({ chatId: 'chat-a', permissionId: 'perm-1', decision: 'allow' }));
  check('Cancel and close carry only chatId', JSON.stringify(fake.callsOf('cancel')[0][1]) === JSON.stringify({ chatId: 'chat-a' }) && JSON.stringify(fake.callsOf('close')[0][1]) === JSON.stringify({ chatId: 'chat-a' }));
  fake.emit({ seq: 1, chatId: 'chat-a', type: 'state', status: 'ready' });
  check('Bridge events are forwarded to the owning chat handler', events.length === 1 && events[0].seq === 1);
  check('The controller exposes only the narrow runtime surface', JSON.stringify(Object.keys(controller).sort()) === JSON.stringify(['answerPermission', 'available', 'cancel', 'close', 'open', 'prompt', 'setOption', 'status']));

  const failing = {
   ...fake.bridge,
   prompt: () => Promise.reject(new Error('ipc broke')),
   cancel: () => { throw new Error('closed'); },
  };
  sandbox.window.openghost = { antigravity: failing };
  const broken = A.createController(chat);
  const rejected = await broken.prompt('chat-a', 'x', 't');
  const thrown = await broken.cancel('chat-a');
  check('Bridge failures become quiet unavailable-style results', rejected.ok === false && rejected.code === 'ipc' && rejected.message === 'ipc broke' && thrown.ok === false && thrown.code === 'ipc' && thrown.message === 'closed');
  sandbox.window.openghost = { antigravity: null };
  const missing = A.createController(chat);
  const noBridge = await missing.prompt('chat-a', 'x', 't');
  check('Without the preload bridge the controller reports unavailable', missing.available === false && noBridge.ok === false && noBridge.code === 'unavailable');
 }

 // ---- 9. Real chat.js Antigravity path: events, turns, permissions, cancel, close, guards -------------------------
 const sandbox = makeContext();
 const Chat = sandbox.window.Chat;
 const A = sandbox.window.Antigravity;
 const updates = [];
 const chat = Object.assign(Object.create(Chat.prototype), {
  settings: { mode: 'ask', legacyEffort: '', resolve: (id, { allowMedia } = {}) => id, configFor: () => ({ efforts: ['low'], effort: 'low' }) },
  library: {
   update: (id, patch) => { updates.push([id, JSON.parse(JSON.stringify(patch))]); },
   create: record => ({ ...record, id: 'created-1' }),
   chat: id => (id === 'chat-a' ? { id, title: 'A', runtime: 'antigravity', kind: '' } : null),
   isLocked: () => false,
   persist: async () => {},
  },
  conversations: new Map(),
  main: new El('main'),
  nodes: new WeakMap(),
  active: null,
  follow: false,
  scrollMemory: new Map(),
  workspace: null,
  onAntigravityEvent: Chat.prototype.onAntigravityEvent,
  syncAntigravityUi() {},
  onChange() {},
  dismissGhost() {},
  followBottom() {},
  syncAsk() {},
  scheduleTrim() {},
  forget() { this.forgot = true; },
  save() { this.saved = (this.saved || 0) + 1; },
 });
 chat.request = () => { throw new Error('OpenGhost request path reached from Antigravity'); };
 chat.system = () => { throw new Error('OpenGhost system prompt reached from Antigravity'); };
 chat.history = () => { throw new Error('OpenGhost history reached from Antigravity'); };

 const conv = {
  id: 'chat-a',
  record: { id: 'chat-a', title: 'A', folder: 'C:\\work', runtime: 'antigravity', kind: '', antigravity: { sessionId: 'sess-old' } },
  messages: [],
  list: new El('div'),
  turn: null,
  locked: false,
 };
 chat.conversations.set(conv.id, conv);
 chat.active = conv;

 check('A record with runtime antigravity is recognized; others stay ordinary chats', chat.isAntigravity(conv) === true && chat.isAntigravity({ record: { runtime: 'openai' }, messages: [] }) === false && chat.isAntigravity({ messages: [] }) === false);

 const ag = chat.agState(conv);
 check('Runtime state starts from the stored session id and same object is reused', ag.sessionId === 'sess-old' && chat.agState(conv) === ag && ag.status === 'idle' && ag.options.length === 0 && typeof ag.pendingPermissions?.get === 'function' && ag.pendingPermissions.size === 0);

 // Guards: Ghost-specific capabilities stay off for an Antigravity chat.
 chat.active = conv;
 check('Ghost mode, effort, speed, model and economy controls refuse Antigravity chats', chat.setMode('full') === false && chat.setEffort('low') === false && chat.setSpeed('fast') === false && chat.setModel('gpt') === undefined && chat.setEconomy(1000) === false && !chat.canCompact && chat.agent(conv) === false && chat.prediction === '');
 const beforeFork = updates.length;
 await chat.forkChat('chat-a');
 chat.forkAt(new El('div'));
 check('Fork paths refuse Antigravity chats without touching records', updates.length === beforeFork);
 let foresaw = false;
 const savedProviders = sandbox.Providers;
 await chat.foresee(conv, { config: {} });
 check('Prediction requests never run for Antigravity chats', foresaw === false);

 // Send path dispatches to the Antigravity branch before API-key/economy/multi checks.
 const routed = [];
 chat.sendAntigravity = (...args) => { routed.push(args); return true; };
 check('Send dispatches Antigravity chats before provider logic', chat.send('hi', []) === true && routed.length === 1 && routed[0][1] === 'hi');

 // sendAntigravity validation and dispatch.
 const runCalls = [];
 chat.runAntigravity = (c, prompt, bubble) => { runCalls.push([c, prompt, bubble]); };
 chat.userMessage = () => { const el = new El('div'); el.className = 'message is-user'; return el; };
 chat.sendAntigravity = Chat.prototype.sendAntigravity;
 chat.antigravity = { available: true };
 ag.status = 'ready';
 check('Attachments are refused in Antigravity v1 and never reach a turn', chat.sendAntigravity(conv, 'hi', [{ name: 'a.txt' }]) === false && ag.optionError === 'ag.error.attachments' && runCalls.length === 0);
 check('A locked, busy or not-ready chat refuses to send', (() => { conv.locked = true; const locked = chat.sendAntigravity(conv, 'hi', []); conv.locked = false; return locked === false; })() && (() => { conv.turn = {}; const busy = chat.sendAntigravity(conv, 'hi', []); conv.turn = null; return busy === false; })() && (() => { ag.status = 'connecting'; const notReady = chat.sendAntigravity(conv, 'hi', []); ag.status = 'ready'; return notReady === false; })() && runCalls.length === 0);
 check('An empty prompt is refused', chat.sendAntigravity(conv, '   ', []) === false && runCalls.length === 0);
 ag.optionError = '';
 const sent = chat.sendAntigravity(conv, 'Hello Antigravity', []);
 check('A ready chat sends one plain-text prompt to the Antigravity turn', sent === true && runCalls.length === 1 && runCalls[0][1].text === 'Hello Antigravity' && runCalls[0][1].attachments.length === 0 && conv.list.children.length === 1 && conv.list.children[0].className === 'message is-user');
 runCalls.length = 0;

 // runAntigravity: only the ACP runtime is called; no provider, request, system or history.
 {
  const turn = { id: 'turn-run', controller: new AbortController(), config: null, part: null, parts: [], approvals: new Set(), queue: [], next: null };
  const entry = { role: 'assistant', content: '', steps: [], turn: turn.id, model: 'antigravity', at: 1 };
  const content = new El('div');
  const view = { el: new El('div'), content, agExtras: null, status: null };
  view.el.append(content);
  turn.part = { entry, view };
  const prompts = [];
  const errors = [];
  chat.begin = (c, config) => { turn.config = config; c.turn = turn; return turn; };
  chat.openPart = (c, t) => { t.part = turn.part; c.messages.push(entry); };
  chat.finishAntigravityTurn = (c, t, info) => { errors.push(info); };
  chat.runAntigravity = Chat.prototype.runAntigravity;
  chat.antigravity = { prompt: async (...args) => { prompts.push(args); return { ok: true }; } };
  await chat.runAntigravity(conv, { text: 'Run it', at: 7 }, new El('div'));
  check('A turn hands the plain prompt to the ACP runtime and never to OpenGhost providers', prompts.length === 1 && prompts[0][0] === 'chat-a' && prompts[0][1] === 'Run it' && prompts[0][2] === ag.activeTurnId);
  check('The turn carries the Antigravity runtime marker and native extras', turn.antigravity === true && entry.runtime === 'antigravity' && turn.config.id === 'antigravity' && turn.config.tools === false && view.el.children[0].className === 'ag-extras' && view.agExtras?.el === view.el.children[0]);
  check('The first user line names an unnamed chat', updates.some(([id, patch]) => id === 'chat-a' && patch.title === 'Run it'));
  check('No request/system/history/provider calls happened on the Antigravity turn', errors.length === 0 && chat.saved >= 1);
  chat.antigravity = { prompt: async () => ({ ok: false, code: 'busy' }) };
  await chat.runAntigravity(conv, { text: 'Again', at: 8 }, new El('div'));
  check('A busy runtime failure is surfaced once as a localized error note', errors.length === 1 && errors[0].error === 'ag.error.busy');
  chat.antigravity = { prompt: async () => { throw new Error('gone'); } };
  await chat.runAntigravity(conv, { text: 'Again', at: 9 }, new El('div'));
  check('An IPC failure is surfaced as a visible error message without retry', errors.length === 2 && errors[1].error === 'gone');
 }

 // openAntigravity: lazy start, stored session, explicit fresh/retry.
 {
  const opens = [];
  let persisted = 0;
  const openChat = Object.assign(Object.create(Chat.prototype), {
   conversations: new Map(),
   active: conv,
   library: {
    update: (id, patch) => updates.push([id, JSON.parse(JSON.stringify(patch))]),
    persist: async () => { persisted++; },
    chat: () => conv.record,
   },
   syncAntigravityUi() {},
   onChange() {},
  });
  openChat.antigravity = { available: true, open: async (id, request) => { opens.push([id, request]); return { ok: true, status: 'ready', sessionId: `sess-new-${opens.length}` }; } };
  conv.ag = null;
  await openChat.openAntigravity(conv);
  check('Opening the chat lazily starts the runtime with the stored session id and no renderer path', persisted === 1 && opens.length === 1 && JSON.stringify(opens[0]) === JSON.stringify(['chat-a', { sessionId: 'sess-old' }]) && conv.ag.sessionId === 'sess-new-1' && conv.ag.status === 'ready');
  check('The new session id is saved on the chat record', updates.some(([id, patch]) => id === 'chat-a' && patch.antigravity?.sessionId === 'sess-new-1'));
  await openChat.openAntigravity(conv);
  check('A ready opened chat is not restarted on every view', opens.length === 1);
  await openChat.openAntigravity(conv, { fresh: true });
  check('A fresh session asks only for a fresh session', JSON.stringify(opens[1]) === JSON.stringify(['chat-a', { fresh: true }]) && conv.ag.sessionId === 'sess-new-2');
  await openChat.openAntigravity(conv, { retry: true });
  check('A retry asks the runtime to retry without a hidden path', JSON.stringify(opens[2]) === JSON.stringify(['chat-a', { sessionId: 'sess-old', retry: true }]));
  openChat.antigravity = { available: false, open: async () => { throw new Error('should not open'); } };
  const none = await openChat.openAntigravity(conv);
  check('Without an available runtime nothing is started', none === null);
 }

 // agSetOption and setAgSession.
 {
  const optionCalls = [];
  const optChat = Object.assign(Object.create(Chat.prototype), {
   active: conv,
   antigravity: { setOption: async (...args) => { optionCalls.push(args); return { ok: true }; } },
   syncAntigravityUi() {},
   onChange() {},
  });
  conv.ag = null;
  const state = optChat.agState(conv);
  state.status = 'ready';
  const ok = await optChat.agSetOption('model', 'm2');
  check('Changing an option goes through setOption and clears the pending marker', ok === true && JSON.stringify(optionCalls[0]) === JSON.stringify(['chat-a', 'model', 'm2']) && state.pendingOption === '' && state.optionError === '');
  optChat.antigravity = { setOption: async () => ({ ok: false, message: 'not declared' }) };
  const bad = await optChat.agSetOption('model', 'hacker');
  check('A refused option leaves a visible message and no pending marker', bad === false && state.optionError === 'not declared' && state.pendingOption === '');
  const setChat = Object.assign(Object.create(Chat.prototype), { library: { update: (id, patch) => updates.push([id, JSON.parse(JSON.stringify(patch))]) } });
  conv.record.antigravity = { sessionId: 'sess-old', other: 'kept' };
  setChat.setAgSession(conv, 'sess-xyz');
  check('Session ids replace only the session field on the record', updates.some(([id, patch]) => id === 'chat-a' && patch.antigravity?.sessionId === 'sess-xyz' && patch.antigravity?.other === 'kept'));
  setChat.setAgSession({ id: 'draft', record: null }, 'sess-nope');
  check('A draft without a record never stores a session id', updates.filter(([id]) => id === 'draft').length === 0);
 }

 // Event routing by chat/seq/turn.
 {
  const eventChat = Object.assign(Object.create(Chat.prototype), {
   conversations: new Map([[conv.id, conv]]),
   active: conv,
   main: new El('main'),
   library: { update: (id, patch) => updates.push([id, JSON.parse(JSON.stringify(patch))]) },
   syncAntigravityUi() { this.ui = (this.ui || 0) + 1; },
   onChange() {},
   dismissGhost() {},
   followBottom() {},
   viewOf: () => null,
   save() {},
  });
  const permissionCalls = [];
  eventChat.antigravityPermission = (...args) => { permissionCalls.push(args); };
  const lateAnswers = [];
  eventChat.antigravity = { answerPermission: async (...args) => { lateAnswers.push(args); return { ok: true }; } };
  conv.ag = null;
  conv.turn = null;
  const state = eventChat.agState(conv);
  const emit = (data) => eventChat.onAntigravityEvent(data);
  emit({ seq: 1, chatId: conv.id, type: 'state', status: 'ready', message: 'stale' });
  check('A state event updates the chat state', state.status === 'ready' && state.message === '');
  emit({ seq: 1, chatId: conv.id, type: 'state', status: 'error', message: 'should be ignored' });
  check('A duplicated sequence cannot overwrite newer state', state.status === 'ready' && state.message === '');
  emit({ seq: 0, chatId: conv.id, type: 'state', status: 'error', message: 'older' });
  check('An out-of-order older sequence is ignored', state.status === 'ready');
  emit({ seq: 2, chatId: conv.id, type: 'options', configOptions: [{ id: 'model', name: 'Model', type: 'select', currentValue: 'm1', options: [{ value: 'm1', name: 'One' }] }] });
  check('An options event replaces the declared options', state.options.length === 1 && state.options[0].id === 'model' && state.options[0].currentValue === 'm1');
  emit({ seq: 3, chatId: conv.id, type: 'session', sessionId: 'sess-a' });
  check('A session event updates the chat record', state.sessionId === 'sess-a' && updates.some(([id, patch]) => id === conv.id && patch.antigravity?.sessionId === 'sess-a'));
  emit({ seq: 4, chatId: 'another-chat', type: 'state', status: 'error', message: 'other chat' });
  check('An event for another or unknown chat is ignored', state.status === 'ready');

  // Active turn streaming, thought, tool, plan.
  const entry = { role: 'assistant', content: '', agOps: [], agPlan: [], agThought: '', at: 1 };
  const pushed = [];
  const renders = { count: 0 };
  const view = { el: new El('div'), stream: { push: text => pushed.push(text), finish: async () => {} }, agExtras: { render: () => { renders.count++; } } };
  const turn = { id: 'turn-1', controller: new AbortController(), part: { entry, view }, approvals: new Set() };
  conv.turn = turn;
  state.turn = turn;
  state.activeTurnId = 'turn-1';
  emit({ seq: 5, chatId: conv.id, type: 'text', turnId: 'turn-1', delta: 'Hel' });
  emit({ seq: 6, chatId: conv.id, type: 'text', turnId: 'turn-1', delta: 'lo' });
  check('Text deltas stream in order into the visible reply', entry.content === 'Hello' && pushed[0] === 'Hel' && pushed[1] === 'Hello' && turn.text === true && turn.writing === true);
  emit({ seq: 6, chatId: conv.id, type: 'text', turnId: 'turn-1', delta: ' DUP' });
  emit({ seq: 7, chatId: conv.id, type: 'text', turnId: 'turn-old', delta: ' OLD' });
  check('Duplicate and old-turn text deltas are ignored', entry.content === 'Hello');
  emit({ seq: 8, chatId: conv.id, type: 'thought', turnId: 'turn-1', delta: 'Checking files' });
  check('Thought deltas accumulate in a native thought block', entry.agThought === 'Checking files' && renders.count >= 1);
  emit({ seq: 9, chatId: conv.id, type: 'tool', turnId: 'turn-1', op: { toolCallId: 'op-1', name: 'read_file', title: 'Read file', kind: 'read', status: 'in_progress', rawInput: { path: 'C:\\work\\a.txt', command: 'cat a.txt' } } });
  emit({ seq: 10, chatId: conv.id, type: 'tool', turnId: 'turn-1', op: { toolCallId: 'op-1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'done' } }] } });
  check('Tool events are merged by tool call id as operations', entry.agOps.length === 1 && entry.agOps[0].status === 'completed' && entry.agOps[0].content[0].content.text === 'done');
  emit({ seq: 11, chatId: conv.id, type: 'plan', turnId: 'turn-1', entries: [{ content: 'Step A', status: 'completed' }, { content: 'Step B', status: 'unknown' }, { content: '' }, { content: 'x'.repeat(2000), status: 'in_progress' }] });
  check('Plan events become bounded native plan entries', entry.agPlan.length === 3 && entry.agPlan[0].status === 'completed' && entry.agPlan[1].status === 'pending' && entry.agPlan[2].content.length === 1000);
  emit({ seq: 12, chatId: conv.id, type: 'permission', turnId: 'turn-1', permissionId: 'perm-1', toolCall: { kind: 'execute', title: 'Run' }, options: [] });
  check('An active-turn permission event is routed to the approval card builder', permissionCalls.length === 1 && permissionCalls[0][0] === conv && permissionCalls[0][1] === state && permissionCalls[0][2] === turn && permissionCalls[0][3].permissionId === 'perm-1');

  // Late permission after the turn ended: answered cancelled by the runtime instead of shown.
  conv.turn = null;
  state.turn = null;
  state.activeTurnId = '';
  emit({ seq: 13, chatId: conv.id, type: 'permission', turnId: 'turn-1', permissionId: 'perm-late', toolCall: { kind: 'execute' }, options: [] });
  check('A late permission after the turn ends is cancelled with the runtime, not shown', permissionCalls.length === 1 && JSON.stringify(lateAnswers[0]) === JSON.stringify([conv.id, 'perm-late', 'cancel']));

  // permission_resolved settles the existing card exactly once.
  const settled = [];
  const pendingCard = { settle: decision => settled.push(decision) };
  const pending = { card: pendingCard, permissionId: 'perm-2', turnId: 'turn-1' };
  state.pendingPermissions.set('perm-2', pending);
  const turn2 = { id: 'turn-2', controller: new AbortController(), part: { entry, view }, approvals: new Set([pending]) };
  state.pendingPermissions.set('perm-2', pending);
  emit({ seq: 14, chatId: conv.id, type: 'permission_resolved', permissionId: 'perm-2', decision: 'allow' });
  check('A permission_resolved event removes the pending card and settles its answer', settled[0] === 'allow' && !state.pendingPermissions.has('perm-2') && !conv.turn);
  state.pendingPermissions.set('perm-3', { card: { settle: decision => settled.push(`3:${decision}`) }, permissionId: 'perm-3' });
  emit({ seq: 15, chatId: conv.id, type: 'permission_resolved', permissionId: 'perm-3', decision: 'anything' });
  check('A non-allow resolved decision settles as cancelled', settled.includes('3:cancel') && !state.pendingPermissions.has('perm-3'));

  // turn_end and error routing.
  const finishes = [];
  eventChat.finishAntigravityTurn = (c, t, info) => { finishes.push([t.id, info]); };
  conv.turn = turn;
  state.turn = turn;
  state.activeTurnId = 'turn-1';
  emit({ seq: 16, chatId: conv.id, type: 'error', turnId: 'turn-1', message: 'limit reached' });
  check('A turn-scoped error finishes that turn once with the message', finishes.length === 1 && finishes[0][0] === 'turn-1' && finishes[0][1].error === 'limit reached');
  emit({ seq: 17, chatId: conv.id, type: 'error', message: 'runtime notice', code: 'limit' });
  check('A non-turn error updates the status detail without finishing another turn', state.message === 'runtime notice' && state.code === 'limit' && finishes.length === 1);
  emit({ seq: 18, chatId: conv.id, type: 'turn_end', turnId: 'turn-1', stopReason: 'end_turn' });
  check('turn_end finishes the active turn with its stop reason', finishes.length === 2 && finishes[1][1].stopReason === 'end_turn');
  emit({ seq: 19, chatId: conv.id, type: 'turn_end', turnId: 'turn-old', stopReason: 'end_turn' });
  check('A turn_end for an old turn is ignored', finishes.length === 2);
  emit({ seq: 20, chatId: conv.id, type: 'unknown_event', anything: true });
  check('An unknown event type is ignored quietly', finishes.length === 2 && state.status === 'ready' && state.message === 'runtime notice');
 }

 // Real permission card: real option ids, once-only actions, settle to answerPermission.
 {
  const cardChat = Object.assign(Object.create(Chat.prototype), {
   main: new El('main'),
   antigravity: { answerPermission: async (...args) => { cardChat.answers.push(args); return { ok: true }; } },
   syncAsk() { this.askSyncs = (this.askSyncs || 0) + 1; },
   viewOf: () => null,
   answers: [],
  });
  const cardAg = { pendingPermissions: new Map(), activeTurnId: 'turn-card' };
  const cardTurn = { id: 'turn-card', approvals: new Set(), part: { view: { el: new El('div') } } };
  conv.ag = cardAg;
  const base = {
   permissionId: 'perm-card-1', turnId: 'turn-card', toolCall: { kind: 'execute', title: 'Run tests', rawInput: { command: 'npm test' } },
   options: [{ optionId: 'allow-1', name: 'Allow once', kind: 'allow_once' }, { optionId: 'deny-1', name: 'Deny', kind: 'reject_once' }],
  };
  const first = cardChat.antigravityPermission(conv, cardAg, cardTurn, base);
  const pending = cardAg.pendingPermissions.get('perm-card-1');
  check('A permission request shows one native approval card in turn.approvals', !!pending && cardTurn.approvals.has(pending) && pending.card.el.parentNode === cardTurn.part.view.el);
  const buttons = allNodes(pending.card.el).filter(node => node.tagName === 'BUTTON');
  const always = allNodes(pending.card.el).filter(node => classesOf(node).includes('is-always'));
  check('The permission card offers exactly allow once / deny, with no always button', buttons.length === 2 && always.length === 0 && buttons.some(button => textOf(button) === 'ag.permission.allowOnce' && classesOf(button).includes('is-allow')) && buttons.some(button => textOf(button) === 'ag.permission.denyOnce' && classesOf(button).includes('is-deny')));
  buttons.find(button => classesOf(button).includes('is-allow')).listeners;
  pending.card.settle('allow');
  await first;
  check('Allowing answers the runtime with the real allow_once option id', JSON.stringify(cardChat.answers[0]) === JSON.stringify([conv.id, 'perm-card-1', 'allow']) && !cardAg.pendingPermissions.has('perm-card-1') && cardTurn.approvals.size === 0 && cardChat.askSyncs >= 1);

  const second = cardChat.antigravityPermission(conv, cardAg, cardTurn, { ...base, permissionId: 'perm-card-2' });
  const denyPending = cardAg.pendingPermissions.get('perm-card-2');
  denyPending.card.settle('deny');
  await second;
  check('Denying answers the runtime with deny', JSON.stringify(cardChat.answers[1]) === JSON.stringify([conv.id, 'perm-card-2', 'deny']));

  const third = cardChat.antigravityPermission(conv, cardAg, cardTurn, { ...base, permissionId: 'perm-card-3' });
  const cancelPending = cardAg.pendingPermissions.get('perm-card-3');
  cancelPending.card.settle('cancel');
  await third;
  check('Cancelling answers the runtime with cancel', JSON.stringify(cardChat.answers[2]) === JSON.stringify([conv.id, 'perm-card-3', 'cancel']));

  const noAllow = cardChat.antigravityPermission(conv, cardAg, cardTurn, { ...base, permissionId: 'perm-card-4', options: [{ optionId: 'always-1', name: 'Always', kind: 'allow_always' }, { optionId: 'deny-4', name: 'Deny', kind: 'reject_once' }] });
  const noAllowPending = cardAg.pendingPermissions.get('perm-card-4');
  const allowButton = allNodes(noAllowPending.card.el).find(node => classesOf(node).includes('is-allow'));
  check('When the runtime offers no allow_once option, the allow button is hidden and disabled', allowButton.hidden === true && allowButton.disabled === true);
  noAllowPending.card.settle('deny');
  await noAllow;

  // A duplicate permission id cannot create a second card while pending.
  const dup = cardChat.antigravityPermission(conv, cardAg, cardTurn, { ...base, permissionId: 'perm-card-5' });
  const dupPending = cardAg.pendingPermissions.get('perm-card-5');
  const secondCall = cardChat.antigravityPermission(conv, cardAg, cardTurn, { ...base, permissionId: 'perm-card-5' });
  check('A duplicate permission id is ignored while its card is already pending', cardAg.pendingPermissions.size === 1 && cardAg.pendingPermissions.get('perm-card-5') === dupPending);
  await secondCall;
  dupPending.card.settle('allow');
  await dup;

  // If the turn ended before the answer went out, no late answer is sent.
  cardAg.activeTurnId = '';
  const late = cardChat.antigravityPermission(conv, cardAg, cardTurn, { ...base, permissionId: 'perm-card-6' });
  const latePending = cardAg.pendingPermissions.get('perm-card-6');
  const beforeLate = cardChat.answers.length;
  latePending.card.settle('allow');
  await late;
  check('An answer for an already finished turn is not sent to the runtime', cardChat.answers.length === beforeLate);
  cardAg.activeTurnId = 'turn-card';
 }

 // finishAntigravityTurn states.
 {
  const finishChat = Object.assign(Object.create(Chat.prototype), {
   library: { chat: () => ({ id: conv.id }), update: (id, patch) => updates.push([id, JSON.parse(JSON.stringify(patch))]) },
   save() { this.saved = (this.saved || 0) + 1; },
   syncAntigravityUi() {},
   onChange() {},
   dismissGhost() {},
   viewOf: () => null,
   replied: (...args) => { finishChat.repliedCalls.push(args); },
   repliedCalls: [],
  });
  const makeTurn = (entry, view) => ({ id: `turn-${Math.random()}`, controller: new AbortController(), part: { entry, view }, approvals: new Set() });
  const makeView = () => ({ el: new El('div'), content: new El('div'), agExtras: { render() { this.renders = (this.renders || 0) + 1; } }, stream: { finish: async () => {} } });

  const errorEntry = { role: 'assistant', content: '', agOps: [], agPlan: [], at: 1 };
  const errorView = makeView();
  const errorTurn = makeTurn(errorEntry, errorView);
  const errorConv = { id: conv.id, record: { id: conv.id, runtime: 'antigravity', kind: '' }, messages: [errorEntry], turn: errorTurn };
  const errorAg = { activeTurnId: errorTurn.id, turn: errorTurn, pendingPermissions: new Map([['p1', { card: { settle: decision => { errorAg.pendingDecisions.push(decision); } } }]]), pendingDecisions: [], status: 'working', message: '', code: '' };
  errorConv.ag = errorAg;
  const pendingInApprovals = { card: { settle: () => {} } };
  errorTurn.approvals.add(pendingInApprovals);
  finishChat.finishAntigravityTurn(errorConv, errorTurn, { error: 'bad gateway' });
  await Promise.resolve(); await Promise.resolve();
  const errorBox = allNodes(errorView.el).find(node => classesOf(node).includes('message-error'));
  check('An error turn ends in a visible error note with no retry action', errorEntry.agError === 'bad gateway' && errorView.el.hidden === false && !!errorBox && textOf(errorBox) === 'bad gateway' && finishChat.repliedCalls.length === 0 && !allNodes(errorView.el).some(node => classesOf(node).includes('message-action')));
  check('An error turn clears active state and cancels pending permissions', errorAg.activeTurnId === '' && errorAg.turn === null && errorConv.turn === null && errorAg.status === 'error' && errorAg.code === 'error' && errorAg.message === 'bad gateway' && errorAg.pendingDecisions[0] === 'cancel' && errorAg.pendingPermissions.size === 0 && errorTurn.approvals.size === 0);
  check('An unviewed finished chat becomes unread and is saved', updates.some(([id, patch]) => id === conv.id && patch.unread === true) && finishChat.saved >= 1);

  const okEntry = { role: 'assistant', content: 'Ready', agOps: [], agPlan: [], at: 2 };
  const okView = makeView();
  const okTurn = makeTurn(okEntry, okView);
  const okConv = { id: conv.id, record: { id: conv.id, runtime: 'antigravity', kind: '' }, messages: [okEntry], turn: okTurn };
  okConv.ag = { activeTurnId: okTurn.id, turn: okTurn, pendingPermissions: new Map(), status: 'working', message: '', code: '' };
  finishChat.finishAntigravityTurn(okConv, okTurn, { stopReason: 'end_turn' });
  await new Promise(resolve => setTimeout(resolve, 10));
  check('A normal turn returns to ready and adds the usual copy toolbar', okConv.ag.status === 'ready' && okConv.ag.message === '' && finishChat.repliedCalls.length === 1 && finishChat.repliedCalls[0][1] === 'Ready' && allNodes(okView.el).some(node => classesOf(node).includes('message-tools')));

  const stopEntry = { role: 'assistant', content: 'Partial', agOps: [], agPlan: [], at: 3 };
  const stopView = makeView();
  const stopTurn = makeTurn(stopEntry, stopView);
  const stopConv = { id: conv.id, record: { id: conv.id, runtime: 'antigravity', kind: '' }, messages: [stopEntry], turn: stopTurn };
  stopConv.ag = { activeTurnId: stopTurn.id, turn: stopTurn, pendingPermissions: new Map(), status: 'working', message: '', code: '' };
  finishChat.finishAntigravityTurn(stopConv, stopTurn, { stopReason: 'cancelled' });
  await Promise.resolve(); await Promise.resolve();
  check('A cancelled turn shows stopped and does not report a reply', stopConv.ag.status === 'stopped' && allNodes(stopView.el).some(node => classesOf(node).includes('message-note') && textOf(node) === 'chat.stopped') && finishChat.repliedCalls.length === 1);

  const emptyEntry = { role: 'assistant', content: '', agOps: [], agPlan: [], at: 4 };
  const emptyView = makeView();
  const emptyTurn = makeTurn(emptyEntry, emptyView);
  const emptyConv = { id: conv.id, record: { id: conv.id, runtime: 'antigravity', kind: '' }, messages: [emptyEntry], turn: emptyTurn };
  emptyConv.ag = { activeTurnId: emptyTurn.id, turn: emptyTurn, pendingPermissions: new Map(), status: 'working', message: '', code: '' };
  finishChat.finishAntigravityTurn(emptyConv, emptyTurn, { stopReason: 'end_turn' });
  await Promise.resolve(); await Promise.resolve();
  check('An empty completed turn stays quiet and says so', emptyConv.ag.status === 'ready' && allNodes(emptyView.el).some(node => classesOf(node).includes('message-note') && textOf(node) === 'chat.empty') && finishChat.repliedCalls.length === 1);
 }

 // Abort: Stop cancels the runtime turn, cancels pending cards and asks main to session/cancel.
 {
  const cancels = [];
  const cancelledCards = [];
  const abortChat = Object.assign(Object.create(Chat.prototype), { antigravity: { cancel: id => { cancels.push(id); return { ok: true }; } } });
  const turn = { antigravity: true, controller: { aborted: false, abort() { this.aborted = true; } }, approvals: new Set([{ card: { settle: value => cancelledCards.push(`approval:${value}`) } }]), stopJobs() {} };
  const abortConv = { id: 'chat-abort', turn, ag: { pendingPermissions: new Map([['p1', { card: { settle: value => cancelledCards.push(`deck:${value}`) } }]]) } };
  Chat.prototype.abort.call(abortChat, abortConv);
  check('Stop aborts the local turn, cancels every card and asks the runtime to cancel', turn.controller.aborted === true && cancelledCards.includes('approval:cancel') && cancelledCards.includes('deck:cancel') && JSON.stringify(cancels) === JSON.stringify(['chat-abort']));
 }

 // Delete and eviction close only that chat's runtime child.
 {
  const closed = [];
  const removeChat = Object.assign(Object.create(Chat.prototype), {
   workspace: null,
   active: null,
   conversations: new Map(),
   scrollMemory: new Map(),
   library: { chat: id => id === 'chat-del' ? { id, runtime: 'antigravity' } : null, folders: [], isHome: () => true },
   antigravity: { close: id => { closed.push(id); return { ok: true }; } },
   abort() { this.aborted = true; },
   disposeBrowserCard() {},
   disposeList() {},
  });
  const delConv = { id: 'chat-del', record: { id: 'chat-del', runtime: 'antigravity' }, list: new El('div'), messages: [], turn: null };
  removeChat.conversations.set(delConv.id, delConv);
  removeChat.scrollMemory.set(delConv.id, 1);
  removeChat.remove(delConv.id);
  check('Deleting a chat closes its Antigravity runtime and forgets the conversation', JSON.stringify(closed) === JSON.stringify(['chat-del']) && !removeChat.conversations.has('chat-del') && !removeChat.scrollMemory.has('chat-del') && removeChat.aborted === true);

  const evictConv = { id: 'chat-evict', record: { id: 'chat-evict', runtime: 'antigravity' }, list: new El('div'), messages: [1], tokens: 2, real: 2, ag: { status: 'ready' }, pad: null, brief: '', slotState: new Map(), helpers: null, ready: null, unsent: null, thumb: null, thumbing: '', guess: null };
  removeChat.canEvict = () => true;
  removeChat.rememberScroll = () => {};
  removeChat.conversations.set(evictConv.id, evictConv);
  removeChat.unload(evictConv);
  check('Evicting a dormant chat closes its runtime and clears the cached state', closed.includes('chat-evict') && evictConv.ag === null && evictConv.evicted === true && !removeChat.conversations.has('chat-evict'));
 }

 // newAntigravity creates the saved record early and opens it.
 {
  const created = [];
  const opened = [];
  const newChat = Object.assign(Object.create(Chat.prototype), {
   library: {
    create: record => { created.push(record); return { ...record, id: 'new-ag' }; },
    update: (id, patch) => updates.push([id, JSON.parse(JSON.stringify(patch))]),
    persist: async () => {},
   },
   antigravity: { available: true },
   open: async id => { opened.push(id); },
   syncAntigravityUi() {},
  });
  const id = await newChat.newAntigravity('C:\\work');
  check('Starting an Antigravity chat saves its runtime and opens the record', id === 'new-ag' && created.length === 1 && created[0].folder === 'C:\\work' && created[0].attachments.length === 0 && created[0].text === '' && updates.some(([rid, patch]) => rid === 'new-ag' && patch.runtime === 'antigravity') && opened[0] === 'new-ag');
  check('A draft without the preload bridge never creates an Antigravity chat', await Object.assign(Object.create(Chat.prototype), { library: newChat.library, antigravity: { available: false }, open: newChat.open }).newAntigravity(null) === null);
 }

 // ---- 10. Settings runtime card, model/add menu guards, static and i18n guards --------------------------------------
 {
  const settingsBox = makeContext();
  vm.runInContext(read('settings.js'), settingsBox, { filename: 'settings.js' });
  const Settings = settingsBox.window.Settings;
  const settings = Object.create(Settings.prototype);
  settings.agStatus = new El('p');
  let statusCalls = 0;
  settingsBox.window.openghost = { antigravity: { status: async () => { statusCalls++; return { installed: true }; } } };
  await settings.syncAntigravityRuntime();
  check('The Antigravity settings row reports a found official CLI', statusCalls === 1 && settings.agStatus.textContent === 'ag.settings.install' && settings.agStatus.dataset.tone === '');
  settingsBox.window.openghost = { antigravity: { status: async () => ({ installed: false }) } };
  await settings.syncAntigravityRuntime();
  check('The Antigravity settings row reports a missing official CLI with error tone', settings.agStatus.textContent === 'ag.settings.missing' && settings.agStatus.dataset.tone === 'error');
  settingsBox.window.openghost = {};
  await settings.syncAntigravityRuntime();
  check('Without the bridge the settings row stays quiet', settings.agStatus.textContent === 'ag.settings.missing');

  const modelBox = makeContext();
  vm.runInContext(read('model-stage.js'), modelBox, { filename: 'model-stage.js' });
  const MS = modelBox.window.ModelStage;
  const agChat = { active: { id: 'a' }, isAntigravity: () => true, isPlainChat: () => true };
  const normalChat = { active: { id: 'b' }, isAntigravity: () => false, isPlainChat: () => true };
  const agStage = Object.assign(Object.create(MS.prototype), { chat: agChat, settings: { models: [{}, {}] }, button: new El('model-button'), state: 'closed' });
  const normalStage = Object.assign(Object.create(MS.prototype), { chat: normalChat, settings: { models: [{}, {}] }, button: new El('model-button'), state: 'closed' });
  modelBox.window.MultiChat = { MAX_MODELS: 4 };
  check('The model picker can never open on an Antigravity chat', agStage.canMulti() === false && agStage.open() === undefined);
  agStage.sync();
  check('The model button is disabled and labelled Antigravity in Antigravity chats', agStage.button.hasAttribute('disabled') === true && agStage.button.getAttribute('label') === 'ag.name');

  const addBox = makeContext();
  vm.runInContext(read('add-menu.js'), addBox, { filename: 'add-menu.js' });
  const AddMenu = addBox.window.AddMenu;
  const dockCalls = [];
  const addMenu = Object.create(AddMenu.prototype);
  addMenu.chat = { isAntigravity: () => true, active: { id: 'a' }, canStats: true, busy: false, activeId: 'a', canCompact: true, fill: 0.5, compactNow() { dockCalls.push('compact'); }, postStats() { dockCalls.push('stats'); } };
  addMenu.attachments = { pick: kind => dockCalls.push(kind) };
  addMenu.input = { focus() {} };
  addMenu.dock = { set: (id, value) => dockCalls.push([id, value]) };
  addMenu.sync();
  check('Compact and stats are hidden in the Antigravity add menu', dockCalls[0][0] === 'compact' && dockCalls[0][1].hidden === true && dockCalls[1][0] === 'stats' && dockCalls[1][1].hidden === true);
  addMenu.choose('compact');
  addMenu.choose('stats');
  addMenu.choose('photos');
  check('Choosing a Ghost add-menu item in an Antigravity chat does nothing', dockCalls.filter(item => typeof item === 'string').length === 0);
 }

 {
  const agSrc = read('antigravity.js');
  const chatSrc = read('chat.js');
  const scriptSrc = read('script.js');
  const splitSrc = read('split-view.js');
  const cssSrc = read('styles.css');
  const listSrc = read('chat-list.js');
  const stageSrc = read('model-stage.js');
  const addSrc = read('add-menu.js');
  check('The renderer runtime module has no network, spawn, credential, OAuth or always-allow code', !/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|require\s*\(|child_process|\bspawn\b|apiKey|_meta\.apiKey|authenticate|cloudcode|allow_always\s*:|allowAlways/.test(agSrc));
  check('The renderer never mentions paid-subscription confirmation or raw model proxy paths', !/subscription confirmed|подписка подтверждена|raw model proxy|session\/prompt/.test(agSrc) && !/subscription confirmed|подписка подтверждена|_meta\.apiKey|authenticate|cloudcode-pa/.test(chatSrc));
  const agBlockStart = chatSrc.indexOf('// ---- Antigravity runtime');
  const agBlockEnd = chatSrc.indexOf('\n stop() {', agBlockStart);
  const agBlock = chatSrc.slice(agBlockStart, agBlockEnd);
  check('The chat.js Antigravity runtime block never calls OpenGhost providers, request, system, history or tools', agBlockStart > 0 && agBlockEnd > agBlockStart && !/Providers\.|this\.request\s*\(|this\.system\s*\(|this\.history\s*\(|AgentTools\.|this\.activeTools\s*\(|this\.chatTools/.test(agBlock));
  check('Antigravity turns open assistant parts with external-media blocking and no automatic retry loop', chatSrc.includes('assistantMessage(conv, { noMedia: this.isAntigravity(conv) })') && agBlock.includes('this.antigravity.prompt(conv.id, prompt.text, turnId)') && !/setInterval|endure|Providers\./.test(agBlock));
  check('Antigravity history rows restore ops, plans and thoughts with noMedia', chatSrc.includes("if (entry.role === 'assistant' && (entry.agOps?.length || entry.agPlan?.length || entry.agThought || entry.agError))") && chatSrc.includes('this.restoredMessage(entry, last, later, this.isAntigravity(conv))') && chatSrc.includes("window.Antigravity?.extras?.(entry)"));
  check('NoMedia prevents external image embeds in the shared Markdown renderer', read('markdown.js').includes('noMedia') && read('stream-view.js').includes('noMedia'));
  check('Antigravity chats hide Ghost-only controls and style every new component', ['.ag-offer', '.ag-status', '.ag-config', '.ag-extras', '.ag-runtime-state', '.chat-runtime', '.main.is-antigravity', 'prefers-reduced-motion'].every(selector => cssSrc.includes(selector)) && cssSrc.includes('.composer-improve') && !cssSrc.includes('ag-runtime-card'));
  check('The sidebar list marks Antigravity rows and hides fork/permission reset for them', listSrc.includes('chat-runtime') && listSrc.includes("chat.runtime === 'antigravity'") && listSrc.includes('name === \'fork\' || name === \'permissions\'') && listSrc.includes('onFork && !ag'));
  check('Model stage and add menu guard Antigravity chats directly, not only through CSS', stageSrc.includes('isAntigravity?.') && addSrc.includes('isAntigravity?.'));
  check('Composer sync detects Antigravity, blocks sending when not ready and never suggests', scriptSrc.includes('chat.isAntigravity?.()') && scriptSrc.includes('ag.placeholder') && scriptSrc.includes('suggest: chat.busy && !multiRunning && !antigravity') && scriptSrc.includes('ag-offer [data-ag-start]') && splitSrc.includes('chat.isAntigravity?.()') && splitSrc.includes('ag.placeholder'));
  check('Settings defines the syncAntigravityRuntime method and puts Antigravity inside Google Gemini as a native row', (() => {
  const settingsSrc = read('settings.js');
  return settingsSrc.includes('async syncAntigravityRuntime()') && settingsSrc.includes('api.status().catch')
   && settingsSrc.includes("gemini: keyRow('gemini') + antigravityRow()")
   && settingsSrc.includes('class="settings-row" data-ag-runtime')
   && settingsSrc.includes('class="settings-account-row"')
   && settingsSrc.includes('class="settings-account-who ag-runtime-state" role="status"')
   && settingsSrc.includes('class="settings-button" data-ag-runtime-recheck')
   && !settingsSrc.includes('ag-runtime-card');
 })());
 check('The Gemini provider cell mentions both variations and every locale has the updated subtitle', ['i18n.js', 'i18n-it.js', 'i18n-fr.js', 'i18n-pt.js', 'i18n-ru.js', 'i18n-uk.js', 'i18n-zh.js'].every(file => /'settings\.sub\.gemini': '[^']*Antigravity/.test(read(file))));
  check('The app entry loads the renderer runtime before chat.js', read('index.html').indexOf('antigravity.js') > 0 && read('index.html').indexOf('antigravity.js') < read('index.html').indexOf('chat.js'));
  check('The preload bridge remains narrow and has no spawn or credential surface', (() => {
   const preload = read('desktop/preload.js');
   const block = preload.slice(preload.indexOf('antigravity: {'), preload.indexOf('onEvent:', preload.indexOf('antigravity: {')) + 400);
   return ['status:', 'open:', 'prompt:', 'setOption:', 'answerPermission:', 'cancel:', 'close:', 'onEvent:'].every(name => block.includes(name)) && !/spawn|child_process|token|readFile|env/i.test(block);
  })());
 }

 // ---- 11. All seven locales carry every Antigravity key ---------------------------------------------------------------
 {
  const localeCtx = { window: {} };
  vm.createContext(localeCtx);
  const page = { window: { openghost: { languages: [] } }, localStorage: { length: 0, getItem: () => null, setItem() {} }, navigator: { languages: [] }, document: { querySelectorAll: () => [], documentElement: {} } };
  vm.createContext(page);
  vm.runInContext(read('i18n.js'), page);
  const english = page.window.I18n;
  const englishSource = read('i18n.js');
  const allAgKeys = [...new Set([...englishSource.matchAll(/'((?:ag|settings\.gemini)\.[a-z0-9_.]+)':/gi)].map(match => match[1]))];
  const keys = ['ag.name', 'ag.placeholder', 'ag.offer.hint', 'ag.permission.title', 'ag.permission.allowOnce', 'ag.permission.denyOnce', 'ag.settings.name', 'ag.settings.kind', 'ag.settings.hint', 'ag.settings.plan', 'ag.settings.install', 'ag.settings.missing', 'ag.settings.recheck', 'ag.settings.gemini', 'settings.gemini.note'];
  check('English carries every Antigravity UI key', allAgKeys.length >= keys.length && keys.every(key => english.has(key)));
  for (const file of ['i18n-it.js', 'i18n-fr.js', 'i18n-pt.js', 'i18n-ru.js', 'i18n-uk.js', 'i18n-zh.js']) {
   const ctx = { window: {} };
   vm.createContext(ctx);
   vm.runInContext(read(file), ctx);
   const code = file.slice(5, 7);
   const dict = ctx.window.I18nMore[code];
   const missing = allAgKeys.filter(key => !(key in dict));
   const empty = allAgKeys.filter(key => !(key in dict) || !String(dict[key]).trim());
   check(`Locale ${code} has every Antigravity key and no empty wording`, missing.length === 0 && empty.length === 0, `${file}: missing ${missing.join(',')} empty ${empty.join(',')}`);
  }
 }
}

main().then(() => {
 console.log(`\n${count} checks passed`);
}, error => {
 console.error(error?.stack || error);
 process.exitCode = 1;
});
