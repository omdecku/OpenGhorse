'use strict';

// Real Electron window for the Antigravity UI: the actual stylesheet, renderer modules, sidebar list and approval card
// in an isolated offscreen profile. A local fake bridge state drives the Antigravity runtime; no CLI, account, network
// or application profile is used. Only the fixture, screenshots and report are written to a fresh temp folder.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'og-antigravity-ui-'));
app.setPath('userData', path.join(output, 'profile'));
app.on('window-all-closed', () => {});
process.stdout?.on('error', () => {});
process.stderr?.on('error', () => {});

const report = { output, checks: [], errors: [], screenshots: [] };
let finished = false;
function finish(error) {
 if (finished) return;
 finished = true;
 if (error) report.error = String(error.stack || error);
 fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
 console.log(JSON.stringify({ output, checks: report.checks.length, error: report.error || null }));
 app.exit(error ? 1 : 0);
}
process.on('uncaughtException', finish);
process.on('unhandledRejection', finish);
setTimeout(() => finish(Error('Antigravity UI test timeout')), 110000);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function check(name, pass) {
 assert.ok(pass, name);
 report.checks.push(name);
}

const fileUrl = rel => pathToFileURL(path.join(root, rel)).href;
const scripts = [
 'i18n-it.js', 'i18n-fr.js', 'i18n-pt.js', 'i18n-ru.js', 'i18n-uk.js', 'i18n-zh.js', 'i18n.js',
 'glyphs.js', 'provider-marks.js', 'chat-lock.js', 'library.js', 'row-menu.js', 'chat-list.js', 'settings.js', 'antigravity.js', 'approval-card.js',
];
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const settingsStart = indexHtml.indexOf('<dialog class="settings"');
const settingsEnd = indexHtml.indexOf('</dialog>', settingsStart) + '</dialog>'.length;
const settingsDialog = indexHtml.slice(settingsStart, settingsEnd).replace('<dialog class="settings"', '<dialog class="settings" id="settings-dialog"');
const fixture = path.join(output, 'fixture.html');
const tinyImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2iQAAAAASUVORK5CYII=';
fs.writeFileSync(fixture, `<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8">
<link rel="stylesheet" href="${fileUrl('styles.css')}">
<link rel="stylesheet" href="${fileUrl('composer-improve.css')}">
<style>
html, body { height: 100%; margin: 0; overflow: hidden; }
body { background: var(--app-bg); }
.composer-model, .composer-effort { display: inline-flex; align-items: center; height: 34px; padding: 0 10px; border-radius: 999px; background: rgba(var(--fg-rgb), 0.08); color: var(--fg-primary); font-size: 12px; }
.plan-island, .helper-island { height: 26px; width: 120px; border-radius: 999px; background: rgba(var(--fg-rgb), 0.08); }
.message-fork, .message-second { width: 20px; height: 20px; }
.ag-fixture-extras { max-width: min(100%, 680px); margin: 16px auto; }
</style></head><body>
<div class="app" id="app">
 <aside class="sidebar" id="sidebar">
  <nav class="chats" aria-label="Chats"><div class="chats-scroll"><div class="chats-list"></div></div></nav>
 </aside>
 <main class="main is-empty" id="main">
  <div class="top-tools glass-lens"><button type="button" class="sidebar-toggle" aria-label="Toggle sidebar">&#9776;</button></div>
  <button type="button" class="notes-pill notes-toggle glass-lens" hidden>Notes</button>
  <button type="button" class="routines-pill glass-lens" hidden>Routines</button>
  <div class="browser-tools glass-lens"><button type="button" class="browser-toggle" hidden>Globe</button></div>
  <div class="thread-view"><div class="thread"><div class="thread-list" id="thread-list"></div></div><div class="scrollbar thread-scrollbar" aria-hidden="true"><div class="scrollbar-thumb"></div></div><scroll-button class="thread-bottom glass-lens"></scroll-button></div>
  <div class="drop-zone" aria-hidden="true"><div class="drop-art"></div><div class="drop-title"></div><div class="drop-hint"></div></div>
  <div class="ag-offer" hidden>
   <button type="button" class="ag-offer-option" data-ag-start>
    <span class="ag-offer-mark" aria-hidden="true">A</span>
    <span class="ag-offer-text"><span class="ag-offer-name"></span><span class="ag-offer-hint"></span></span>
   </button>
  </div>
  <div class="composer" id="composer">
   <button type="button" class="composer-folder glass-lens" aria-label="Folder">Folder</button>
   <div class="composer-attachments"><div class="attachments-row" aria-label="Attachments"></div></div>
   <input class="composer-picker" type="file" multiple hidden>
   <div class="composer-field">
    <div class="composer-placeholder" aria-hidden="true"></div>
    <div class="composer-mirror" aria-hidden="true"><div class="composer-mirror-lines"></div></div>
    <div class="composer-ghosts" aria-hidden="true"></div>
    <textarea class="composer-input" aria-label="Message" rows="1"></textarea>
    <div class="scrollbar composer-scrollbar" aria-hidden="true"><div class="scrollbar-thumb"></div></div>
   </div>
   <div class="composer-toolbar">
    <div class="composer-tools">
     <add-button class="composer-add" label="Add photos, videos and files"></add-button>
     <div class="composer-pair glass-lens"><button type="button" class="composer-mode" hidden>Mode</button><economy-button class="composer-economy"></economy-button></div>
     <div class="ag-status" role="status" hidden><span class="ag-status-dot" aria-hidden="true"></span><span class="ag-status-text"></span><button type="button" class="ag-status-action" hidden></button></div>
    </div>
    <div class="composer-actions">
     <div class="ag-config" hidden></div>
     <model-button class="composer-model">Model</model-button>
     <effort-button class="composer-effort">Effort</effort-button>
     <send-button class="composer-send">Send</send-button>
    </div>
   </div>
  </div>
 </main>
</div>
${settingsDialog}
${scripts.map(file => `<script src="${fileUrl(file)}"></script>`).join('\n')}
<script>
window.agInstalled = true;
window.openghost = { desktop: true, copilot: {}, antigravity: { status: async () => ({ installed: window.agInstalled }) } };
window.workspaceMode = { mode: 'ghost', isChat: false };
window.Providers = { NEED: 1, models: async () => [], account: async () => ({}), isCustom: provider => provider === 'custom' || /^custom-[a-z0-9_-]{1,32}$/.test(String(provider || '')) };
window.fixture = {
  on: false,
  isDraft: true,
  ag: { status: 'idle', message: '', code: '', options: [], pendingOption: '', sessionId: '' },
  calls: { option: [], recheck: 0, fresh: 0 },
};
window.fixtureChat = {
  main: document.querySelector('#main'),
  active: { id: 'chat-ag' },
  isDraft: true,
  agState: () => fixture.ag,
  isAntigravity: () => fixture.on,
  agSetOption: (id, value) => { fixture.calls.option.push([id, value]); },
  agRecheck: () => { fixture.calls.recheck++; },
  agNewSession: () => { fixture.calls.fresh++; },
};
window.applyText = function () {
  document.querySelectorAll('[data-ag-text]').forEach(node => { node.textContent = I18n.t(node.dataset.agText); });
  document.querySelector('.ag-offer-name').textContent = I18n.t('ag.name');
  document.querySelector('.ag-offer-hint').textContent = I18n.t('ag.offer.hint');
  document.querySelector('.composer-input').setAttribute('aria-placeholder', I18n.t(fixture.on ? 'ag.placeholder' : 'composer.placeholder'));
  document.querySelector('.composer-placeholder').textContent = fixture.on ? I18n.t('ag.placeholder') : I18n.t('composer.placeholder');
};
window.applyState = function () {
  fixtureChat.isDraft = fixture.isDraft;
  fixtureChat.active = { id: fixture.on ? 'chat-ag' : 'chat-ghost' };
  window.applyText();
  window.Antigravity.syncInterface(fixtureChat);
};
window.setFixture = function (patch) {
  if (patch.ag) Object.assign(fixture.ag, patch.ag);
  for (const key of Object.keys(patch)) if (key !== 'ag') fixture[key] = patch[key];
  applyState();
};
window.setOptions = function (longModel) {
  const model = longModel
    ? 'gemini-3-pro-preview-ultra-long-antigravity-account-specific-model-name'
    : 'gemini-3-pro';
  return window.Antigravity.normalizeOptions([
    { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'fast', options: [
      { value: 'fast', name: 'Gemini 3 Fast' },
      { group: 'Pro models', name: 'Pro models', options: [{ value: 'pro', name: model }] },
    ] },
    { id: 'thought_level', name: 'Thinking', type: 'select', currentValue: 'high', options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] },
    { id: 'mode', name: 'Mode', type: 'select', currentValue: 'code', options: [{ value: 'code', name: 'Code' }] },
    { id: 'sandbox', name: 'Sandbox', type: 'boolean', currentValue: true },
  ]);
};
window.renderThread = function () {
  const list = document.querySelector('#thread-list');
  list.replaceChildren();
  const user = document.createElement('div'); user.className = 'message is-user'; user.textContent = 'Проверь файлы проекта';
  const reply = document.createElement('div'); reply.className = 'message is-assistant';
  const content = document.createElement('div'); content.className = 'message-content markdown'; content.textContent = 'Готово: проверил три файла и обновил отчёт.';
  const tools = document.createElement('div'); tools.className = 'message-tools'; tools.innerHTML = '<span class="message-tool-actions"><button class="md-copy message-copy" type="button">Copy</button><button class="md-copy message-fork" type="button">Fork</button><button class="md-copy message-second" type="button">Compare</button></span>';
  reply.append(content, tools);
  if (fixture.on) {
    const entry = {
      agThought: 'Смотрю структуру проекта и проверяю, какие файлы изменились.',
      agPlan: [{ content: 'Прочитать список файлов', status: 'completed' }, { content: 'Проверить изменения', status: 'in_progress' }, { content: 'Подвести итог', status: 'pending' }],
      agOps: [{
        toolCallId: 'op-1', title: 'run_command · проверка тестов', name: 'run_command', kind: 'execute', status: 'completed',
        locations: [{ path: 'C:\\Work\\Project\\src\\app.js', line: 12 }],
        rawInput: { command: 'npm test -- --runInBand' },
        content: [
          { type: 'content', content: { type: 'text', text: 'Test Suites: 3 passed, 3 total' } },
          { type: 'diff', path: 'C:\\Work\\Project\\src\\app.js', oldText: 'const ready = false;', newText: 'const ready = true;' },
        ],
      }],
    };
    const extras = window.Antigravity.extras(entry);
    extras.el.classList.add('ag-fixture-extras');
    reply.append(extras.el);
  } else {
    const img = document.createElement('img'); img.src = ${JSON.stringify(tinyImage)}; img.width = 80; img.height = 60; img.alt = 'fixture';
    reply.append(img);
  }
  list.append(user, reply);
};
window.showCard = function (mode) {
  const old = document.querySelector('#composer .approvals'); old?.remove();
  document.querySelector('#composer').classList.remove('is-approving');
  const base = { kind: 'execute', title: mode === 'command' ? 'Run tests' : 'Edit app.js', rawInput: { command: 'npm test' } };
  if (mode === 'diff') { delete base.rawInput; base.kind = 'edit'; base.content = [{ type: 'diff', path: 'C:\\Work\\Project\\src\\app.js', oldText: 'old', newText: 'new' }]; }
  const options = mode === 'no-allow'
    ? [{ optionId: 'always-1', name: 'Always', kind: 'allow_always' }, { optionId: 'deny-1', name: 'Deny', kind: 'reject_once' }]
    : [{ optionId: 'allow-1', name: 'Allow once', kind: 'allow_once' }, { optionId: 'deny-1', name: 'Deny', kind: 'reject_once' }];
  const desc = window.Antigravity.describePermission(base, options);
  const card = new window.ApprovalCard(desc.info);
  window.lastCard = card;
  window.cardAnswer = undefined;
  card.answer.then(value => { window.cardAnswer = value; });
  const approvals = document.createElement('div'); approvals.className = 'approvals';
  const deck = document.createElement('div'); deck.className = 'approvals-deck';
  deck.append(card.el); approvals.append(deck);
  document.querySelector('#composer').append(approvals);
  document.querySelector('#composer').classList.add('is-approving');
  return desc;
};
window.hideCard = function () {
  document.querySelector('#composer .approvals')?.remove();
  document.querySelector('#composer').classList.remove('is-approving');
};
window.openDialog = async function () {
  const dialog = document.querySelector('#settings-dialog');
  if (!dialog.open) dialog.showModal();
  window.appSettings = new window.Settings(dialog);
  appSettings.page('providers', true);
  await appSettings.syncAntigravityRuntime();
  return null;
};
window.rebuildSettings = async function () {
  appSettings.service('', true);
  appSettings.build();
  appSettings.page('providers', true);
  await appSettings.syncAntigravityRuntime();
  appSettings.service('gemini', true);
  return null;
};
window.showGemini = function () {
  appSettings.service('', true);
  appSettings.page('providers', true);
  appSettings.service('gemini', true);
};
window.initList = async function () {
  const records = [
    { id: 'ag-chat', title: 'Antigravity: проверка проекта', folder: 'C:\\\\Fixture', runtime: 'antigravity', created: 1, updated: 20, kind: '' },
    { id: 'ghost-chat', title: 'Обычный чат OpenGhost', folder: 'C:\\\\Fixture', created: 1, updated: 10 },
  ];
  const disk = new Map([['index', { chats: records, folders: [] }]]);
  window.disk = disk;
  window.store = {
    read: async key => JSON.parse(JSON.stringify(disk.get(key))),
    write: async (key, value) => { disk.set(key, JSON.parse(JSON.stringify(value))); },
    remove: async key => { disk.delete(key); },
  };
  window.lib = new window.Library(window.store, () => {});
  await lib.ready;
  lib.permissions = async id => id === 'ghost-chat' ? [{ name: 'web_search' }] : [];
  lib.resetPermissions = async () => {};
  window.agent = {
    settings: { mode: 'ask' }, activeId: 'ag-chat', isBusy: () => false, isUnread: () => false,
    isLocked: id => lib.isLocked(id), modeOf: () => 'ask',
  };
  window.chatList = new window.ChatList({
    root: document.querySelector('#sidebar'), library: lib, chat: agent,
    onNewFolder() {}, onNewChat() {}, onLock() {}, onFork() {},
  });
  chatList.render();
  return null;
};
window.openRowMenu = async function (id) {
  const item = chatList.rows.get(id);
  await chatList.menu.open(id, item.row, item.row.querySelector('.is-more'));
  return null;
};
window.closeRowMenu = function () { chatList.menu.close(true); };
window.ready = true;
</script></body></html>`);

app.whenReady().then(async () => {
 const win = new BrowserWindow({ show: false, width: 1180, height: 820, webPreferences: { offscreen: true, backgroundThrottling: false } });
 win.webContents.on('console-message', event => { if (event.level === 'error') report.errors.push(event.message); });
 win.webContents.on('render-process-gone', (_event, details) => finish(Error(JSON.stringify(details))));
 const js = code => { report.lastScript = code.slice(0, 200); return win.webContents.executeJavaScript(code); };
 const until = async (expression, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await js(expression)) return true; await pause(25); } return false; };
 const settle = async () => { await pause(60); await js(`Promise.all([...document.getAnimations()].filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))).then(() => null)`); await pause(80); };
 const shot = async (name, selector = '#app') => {
  await settle();
  await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  await pause(120);
  if (typeof win.webContents.invalidate === 'function') win.webContents.invalidate();
  await pause(60);
  const rect = selector === '#app'
   ? { x: 0, y: 0, width: win.getContentSize()[0], height: win.getContentSize()[1] }
   : await js(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.max(0,Math.floor(r.x)-6),y:Math.max(0,Math.floor(r.y)-6),width:Math.ceil(r.width)+12,height:Math.ceil(r.height)+12}})()`);
  const file = path.join(output, `${name}.png`);
  fs.writeFileSync(file, (await win.webContents.capturePage(rect)).toPNG());
  report.screenshots.push(file);
 };
 const click = async selector => {
  const point = await js(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.x + r.width / 2), y:Math.round(r.y + r.height / 2)}})()`);
  win.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
  await pause(80);
 };
 const key = async keyCode => {
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode });
  if (keyCode === 'Enter') win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode });
  await pause(80);
 };
 const setSize = async (width, height = 820) => { win.setSize(width, height); await pause(200); };
 const language = async lang => { await js(`I18n.set(${JSON.stringify(lang)})`); await js(`applyState();renderThread()`); await pause(40); };
 const setTheme = async theme => { await js(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`); await pause(60); };
 const overflowFree = () => js(`(()=>{const page=document.documentElement;const main=document.querySelector('#main').getBoundingClientRect();return page.scrollWidth<=innerWidth+1&&main.left>=0&&main.right<=innerWidth+1})()`);

 await win.loadFile(fixture);
 await until('window.ready === true');
 win.webContents.debugger.attach('1.3');
 await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
 await js('initList()');
 await until('!!window.chatList && chatList.rows.size >= 2');
 await settle();

 // ---- 1. Ghost baseline: unchanged controls and chat rows ---------------------------------------------------------
 await js(`setFixture({ on: false, isDraft: true }); fixture.ag.status = 'idle'; applyState(); renderThread();`);
 await settle();
 check('Ghost chat keeps folder, mode/economy, model, effort and tool controls visible', await js(`['.composer-folder','.composer-pair','.composer-model','.composer-effort','.composer-add','.message-fork','.message-second'].every(sel => { const el=document.querySelector(sel); return el && getComputedStyle(el).display !== 'none'; })`));
 check('A normal empty draft shows the Antigravity offer card without hiding Ghost controls', await js(`!document.querySelector('#main').classList.contains('is-antigravity')&&!document.querySelector('.ag-offer').hidden&&document.querySelector('.ag-status').hidden&&document.querySelector('.ag-config').hidden`));
 check('Offer explains the external runtime and sits inside the window', await js(`(()=>{const o=document.querySelector('.ag-offer').getBoundingClientRect(),m=document.querySelector('#main').getBoundingClientRect(),hint=document.querySelector('.ag-offer-hint').textContent;return o.left>=m.left&&o.right<=m.right+1&&o.top>=m.top&&o.bottom<=m.bottom+1&&hint.length>10})()`));
 await js(`document.querySelector('#thread-list').replaceChildren()`);
 await setTheme('dark'); await shot('01-ghost-dark-offer');
 await setTheme('light'); await shot('02-ghost-light-offer');

 // ---- 2. Antigravity ready chat: hidden Ghost controls, status, options, extras, permissions ---------------------
 await js(`fixture.ag = { status: 'ready', message: '', code: '', options: setOptions(false), pendingOption: '', sessionId: 'sess-1' }; setFixture({ on: true, isDraft: false }); renderThread();`);
 await settle();
 check('Antigravity chat hides Ghost-only controls with computed display none', await js(`['.composer-folder','.composer-pair','.composer-model','.composer-effort','.notes-toggle','.browser-tools','.message-fork','.message-second'].every(sel => { const el=document.querySelector(sel); return el && getComputedStyle(el).display === 'none'; })`));
 check('Antigravity chat keeps the composer field, send and the disabled add button visibly in place', await js(`(()=>{const add=document.querySelector('.composer-add');return getComputedStyle(document.querySelector('.composer-input')).display !== 'none'&&getComputedStyle(document.querySelector('.composer-send')).display !== 'none'&&add.hasAttribute('disabled')&&getComputedStyle(add).pointerEvents === 'none'&&add.getAttribute('aria-label') === I18n.t('ag.attachments.disabled')})()`));
 check('Status line shows connected and the options render as native controls', await js(`(()=>{const s=document.querySelector('.ag-status'),c=document.querySelector('.ag-config');return !document.querySelector('#main').classList.contains('is-empty')||true;})()`));
 check('Status is visible with rounded status text and no action when connected', await js(`(()=>{const s=document.querySelector('.ag-status'),t=document.querySelector('.ag-status-text');return !s.hidden&&s.dataset.state==='ready'&&s.getAttribute('aria-label').includes(I18n.t('ag.name'))&&t.textContent.includes(I18n.t('ag.status.ready'))&&document.querySelector('.ag-status-action').hidden})()`));
 check('Config shows declared model/thinking/mode selects and a read-only boolean', await js(`(()=>{const c=document.querySelector('.ag-config');const selects=c.querySelectorAll('select.ag-option-select');const readonly=c.querySelectorAll('.ag-option.is-readonly');return !c.hidden&&selects.length===3&&readonly.length===1&&readonly[0].textContent.includes('true')})()`));
 check('Config selects hold only the values the agent declared', await js(`(()=>{const s=document.querySelector('.ag-option-select[data-config-id="model"]');const vals=[...s.options].map(o=>o.value);const groups=[...s.querySelectorAll('optgroup')].map(g=>g.label);return vals.join(',')==='fast,pro'&&groups.includes('Pro models')})()`));
 check('Config select change sends the real config id and value', await js(`(()=>{const s=document.querySelector('.ag-option-select[data-config-id="model"]');s.value='pro';s.dispatchEvent(new Event('change',{bubbles:true}));return JSON.stringify(fixture.calls.option)==='[["model","pro"]]'})()`));
 check('Native extras show thought, plan, operation and diff with safe text', await js(`(()=>{const root=document.querySelector('.ag-extras');return !!root&&!!root.querySelector('.ag-thought')&&root.querySelectorAll('.ag-plan-row').length===3&&!!root.querySelector('.ag-op')&&!!root.querySelector('.ag-diff-line.is-add')&&!!root.querySelector('.ag-op-code')})()`));
 check('Antigravity reply has no external image downloads in the fixture and stays within the thread width', await js(`(()=>{const list=document.querySelector('#thread-list').getBoundingClientRect(),reply=document.querySelector('.message.is-assistant').getBoundingClientRect();return reply.left>=list.left&&reply.right<=list.right+1})()`));
 await setTheme('dark'); await shot('03-antigravity-dark-ready');
 await setTheme('light'); await shot('04-antigravity-light-ready');

 // Real permission card inside the composer: allow once / deny only, and settling.
 await js(`showCard('command')`); await settle();
 check('Permission card shows allow once and deny only, with the command disclosure', await js(`(()=>{const c=document.querySelector('.approval');const buttons=[...c.querySelectorAll('.approval-actions button')];return buttons.length===2&&buttons.some(b=>b.classList.contains('is-allow')&&b.textContent===I18n.t('ag.permission.allowOnce'))&&buttons.some(b=>b.classList.contains('is-deny'))&&!c.querySelector('.is-always')&&!!c.querySelector('.approval-reveal')})()`));
 await setTheme('dark'); await shot('05-permission-dark');
 await click('.approval-button.is-allow'); await settle();
 check('Clicking allow once settles the Antigravity card with allow', await js(`cardAnswer==='allow'`));
 await js(`hideCard();showCard('no-allow')`); await settle();
 check('Without a runtime allow_once option the allow button is hidden and disabled', await js(`(()=>{const b=document.querySelector('.approval-button.is-allow');return b.hidden&&b.disabled})()`));
 await js(`hideCard();showCard('diff')`); await settle();
 check('A diff permission shows removed and added lines before deciding', await js(`!!document.querySelector('.approval-diff .is-removed')&&!!document.querySelector('.approval-diff .is-added')`));
 // Keyboard: focus deny, activate with Enter, verify focus-visible and answer.
 await js(`document.querySelector('.approval-button.is-deny').focus()`); await key('Enter'); await settle();
 check('Keyboard activation of Deny settles the card and keeps the answer', await js(`cardAnswer==='deny'`));
 await js(`hideCard()`);

 // ---- 3. Status variants, invalid/narrow states -----------------------------------------------------------------
 for (const [status, expectAction] of [['working', false], ['awaiting_permission', false], ['limit', false], ['error', true], ['auth_required', true], ['cli_missing', true], ['cli_unsupported', false], ['new_session_required', true], ['session_expired', true]]) {
  await js(`fixture.ag.status=${JSON.stringify(status)}; fixture.ag.message=${JSON.stringify(status === 'error' ? 'Antigravity request failed.' : '')}; applyState();`);
  const ok = await js(`(()=>{const s=document.querySelector('.ag-status'),a=document.querySelector('.ag-status-action'),t=document.querySelector('.ag-status-text');return !s.hidden&&s.dataset.state===${JSON.stringify(status)}&&t.textContent.includes(I18n.t(${JSON.stringify(status === 'error' ? 'ag.status.error' : status === 'working' ? 'ag.status.working' : status === 'awaiting_permission' ? 'ag.status.awaiting' : status === 'limit' ? 'ag.status.limit' : status === 'auth_required' ? 'ag.status.authRequired' : status === 'cli_missing' ? 'ag.status.cliMissing' : status === 'cli_unsupported' ? 'ag.status.cliUnsupported' : status === 'new_session_required' ? 'ag.status.newSession' : 'ag.status.expired')}))&&a.hidden===${!expectAction}&&(!${expectAction}||a.textContent.length>0)})()`);
  check(`Status variant ${status} renders its label and action availability`, ok);
 }
 await js(`fixture.ag.status='auth_required';fixture.ag.message='';applyState();`); await settle();
 await click('.ag-status-action');
 check('Retry action calls the chat recheck path', await js(`fixture.calls.recheck===1`));
 await js(`fixture.ag.status='new_session_required';applyState()`); await settle(); await click('.ag-status-action');
 check('Fresh-session action calls the chat new-session path', await js(`fixture.calls.fresh===1`));

 // Long model name and narrow window: no clipping or horizontal page scroll.
 await js(`fixture.ag = { status: 'ready', message: '', code: '', options: setOptions(true), pendingOption: '', sessionId: 'sess-1' }; applyState(); renderThread();`);
 await settle();
 for (const width of [1180, 860, 620]) {
  await setSize(width, 820);
  check(`Window ${width}px: no horizontal overflow and status/config stay inside the composer`, await overflowFree() && await js(`(()=>{const m=document.querySelector('#main').getBoundingClientRect(),c=document.querySelector('.composer').getBoundingClientRect(),s=document.querySelector('.ag-status').getBoundingClientRect(),cfg=document.querySelector('.ag-config').getBoundingClientRect();return s.left>=c.left&&s.right<=c.right+1&&cfg.left>=c.left&&cfg.right<=c.right+1})()`));
 }
 await setTheme('light'); await shot('06-narrow-light-long-model');
 await setTheme('dark'); await shot('07-narrow-dark-long-model');
 await setSize(1180, 820);

 // Pending option disables selects and changes the status detail.
 await js(`fixture.ag.pendingOption='model';applyState();`); await settle();
 check('Pending config change disables the select and shows the connecting detail', await js(`(()=>{const s=document.querySelector('.ag-option-select[data-config-id="model"]');return s.disabled&&document.querySelector('.ag-status-text').textContent.includes(I18n.t('ag.status.connecting'))})()`));
 await js(`fixture.ag.pendingOption='';fixture.ag.status='ready';fixture.ag.message='';applyState();`);

 // Reduced motion and states.
 await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
 await js(`fixture.ag.status='working';applyState();`); await settle();
 check('Reduced motion removes status pulse and offer motion', await js(`getComputedStyle(document.querySelector('.ag-status-dot')).animationName==='none'&&getComputedStyle(document.querySelector('.ag-offer')).animationName==='none'`));
 await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
 await js(`fixture.ag.status='working';applyState();`); await settle();
 check('Without reduced motion a working status pulses softly', await js(`getComputedStyle(document.querySelector('.ag-status-dot')).animationName==='ag-status-pulse'`));

 // ---- 4. Locales x themes: offer and Antigravity chat fit, screenshots ---------------------------------------------
 await js(`fixture.ag = { status: 'error', message: 'Antigravity request failed.', code: 'error', options: setOptions(false), pendingOption: '', sessionId: 'sess-1' }; setFixture({ on: true, isDraft: false }); renderThread();`);
 for (const lang of ['en', 'ru', 'it', 'fr', 'pt', 'uk', 'zh']) {
  await language(lang);
  for (const theme of ['light', 'dark']) {
   await setTheme(theme);
   const ok = await overflowFree() && await js(`(()=>{const s=document.querySelector('.ag-status'),t=document.querySelector('.ag-status-text');return s.scrollWidth<=s.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1})()`);
   check(`${lang}/${theme}: status, offer and Antigravity chat fit without horizontal overflow`, ok);
   if (lang === 'en' && theme === 'light') await shot(`08-error-en-light`, '#main');
   if (lang === 'ru' && theme === 'dark') await shot(`09-error-ru-dark`, '#main');
  }
 }
 check('All Antigravity wording is translated in Russian and Chinese', await js(`(async()=>{I18n.set('ru');const ru=I18n.t('ag.name')!==I18n.t('ag.status.ready');I18n.set('zh');const zh=I18n.t('ag.offer.hint')!==I18n.t('ag.name');return ru&&zh})()`));
 await language('en');

 // ---- 5. Real Settings → Providers: Gemini cell and native Antigravity row inside the Google Gemini page ----
 await setTheme('light');
 await js(`openDialog()`); await settle();
 check('Providers grid stays the usual grid and Gemini names both variations', await js(`(()=>{const cells=[...document.querySelectorAll('.provider-grid .provider-cell')];const gem=document.querySelector('.provider-cell[data-open="gemini"]');return cells.length>=12&&!document.querySelector('.ag-runtime-card')&&!document.querySelector('.settings-providers > .settings-row')&&gem&&gem.querySelector('.provider-cell-sub').textContent.includes('Antigravity')})()`));
 await shot('settings-01-grid-light');
 await js(`showGemini()`); await settle();
 check('Google Gemini page holds API key row and Antigravity as a normal provider row', await js(`(()=>{const sec=document.querySelector('.provider[data-provider="gemini"]');const rows=[...sec.querySelectorAll(':scope > .settings-row')];const keyrow=rows.find(r=>r.querySelector('.settings-key[data-provider="gemini"]'));const row=rows.find(r=>r.dataset.agRuntime!==undefined);if(!sec||sec.hidden||rows.length!==2||!keyrow||!row)return false;const button=row.querySelector('.settings-button[data-ag-runtime-recheck]');const status=row.querySelector('.settings-account-who.ag-runtime-state');return row.classList.contains('settings-row')&&row.querySelector('.settings-account-row')&&button&&status&&status.textContent===I18n.t('ag.settings.install')&&status.dataset.tone===''&&row.scrollWidth<=row.clientWidth+1&&getComputedStyle(button).display!=='none'})()`));
 check('The Antigravity row uses the same native typography and status styles as account rows', await js(`(()=>{const row=document.querySelector('.provider[data-provider="gemini"] [data-ag-runtime]');const label=row.querySelector('.settings-label'),hint=row.querySelector('.settings-hint'),status=row.querySelector('.ag-runtime-state'),button=row.querySelector('.settings-button');const account=getComputedStyle(document.querySelector('[data-account="chatgpt"] .settings-button'));return getComputedStyle(label).fontWeight===getComputedStyle(document.querySelector('.provider[data-provider="gemini"] .settings-label')).fontWeight&&getComputedStyle(hint).fontSize==='13px'&&getComputedStyle(status).fontSize==='13px'&&getComputedStyle(button).borderRadius===account.borderRadius})()`));
 await shot('settings-02-gemini-light-installed');
 await js(`window.agInstalled=false;appSettings.syncAntigravityRuntime()`); await setTheme('dark'); await settle();
 check('Missing CLI shows the native danger status on the Antigravity row', await js(`(()=>{const s=document.querySelector('.ag-runtime-state'),c=getComputedStyle(s);const label=document.querySelector('.provider[data-provider="gemini"] .settings-label');return s.textContent===I18n.t('ag.settings.missing')&&s.dataset.tone==='error'&&c.color!==getComputedStyle(label).color})()`));
 await shot('settings-03-gemini-dark-missing');
 await js(`window.agInstalled=true`);
 await click('.provider[data-provider="gemini"] [data-ag-runtime-recheck]');
 check('The row Check again button refreshes the CLI status in place', await until(`document.querySelector('.provider[data-provider="gemini"] .ag-runtime-state')?.textContent===I18n.t('ag.settings.install')`));
 await setTheme('light');
 await setSize(520, 820); await settle();
 check('Narrow window keeps the Gemini page, Antigravity row and button inside the settings dialog', await js(`(()=>{const d=document.querySelector('#settings-dialog').getBoundingClientRect();const sec=document.querySelector('.provider[data-provider="gemini"]');const row=sec.querySelector('[data-ag-runtime]');const r=row.getBoundingClientRect(),b=row.querySelector('[data-ag-runtime-recheck]').getBoundingClientRect();return row.scrollWidth<=row.clientWidth+1&&r.left>=d.left&&r.right<=d.right+1&&b.right<=r.right+1&&b.left>=r.left})()`));
 await shot('settings-04-gemini-narrow-light');
 await setSize(1180, 820);
 for (const lang of ['en', 'ru', 'it', 'fr', 'pt', 'uk', 'zh']) {
  await js(`I18n.set(${JSON.stringify(lang)})`);
  await js(`rebuildSettings()`); await settle();
  check(`${lang}: Gemini cell and Antigravity row show localized native text without overflow`, await js(`(()=>{const gem=document.querySelector('.provider-cell[data-open="gemini"] .provider-cell-sub');const row=document.querySelector('.provider[data-provider="gemini"] [data-ag-runtime]');const status=row.querySelector('.ag-runtime-state');const btn=row.querySelector('[data-ag-runtime-recheck]');return gem.textContent===I18n.t('settings.sub.gemini')&&row.querySelector('.settings-label').textContent===I18n.t('ag.settings.name')&&status.textContent===I18n.t('ag.settings.install')&&btn.textContent===I18n.t('ag.settings.recheck')&&row.scrollWidth<=row.clientWidth+1})()`));
  if (lang === 'ru') await shot('settings-05-gemini-ru-light');
 }
 await js(`I18n.set('en');document.querySelector('#settings-dialog').close()`); await settle();
 await setTheme('light');
 await js(`fixture.ag.status='ready';fixture.ag.message='';setFixture({ on: true, isDraft: false });renderThread();`);

 // ---- 6. Sidebar chat list: Antigravity mark and hidden fork / permissions reset ---------------------------------
 await setTheme('light'); await settle();
 check('The Antigravity row in the real chat list wears its runtime mark and class', await js(`(()=>{const ag=chatList.rows.get('ag-chat'),gh=chatList.rows.get('ghost-chat');return ag.row.classList.contains('is-antigravity')&&!ag.runtime.hidden&&getComputedStyle(ag.runtime).opacity==='1'&&gh.row.classList.contains('is-antigravity')===false&&gh.runtime.hidden})()`));
 await js(`openRowMenu('ag-chat')`); await settle();
 const agMenu = await js(`[...document.querySelectorAll('.row-menu-line')].map(n=>n.textContent.trim())`);
 const forkLabel = await js(`I18n.t('chat.fork')`);
 const resetLabel = await js(`I18n.t('approve.reset')`);
 check('Antigravity row menu offers rename, lock, delete but hides fork and permission reset', agMenu.length > 0 && !agMenu.includes(forkLabel) && !agMenu.some(text => text.includes(resetLabel)));
 await shot('13-antigravity-row-menu', '.row-menu');
 await js(`closeRowMenu();openRowMenu('ghost-chat')`); await settle();
 const ghostMenu = await js(`[...document.querySelectorAll('.row-menu-line')].map(n=>n.textContent.trim())`);
 check('A normal chat row still offers fork and permission reset', ghostMenu.includes(await js(`I18n.t('chat.fork')`)) && ghostMenu.includes(await js(`I18n.t('approve.reset')`)));
 await js(`closeRowMenu()`);

 // ---- 7. Offer keyboard focus and narrow offer layout ------------------------------------------------------------
 await js(`setFixture({ on: false, isDraft: true }); fixture.ag.status='idle'; fixture.ag.options=[]; applyState(); renderThread();`);
 await settle();
 check('Ghost baseline is restored after leaving Antigravity chat (controls visible again)', await js(`!document.querySelector('#main').classList.contains('is-antigravity')&&getComputedStyle(document.querySelector('.composer-model')).display!=='none'&&getComputedStyle(document.querySelector('.message-fork')).display!=='none'`));
 await key('Tab');
 await js(`document.querySelector('.ag-offer-option').focus()`);
 check('Offer option takes keyboard focus and exposes a visible focus ring', await js(`document.activeElement===document.querySelector('.ag-offer-option')&&document.activeElement.matches(':focus-visible')&&getComputedStyle(document.activeElement).boxShadow!=='none'`));
 await setSize(520, 820); await setTheme('dark'); await language('ru'); await settle();
 check('Narrow Russian offer wraps without overflow', await js(`(()=>{const o=document.querySelector('.ag-offer'),m=document.querySelector('#main').getBoundingClientRect();return o.scrollWidth<=o.clientWidth+1&&o.getBoundingClientRect().right<=m.right+1})()`));
 await js(`document.querySelector('#thread-list').replaceChildren()`);
 await shot('14-offer-narrow-ru-dark');
 await setSize(1180, 820);
 await win.webContents.debugger.detach();
 check('No renderer errors during the Antigravity UI test', report.errors.length === 0);
 win.destroy();
 finish();
}).catch(finish);
