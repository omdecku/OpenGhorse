(() => {
'use strict';

// The steps behind a finished reply, read from what the turn already saved (chat.js openPart/loop): what the model
// thought where the provider gave readable reasoning, the tools it called with their arguments and paired results, and
// the lines an edit changed. They are shown inside the quiet "Work process" fold when it is opened, never on their own.
// A provider's own blocks (step.native: signed thinking, encrypted reasoning) are never read here, and every value is
// put on the page as text.
const MOST = { steps: 200, chars: 2000, head: 1200, tail: 600, rows: 80, line: 400, preview: 88 };
const STORAGE_KEY = 'openghost.workLog';

function enabled() {
 try { return window.localStorage?.getItem(STORAGE_KEY) !== '0'; } catch { return true; }
}

// The page hides the existing logs and live lists at once when switched off, and shows them again when switched back.
function applySetting() {
 try {
  const root = document?.documentElement;
  if (!root) return;
  if (enabled()) root.removeAttribute?.('data-work-log');
  else root.setAttribute?.('data-work-log', 'off');
 } catch {}
}

function setEnabled(value) {
 try {
  if (value) window.localStorage?.removeItem?.(STORAGE_KEY);
  else window.localStorage?.setItem?.(STORAGE_KEY, '0');
 } catch {}
 applySetting();
}

function textOf(value) {
 if (typeof value === 'string') return value;
 if (Array.isArray(value)) return value.filter(part => typeof part?.text === 'string').map(part => part.text).join('\n');
 if (value && typeof value.text === 'string') return value.text;
 return '';
}

const more = omitted => I18n.t('work.more', { n: omitted });

// Long text keeps its start and says how much was left out; output of a command keeps both ends.
function cut(text, max = MOST.chars) {
 const said = String(text ?? '');
 return said.length > max ? `${said.slice(0, max)}\n${more(said.length - max)}` : said;
}

function headTail(text, max = MOST.chars, head = MOST.head, tail = MOST.tail) {
 const said = String(text ?? '');
 if (said.length <= max) return said;
 const first = Math.max(0, Math.min(head, max - Math.min(tail, said.length)));
 const last = Math.min(tail, said.length - first);
 const omitted = said.length - first - last;
 return omitted > 0 ? `${said.slice(0, first)}\n${more(omitted)}\n${said.slice(said.length - last)}` : said;
}

// The first readable line of a thought, kept short for the closed row; the text itself is always available on opening.
function previewOf(text) {
 const line = String(text ?? '').split('\n').map(part => part.replace(/\s+/g, ' ').trim()).find(Boolean) || '';
 const bare = line.replace(/[*_`#>]+/g, '').trim();
 if (bare.length <= MOST.preview) return bare;
 const short = bare.slice(0, MOST.preview - 1), space = short.lastIndexOf(' ');
 return `${(space > MOST.preview / 2 ? short.slice(0, space) : short).trimEnd()}…`;
}

function parsed(call) {
 const raw = call?.function?.arguments;
 if (raw && typeof raw === 'object') return { args: raw, raw: '' };
 const text = typeof raw === 'string' ? raw : '';
 if (!text.trim()) return { args: {}, raw: '' };
 try {
  const value = JSON.parse(text);
  return value && typeof value === 'object' && !Array.isArray(value) ? { args: value, raw: '' } : { args: {}, raw: text };
 } catch {
  return { args: {}, raw: text };
 }
}

// The arguments worth opening a step for: the command of a shell or git step, the path, address or words of the rest.
function argText(name, args, raw) {
 if (raw) return cut(raw);
 const parts = [], add = (key, value) => {
  if (value === undefined || value === null || value === '') return;
  parts.push(`${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
 };
 if (name === AgentTools.shell) add('command', args.command);
 else if (name === 'git') add('git', `git ${(Array.isArray(args.args) ? args.args : [args.args]).filter(Boolean).join(' ')}`);
 else for (const [key, value] of Object.entries(args)) {
  if (name === 'edit_file' && (key === 'old_string' || key === 'new_string')) continue;
  add(key, value);
 }
 return cut(parts.join('\n'));
}

const clip = line => typeof line === 'string' && line.length > MOST.line ? `${line.slice(0, MOST.line)}…` : line;

// The changed lines of an edit, from the same rows the live glance shows (agent-line.js), with the count of lines
// added and removed for the quiet mark beside the step.
function editRows(args) {
 const was = typeof args.old_string === 'string' ? args.old_string : '', now = typeof args.new_string === 'string' ? args.new_string : '';
 if (was === now) return null;
 const all = AgentLine.rows(was, now, Infinity);
 if (!all.length) return null;
 const plus = all.filter(row => row.kind === 'add' || row.kind === 'swap').length;
 const minus = all.filter(row => row.kind === 'del' || row.kind === 'swap').length;
 // The whole change is counted; the opened block keeps a little context around the changed lines instead of the
 // first unchanged lines of a long edit.
 const first = all.findIndex(row => row.kind !== 'same');
 if (first < 0) return null;
 let last = all.length - 1;
 while (last > first && all[last].kind === 'same') last--;
 const start = Math.max(0, first - 2), end = Math.min(all.length, last + 3);
 const region = all.slice(start, end), shown = region.slice(0, MOST.rows);
 const rows = shown.map(row => {
  if (row.kind === 'same') return { kind: 'same', text: clip(row.text) };
  if (row.kind === 'swap') return { kind: 'swap', was: clip(row.was), now: clip(row.now) };
  if (row.kind === 'del') return { kind: 'del', was: clip(row.was) };
  return { kind: 'add', now: clip(row.now) };
 });
 return { rows, more: Math.max(0, region.length - rows.length), plus, minus };
}

// The small mark at the left of a step, named by what the tool did rather than the tool's own name.
function iconOf(name) {
 if (name === AgentTools.shell || name === 'git') return 'run';
 if (name === 'read_file' || name === 'pdf_pages' || name === 'video_frames') return 'read';
 if (name === 'edit_file') return 'edit';
 if (name === 'write_file') return 'write';
 if (name === 'list_files') return 'list';
 if (name === 'web_search' || name === 'find_media') return 'search';
 if (name === 'fetch_url' || name.startsWith('browser_')) return 'web';
 if (name === 'spawn_agent' || name === 'wait_agent' || name === 'send_message' || name === 'interrupt_agent') return 'helper';
 if (name === 'mcp_manage' || name === 'mcp_resource' || name === 'mcp_prompt' || name === 'plugin_manage' || window.MCP?.resolve?.(name)) return 'mcp';
 return 'tool';
}

const failed = output => /^Error:/.test(output) || /^Exit code (?!0\b)/.test(output);

// The steps of one turn, in the order the model made them, from every assistant part that carries its id. The whole
// turn is gathered so a call at the end is paired with its result before the display limit is applied.
function collect(messages, turnId) {
 const out = [];
 if (turnId == null || !Array.isArray(messages)) return out;
 for (const entry of messages) {
  if (entry?.role !== 'assistant' || entry.turn !== turnId || !Array.isArray(entry.steps)) continue;
  for (const step of entry.steps) {
   if (step && typeof step === 'object') out.push(step);
  }
 }
 return out;
}

// Plain rows for the page: a thought for each step with readable reasoning_content, and a tool row for each call with
// its label (AgentLine.deed), arguments, paired result and, for an edit, its changed lines. `native` is never touched.
function rows(steps, cwd = '') {
 const list = Array.isArray(steps) ? steps : [], results = new Map();
 for (const step of list) if (step?.role === 'tool' && typeof step.tool_call_id === 'string') results.set(step.tool_call_id, { text: textOf(step.content), failed: typeof step.failed === 'boolean' ? step.failed : null, args: step.args && typeof step.args === 'object' && !Array.isArray(step.args) ? step.args : null });
 const out = [];
 for (const step of list) {
  if (!step || step.role !== 'assistant') continue;
  const thought = textOf(step.reasoning_content).trim();
  if (thought) out.push({ kind: 'think', text: cut(thought), preview: previewOf(thought) });
  for (const call of Array.isArray(step.tool_calls) ? step.tool_calls : []) {
   const name = call?.function?.name;
   if (typeof name !== 'string' || !name) continue;
   const read = parsed(call);
   const id = typeof call.id === 'string' ? call.id : '';
   const answered = !!id && results.has(id), result = answered ? results.get(id) : null, output = result?.text || '';
   // A rule may rewrite the call's arguments before it runs; the opened log shows what actually ran.
   const args = result?.args || read.args, raw = result?.args ? '' : read.raw;
   const deed = AgentLine.deed(name, args, cwd, null);
   if (!deed) continue;
   const isError = answered && (result.failed ?? failed(output));
   const diff = name === 'edit_file' ? editRows(args) : null;
   const icon = iconOf(name);
   out.push({
    kind: 'tool', name, id, verb: deed.verb, what: deed.what, icon,
    code: icon === 'run' || icon === 'read' || icon === 'edit' || icon === 'write' || icon === 'list',
    status: answered ? (isError ? 'error' : 'ok') : 'pending',
    args: argText(name, args, raw),
    result: answered ? (name === AgentTools.shell ? headTail(output) : cut(output)) : '',
    diff: diff?.rows || [], diffMore: diff?.more || 0, diffPlus: diff?.plus || 0, diffMinus: diff?.minus || 0,
   });
  }
 }
 const shown = out.slice(0, MOST.steps);
 if (out.length > shown.length) Object.defineProperty(shown, 'hidden', { value: out.length - shown.length });
 return shown;
}

function el(tag, cls, text) {
 const node = document.createElement(tag);
 if (cls) node.className = cls;
 if (text !== undefined) node.textContent = text;
 return node;
}

function block(cls, label, text) {
 const box = el('div', `work-log-block ${cls}`);
 if (label) box.append(el('div', 'work-log-label', label));
 box.append(el('pre', 'work-log-text', text));
 return box;
}

function diffBlock(diff, omitted) {
 const box = el('div', 'work-log-block work-log-diff');
 const add = (kind, text) => {
  const line = el('div', `work-log-diff-row is-${kind}`);
  line.append(el('span', 'work-log-sign', kind === 'add' ? '+' : kind === 'del' ? '−' : ' '), el('span', 'work-log-code', text));
  box.append(line);
 };
 for (const row of diff) {
  if (row.kind === 'same') add('same', row.text);
  else if (row.kind === 'swap') { add('del', row.was); add('add', row.now); }
  else if (row.kind === 'del') add('del', row.was);
  else add('add', row.now);
 }
 if (omitted > 0) box.append(el('div', 'work-log-label work-log-diff-more', I18n.t('work.moreLines', { n: omitted })));
 return box;
}

function statEl(plus, minus) {
 const stat = el('span', 'work-log-stat');
 if (plus) stat.append(el('i', 'is-plus', `+${plus}`));
 if (minus) stat.append(el('i', 'is-minus', `−${minus}`));
 return stat.children.length ? stat : null;
}

function expandable(row, label, detail, key = null, opened = null) {
 const wrap = el('div', `work-log-row ${row}`);
 const has = detail.children.length > 0;
 if (!has) {
  const line = el('div', 'work-log-step');
  for (const part of label) line.append(part);
  wrap.append(line);
  return wrap;
 }
 const button = el('button', 'work-log-step');
 button.type = 'button';
 const open = !!(opened && key != null && opened.has(key));
 button.setAttribute('aria-expanded', String(open));
 const chevron = el('span', 'work-log-chevron');
 chevron.setAttribute('aria-hidden', 'true');
 for (const part of label) button.append(part);
 button.append(chevron);
 detail.hidden = !open;
 button.addEventListener('click', () => {
  const next = button.getAttribute('aria-expanded') !== 'true';
  button.setAttribute('aria-expanded', String(next));
  detail.hidden = !next;
  if (opened && key != null) { if (next) opened.add(key); else opened.delete(key); }
 });
 wrap.append(button, detail);
 return wrap;
}

function toolRow(row, key = null, opened = null) {
 const detail = el('div', 'work-log-detail');
 if (row.args) detail.append(block('is-args', I18n.t('work.args'), row.args));
 if (row.diff?.length) detail.append(diffBlock(row.diff, row.diffMore || 0));
 if (row.result) detail.append(block(`is-result is-${row.status}`, row.status === 'error' ? I18n.t('work.result.error') : I18n.t('work.result.ok'), row.result));
 const icon = el('span', `work-log-icon is-${row.icon || 'tool'}`);
 icon.setAttribute('aria-hidden', 'true');
 const line = el('span', 'work-log-line');
 line.append(icon, el('span', 'work-log-verb', row.verb));
 if (row.what) line.append(el('span', `work-log-what${row.code ? ' is-code' : ''}`, row.what));
 const meta = el('span', 'work-log-meta');
 if (row.diffPlus || row.diffMinus) meta.append(statEl(row.diffPlus || 0, row.diffMinus || 0));
 if (row.status === 'error') meta.append(el('span', 'work-log-flag', I18n.t('work.result.error')));
 if (meta.children.length) line.append(meta);
 const label = [line];
 const cls = `is-tool is-${row.icon || 'tool'}${row.status === 'pending' ? ' is-pending' : row.status === 'error' ? ' is-error' : ''}`;
 return expandable(cls, label, detail, key, opened);
}

function thinkRow(row, key = null, opened = null) {
 const detail = el('div', 'work-log-detail');
 const box = el('div', 'work-log-block is-thought');
 box.append(el('div', 'work-log-thought', row.text));
 detail.append(box);
 const icon = el('span', 'work-log-icon is-think');
 icon.setAttribute('aria-hidden', 'true');
 const line = el('span', 'work-log-line');
 line.append(icon, el('span', 'work-log-verb', I18n.t('work.thinking')));
 if (row.preview) line.append(el('span', 'work-log-preview', row.preview));
 const label = [line];
 return expandable('is-think', label, detail, key, opened);
}

const dataOf = list => Array.isArray(list) ? list.filter(row => row && (row.kind === 'think' || row.kind === 'tool')) : [];

// Paints the rows of a live list into `body`, keeping the rows the user opened open across updates (`state.opened`).
function fill(body, list, state = {}) {
 const data = dataOf(list), hidden = Math.max(0, Number(list?.hidden) || 0), opened = state.opened || (state.opened = new Set());
 body.textContent = '';
 data.forEach((row, k) => {
  const key = row.kind === 'tool' && row.id ? `t:${row.id}` : `${k}:${row.kind}`;
  body.append(row.kind === 'think' ? thinkRow(row, key, opened) : toolRow(row, key, opened));
 });
 if (hidden > 0) body.append(el('div', 'work-log-more', I18n.t('work.moreSteps', { n: hidden })));
 return data.length;
}

// The work-log element for a reply's turn, or null when the turn left no readable steps.
function build(list) {
 const data = dataOf(list);
 if (!data.length || typeof document === 'undefined') return null;
 const root = el('div', 'work-log');
 const head = el('div', 'work-log-head');
 head.append(el('span', 'work-log-title', I18n.t('work.steps', { n: data.length })));
 const plus = data.reduce((sum, row) => sum + (row.diffPlus || 0), 0);
 const minus = data.reduce((sum, row) => sum + (row.diffMinus || 0), 0);
 const stat = plus || minus ? statEl(plus, minus) : null;
 if (stat) head.append(stat);
 root.append(head);
 const body = el('div', 'work-log-list');
 fill(body, list);
 root.append(body);
 return root;
}

applySetting();
window.WorkLog = { collect, rows, build, fill, cut, MOST, enabled, setEnabled, STORAGE_KEY };
})();
