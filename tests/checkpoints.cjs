'use strict';

// Turn checkpoints (desktop/checkpoints.js): the files of a project folder as a message left them, kept in hidden git
// refs and put back on demand. Real temporary git repositories, no window and no network.

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Checkpoints = require('../desktop/checkpoints');

const git = (cwd, ...args) => execFileSync('git', args, {
 cwd,
 encoding: 'utf8',
 env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
}).trim();
const write = (cwd, name, text) => {
 fs.mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
 fs.writeFileSync(path.join(cwd, name), text);
};
const read = (cwd, name) => fs.readFileSync(path.join(cwd, name), 'utf8');
const gone = (cwd, name) => !fs.existsSync(path.join(cwd, name));
const status = cwd => git(cwd, 'status', '--porcelain');
const refs = (cwd, chat = 'chat1') => git(cwd, 'for-each-ref', '--format=%(refname)', `refs/openghost/checkpoints/${chat}`).split('\n').filter(Boolean);

function repo(files = {}) {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openghost-checkpoints-'));
 git(dir, 'init', '-q');
 for (const [name, text] of Object.entries(files)) write(dir, name, text);
 return dir;
}

async function main() {
 // A folder that is not a git repository keeps nothing, and says why.
 const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'openghost-plain-'));
 write(plain, 'a.txt', 'one');
 assert.deepEqual(await Checkpoints.capture(plain, 'chat1', '1'), { ok: false, reason: 'not-git' });
 assert.equal(await Checkpoints.has(plain, 'chat1'), false);
 assert.equal((await Checkpoints.preview(plain, 'chat1', '1')).reason, 'not-git');

 // A project folder inside a larger repository is left alone: a checkpoint of it would take in the files around it.
 const outer = repo({ 'a.txt': 'one' });
 git(outer, 'add', '-A');
 git(outer, 'commit', '-qm', 'init');
 const inner = path.join(outer, 'inner');
 fs.mkdirSync(inner);
 write(inner, 'b.txt', 'two');
 assert.deepEqual(await Checkpoints.capture(inner, 'chat1', '1'), { ok: false, reason: 'not-root' });

 // A chat's id and a message's instant must be names git takes, and must not walk out of the ref.
 const dir = repo({ 'a.txt': 'one' });
 git(dir, 'add', '-A');
 git(dir, 'commit', '-qm', 'init');
 assert.deepEqual(await Checkpoints.capture(dir, '../chat', '1'), { ok: false, reason: 'bad-key' });
 assert.deepEqual(await Checkpoints.capture(dir, 'chat1', '1/2'), { ok: false, reason: 'bad-key' });
 assert.deepEqual(await Checkpoints.capture(dir, 'chat1', 1.5), { ok: false, reason: 'bad-key' });
 assert.deepEqual(await Checkpoints.capture(dir, '', '1'), { ok: false, reason: 'bad-key' });

 // The checkpoint is the folder as it stands, and taking it moves neither HEAD, nor the index, nor the worktree.
 const head = git(dir, 'rev-parse', 'HEAD');
 write(dir, 'a.txt', 'one, changed by the user');
 write(dir, 'draft.txt', 'not staged');
 write(dir, 'keep.txt', 'at the start');
 const before = status(dir);
 const taken = await Checkpoints.capture(dir, 'chat1', '1000');
 assert.equal(taken.ok, true);
 assert.equal(git(dir, 'rev-parse', 'HEAD'), head);
 assert.equal(status(dir), before);
 assert.equal(read(dir, 'a.txt'), 'one, changed by the user');
 assert.equal(await Checkpoints.has(dir, 'chat1'), true);
 assert.equal(refs(dir).length, 1);
 // A checkpoint already kept at this instant stands: a retried turn does not take a new one over it.
 write(dir, 'a.txt', 'one, changed twice');
 assert.deepEqual(await Checkpoints.capture(dir, 'chat1', '1000'), { ok: true, ref: 'refs/openghost/checkpoints/chat1/1000' });
 assert.equal(refs(dir).length, 1);
 write(dir, 'a.txt', 'one, changed by the user');

 // What the restore would touch: files changed since, files removed, files made after, and files staged after.
 write(dir, 'a.txt', 'written by the agent');
 const view = await Checkpoints.preview(dir, 'chat1', '1000');
 assert.equal(view.ok, true);
 assert.deepEqual(view.files, ['a.txt']);
 assert.equal(view.count, 1);

 write(dir, 'keep.txt', 'written by the agent');
 fs.unlinkSync(path.join(dir, 'keep.txt'));
 write(dir, 'made.txt', 'made after the message');
 write(dir, 'staged.txt', 'staged after the message');
 git(dir, 'add', 'staged.txt');
 const touched = await Checkpoints.preview(dir, 'chat1', '1000');
 assert.equal(touched.count, 4);
 assert.deepEqual([...touched.files].sort(), ['a.txt', 'keep.txt', 'made.txt', 'staged.txt']);

 // The restore puts the folder, the index and the untracked files back, keeps HEAD where it was, and keeps the folder
 // it replaced under a safety ref.
 const back = await Checkpoints.restore(dir, 'chat1', '1000', touched.token);
 assert.equal(back.ok, true);
 assert.equal(back.count, 4);
 assert.equal(read(dir, 'a.txt'), 'one, changed by the user');
 assert.equal(read(dir, 'draft.txt'), 'not staged');
 assert.equal(read(dir, 'keep.txt'), 'at the start');
 assert.equal(gone(dir, 'made.txt'), true);
 assert.equal(gone(dir, 'staged.txt'), true);
 assert.equal(git(dir, 'rev-parse', 'HEAD'), head);
 assert.equal(status(dir), 'M a.txt\n?? draft.txt\n?? keep.txt');
 assert.ok(back.safety.startsWith('refs/openghost/checkpoints/chat1/safety-'));
 assert.equal(refs(dir).length, 2);

 // A folder that already stands as the checkpoint has nothing to restore.
 const doneView = await Checkpoints.preview(dir, 'chat1', '1000');
 assert.deepEqual(await Checkpoints.restore(dir, 'chat1', '1000', doneView.token), { ok: true, count: 0, safety: '' });

 // A message that left no checkpoint says so instead of guessing.
 assert.deepEqual(await Checkpoints.preview(dir, 'chat1', '2000'), { ok: false, reason: 'missing' });
 assert.deepEqual(await Checkpoints.restore(dir, 'chat1', '2000'), { ok: false, reason: 'missing' });

 // Files git ignores are not the chat's work: a build folder made after the message stays.
 write(dir, '.gitignore', 'dist/\n');
 git(dir, 'add', '.gitignore');
 git(dir, 'commit', '-qm', 'ignore dist');
 assert.equal((await Checkpoints.capture(dir, 'chat1', '3000')).ok, true);
 write(dir, 'dist/out.js', 'built');
 const ignoredView = await Checkpoints.preview(dir, 'chat1', '3000');
 assert.equal(ignoredView.count, 0);
 assert.equal((await Checkpoints.restore(dir, 'chat1', '3000', ignoredView.token)).ok, true);
 assert.equal(read(dir, 'dist/out.js'), 'built');

 // A restored older .gitignore must not let a later cleanup delete a file the preview left out as ignored.
 assert.equal((await Checkpoints.capture(dir, 'chat1', '3500')).ok, true);
 write(dir, '.gitignore', 'dist/\nprivate.txt\n');
 write(dir, 'private.txt', 'local only');
 const privateView = await Checkpoints.preview(dir, 'chat1', '3500');
 assert.equal(privateView.files.includes('private.txt'), false);
 assert.equal((await Checkpoints.restore(dir, 'chat1', '3500', privateView.token)).ok, true);
 assert.equal(read(dir, 'private.txt'), 'local only');
 assert.equal(read(dir, '.gitignore').replace(/\r\n/g, '\n'), 'dist/\n');

 // A renamed file comes back by its old name, and the new name goes.
 assert.equal((await Checkpoints.capture(dir, 'chat1', '4000')).ok, true);
 git(dir, 'mv', 'a.txt', 'b.txt');
 const renamedView = await Checkpoints.preview(dir, 'chat1', '4000');
 assert.deepEqual([...renamedView.files].sort(), ['a.txt', 'b.txt']);
 assert.equal((await Checkpoints.restore(dir, 'chat1', '4000', renamedView.token)).ok, true);
 assert.equal(read(dir, 'a.txt'), 'one, changed by the user');
 assert.equal(gone(dir, 'b.txt'), true);

 // A repository with no commit yet is a repository still, and one whose files were never added has them come back
 // untracked, as they were.
 const fresh = repo({ 'first.txt': 'first' });
 const never = await Checkpoints.capture(fresh, 'chat1', '1');
 assert.equal(never.ok, true);
 write(fresh, 'first.txt', 'changed');
 write(fresh, 'second.txt', 'made later');
 const freshView = await Checkpoints.preview(fresh, 'chat1', '1');
 assert.equal((await Checkpoints.restore(fresh, 'chat1', '1', freshView.token)).ok, true);
 assert.equal(read(fresh, 'first.txt'), 'first');
 assert.equal(gone(fresh, 'second.txt'), true);
 assert.equal(status(fresh), '?? first.txt');

 // What the user had staged stays staged as they had it, apart from what the worktree held at the message.
 const partly = repo({ 'a.txt': 'one' });
 git(partly, 'add', '-A');
 git(partly, 'commit', '-qm', 'init');
 write(partly, 'a.txt', 'staged by the user');
 git(partly, 'add', 'a.txt');
 write(partly, 'a.txt', 'then edited further');
 assert.equal(status(partly), 'MM a.txt');
 assert.equal((await Checkpoints.capture(partly, 'chat1', '5')).ok, true);
 write(partly, 'a.txt', 'written by the agent');
 write(partly, 'b.txt', 'made by the agent');
 const partlyView = await Checkpoints.preview(partly, 'chat1', '5');
 assert.equal((await Checkpoints.restore(partly, 'chat1', '5', partlyView.token)).ok, true);
 assert.equal(read(partly, 'a.txt'), 'then edited further');
 assert.equal(gone(partly, 'b.txt'), true);
 assert.equal(status(partly), 'MM a.txt');
 assert.equal(git(partly, 'show', ':a.txt'), 'staged by the user');

 // A checkpoint records staging too: when only the index changed, the preview says so and the restore puts it back.
 const staged = repo({ 's.txt': 'one' });
 git(staged, 'add', '-A');
 git(staged, 'commit', '-qm', 'init');
 write(staged, 's.txt', 'two!');
 assert.equal((await Checkpoints.capture(staged, 'chat1', '7')).ok, true);
 git(staged, 'add', 's.txt');
 assert.equal(status(staged), 'M  s.txt');
 const stagedView = await Checkpoints.preview(staged, 'chat1', '7');
 assert.equal(stagedView.ok, true);
 assert.equal(stagedView.count, 1);
 assert.deepEqual(stagedView.files, ['.git/index']);
 assert.equal((await Checkpoints.restore(staged, 'chat1', '7', stagedView.token)).count, 1);
 assert.equal(read(staged, 's.txt'), 'two!');
 assert.equal(status(staged), 'M s.txt');
 git(staged, 'add', 's.txt');
 assert.equal((await Checkpoints.capture(staged, 'chat1', '8')).ok, true);
 git(staged, 'reset', '-q', 's.txt');
 assert.equal(status(staged), 'M s.txt');
 const resetView = await Checkpoints.preview(staged, 'chat1', '8');
 assert.equal((await Checkpoints.restore(staged, 'chat1', '8', resetView.token)).count, 1);
 assert.equal(status(staged), 'M  s.txt');

 // A folder another git command is writing to is left alone until it is done.
 fs.writeFileSync(path.join(partly, '.git', 'index.lock'), '');
 write(partly, 'a.txt', 'written again');
 const busyView = await Checkpoints.preview(partly, 'chat1', '5');
 assert.deepEqual(await Checkpoints.restore(partly, 'chat1', '5', busyView.token), { ok: false, reason: 'busy' });
 fs.unlinkSync(path.join(partly, '.git', 'index.lock'));
 const afterBusy = await Checkpoints.preview(partly, 'chat1', '5');
 assert.equal((await Checkpoints.restore(partly, 'chat1', '5', afterBusy.token)).ok, true);

 // A file made after the preview is not swept up: the plan is refused, and a new preview asks again.
 const late = repo({ 'a.txt': 'one' });
 git(late, 'add', '-A');
 git(late, 'commit', '-qm', 'init');
 assert.equal((await Checkpoints.capture(late, 'chat1', '1')).ok, true);
 write(late, 'a.txt', 'agent');
 const lateView = await Checkpoints.preview(late, 'chat1', '1');
 write(late, 'late.txt', 'after the look');
 const stale = await Checkpoints.restore(late, 'chat1', '1', lateView.token);
 assert.equal(stale.ok, false);
 assert.equal(stale.reason, 'changed');
 assert.equal(stale.count, 2);
 assert.ok(stale.files.includes('late.txt') && stale.token !== lateView.token);
 assert.equal(read(late, 'a.txt'), 'agent');
 assert.equal(read(late, 'late.txt'), 'after the look');
 assert.equal(refs(late).length, 1);
 assert.equal((await Checkpoints.restore(late, 'chat1', '1')).reason, 'changed');
 const lateBack = await Checkpoints.restore(late, 'chat1', '1', stale.token);
 assert.equal(lateBack.ok, true);
 assert.equal(read(late, 'a.txt'), 'one');
 assert.equal(gone(late, 'late.txt'), true);
 const lateSafety = lateBack.safety.split('/').pop();
 const undoView = await Checkpoints.preview(late, 'chat1', lateSafety);
 assert.equal((await Checkpoints.restore(late, 'chat1', lateSafety, undoView.token)).ok, true);
 assert.equal(read(late, 'a.txt'), 'agent');
 assert.equal(read(late, 'late.txt'), 'after the look');

 // A tracked file hidden by a changed .gitignore stays tracked in snapshots and is not treated as newly added.
 const hidden = repo({ '.gitignore': '', 'tracked.txt': 'one' });
 git(hidden, 'add', '-A');
 git(hidden, 'commit', '-qm', 'init');
 write(hidden, '.gitignore', 'tracked.txt\nignored.txt\n');
 assert.equal((await Checkpoints.capture(hidden, 'chat1', '1')).ok, true);
 write(hidden, 'tracked.txt', 'agent edit');
 write(hidden, 'ignored.txt', 'local only');
 const hiddenView = await Checkpoints.preview(hidden, 'chat1', '1');
 assert.deepEqual(hiddenView.files, ['tracked.txt']);
 assert.equal((await Checkpoints.restore(hidden, 'chat1', '1', hiddenView.token)).ok, true);
 assert.equal(read(hidden, 'tracked.txt'), 'one');
 assert.equal(read(hidden, 'ignored.txt'), 'local only');

 // A failed index write is reported, not hidden, and the safety ref can undo the partial restore.
 const indexRepo = repo({ 's.txt': 'one' });
 git(indexRepo, 'add', '-A');
 git(indexRepo, 'commit', '-qm', 'init');
 write(indexRepo, 's.txt', 'two');
 assert.equal((await Checkpoints.capture(indexRepo, 'chat1', '1')).ok, true);
 write(indexRepo, 's.txt', 'three');
 git(indexRepo, 'add', 's.txt');
 const indexView = await Checkpoints.preview(indexRepo, 'chat1', '1');
 const realRename = fs.promises.rename;
 fs.promises.rename = async () => { const error = new Error('index write refused'); error.code = 'EACCES'; throw error; };
 let failedRestore;
 try { failedRestore = await Checkpoints.restore(indexRepo, 'chat1', '1', indexView.token); }
 finally { fs.promises.rename = realRename; }
 assert.equal(failedRestore.ok, false);
 assert.equal(failedRestore.reason, 'partial');
 assert.ok(failedRestore.safety.startsWith('refs/openghost/checkpoints/chat1/safety-'));
 assert.equal(read(indexRepo, 's.txt'), 'two');
 assert.equal(fs.readdirSync(path.join(indexRepo, '.git')).filter(name => name.includes('openghost-index-')).length, 0);
 const indexSafety = failedRestore.safety.split('/').pop();
 const indexUndo = await Checkpoints.preview(indexRepo, 'chat1', indexSafety);
 assert.equal((await Checkpoints.restore(indexRepo, 'chat1', indexSafety, indexUndo.token)).ok, true);
 assert.equal(read(indexRepo, 's.txt'), 'three');
 assert.equal(status(indexRepo), 'M  s.txt');

 // A deleted chat leaves no refs behind in its folder.
 const dropped = await Checkpoints.drop(dir, 'chat1');
 assert.equal(dropped.ok, true);
 assert.ok(dropped.count >= 1);
 assert.equal(refs(dir).length, 0);
 assert.equal(await Checkpoints.has(dir, 'chat1'), false);

 console.log('checkpoints tests passed');
}

main().catch(error => { console.error(error); process.exit(1); });
