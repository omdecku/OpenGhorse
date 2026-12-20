'use strict';
// Chat Markdown export: IPC save handler, menu wiring, i18n keys, and runtime formatting of single- and multi-model chats.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..'), results = [];
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const check = (name, ok, detail = '') => { assert.ok(ok, `${name}${detail ? ` — ${detail}` : ''}`); results.push(name); };

const mainJs = read('desktop/main.js'), preloadJs = read('desktop/preload.js'), chatJs = read('chat.js'), listJs = read('chat-list.js'), scriptJs = read('script.js');

check('main.js exposes markdown:save IPC handler with .md filter',
 /ipcMain\.handle\('markdown:save'/.test(mainJs) && /extensions: \['md'\]/.test(mainJs));
check('preload.js exposes saveMarkdown bridge',
 /saveMarkdown: \(name, text\) => ipcRenderer\.invoke\('markdown:save', name, text\)/.test(preloadJs));
check('chat-list.js and script.js wire export action and disable it for locked chats',
 /name: 'export', label: I18n\.t\('chat\.export'\), icon: Glyphs\.file, disabled: this\.library\.isLocked\(id\)/.test(listJs) &&
 /else if \(name === 'export'\) this\.onExport\?\.\(id\);/.test(listJs) &&
 /onExport: MAIN_WINDOW && window\.openghost\?\.saveMarkdown \? id => chat\.exportChat\(id\) : null/.test(scriptJs));

for (const file of ['i18n.js', 'i18n-ru.js', 'i18n-uk.js', 'i18n-fr.js', 'i18n-it.js', 'i18n-pt.js', 'i18n-zh.js']) {
 check(`${file} defines chat.export`, read(file).includes("'chat.export':"));
}

// Runtime verification of Chat.toMarkdown via extracted helper.
const start = chatJs.indexOf('static toMarkdown(');
const end = chatJs.indexOf('async exportChat(id)', start);
assert.ok(start > 0 && end > start, 'Could not locate Chat.toMarkdown');
const snippet = chatJs.slice(start, end).replace(/^static /, 'function ');
const ctx = {
 textOf: content => typeof content === 'string' ? content : (content || []).filter(p => p.type === 'text').map(p => p.text).join('\n'),
 replyText: entry => entry.content || '',
};
vm.runInNewContext(snippet, ctx);

const md = ctx.toMarkdown('API Review', [
 { role: 'user', text: 'Check this endpoint', attachments: [{ name: 'spec.yaml' }] },
 { role: 'fork', from: 'old', title: 'Old' },
 { role: 'assistant', model: 'openai:gpt-5', content: 'Looks clean.' },
 { role: 'multi', picked: 's2', responses: [
  { slotId: 's1', model: 'openai:gpt-5', content: 'Option A' },
  { slotId: 's2', model: 'deepseek:deepseek-chat', content: 'Option B' },
 ] },
], id => ({ 'openai:gpt-5': 'GPT-5', 'deepseek:deepseek-chat': 'DeepSeek Chat' }[id] || id));

check('Runtime: toMarkdown formats title, user + attachments, assistant model, and multi-model responses while skipping fork cards',
 md.startsWith('# API Review\n') &&
 md.includes('## User\n\nCheck this endpoint\n\n_Attachments: spec.yaml_') &&
 md.includes('## Assistant (GPT-5)\n\nLooks clean.') &&
 md.includes('## Assistant (DeepSeek Chat — picked)\n\nOption B') &&
 !md.includes('Old'),
 md);

check('Runtime: toMarkdown returns empty string when there is nothing to export',
 ctx.toMarkdown('', [{ role: 'fork', title: 'Only fork' }]) === '');

for (const name of results) console.log(`ok  ${name}`);
console.log(`\n${results.length} checks passed`);
