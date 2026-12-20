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
import { isolatedGitEnvironment } from '../scripts/isolated-git.mjs';

const fixtureEnv = {
  ...isolatedGitEnvironment(),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_COUNT: '0',
  GIT_CONFIG_PARAMETERS: undefined,
};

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
        env: { ...fixtureEnv, TMPDIR: dir + '/scratch', ...env },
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
  git('config', 'core.hooksPath', '.husky/_');
  for (const file of [
    '.githooks',
    'commitlint.config.cjs',
    'eslint.config.js',
    '.prettierrc',
    '.prettierignore',
  ]) {
    cpSync(file, join(dir, file), { recursive: true });
  }
  mkdirSync(join(dir, 'scripts'));
  cpSync('scripts/hooks.mjs', join(dir, 'scripts/hooks.mjs'));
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
          'lint:commit': 'commitlint --edit',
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
  manage(dir, 'install');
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
  assert.match(run(hook, { input: input(before, 'a') }), /Checking outgoing branch/);
  assert.match(
    run(hook, { input: input(git('rev-parse', 'HEAD'), 'b'), fail: true }),
    /blocked-unused/
  );
  assert.deepEqual(
    readdirSync(join(dir, 'scratch')).filter(name => name.startsWith('bugdrop-')),
    []
  );
});

function manage(dir, operation, fail = false, env = {}) {
  const result = spawnSync(process.execPath, [resolve('scripts/hooks.mjs'), operation], {
    cwd: dir,
    env: { ...fixtureEnv, ...env },
    encoding: 'utf8',
  });
  const text = result.stdout + result.stderr;
  assert.equal(result.status, fail ? 1 : 0, text);
  return text;
}

test('native setup restores prior settings and leaves siblings alone', t => {
  const { dir, git } = fixture(t);
  assert.match(manage(dir, 'status'), /hooks active/);
  manage(dir, 'install');
  manage(dir, 'uninstall');
  assert.equal(git('config', '--get', 'core.hooksPath'), '.husky/_');
  assert.match(manage(dir, 'status'), /inactive/);
  git('config', 'core.hooksPath', 'custom');
  assert.match(manage(dir, 'install', true), /custom/);
  assert.match(
    manage(dir, 'install', true, {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'core.hooksPath',
      GIT_CONFIG_VALUE_0: '.husky/_',
    }),
    /override/
  );
  assert.equal(git('config', '--get', 'core.hooksPath'), 'custom');
  git('config', '--unset', 'core.hooksPath');
  manage(dir, 'install');
  manage(dir, 'uninstall');
  assert.match(manage(dir, 'status'), /inactive/);
  git('config', 'core.hooksPath', '.husky/_');
  const linked = join(dir, 'linked');
  git('worktree', 'add', '-q', '--detach', linked);
  assert.match(manage(linked, 'install', true), /worktreeConfig/);
  const globalFile = join(dir, 'scratch', 'global');
  writeFileSync(globalFile, '[extensions]\nworktreeConfig = true\n');
  assert.match(
    manage(linked, 'install', true, { GIT_CONFIG_GLOBAL: globalFile }),
    /worktreeConfig/
  );
  assert.equal(git('config', '--get', 'core.hooksPath'), '.husky/_');
  git('config', 'extensions.worktreeConfig', 'true');
  const config = readFileSync(join(dir, '.git/config'), 'utf8');
  manage(linked, 'install');
  manage(linked, 'install');
  assert.equal(git('-C', linked, 'config', '--get', 'core.hooksPath'), '.githooks');
  assert.equal(git('config', '--get', 'core.hooksPath'), '.husky/_');
  manage(linked, 'uninstall');
  assert.equal(git('-C', linked, 'config', '--get', 'core.hooksPath'), '.husky/_');
  assert.equal(readFileSync(join(dir, '.git/config'), 'utf8'), config);
});

test('hook setup outside a Git checkout never configures a parent repository', t => {
  const { dir, git } = fixture(t);
  const sub = join(dir, 'scratch');
  assert.match(manage(sub, 'install', true), /checkout root/);
  assert.equal(git('config', '--get', 'core.hooksPath'), '.githooks');
});
