'use strict';
// A chat recorded by a removed external runtime (Antigravity ACP) stays readable, but its first new message must never
// be sent to a model provider: the chat opens with an explanation, the composer is hidden and Chat.send refuses.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert/strict');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
let count = 0;
const check = (name, value) => { assert.ok(value, name); count++; console.log('ok  ' + name); };
const copy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

class Node {
 constructor() {
  this.children = []; this.parentElement = null; this.isConnected = true; this.attributes = {}; this.className = '';
  this.classList = {
   add: (...names) => { for (const n of names) if (!this.className.split(' ').includes(n)) this.className = `${this.className} ${n}`.trim(); },
   remove: (...names) => { this.className = this.className.split(' ').filter(n => n && !names.includes(n)).join(' '); },
   toggle: (name, on) => { const has = this.className.split(' ').includes(name), want = on === undefined ? !has : !!on; if (want && !has) this.classList.add(name); else if (!want && has) this.classList.remove(name); return want; },
   contains: name => this.className.split(' ').includes(name),
  };
 }
 append(...items) { for (const item of items) { item.parentElement = this; this.children.push(item); } }
 replaceChildren(...items) { this.children = []; this.append(...items); }
 remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(c => c !== this); this.parentElement = null; }
 setAttribute(k, v) { this.attributes[k] = String(v); }
 getAttribute(k) { return this.attributes[k] ?? null; }
 querySelector() { return null; }
 querySelectorAll() { return []; }
 getAnimations() { return []; }
 animate() { return { finished: Promise.resolve(), cancel() {} }; }
 getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }; }
}

async function main() {
 const c = {
  window: {}, console, setTimeout, clearTimeout, queueMicrotask, performance: { now: () => 0 },
  matchMedia: () => ({ matches: true }),
  AbortController, TextEncoder, TextDecoder, Uint8Array, btoa, atob,
  crypto: require('node:crypto').webcrypto,
  localStorage: { getItem: () => null, setItem() {} },
  I18n: { t: key => key === 'chat.legacyRuntime' ? 'This chat is read-only' : key },
  Skills: { blocks: () => '' }, Usage: { parts: () => null }, Providers: {},
  document: { createElement: () => new Node() },
  ResizeObserver: class { observe() {} unobserve() {} },
  MessageFold: { settle() {} }, Glyphs: {}, Performance: { now: () => 0 },
 };
 c.window = c;
 vm.createContext(c);
 vm.runInContext(read('chat.js'), c);
 const Chat = c.window.Chat;
 assert.ok(Chat, 'chat.js loaded');

 const makeChat = () => {
  const chat = Object.create(Chat.prototype);
  Object.assign(chat, {
   main: new Node(), thread: new Node(), nodes: new WeakMap(), conversations: new Map(), settings: { open() {} },
   library: { isProtected: () => false, chat: () => null },
   follow: true, lastTop: 0, pinUntil: 0, tools: 0, opening: 0,
   resize: { observe() {}, unobserve() {} },
   stopFollow() {}, rememberScroll() {}, syncForks() {}, pin() {}, showWait() {}, syncAsk() {}, syncBottom() {}, scheduleTrim() {},
   viewOf() { return null; }, onChange() {},
   attach() {}, restoreFolds() {}, syncPills() {}, syncCheckpoints() {},
   entryView(entry) { const el = new Node(); el.__entry = entry; el.textContent = entry.content; return el; },
  });
  return chat;
 };
 const convOf = (record, messages = []) => ({
  record, get id() { return this.record?.id || ''; }, folder: { path: 'C:\\fixture', name: 'fixture' },
  messages, tokens: 0, list: new Node(), follow: true, scrollTop: 0, viewed: false, usedAt: 0,
 });
 const legacy = convOf({ id: 'legacy-1', title: 'Old Antigravity chat', folder: 'C:\\fixture', runtime: 'antigravity', updated: 1 },
  [{ role: 'user', text: 'old question', content: 'old question', at: 1 }, { role: 'assistant', content: 'old answer', at: 2 }]);
 const normal = convOf({ id: 'plain-1', title: 'Plain chat', folder: 'C:\\fixture', kind: 'chat', model: 'fixture:model', updated: 2 },
  [{ role: 'user', text: 'plain question', content: 'plain question', at: 1 }, { role: 'assistant', content: 'plain answer', at: 2 }]);
 let configCalls = 0, runCalls = 0, openedSettings = 0, userCalls = 0;
 const chat = makeChat();
 chat.config = () => { configCalls++; return { ready: true }; };
 chat.run = () => { runCalls++; };
 chat.userMessage = () => { userCalls++; return new Node(); };
 chat.settings = { open: () => { openedSettings++; } };

 // Opening the old chat renders its saved history and adds the explanation once.
 chat.restore(legacy);
 chat.activate(legacy);
 const notice = legacy.list.children.find(el => el.classList.contains('legacy-runtime-note'));
 check('opening an Antigravity-era chat keeps its history readable', legacy.list.children.filter(el => el.__entry).length === 2 && legacy.messages.length === 2);
 check('opening an Antigravity-era chat explains why it is read-only', !!notice && notice.textContent === 'This chat is read-only' && notice.getAttribute('role') === 'status');
 check('opening an Antigravity-era chat hides the composer through the main class', chat.main.classList.contains('is-legacy-runtime') && /\.main\.is-legacy-runtime \.composer\s*\{\s*display:\s*none;/.test(read('styles.css')));
 check('the notice is added only once', (chat.restore(legacy), legacy.list.children.filter(el => el.classList.contains('legacy-runtime-note')).length === 1));

 // The first message must not reach any provider, settings prompt or history mutation.
 const before = copy(legacy.messages);
 const sent = chat.send('new message');
 check('sending in an Antigravity-era chat is refused before any provider route',
  sent === false && configCalls === 0 && runCalls === 0 && openedSettings === 0 && userCalls === 0 && JSON.stringify(legacy.messages) === JSON.stringify(before) && legacy.record.runtime === 'antigravity');
 chat.retry(legacy, { el: new Node() });
 check('retrying in an Antigravity-era chat is refused too', configCalls === 0 && runCalls === 0);

 // A normal chat keeps the composer and is not marked read-only.
 chat.restore(normal);
 chat.activate(normal);
 check('an ordinary chat is not marked or explained as read-only',
  !chat.main.classList.contains('is-legacy-runtime') && chat.legacyRuntime(normal) === false && !normal.list.children.some(el => el.classList.contains('legacy-runtime-note')));
 const en = read('i18n.js'), uk = read('i18n-uk.js'), ru = read('i18n-ru.js');
 check('all seven locales carry the read-only explanation', ['i18n.js', 'i18n-ru.js', 'i18n-uk.js', 'i18n-it.js', 'i18n-fr.js', 'i18n-pt.js', 'i18n-zh.js'].every(file => read(file).includes("'chat.legacyRuntime'")) && en.includes("'chat.legacyRuntime': '") && uk.includes("'chat.legacyRuntime': '") && ru.includes("'chat.legacyRuntime': '"));

 console.log(count + ' legacy runtime read-only checks passed.');
}
main().catch(error => { console.error(error); process.exit(1); });
