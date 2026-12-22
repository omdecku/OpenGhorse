'use strict';

// Turn checkpoints: the files of a chat's project folder as they stood when a message was sent, kept in hidden git refs
// of that folder (refs/openghost/checkpoints/<chat>/<at>) so the work of the turn can be put back. The user's HEAD is
// never moved: a checkpoint is written through a temporary index of its own, and the user's own index is kept as a blob
// beside it, so a restore gives back the folder, its staging and the files that were untracked, as they were.

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const REFS = 'refs/openghost/checkpoints';
const TIMEOUT = 120000;
const SHOWN = 200;
const IDENTITY = {
 GIT_AUTHOR_NAME: 'OpenGhost', GIT_AUTHOR_EMAIL: 'checkpoints@openghost.local',
 GIT_COMMITTER_NAME: 'OpenGhost', GIT_COMMITTER_EMAIL: 'checkpoints@openghost.local',
 GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', GIT_OPTIONAL_LOCKS: '0',
};

// Git variables of whoever launched the app must not point these commands at another repository than the chat's folder.
const OUTSIDE = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_CEILING_DIRECTORIES', 'GIT_DISCOVERY_ACROSS_FILESYSTEM'];
const run = (cwd, args, { env = {}, input = null, binary = false } = {}) => new Promise(resolve => {
 const base = { ...process.env };
 for (const key of OUTSIDE) delete base[key];
 const child = spawn('git', args, { cwd, env: { ...base, ...IDENTITY, ...env }, windowsHide: true, stdio: [input === null ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
 const out = [], err = [];
 child.stdout.on('data', chunk => out.push(chunk));
 child.stderr.on('data', chunk => err.push(chunk));
 if (input !== null) child.stdin.end(input);
 const timer = setTimeout(() => child.kill(), TIMEOUT);
 child.on('error', () => { clearTimeout(timer); resolve({ code: -1, out: binary ? Buffer.alloc(0) : '', err: 'git' }); });
 child.on('close', code => {
  clearTimeout(timer);
  resolve({ code, out: binary ? Buffer.concat(out) : Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') });
 });
});

// A chat's id and a message's instant go into a ref name: only what git takes there, and never a name that walks up.
const chatOf = value => typeof value === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(value) && value !== '.' && value !== '..' ? value : '';
const markOf = value => { const text = String(value ?? ''); return /^\d{1,16}$/.test(text) ? text : ''; };
const refMarkOf = value => { const text = String(value ?? ''); return /^(?:safety-)?\d{1,16}$/.test(text) ? text : ''; };
const blobOf = body => /^index ([0-9a-f]{40,64}|none)$/m.exec(body)?.[1] || '';

// The folder itself is the top of its git repo. A checkpoint of a project folder inside a larger repo would also take in
// the files around it, which the chat does not work in, so such a folder is left alone.
async function top(folder) {
 if (typeof folder !== 'string' || !path.isAbsolute(folder)) return { reason: 'no-folder' };
 const found = await run(folder, ['rev-parse', '--show-toplevel']);
 if (found.code !== 0) return { reason: 'not-git' };
 const root = path.resolve(found.out.trim()), own = path.resolve(folder);
 const same = process.platform === 'win32' || process.platform === 'darwin' ? root.toLowerCase() === own.toLowerCase() : root === own;
 return same ? { root } : { reason: 'not-root' };
}

const gitDirOf = async folder => {
 const dir = await run(folder, ['rev-parse', '--absolute-git-dir']);
 return dir.code === 0 ? path.resolve(dir.out.trim()) : '';
};

// The worktree as a tree object of its own, through a temporary index: nothing the user has is touched.
async function workTree(folder) {
 const dir = await gitDirOf(folder);
 if (!dir) return { ok: false, reason: 'not-git' };
 const index = path.join(dir, `openghost-checkpoint-${crypto.randomUUID()}.index`);
 const env = { GIT_INDEX_FILE: index };
 try {
  // Start from the user's index so files already tracked stay tracked even if a changed .gitignore now ignores them.
  const copied = await fs.promises.copyFile(path.join(dir, 'index'), index).then(() => true).catch(error => error.code === 'ENOENT');
  if (!copied) return { ok: false, reason: 'git' };
  const added = await run(folder, ['add', '-A'], { env });
  if (added.code !== 0) return { ok: false, reason: 'git' };
  const tree = await run(folder, ['write-tree'], { env });
  return tree.code === 0 ? { ok: true, tree: tree.out.trim() } : { ok: false, reason: 'git' };
 } finally {
  await fs.promises.unlink(index).catch(() => {});
 }
}

// The folder as it stands now, under a ref of its own: the commit it makes is what a restore goes back to. The user's
// index is kept with it as a blob, so a restore can put staging back exactly as it was; 'none' stands for a repo whose
// files were never added, and whose index is therefore empty.
async function snap(folder, chat, name) {
 const found = await top(folder);
 if (!found.root) return { ok: false, reason: found.reason };
 const dir = await gitDirOf(folder);
 if (!dir) return { ok: false, reason: 'not-git' };
 const tree = await workTree(folder);
 if (!tree.ok) return tree;
 let saved = 'none';
 try {
  const raw = await fs.promises.readFile(path.join(dir, 'index'));
  if (raw.length) {
   const blob = await run(folder, ['hash-object', '-w', '--stdin'], { input: raw });
   if (blob.code === 0) saved = blob.out.trim();
  }
 } catch {}
 const message = `OpenGhost checkpoint ${chat}/${name}${saved ? `\n\nindex ${saved}` : ''}`;
 const commit = await run(folder, ['commit-tree', tree.tree, '-m', message]);
 if (commit.code !== 0) return { ok: false, reason: 'git' };
 const ref = `${REFS}/${chat}/${name}`;
 const kept = await run(folder, ['update-ref', ref, commit.out.trim()]);
 return kept.code === 0 ? { ok: true, ref } : { ok: false, reason: 'git' };
}

// Before the agent's turn works on the folder: its files, as the user left them, under this message's instant. A
// checkpoint already kept there (a turn retried, or begun again after the app closed) stands, so the first one is the
// one kept.
async function capture(folder, chatId, at) {
 const chat = chatOf(chatId), mark = markOf(at);
 if (!chat || !mark) return { ok: false, reason: 'bad-key' };
 const found = await top(folder);
 if (!found.root) return { ok: false, reason: found.reason };
 const ref = `${REFS}/${chat}/${mark}`;
 const kept = await run(folder, ['rev-parse', '--verify', '--quiet', ref]);
 return kept.code === 0 ? { ok: true, ref } : snap(folder, chat, mark);
}

const commitOf = async (folder, chat, mark) => {
 const found = await top(folder);
 if (!found.root) return { ok: false, reason: found.reason };
 const commit = await run(folder, ['rev-parse', '--verify', '--quiet', `${REFS}/${chat}/${mark}`]);
 return commit.code === 0 ? { ok: true, sha: commit.out.trim() } : { ok: false, reason: 'missing' };
};

// The files that differ between the checkpoint and the folder as it stands: changed, removed, added, and files git
// does not track. Ignored files are left out, as a restore leaves them alone too.
async function changes(folder, commit) {
 const tree = await workTree(folder);
 if (!tree.ok) return tree;
 const diff = await run(folder, ['diff-tree', '-r', '--name-status', '-z', '--no-renames', commit, tree.tree]);
 if (diff.code !== 0) return { ok: false, reason: 'git' };
 const parts = diff.out.split('\0').filter(Boolean), files = [], added = [];
 for (let k = 0; k + 1 < parts.length; k += 2) {
  files.push(parts[k + 1]);
  if (parts[k].startsWith('A')) added.push(parts[k + 1]);
 }
 const dir = await gitDirOf(folder);
 if (!dir) return { ok: false, reason: 'not-git' };
 const body = await run(folder, ['log', '-1', '--format=%B', commit]);
 const saved = body.code === 0 ? blobOf(body.out) : '';
 let raw = null;
 try { raw = await fs.promises.readFile(path.join(dir, 'index')); }
 catch (error) { if (error.code !== 'ENOENT') return { ok: false, reason: 'git' }; }
 let current = 'none';
 if (raw && raw.length) {
  const blob = await run(folder, ['hash-object', '--stdin'], { input: raw });
  if (blob.code !== 0) return { ok: false, reason: 'git' };
  current = blob.out.trim();
 }
 const index = !!saved && current !== saved;
 const state = crypto.createHash('sha256').update(JSON.stringify({ commit, tree: tree.tree, files, added, index: current })).digest('hex');
 return { ok: true, files, added, index, state, saved };
}

const shownFiles = touched => touched.files.length || !touched.index ? touched.files : ['.git/index'];

// What a restore would touch: the files that changed or went since the checkpoint, and the files made after it.
async function preview(folder, chatId, at) {
 const chat = chatOf(chatId), mark = refMarkOf(at);
 if (!chat || !mark) return { ok: false, reason: 'bad-key' };
 const found = await top(folder);
 if (!found.root) return { ok: false, reason: found.reason };
 const commit = await commitOf(folder, chat, mark);
 if (!commit.ok) return commit;
 const touched = await changes(folder, commit.sha);
 if (!touched.ok) return touched;
 const files = shownFiles(touched);
 return { ok: true, count: files.length, files: files.slice(0, SHOWN), token: touched.state };
}

const inRoot = (root, target) => {
 const rel = path.relative(root, target);
 return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};

// Only files the preview listed as added since the checkpoint are removed; git clean would also take ignored files
// once an older .gitignore is back.
async function removeAdded(folder, root, files) {
 const failed = [];
 for (const name of files) {
  const target = path.resolve(root, name);
  if (!inRoot(root, target)) continue;
  let info = null;
  try { info = await fs.promises.lstat(target); }
  catch (error) { if (error.code !== 'ENOENT') failed.push(name); continue; }
  if (!info || info.isDirectory()) continue;
  try { await fs.promises.unlink(target); }
  catch { failed.push(name); continue; }
  let dir = path.dirname(target);
  while (dir !== root && inRoot(root, dir)) {
   if (path.basename(dir) === '.git') break;
   const done = await fs.promises.rmdir(dir).then(() => true).catch(() => false);
   if (!done) break;
   dir = path.dirname(dir);
  }
 }
 return failed;
}

// The folder back as it stood at the checkpoint: its files, its staging and its untracked files, and no files made
// since. HEAD stays where the user left it, and the folder as it stands now is kept first, so a restore can be undone.
async function restore(folder, chatId, at, token) {
 const chat = chatOf(chatId), mark = refMarkOf(at);
 if (!chat || !mark) return { ok: false, reason: 'bad-key' };
 const found = await top(folder);
 if (!found.root) return { ok: false, reason: found.reason };
 const dir = await gitDirOf(folder);
 if (!dir) return { ok: false, reason: 'not-git' };
 if (fs.existsSync(path.join(dir, 'index.lock'))) return { ok: false, reason: 'busy' };
 const commit = await commitOf(folder, chat, mark);
 if (!commit.ok) return commit;
 const touched = await changes(folder, commit.sha);
 if (!touched.ok) return touched;
 if (typeof token !== 'string' || token !== touched.state) {
  const files = shownFiles(touched);
  return { ok: false, reason: 'changed', count: files.length, files: files.slice(0, SHOWN), token: touched.state };
 }
 const count = shownFiles(touched).length;
 if (!count) return { ok: true, count: 0, safety: '' };
 const safety = await snap(folder, chat, `safety-${Date.now()}`);
 if (!safety.ok) return { ok: false, reason: safety.reason || 'git' };
 let partial = false;
 if (touched.files.length) {
  if ((await removeAdded(folder, found.root, touched.added)).length) partial = true;
  const back = await run(folder, ['read-tree', '--reset', '-u', commit.sha]);
  if (back.code !== 0) return { ok: false, reason: 'partial', safety: safety.ref };
 }
 const saved = touched.saved;
 let indexOk = true;
 if (saved === 'none') {
  try { await fs.promises.unlink(path.join(dir, 'index')); }
  catch (error) { if (error.code !== 'ENOENT') indexOk = false; }
 } else if (saved) {
  const blob = await run(folder, ['cat-file', 'blob', saved], { binary: true });
  if (blob.code !== 0 || !Buffer.isBuffer(blob.out) || !blob.out.length) indexOk = false;
  else {
   const temp = path.join(dir, `openghost-index-${crypto.randomUUID()}`);
   try {
    await fs.promises.writeFile(temp, blob.out);
    await fs.promises.rename(temp, path.join(dir, 'index'));
   } catch {
    indexOk = false;
    await fs.promises.unlink(temp).catch(() => {});
   }
  }
 }
 if (!indexOk) partial = true;
 if (partial) return { ok: false, reason: 'partial', safety: safety.ref };
 return { ok: true, count, safety: safety.ref };
}

// Whether a chat has checkpoints at all: the marks under its messages are shown only for a chat that has one.
async function has(folder, chatId) {
 const chat = chatOf(chatId);
 if (!chat) return false;
 const found = await top(folder);
 if (!found.root) return false;
 const list = await run(folder, ['for-each-ref', '--count=1', '--format=%(refname)', `${REFS}/${chat}`]);
 return list.code === 0 && !!list.out.trim();
}

// A chat that is deleted leaves nothing behind in the folder it worked in.
async function drop(folder, chatId) {
 const chat = chatOf(chatId);
 if (!chat) return { ok: false, reason: 'bad-key' };
 const found = await top(folder);
 if (!found.root) return { ok: false, reason: found.reason };
 const list = await run(folder, ['for-each-ref', '--format=%(refname)', `${REFS}/${chat}`]);
 if (list.code !== 0) return { ok: false, reason: 'git' };
 const refs = list.out.split('\n').filter(Boolean);
 for (const ref of refs) await run(folder, ['update-ref', '-d', ref]);
 return { ok: true, count: refs.length };
}

module.exports = { capture, preview, restore, has, drop };
