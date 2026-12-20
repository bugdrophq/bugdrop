import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  readdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'native hooks-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (args, { fail = false, input, env } = {}) => {
    const r = spawnSync(
      args[0] === 'hook' ? '.githooks/pre-push' : 'git',
      args[0] === 'hook' ? [] : args,
      {
        cwd: dir,
        encoding: 'utf8',
        input,
        env: { ...process.env, TMPDIR: dir + '/scratch', ...env },
      }
    );
    const text = r.stdout + r.stderr;
    if (fail) assert.ok(r.status > 0, text);
    else assert.equal(r.status, 0, text);
    return text.trim();
  };
  const git = (...args) => run(args);
  const put = (path, body) => writeFileSync(join(dir, path), body);
  const read = path => readFileSync(join(dir, path), 'utf8');
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Hook Test');
  git('config', 'user.email', 'hooks@example.com');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.hooksPath', '.githooks');
  for (const file of [
    '.githooks',
    'commitlint.config.cjs',
    'eslint.config.js',
    '.prettierrc',
    '.prettierignore',
  ]) {
    cpSync(file, join(dir, file), { recursive: true });
  }
  symlinkSync(resolve('node_modules'), join(dir, 'node_modules'), 'dir');
  mkdirSync(join(dir, 'scratch'));
  put('.gitignore', 'node_modules\nscratch/\nremote.git/\n');
  put(
    'package.json',
    JSON.stringify(
      {
        name: 'fixture',
        type: 'module',
        scripts: {
          typecheck: 'node check-tool types',
          test: 'node check-tool units',
          'verify:unused': 'node check-tool unused',
        },
      },
      null,
      2
    ) + '\n'
  );
  put(
    'package-lock.json',
    '{"name":"fixture","lockfileVersion":3,"packages":{"":{"name":"fixture"}}}\n'
  );
  put(
    'check-tool',
    `import fs from 'node:fs'; const step=process.argv[2];
    if(fs.readFileSync('flag','utf8')===step){console.error('blocked-'+step);process.exit(1)}`
  );
  put('flag', 'good');
  git('add', '.');
  git('commit', '-qm', 'test: prepare fixture');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return { dir, run, git, put, read };
}

test('native commit checks see staged bytes, preserve partial edits and enforce messages', t => {
  const { git, run, put, read } = fixture(t);
  const file = '-staged [1].ts';
  const commit = ['commit', '-qm', 'test: staged bytes'];
  put(file, 'const unused = 1;\n');
  git('add', '--', file);
  const index = git('write-tree');
  const good = 'export const value = 1;\n';
  put(file, good);
  assert.match(run(commit, { fail: true }), /no-unused-vars/);
  assert.equal(git('write-tree'), index);
  assert.equal(read(file), good);
  git('add', '--', file);
  put(file, 'unrelated edit');
  assert.match(run(['commit', '-qm', 'bad'], { fail: true }), /type-empty/);
  run(commit);
  assert.equal(read(file), 'unrelated edit');
  assert.equal(git('show', 'HEAD:' + file), good.trim());
  put('notes.md', '*  bad formatting\n');
  git('add', 'notes.md');
  assert.match(run(commit, { fail: true }), /notes.md/);
  git('restore', '--staged', 'notes.md');
  git('mv', '--', file, 'renamed file.ts');
  put('renamed file.ts', good);
  git('add', 'renamed file.ts');
  run(commit);
  git('rm', 'renamed file.ts');
  run(commit);
  put('flag', 'bad whitespace  \n');
  git('add', 'flag');
  assert.match(run(commit, { fail: true }), /trailing whitespace/);
});

test('local bare remote only receives validated tips, including mixed updates', t => {
  const { dir, git, put, run } = fixture(t);
  git('init', '-q', '--bare', 'remote.git');
  git('push', 'remote.git', 'HEAD:refs/heads/main');
  const before = git('rev-parse', 'HEAD');
  const zero = '0'.repeat(40);
  const input = (id, ref) => `refs/heads/topic ${id} refs/heads/${ref} ${zero}\n`;
  const hook = ['hook'];
  for (const step of ['types', 'units', 'unused']) {
    put('flag', step);
    git('commit', '-qam', 'test: committed failure');
    const bad = git('rev-parse', 'HEAD');
    put('flag', 'good');
    assert.match(
      run(['push', 'remote.git', 'HEAD:refs/heads/main'], { fail: true }),
      new RegExp('blocked-' + step)
    );
    if (step === 'types') {
      assert.match(
        run(['push', 'remote.git', 'HEAD^{/committed failure}:refs/heads/spaced'], { fail: true }),
        /blocked-types/
      );
      assert.equal(git('--git-dir=remote.git', 'branch', '--list', 'spaced'), '');
    }
    assert.equal(git('--git-dir=remote.git', 'rev-parse', 'main'), before);
    assert.match(
      run(hook, {
        input:
          `(delete) ${zero} refs/heads/old ${before}\n` + input(before, 'ok') + input(bad, 'bad'),
        fail: true,
      }),
      new RegExp('blocked-' + step)
    );
  }
  put('flag', 'units');
  git('push', 'remote.git', before + ':refs/heads/other');
  assert.equal(git('--git-dir=remote.git', 'rev-parse', 'other'), before);
  const log = run(hook, { input: input(before, 'a') + input(before, 'b') });
  assert.equal(log.split('Checking outgoing branch').length - 1, 1);
  git('push', 'remote.git', ':refs/heads/other', 'HEAD:refs/tags/sample');
  git('update-ref', '-d', 'refs/remotes/origin/main');
  assert.match(run(hook, { input: input(before, 'a'), fail: true }), /fetch origin main/);
  assert.deepEqual(
    readdirSync(join(dir, 'scratch')).filter(name => name.startsWith('bugdrop-')),
    []
  );
});
