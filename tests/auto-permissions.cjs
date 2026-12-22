'use strict';
// Auto mode v2: project + temp are the workspace, paths are resolved instead of guessed, deletions in the workspace run
// on their own, protected paths and everything outside still ask, and the user's "Always allow" in Auto is kept per
// folder across chats. Fixtures only; no application profile or network is touched.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
let count = 0;
function check(name, value) { assert.ok(value, name); count++; console.log('ok  ' + name); }
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

function tools(platform, options = {}) {
 const temp = platform === 'win32' ? 'C:\\Users\\me\\AppData\\Local\\Temp' : '/tmp';
 const pathLib = platform === 'win32' ? path.win32 : path.posix;
 const home = platform === 'win32' ? 'C:\\Users\\me' : '/home/u';
 const defaultCwd = platform === 'win32' ? 'C:\\project' : '/home/u/proj';
 const canonicalPath = (file, cwd) => {
  if (options.unknown) return null;
  let text = String(file ?? '').trim().replace(/^['"]|['"]$/g, '');
  text = text.replace(/^(?:\$env:(?:TEMP|TMP)|\$\{env:(?:TEMP|TMP)\}|%TEMP%|%TMP%|\$env:LOCALAPPDATA[\\/]Temp|%LOCALAPPDATA%[\\/]Temp|\$TMPDIR|\$\{TMPDIR\}|%TMPDIR%)/i, () => temp);
  if (/^(?:\$env:|\$\{env:|%[A-Za-z_]+%|\$[A-Za-z_])/i.test(text)) return null;
  if (/^~($|[\\/])/.test(text)) text = home + text.slice(1);
  const full = pathLib.isAbsolute(text) ? pathLib.normalize(text) : pathLib.resolve(cwd || defaultCwd, text);
  for (const [from, to] of Object.entries(options.links || {})) {
   const key = platform === 'win32' ? from.toLowerCase() : from;
   const target = platform === 'win32' ? full.toLowerCase() : full;
   if (target === key || target.startsWith(key + pathLib.sep)) return to + full.slice(from.length);
  }
  return full;
 };
 const bridge = { tempRoots: () => options.noRoots ? [] : [temp], canonicalPath };
 const c = { window: { openghost: { platform, tools: bridge }, browserPanel: null }, console, URL, AbortController, DOMException, TextEncoder, TextDecoder, Uint8Array, btoa, atob, crypto: require('node:crypto').webcrypto, setTimeout, clearTimeout, I18n: { t: key => key }, Usage: { parts: () => null }, Skills: { blocks: () => '' }, Providers: {}, AgentLine: { show() {}, deed: () => '' } };
 vm.createContext(c);
 vm.runInContext(read('agent-tools.js'), c);
 c.window.AgentTools.context = c;
 return c.window.AgentTools;
}

async function main() {
 const A = tools('win32');
 const cwd = 'C:\\project';
 const auto = (name, args, more = {}) => A.needsApproval(name, args, { mode: 'auto', cwd, ...more });
 const ask = (name, args, more = {}) => A.needsApproval(name, args, { mode: 'ask', cwd, ...more });
 const shell = (command, more = {}) => auto(A.shell, { command }, more);

 // --- Shell: project folder and temp are the workspace ---
 check('Read-only shell outside the project still runs (PR #47)', !shell('Get-Content C:\\Users\\me\\notes.txt'));
 check('Writing inside the project runs without a prompt', !shell('Set-Content notes.txt hi'));
 check('Writing to an absolute path inside the project runs', !shell('Set-Content C:\\project\\out.txt hi'));
 check('A parent hop that stays inside the project is not flagged', !shell('Copy-Item a.txt sub\\..\\b.txt'));
 check('A parent hop that leaves the project asks', shell('Copy-Item a.txt ..\\outside\\b.txt'));
 check('Writing to an absolute path outside asks', shell('Set-Content C:\\Users\\me\\out.txt hi'));
 check('Writing to the user profile via env asks', shell('Set-Content $env:USERPROFILE\\out.txt hi'));
 check('Writing to a network share asks', shell('Set-Content \\\\server\\share\\out.txt hi'));
 check('Writing into the literal Windows temp folder runs', !shell('New-Item -ItemType Directory C:\\Users\\me\\AppData\\Local\\Temp\\og-test'));
 check('Writing into $env:TEMP runs', !shell('New-Item -ItemType Directory $env:TEMP\\og-test'));
 check('Writing to APPDATA outside temp still asks', shell('New-Item -ItemType Directory $env:APPDATA\\og-test'));
 check('A temp path with parent hops that leaves temp asks', shell('Remove-Item C:\\Users\\me\\AppData\\Local\\Temp\\..\\secret -Recurse'));
 check('$env:TEMP with parent hops that leaves temp asks', shell('Remove-Item $env:TEMP\\..\\secret -Recurse'));
 check('write_file through a temp path with parent hops asks', auto('write_file', { path: 'C:\\Users\\me\\AppData\\Local\\Temp\\..\\evil.txt', content: 'x' }));
 const escaped = tools('win32', { links: { 'C:\\Users\\me\\AppData\\Local\\Temp\\link': 'C:\\Windows\\System32' } });
 check('A junction inside temp that resolves outside asks',
  escaped.needsApproval(escaped.shell, { command: 'Remove-Item C:\\Users\\me\\AppData\\Local\\Temp\\link\\x -Recurse' }, { mode: 'auto', cwd }));
 const unknownTemp = tools('win32', { unknown: true });
 check('An unknown canonical temp path asks',
  unknownTemp.needsApproval(unknownTemp.shell, { command: 'Remove-Item C:\\Users\\me\\AppData\\Local\\Temp\\og-cache -Recurse' }, { mode: 'auto', cwd }) &&
  unknownTemp.needsApproval('write_file', { path: 'C:\\Users\\me\\AppData\\Local\\Temp\\x.txt', content: 'x' }, { mode: 'auto', cwd }));
 check('An unknown canonical project path asks',
  unknownTemp.needsApproval('write_file', { path: 'out.txt', content: 'x' }, { mode: 'auto', cwd }) &&
  unknownTemp.needsApproval(unknownTemp.shell, { command: 'Set-Content out.txt hi' }, { mode: 'auto', cwd }));
 const linkedProject = tools('win32', { links: { 'C:\\project\\jump': 'C:\\Users\\me\\outside' } });
 check('A junction inside the project that resolves outside asks',
  linkedProject.needsApproval('write_file', { path: 'jump\\x.txt', content: 'x' }, { mode: 'auto', cwd }) &&
  linkedProject.needsApproval(linkedProject.shell, { command: 'Set-Content C:\\project\\jump\\x.txt hi' }, { mode: 'auto', cwd }));
 const inward = tools('win32', { links: { 'C:\\Users\\me\\link': 'C:\\project' } });
 check('A junction outside the project that resolves inside runs',
  !inward.needsApproval('write_file', { path: 'C:\\Users\\me\\link\\x.txt', content: 'x' }, { mode: 'auto', cwd }));
 const linkedGit = tools('win32', { links: { 'C:\\project\\shortcut': 'C:\\project\\.git' } });
 check('A junction inside the project to .git still asks',
  linkedGit.needsApproval('write_file', { path: 'shortcut\\config', content: 'x' }, { mode: 'auto', cwd }));
 check('Writing or deleting a workspace root itself asks',
  auto('write_file', { path: '.', content: 'x' }) && auto('write_file', { path: 'C:\\Users\\me\\AppData\\Local\\Temp', content: 'x' }) &&
  shell('Remove-Item C:\\Users\\me\\AppData\\Local\\Temp -Recurse') && shell('Remove-Item $env:TEMP -Recurse'));
 check('Canonical project classification keeps a junction out of the project rule',
  linkedProject.approvalRule('write_file', { path: 'jump\\x.txt' }, { cwd }).key === linkedProject.approvalRule('write_file', { path: 'C:\\Users\\me\\outside\\x.txt' }, { cwd }).key &&
  linkedProject.approvalRule('write_file', { path: 'jump\\x.txt' }, { cwd }).key !== linkedProject.approvalRule('write_file', { path: 'a.txt' }, { cwd }).key);

 // --- Shell: deletions are judged by their targets ---
 check('Deleting build output inside the project runs', !shell('Remove-Item build -Recurse -Force'));
 check('Deleting a relative path that stays inside runs', !shell('Remove-Item sub\\..\\build -Recurse'));
 check('Deleting through a pipeline from a project folder runs', !shell('Get-ChildItem build | Remove-Item -Recurse'));
 check('Deleting inside $env:TEMP runs', !shell('Remove-Item $env:TEMP\\og-cache -Recurse -Force'));
 check('Deleting inside the literal Windows temp folder runs', !shell('Remove-Item C:\\Users\\me\\AppData\\Local\\Temp\\og-cache -Recurse'));
 check('Deleting the project root asks', shell('Remove-Item . -Recurse'));
 check('Deleting everything in the project root asks', shell('Remove-Item .\\* -Recurse'));
 check('Deleting the project folder by absolute path asks', shell('Remove-Item C:\\project -Recurse'));
 check('Deleting outside the project asks', shell('Remove-Item C:\\Users\\me\\file.txt'));
 check('Deleting via the user profile asks', shell('Remove-Item $env:USERPROFILE\\file.txt'));
 check('Deleting an unknown variable target asks', shell('Remove-Item $files'));
 check('Deleting .git asks even inside the project', shell('Remove-Item .git -Recurse'));
 check('Writing into .git asks even inside the project', shell('Set-Content .git\\config x'));

 // --- Shell: hard boundaries stay ---
 check('Stopping a process still asks', shell('Stop-Process -Name foo'));
 check('A system-wide installer still asks', shell('winget install Git.Git'));
 check('Changing the execution policy still asks', shell('Set-ExecutionPolicy Bypass'));
 check('Invoke-Expression still asks', shell('iex (Get-Content script.ps1)'));
 check('A shell git push still asks', shell('git push origin main'));
 check('Registry edits still ask', shell('Set-ItemProperty HKCU:\\Software\\X -Name Y -Value Z'));

 // --- File tools in Auto ---
 check('write_file inside the project runs', !auto('write_file', { path: 'out.txt', content: 'x' }));
 check('edit_file inside the project runs', !auto('edit_file', { path: 'src\\a.js', old_string: 'a', new_string: 'b' }));
 check('write_file into temp runs', !auto('write_file', { path: 'C:\\Users\\me\\AppData\\Local\\Temp\\x.txt', content: 'x' }));
 check('write_file to $env:TEMP runs', !auto('write_file', { path: '$env:TEMP\\x.txt', content: 'x' }));
 check('write_file outside the project asks', auto('write_file', { path: 'C:\\Users\\me\\x.txt', content: 'x' }));
 check('write_file into .git asks', auto('write_file', { path: '.git\\hooks\\pre-commit', content: 'x' }));
 check('write_file into .ssh asks', auto('write_file', { path: 'C:\\Users\\me\\AppData\\Local\\Temp\\..\\.ssh\\x', content: 'x' }));
 check('edit_file outside the project asks', auto('edit_file', { path: 'C:\\Users\\me\\x.txt', old_string: 'a', new_string: 'b' }));
 check('Saving video frames into the project runs', !auto('video_frames', { path: 'C:\\Users\\me\\v.mp4', save_to: 'frames' }));
 check('Saving video frames outside the project asks', auto('video_frames', { path: 'C:\\Users\\me\\v.mp4', save_to: 'C:\\Users\\me\\frames' }));
 check('Writing inside the project still asks in Ask mode', ask('write_file', { path: 'out.txt', content: 'x' }));
 check('Deleting inside the project still asks when it becomes risky', ask(A.shell, { command: 'Remove-Item build -Recurse' }));

 // --- POSIX: /tmp is temp, system paths ask, deletes by target ---
 const U = tools('linux');
 const uauto = (command) => U.needsApproval(U.shell, { command }, { mode: 'auto', cwd: '/home/u/proj' });
 check('linux: writing to /tmp runs', !uauto('touch /tmp/og-test'));
 check('linux: deleting build output in the project runs', !uauto('rm -rf ./build'));
 check('linux: a parent hop staying in the project runs', !uauto('touch sub/../x.txt'));
 check('linux: deleting the project root asks', uauto('rm -rf .'));
 check('linux: deleting /tmp itself asks', uauto('rm -rf /tmp'));
 check('linux: deleting the home folder asks', uauto('rm -rf ~/data'));
 check('linux: deleting outside the project asks', uauto('rm -rf /home/u/other'));
 check('linux: writing to /etc asks', uauto('echo hi > /etc/hosts'));
 check('linux: deleting .git asks', uauto('rm -rf .git'));
 check('linux: deleting an unknown variable target asks', uauto('rm -rf "$TARGET"'));
 check('linux: read-only cat outside the project runs', !uauto('cat /home/u/notes.txt'));

 // --- Persistent per-folder Auto allowlist (library.js) ---
 const c = A.context;
 vm.runInContext(read('chat-lock.js'), c);
 vm.runInContext(read('library.js'), c);
 const lib = Object.create(c.window.Library.prototype);
 const disk = new Map();
 Object.assign(lib, { chats: [{ id: 'a', title: 'A', folder: cwd }, { id: 'b', title: 'B', folder: 'C:\\other' }], folders: [], home: { path: '' }, keys: new Map(), titles: new Map(), writes: new Map(), fresh: new Set(), gone: new Set(), changed() {}, onChange() {}, persist: async () => {}, store: {
  read: async key => clone(disk.get(key)),
  write: async (key, value) => { disk.set(key, clone(value)); },
  remove: async key => { disk.delete(key); },
 } });
 check('A folder starts with no Auto allow rules', (await lib.autoPermissions(cwd)).length === 0);
 check('An Auto rule is saved for the folder', await lib.allowAutoPermission(cwd, 'rule-one') && (await lib.autoPermissions(cwd)).includes('rule-one'));
 check('Another casing or slash finds the same folder rules', (await lib.autoPermissions('C:/PROJECT/')).includes('rule-one'));
 check('Another folder does not get the rule', (await lib.autoPermissions('C:\\other')).length === 0);
 check('Repeated rules are deduplicated', await lib.allowAutoPermission(cwd, 'rule-one') && (await lib.autoPermissions(cwd)).length === 1);
 check('An empty folder or rule is refused', !(await lib.allowAutoPermission('', 'rule')) && !(await lib.allowAutoPermission(cwd, '')));
 const stopped = new AbortController(); stopped.abort();
 await assert.rejects(lib.allowAutoPermission(cwd, 'rule-two', stopped.signal)); count++;
 check('An aborted grant is not saved', !(await lib.autoPermissions(cwd)).includes('rule-two'));
 await lib.allowAutoPermission('C:\\other', 'other-rule');
 check('Reset clears only this folder’s rules', await lib.resetAutoPermissions(cwd) && (await lib.autoPermissions(cwd)).length === 0 && (await lib.autoPermissions('C:\\other')).length === 1);
 check('Reset of the last folder clears the store file', await lib.resetAutoPermissions('C:\\other') && !disk.has('auto-permissions'));

 // --- Chat dispatch: Auto allowlist skips the card, Ask exceptions stay apart ---
 const C = { window: { openghost: { platform: 'win32', tools: {} }, browserPanel: { run: async () => ({ text: 'Page\n', refs: {} }), tabsLine: () => '', drive() {}, userHolds: () => false, took: () => false } }, console, AbortController, DOMException, setTimeout, clearTimeout, TextEncoder, TextDecoder, Uint8Array, crypto: require('node:crypto').webcrypto, URL, I18n: { t: key => key }, Usage: { parts: () => null }, Skills: { blocks: () => '' }, Providers: {}, AgentLine: { show() {}, deed: () => '' } };
 vm.createContext(C);
 vm.runInContext(read('agent-tools.js'), C);
 const T = C.AgentTools = C.window.AgentTools;
 vm.runInContext(read('chat-lock.js'), C); C.ChatLock = C.window.ChatLock;
 vm.runInContext(read('library.js'), C);
 const liveDisk = new Map();
 const live = Object.assign(Object.create(C.window.Library.prototype), { chats: [{ id: 'a', title: 'A', folder: cwd }], folders: [], home: { path: '' }, keys: new Map(), titles: new Map(), writes: new Map(), fresh: new Set(), gone: new Set(), changed() {}, onChange() {}, persist: async () => {}, store: {
  read: async key => clone(liveDisk.get(key)),
  write: async (key, value) => { liveDisk.set(key, clone(value)); },
  remove: async key => { liveDisk.delete(key); },
 } });
 vm.runInContext(read('agent-plan.js'), C); C.AgentPlan = C.window.AgentPlan;
 vm.runInContext(read('plan-proof.js'), C); C.PlanProof = C.window.PlanProof;
 vm.runInContext(read('chat.js'), C);
 const chat = Object.create(C.window.Chat.prototype);
 let asked = 0, ran = 0;
 Object.assign(chat, { settings: { mode: 'auto' }, library: live, tools: 0, cwd: () => cwd, attachedFiles: () => ({}), seat: () => null,
  approve: async () => { asked++; return 'allow'; }, showGhost() {}, runShared: async () => { ran++; return 'done'; } });
 T.run = async () => { ran++; return 'done'; };
 const conv = { id: 'a', record: live.chat('a') }, view = { status: {} };
 const turn = () => ({ controller: new AbortController(), queue: [], approvals: new Set() });
 const call = (name, args = {}) => ({ id: 'call', function: { name, arguments: JSON.stringify(args) } });
 const cmd = 'Stop-Process -Name x';
 const key = T.approvalRule(T.shell, { command: cmd }, { cwd }).key;
 await chat.useTool(conv, turn(), view, call(T.shell, { command: cmd }));
 check('AUTO asks for a hard-boundary command the first time', asked === 1 && ran === 1);
 await live.allowAutoPermission(cwd, key);
 await chat.useTool(conv, turn(), view, call(T.shell, { command: cmd }));
 check('The folder Auto grant skips the card without another prompt', asked === 1 && ran === 2);
 await live.allowPermission('a', key);
 await live.resetAutoPermissions(cwd);
 await chat.useTool(conv, turn(), view, call(T.shell, { command: cmd }));
 check('An ASK exception never replaces the folder Auto grant', asked === 2);
 await live.allowAutoPermission(cwd, key);
 await chat.useTool({ id: 'a2', record: live.chat('a') }, turn(), view, call(T.shell, { command: cmd }));
 check('A second chat in the same folder reuses the folder grant', asked === 2);
 const cmd2 = 'Stop-Process -Name y';
 await live.allowAutoPermission(cwd, T.approvalRule(T.shell, { command: cmd2 }, { cwd }).key);
 chat.settings.mode = 'ask';
 await chat.useTool(conv, turn(), view, call(T.shell, { command: cmd2 }));
 check('The Auto folder grant does not weaken ASK mode', asked === 3);

 // --- Helpers start without a card in Auto and Full; ASK keeps the card ---
 const H = { window: { HelperLaunchCard: null, RoutinePanel: { ModelMenu: class {} } }, I18n: { t: key => key }, setTimeout, clearTimeout, AbortController };
 H.Chat = class FakeChat {};
 H.Chat.internals = { Desk: {}, TOOL_NOTES: {}, assistantStep: r => r, imageStep: () => ({}), estimate: () => 0, spend: () => {}, sharedKinds: () => null, CONTEXT: { chars: 4 }, COMPACT: {}, compactRoom: () => 0, parts: arr => [arr.join('\n')] };
 vm.createContext(H);
 vm.runInContext(read('helpers.js'), H);
 let cards = 0;
 class FakeCard {
  constructor(info) { cards++; this.info = { title: info.items.map(item => item.title).join(', ') }; this.answer = Promise.resolve({ picks: {} }); }
  settle() {}
 }
 H.window.HelperLaunchCard = FakeCard;
 const helper = new H.Chat();
 helper.helpersOn = true;
 helper.main = { querySelector: () => ({}) };
 helper.settings = {};
 helper.library = live;
 helper.helperModels = () => [{ id: 'm1' }, { id: 'm2' }];
 helper.replied = () => {};
 helper.viewOf = () => null;
 helper.syncAsk = () => {};
 helper.onPlan = () => {};
 helper.resolveHelperConfig = (conv, config) => ({ config });
 const items = () => [{ callId: 'c1', title: 'Research', task: 'Look it up', tone: 'a', suggestedConfig: { id: 'm1', effort: 'high' }, agentSuggested: false }];
 const hturn = () => ({ controller: new AbortController(), approvals: new Set() });
 helper.modeOf = () => 'ask';
 let batch = await helper.confirmHelpers({ id: 'a' }, hturn(), items());
 check('ASK still shows the helper launch card', cards === 1 && batch.get('c1').config.id === 'm1');
 helper.modeOf = () => 'auto';
 batch = await helper.confirmHelpers({ id: 'a' }, hturn(), items());
 check('AUTO starts helpers without the launch card', cards === 1 && batch.get('c1').config.id === 'm1' && batch.get('c1').config.effort === 'high');
 helper.modeOf = () => 'full';
 batch = await helper.confirmHelpers({ id: 'a' }, hturn(), items());
 check('FULL starts helpers without the launch card', cards === 1 && batch.get('c1').config.id === 'm1');

 console.log(`\n${count} checks passed`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
