'use strict';
// The steps behind a finished reply (work-log.js): collected from the turn's saved steps, labelled with the same deed
// words as the live line (agent-line.js), paired with their results, clamped, escaped, never reading native blocks.
// Real i18n.js, agent-line.js and work-log.js in a sandbox, plus the chat.js wiring.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert/strict');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
let count = 0;
const check = (name, ok, detail = '') => { assert.ok(ok, `${name}${detail ? ` — ${detail}` : ''}`); count++; console.log(`ok  ${name}`); };

// A small DOM good enough for the work log's own building: elements hold text only, never markup.
function makeDocument() {
 const make = tag => {
  const classes = new Set(), attrs = new Map(), listeners = new Map(), children = [];
  const node = {
   tagName: tag.toUpperCase(),
   get className() { return [...classes].join(' '); },
   set className(value) { classes.clear(); String(value).split(/\s+/).filter(Boolean).forEach(c => classes.add(c)); },
   classList: { add: (...c) => c.forEach(x => classes.add(x)), remove: (...c) => c.forEach(x => classes.delete(x)), contains: c => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
   children,
   parentNode: null,
   hidden: false,
   type: '',
   dataset: {},
   style: {},
   _text: '',
   get textContent() { return node._text + children.map(kid => kid.textContent).join(''); },
   set textContent(value) { node._text = String(value ?? ''); children.length = 0; },
   setAttribute(k, v) { attrs.set(k, String(v)); },
   getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
   hasAttribute(k) { return attrs.has(k); },
   append(...kids) { for (const kid of kids) { if (kid.parentNode) { const i = kid.parentNode.children.indexOf(kid); if (i >= 0) kid.parentNode.children.splice(i, 1); } kid.parentNode = node; children.push(kid); } },
   insertBefore(child, ref) { if (child.parentNode) { const i = child.parentNode.children.indexOf(child); if (i >= 0) child.parentNode.children.splice(i, 1); } child.parentNode = node; const i = children.indexOf(ref); if (i < 0) children.push(child); else children.splice(i, 0, child); },
   remove() { if (node.parentNode) { const i = node.parentNode.children.indexOf(node); if (i >= 0) node.parentNode.children.splice(i, 1); node.parentNode = null; } },
   addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
   click() { for (const fn of listeners.get('click') || []) fn({ target: node }); },
   querySelectorAll: () => [],
  };
  return node;
 };
 const all = root => {
  const out = [];
  const walk = node => { out.push(node); for (const kid of node.children) walk(kid); };
  walk(root);
  return out;
 };
 return {
  createElement: make,
  querySelectorAll: () => [],
  documentElement: { attrs: {}, setAttribute(k, v) { this.attrs[k] = String(v); }, removeAttribute(k) { delete this.attrs[k]; }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; } },
  _all: all,
 };
}

const doc = makeDocument();
const box = { console, document: doc };
box.window = box;
box.window.window = box;
const keep = new Map();
box.window.localStorage = {
 get length() { return keep.size; },
 getItem: key => keep.has(key) ? keep.get(key) : null,
 setItem: (key, value) => keep.set(key, String(value)),
 removeItem: key => keep.delete(key),
};
box.window.navigator = { languages: [] };
box.window.openghost = { platform: 'linux' };
box.AgentTools = { shell: 'run_bash', describe: () => ({ quote: '' }) };
vm.createContext(box);
for (const file of ['i18n.js', 'agent-line.js', 'work-log.js']) vm.runInContext(read(file), box, { filename: file });
const { WorkLog, AgentLine } = box;
const { t } = box.I18n;

check('The work log is on by default and leaves the page unmarked', WorkLog.enabled() === true && box.document.documentElement.getAttribute('data-work-log') === null);
check('Switching it off in settings stores the choice and marks the page so existing logs hide',
 (() => { WorkLog.setEnabled(false); return WorkLog.enabled() === false && box.window.localStorage.getItem(WorkLog.STORAGE_KEY) === '0' && box.document.documentElement.getAttribute('data-work-log') === 'off'; })());
check('Switching it back on clears the mark and brings the logs back',
 (() => { WorkLog.setEnabled(true); return WorkLog.enabled() === true && box.window.localStorage.getItem(WorkLog.STORAGE_KEY) === null && box.document.documentElement.getAttribute('data-work-log') === null; })());

const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } });
const assistant = (reasoning, calls = [], extra = {}) => ({ role: 'assistant', content: '', ...(reasoning ? { reasoning_content: reasoning } : {}), tool_calls: calls, ...extra });
const result = (id, content) => ({ role: 'tool', tool_call_id: id, content });

const messages = [
 { role: 'user', text: 'Поправь тест', turn: 't1' },
 { role: 'assistant', turn: 't1', steps: [
  assistant('First I read the file.', [call('c1', 'read_file', { path: 'src/app.js' })], { native: 'NATIVE-SECRET-1' }),
  result('c1', 'const app = 1;'),
 ] },
 { role: 'assistant', turn: 't1', steps: [
  assistant('', [
   call('c2', 'edit_file', { path: 'src/app.js', old_string: 'a\nb', new_string: 'a\nc' }),
   call('c3', 'run_bash', { command: 'npm test' }),
  ], { native: [{ type: 'thinking', thinking: 'NATIVE-SECRET-2' }] }),
  result('c2', 'Edited src/app.js, 1 place changed'),
  result('c3', 'Exit code 0\nall good'),
 ] },
 { role: 'assistant', turn: 't2', steps: [assistant('', [call('x1', 'read_file', { path: 'other.js' })]), result('x1', 'other')] },
];

// Gather: every assistant part of the turn, in order; other turns and non-step roles left out.
const steps = WorkLog.collect(messages, 't1');
check('Steps are gathered from every assistant part of the turn in order', steps.length === 5 && steps[0].role === 'assistant' && steps.at(-1).role === 'tool' && steps.at(-1).tool_call_id === 'c3', JSON.stringify(steps.map(s => s.role)));
check('Steps of another turn are not taken', !JSON.stringify(steps).includes('other.js'));
check('No turn or no steps gives nothing', WorkLog.collect(messages, null).length === 0 && WorkLog.collect(messages, 'missing').length === 0 && WorkLog.collect(null, 't1').length === 0);

// Rows: reasoning where readable, calls labelled with the live line's own words and paired with their results.
const rows = WorkLog.rows(steps, '/work/project');
check('Readable reasoning becomes a thought row first', rows[0].kind === 'think' && rows[0].text === 'First I read the file.', JSON.stringify(rows[0]));
check('A read is labelled as on the live line', rows[1].kind === 'tool' && rows[1].verb === t('deed.read') && rows[1].what === 'app.js' && rows[1].status === 'ok', JSON.stringify(rows[1]));
check('A read shows its path and output', rows[1].args === 'path: src/app.js' && rows[1].result === 'const app = 1;');
check('An edit is labelled as on the live line', rows[2].verb === t('deed.edit') && rows[2].what === 'app.js' && rows[2].status === 'ok');
const swap = rows[2].diff.find(r => r.kind === 'swap');
check('An edit keeps its changed lines from AgentLine.rows', !!swap && swap.was === 'b' && swap.now === 'c', JSON.stringify(rows[2].diff));
check('An edit leaves its old/new strings out of the plain arguments', !rows[2].args.includes('old_string') && rows[2].args.includes('path: src/app.js'), rows[2].args);
check('A shell command is labelled with the command', rows[3].verb === t('deed.run') && rows[3].what === 'npm test' && rows[3].status === 'ok');
check('A shell result keeps its exit code', rows[3].result === 'Exit code 0\nall good', JSON.stringify(rows[3].result));
check('Native blocks never reach the rows', !JSON.stringify(rows).includes('NATIVE-SECRET'));
check('A thought keeps a short preview for its closed row', rows[0].preview === 'First I read the file.', rows[0].preview);
check('An edit carries its added and removed line counts', rows[2].diffPlus === 1 && rows[2].diffMinus === 1, JSON.stringify([rows[2].diffPlus, rows[2].diffMinus]));

const markdownThought = WorkLog.rows([assistant('**Checking the styles**\nThen the tests.')])[0];
check('A thought preview is plain text from its first line', markdownThought.preview === 'Checking the styles', markdownThought.preview);
const longThought = WorkLog.rows([assistant('word '.repeat(60))])[0];
check('A long thought preview ends in an ellipsis and stays short', longThought.preview.length <= 89 && longThought.preview.endsWith('…'), longThought.preview);

const marked = WorkLog.rows([assistant('', [
 call('i1', 'list_files', { path: 'src' }), call('i2', 'write_file', { path: 'new.js', content: 'x' }),
 call('i3', 'web_search', { query: 'test' }), call('i4', 'fetch_url', { url: 'https://example.com/a' }),
 call('i5', 'spawn_agent', { task_name: 'scout' }), call('i6', 'mcp_prompt', { name: 'review' }),
])], '');
const markOf = name => marked.find(row => row.name === name);
check('Every tool row names its own mark: list, write, search, web, helper, mcp',
 ['list_files', 'write_file', 'web_search', 'fetch_url', 'spawn_agent', 'mcp_prompt'].map((name, k) => markOf(name)?.icon === ['list', 'write', 'search', 'web', 'helper', 'mcp'][k]).every(Boolean),
 JSON.stringify(marked.map(row => [row.name, row.icon])));
check('Paths and commands are marked as code, words and hosts are not', markOf('list_files').code && markOf('write_file').code && !markOf('web_search').code && !markOf('fetch_url').code);

const statusDom = WorkLog.build(WorkLog.rows([
 assistant('', [
  call('w1', 'edit_file', { path: 'app.js', old_string: 'a\nb', new_string: 'a\nc' }),
  call('w2', 'run_bash', { command: 'false' }),
  call('w3', 'read_file', { path: 'slow.txt' }),
 ]),
 result('w1', 'Edited app.js'),
 result('w2', 'Exit code 1\nno', true),
], ''));
const statusRows = doc._all(statusDom).filter(n => n.className.includes('work-log-row'));
const editDomRow = doc._all(statusDom).find(n => n.className.includes('work-log-row') && n.className.includes('is-edit')) || statusRows[0];
check('An edit row shows its line counts beside the label', doc._all(editDomRow).some(n => n.className === 'work-log-stat' && n.textContent === '+1−1'));
const errorDomRow = statusRows.find(n => n.className.includes('is-error'));
check('A failed row is marked and says so beside its label', !!errorDomRow && doc._all(errorDomRow).some(n => n.className === 'work-log-flag' && n.textContent === t('work.result.error')));
const pendingDomRow = statusRows.find(n => n.className.includes('is-pending'));
check('A running row is marked in its row and keeps its own icon slot', !!pendingDomRow && doc._all(pendingDomRow).some(n => n.className === 'work-log-icon is-read'));
check('Each row carries a mark for its kind', statusRows.every(row => doc._all(row).some(n => n.className.startsWith('work-log-icon is-'))));
check('The log heading adds the sum of changed lines', doc._all(statusDom).some(n => n.className === 'work-log-head' && doc._all(n).some(x => x.className === 'work-log-stat' && x.textContent === '+1−1')));
const editDetail = doc._all(editDomRow).find(n => n.className === 'work-log-detail');
check('An edit opens its diff with signs, not raw markup', !!editDetail && doc._all(editDetail).some(n => n.className === 'work-log-diff-row is-add' && n.textContent.includes('+') && n.textContent.includes('c')) && doc._all(editDetail).some(n => n.className === 'work-log-diff-row is-same'));
const errorDetail = doc._all(errorDomRow).find(n => n.className === 'work-log-detail');
check('A failed step opens its output marked as failed', !!errorDetail && doc._all(errorDetail).some(n => n.className.includes('work-log-block is-result is-error') && doc._all(n).some(x => x.className === 'work-log-label' && x.textContent === t('work.result.error'))));
const thinkDom = WorkLog.build([rows[0]]);
const thinkDomRow = doc._all(thinkDom).find(n => n.className.includes('work-log-row is-think'));
const thoughtPreview = doc._all(thinkDomRow).find(n => n.className === 'work-log-preview');
check('A closed thought row shows only its first line as a preview', !!thoughtPreview && thoughtPreview.textContent === rows[0].preview);
const thoughtDetail = doc._all(thinkDomRow).find(n => n.className === 'work-log-detail');
check('An open thought shows its words as prose, not a code block', !!thoughtDetail && doc._all(thoughtDetail).some(n => n.className === 'work-log-thought' && n.textContent === rows[0].text));

const noReasoning = WorkLog.rows([assistant('', [], { native: [{ type: 'thinking', thinking: 'ENCRYPTED-ONLY' }] })], '');
check('A step with only native reasoning gives no thought row', noReasoning.length === 0 && !JSON.stringify(noReasoning).includes('ENCRYPTED-ONLY'));
check('Reasoning is localised and cut when long', WorkLog.rows([assistant('x'.repeat(2500))])[0].text === `${'x'.repeat(2000)}\n${t('work.more', { n: 500 })}`);

// Status from the paired result: the execution status is kept apart from the text the user read.
const withStatus = (id, content, failed) => ({ role: 'tool', tool_call_id: id, content, failed });
const statuses = WorkLog.rows([
 assistant('', [
  call('e1', 'run_bash', { command: 'false' }), call('e2', 'read_file', { path: 'gone.txt' }),
  call('e3', 'read_file', { path: 'guide.md' }), call('e4', 'read_file', { path: 'banner.txt' }),
  call('e5', 'read_file', { path: 'partial.md' }), call('e6', 'read_file', { path: 'old-guide.md' }),
  call('e7', 'read_file', { path: 'old-gone.txt' }), call('p1', 'read_file', { path: 'wait.txt' }),
 ]),
 result('e1', 'Exit code 2\nboom'),
 result('e2', 'Error: no such file'),
 withStatus('e3', 'Error handling guide\n1. Restart the app', false),
 withStatus('e4', 'Error: written by the file itself', false),
 withStatus('e5', 'partial output', true),
 result('e6', 'Error handling guide'),
 result('e7', 'Error: no such file'),
], '');
check('A failed exit code marks its step failed', statuses[0].status === 'error' && statuses[0].result.includes('Exit code 2'));
check('An error result marks its step failed', statuses[1].status === 'error');
check('A successful read of a guide beginning with Error stays ok beside the missing file', statuses[2].status === 'ok' && statuses[2].result.startsWith('Error handling guide'));
check('A file whose own text begins with Error: is not marked failed', statuses[3].status === 'ok');
check('A recorded failure is read from the status, not only the text', statuses[4].status === 'error');
check('Old results without a status still tell a guide from a missing file', statuses[5].status === 'ok' && statuses[6].status === 'error');
check('A call without a result stays pending with no output', statuses[7].status === 'pending' && statuses[7].result === '');

// Malformed arguments, unknown tools and missing calls do not break the log.
const messy = WorkLog.rows([
 assistant('', [call('m1', 'run_bash', '{"command": broken'), call('m2', 'read_file', ''), call('m3', 'record', { text: 'note' }), call('m4', 'plan', { steps: [] }), { id: 'm5', function: {} }, null]),
], '');
check('Broken arguments are tolerated and shown as written', messy.length === 2 && messy[0].verb === t('deed.run') && messy[0].args.includes('broken'), JSON.stringify(messy));
check('Empty arguments fall back to an empty call', messy[1].verb === t('deed.read') && messy[1].what === '' && messy[1].args === '');
check('Tools without a deed line do not become rows', !JSON.stringify(messy).includes('record') && !JSON.stringify(messy).includes('plan'));
check('Not a list of steps gives no rows', WorkLog.rows(null, '').length === 0 && WorkLog.rows([null, 'x', { role: 'user', content: 'hi' }], '').length === 0);

// Clamping: long text keeps its start and says what was left; command output keeps both ends.
const long = 'y'.repeat(3000);
const big = WorkLog.rows([assistant('', [call('b1', 'read_file', { path: 'big.txt' })]), result('b1', long)], '');
check('Long tool output is cut with the localised count', big[0].result === `${'y'.repeat(2000)}\n${t('work.more', { n: 1000 })}`);
const longArgs = WorkLog.rows([assistant('', [call('b2', 'write_file', { path: 'big.txt', content: long })])], '');
check('Long arguments are cut too', longArgs[0].args.startsWith('path: big.txt') && longArgs[0].args.includes('more characters') && longArgs[0].args.length < 2200);
const shellOut = 'HEAD-MARK' + 'z'.repeat(5000) + 'TAIL-MARK';
const shell = WorkLog.rows([assistant('', [call('b3', 'run_bash', { command: 'cat big' })]), result('b3', shellOut)], '');
check('Long command output keeps its head and tail and says how much was left', shell[0].result.startsWith('HEAD-MARK') && shell[0].result.endsWith('TAIL-MARK') && shell[0].result.includes('more characters') && shell[0].result.length < 2200, shell[0].result.length);
const manyCalls = Array.from({ length: 250 }, (_, k) => call(`k${k}`, 'read_file', { path: `f${k}.js` }));
const capped = WorkLog.rows([assistant('', manyCalls)], '');
check('At most 200 rows are built for one turn and the hidden count is kept', capped.length === 200 && capped.hidden === 50);
const manySteps = Array.from({ length: 250 }, (_, k) => assistant('', [call(`s${k}`, 'read_file', { path: `g${k}.js` })]));
check('Every step of a long turn is gathered so calls pair with results', WorkLog.collect([{ role: 'assistant', turn: 't9', steps: manySteps }], 't9').length === 250);
const boundarySteps = Array.from({ length: 199 }, (_, k) => assistant('', [call(`q${k}`, 'read_file', { path: `q${k}.js` })]));
boundarySteps.push(assistant('', [call('last', 'read_file', { path: 'last.txt' })]), result('last', 'LAST-RESULT'));
const boundary = WorkLog.rows(WorkLog.collect([{ role: 'assistant', turn: 'tb', steps: boundarySteps }], 'tb'), '');
check('A call at the 200-step boundary still pairs with the result after it', boundary.length === 200 && boundary.at(-1).status === 'ok' && boundary.at(-1).result === 'LAST-RESULT');
const cappedRoot = WorkLog.build(capped);
check('The built log shows how many steps were hidden', !!cappedRoot && doc._all(cappedRoot).some(n => n.className.includes('work-log-more') && n.textContent === t('work.moreSteps', { n: 50 })));
const bigDiff = WorkLog.rows([assistant('', [call('d1', 'edit_file', { path: 'a.txt', old_string: Array.from({ length: 90 }, (_, k) => `old ${k}`).join('\n'), new_string: Array.from({ length: 90 }, (_, k) => `new ${k}`).join('\n') })])], '');
check('A large edit diff is capped and says how many lines are hidden', bigDiff[0].diff.length <= 80 && bigDiff[0].diffMore > 0, JSON.stringify([bigDiff[0].diff.length, bigDiff[0].diffMore]));

// Long edits keep the whole change counted and open around the lines that changed, not the first unchanged lines.
const longA = Array.from({ length: 510 }, (_, k) => `line ${k}`).join('\n');
const longB = longA.replace('line 300', 'line 300 changed');
const longEdit = WorkLog.rows([assistant('', [call('d2', 'edit_file', { path: 'long.txt', old_string: longA, new_string: longB })])], '')[0];
check('A one-line change inside a 510-line edit is counted as one line each way', longEdit.diffPlus === 1 && longEdit.diffMinus === 1, JSON.stringify([longEdit.diffPlus, longEdit.diffMinus]));
check('Its opened diff shows the changed line, not only unchanged lines', longEdit.diff.some(row => row.kind === 'swap' && row.now === 'line 300 changed') && longEdit.diff.length < 10, JSON.stringify(longEdit.diff));
const lateA = Array.from({ length: 700 }, (_, k) => `row ${k}`).join('\n');
const lateB = lateA.replace('row 650', 'row 650 changed');
const lateEdit = WorkLog.rows([assistant('', [call('d3', 'edit_file', { path: 'late.txt', old_string: lateA, new_string: lateB })])], '')[0];
check('A change past line 600 of an edit is still found and counted', lateEdit.diffPlus === 1 && lateEdit.diffMinus === 1 && lateEdit.diff.some(row => row.kind === 'swap' && row.now === 'row 650 changed'), JSON.stringify([lateEdit.diffPlus, lateEdit.diffMinus]));

// A rule may rewrite arguments before a step runs; the saved result carries them so the log shows what actually ran.
const rewritten = WorkLog.rows([
 assistant('', [call('rw1', 'run_bash', { command: 'npm test' }), call('rw2', 'edit_file', { path: 'a.js', old_string: 'x', new_string: 'y' })]),
 { role: 'tool', tool_call_id: 'rw1', content: 'Exit code 0\nok', failed: false, args: { command: 'npm run safe' } },
 { role: 'tool', tool_call_id: 'rw2', content: 'Edited a.js', failed: false, args: { path: 'a.js', old_string: 'old', new_string: 'real' } },
], '');
check('A rule-rewritten command is shown as the command that ran', rewritten[0].what === 'npm run safe' && rewritten[0].args.includes('npm run safe') && !rewritten[0].args.includes('npm test'), JSON.stringify(rewritten[0]));
check('A rule-rewritten edit shows the lines that actually changed', rewritten[1].diff.some(row => row.kind === 'swap' && row.now === 'real') && !rewritten[1].diff.some(row => row.now === 'y'), JSON.stringify(rewritten[1].diff));

// Reload determinism: the same saved turn gives the same rows every time.
check('Reading the same saved turn again gives the same log', JSON.stringify(WorkLog.rows(WorkLog.collect(messages, 't1'), '/work/project')) === JSON.stringify(rows));

// DOM: built as text only, collapsed details toggled by their own button with aria-expanded.
const dangerous = 'Result <img src=x onerror="alert(1)"> & <b>bold</b>';
const domRows = WorkLog.rows([
 assistant('Think <script>alert(1)</script>', [call('v1', 'read_file', { path: 'x.txt' })]),
 result('v1', dangerous),
], '');
const root = WorkLog.build(domRows);
check('An empty list builds nothing', WorkLog.build([]) === null && WorkLog.build(null) === null);
check('A non-empty list builds the work log with its heading', !!root && root.className === 'work-log' && doc._all(root).some(n => n.className === 'work-log-head' && n.textContent === t('work.steps', { n: 2 })));
const stepsFound = doc._all(root).filter(n => n.className === 'work-log-step');
check('Each row has a step line, a thought and a tool', stepsFound.length === 2 && stepsFound.every(n => n.tagName === 'BUTTON' && n.type === 'button' && n.getAttribute('aria-expanded') === 'false'), JSON.stringify(stepsFound.map(n => [n.tagName, n.getAttribute('aria-expanded')])));
const details = doc._all(root).filter(n => n.className === 'work-log-detail');
check('Details start hidden', details.length === 2 && details.every(n => n.hidden === true));
stepsFound[1].click();
check('Pressing a step opens its details and says so', stepsFound[1].getAttribute('aria-expanded') === 'true' && details[1].hidden === false && details[0].hidden === true);
stepsFound[1].click();
check('Pressing it again closes them', stepsFound[1].getAttribute('aria-expanded') === 'false' && details[1].hidden === true);
const texts = doc._all(root).map(n => n.textContent).filter(Boolean).join('\n');
check('Untrusted text is put on the page as text, not markup', texts.includes(dangerous) && texts.includes('Think <script>alert(1)</script>'));
check('The page source of the log never writes HTML', !read('work-log.js').includes('innerHTML') && !read('work-log.js').includes('outerHTML'));
check('The diff rows render addition and removal lines as text', !!WorkLog.build(WorkLog.rows([assistant('', [call('v2', 'edit_file', { path: 'a.js', old_string: 'was', new_string: 'now' })])], '')) && doc._all(WorkLog.build(WorkLog.rows([assistant('', [call('v2', 'edit_file', { path: 'a.js', old_string: 'was', new_string: 'now' })])], ''))).some(n => n.className === 'work-log-diff-row is-add'));

// Live list: rows painted as steps come, the pending step marked, and a step the user opened staying open as results arrive.
const liveState = { opened: new Set() };
const liveBody = doc.createElement('div');
const pendingRows = WorkLog.rows([assistant('Jotting it down.', [call('l1', 'run_bash', { command: 'sleep 10' })])], '');
WorkLog.fill(liveBody, pendingRows, liveState);
const pendingRow = doc._all(liveBody).find(n => n.className.includes('is-pending'));
check('A step still running is painted as pending while the turn works', !!pendingRow && pendingRow.className.includes('is-tool'), JSON.stringify(doc._all(liveBody).map(n => n.className)));
const pendingSteps = doc._all(liveBody).filter(n => n.className === 'work-log-step' && n.tagName === 'BUTTON');
check('A live thought and a live pending call each have their own line', pendingSteps.length === 2 && pendingSteps[1].getAttribute('aria-expanded') === 'false');
pendingSteps[1].click();
check('Opening a live step records it in the state', liveState.opened.has('t:l1'));
const finishedRows = WorkLog.rows([assistant('Jotting it down.', [call('l1', 'run_bash', { command: 'sleep 10' })]), result('l1', 'Exit code 0\nslept')], '');
WorkLog.fill(liveBody, finishedRows, liveState);
const updatedRow = doc._all(liveBody).find(n => n.className.includes('is-tool'));
const updatedSteps = doc._all(updatedRow).filter(n => n.className === 'work-log-step' && n.tagName === 'BUTTON');
check('When the result arrives the open step stays open and its output appears', !updatedRow.className.includes('is-pending') && updatedSteps[0].getAttribute('aria-expanded') === 'true' && doc._all(updatedRow).some(n => n.textContent === 'Exit code 0\nslept'));
const reopenedDetail = doc._all(updatedRow).find(n => n.className === 'work-log-detail');
reopenedDetail && updatedSteps[0].click();
check('Closing a live step again forgets it', !liveState.opened.has('t:l1'));
check('An empty live paint leaves the list empty', WorkLog.fill(liveBody, [], liveState) === 0 && liveBody.children.length === 0);

// Wiring: the renderer, index and styles carry the log inside the existing fold.
const chat = read('chat.js'), html = read('index.html'), css = read('styles.css'), line = read('agent-line.js'), general = read('settings-general.js');
check('index.html loads work-log.js after agent-line.js and before chat.js', html.includes('<script src="agent-line.js"></script>\n  <script src="work-log.js"></script>') || (html.indexOf('agent-line.js') < html.indexOf('work-log.js') && html.indexOf('work-log.js') < html.indexOf('src="chat.js"')));
check('The fold gathers steps and builds the log', chat.includes('const logOn = window.WorkLog?.enabled?.() !== false;') && chat.includes('const steps = logOn ? window.WorkLog?.collect(conv.messages, turn.id) || [] : [];') && chat.includes('window.WorkLog.rows(window.WorkLog.collect(conv.messages, entry.turn), this.cwd(conv))') && chat.includes('const log = window.WorkLog?.build(steps) || null;'));
check('The log is part of what the fold hides and is placed before the answer', chat.includes('const hidden = [...items, ...(inner ? [inner] : []), ...(log ? [log] : [])];') && chat.includes('finalEl.insertBefore(log, inner ? inner.nextSibling : finalEl.firstChild);'));
check('The saved fold brings the log back on reload', /restoreFolds\(conv\)[\s\S]*applyWorkFold\(conv, finalEl, work\)/.test(chat));
check('A stopped, failed or unanswered turn keeps its log and restores it on reload', chat.includes('keepWorkLog(conv, turn) {') && chat.includes('if (logOn) this.keepWorkLog(conv, turn);') && chat.includes('if (at < 0) { if (logOn) this.keepWorkLog(conv, turn); return; }') && chat.includes('part.entry.workLogKept = true;') && /workLogKept[\s\S]*insertBefore\(log, finalEl\.firstChild\)/.test(chat.slice(chat.indexOf('restoreFolds(conv) {'))));
check('The live line exports the same rows and diff for edits', line.includes('window.AgentLine = { deed, show, glance, thought, rows, diff };'));
check('A rule hook and the log share the step failure status, not the shape of its text', chat.includes("const failed = typeof step.failed === 'boolean' ? step.failed : /^Error:/.test(output) || /^Exit code (?!0\\b)/.test(output);") && chat.includes('if (step) step.failed = failed;') && chat.includes('if (step?.changed) saved.args = step.args;'));
check('The log is styled inside the existing quiet fold', css.includes('.work-log-step') && css.includes('.work-log-diff-row.is-add') && css.includes('prefers-reduced-motion'));
check('The log has its own step marks, quiet detail wells and smooth opening', css.includes('.work-log-icon.is-run') && css.includes('.work-log-icon.is-edit') && css.includes('.work-log-detail') && css.includes('var(--well-bg)') && css.includes('work-log-open'));
check('The finished fold carries the step count and the live line pulses', chat.includes("count.className = 'work-fold-count'") && chat.includes('work-live-pulse') && css.includes('.work-fold-count') && css.includes('.work-live-pulse'));
check('The steps show live while the turn works', chat.includes('syncWorkLog(conv, turn) {') && chat.includes('this.syncWorkLog(conv, turn);') && chat.includes('this.clearWorkLog(turn);') && chat.indexOf('this.clearWorkLog(turn);', chat.indexOf('async end(conv, turn')) < chat.indexOf('this.foldWork(conv, turn, error, aborted);', chat.indexOf('async end(conv, turn')));
check('Live rows are painted by WorkLog.fill and the live line has its own quiet style', chat.includes('window.WorkLog.fill(state.body, rows, state);') && css.includes('.work-live .work-fold') && css.includes('.work-log-row.is-pending'));
check('Settings → General has a Work log switch, on by default via WorkLog',
 general.includes('class WorkLogSettings') && general.includes('work-log-switch') && general.includes('window.WorkLog?.setEnabled?.(') && general.includes("t('settings.workLog.hint')"));
check('The switch stops live and finished logs and hides existing ones at once',
 chat.includes('window.WorkLog?.enabled?.() === false') && chat.includes('window.WorkLog?.enabled?.() !== false') && chat.includes('window.WorkLog.enabled?.() !== false') && css.includes('html[data-work-log="off"]'));
for (const file of ['i18n.js', 'i18n-fr.js', 'i18n-it.js', 'i18n-pt.js', 'i18n-ru.js', 'i18n-uk.js', 'i18n-zh.js']) {
 const src = read(file);
 check(`${file} carries the work log words`, ['work.steps', 'work.thinking', 'work.args', 'work.result.ok', 'work.result.error', 'work.more', 'work.moreLines', 'work.moreSteps', 'settings.workLog', 'settings.workLog.hint'].every(key => src.includes(`'${key}':`)));
}

console.log(`\n${count} checks passed`);
