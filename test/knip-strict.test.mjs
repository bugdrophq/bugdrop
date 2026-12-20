import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  lstatSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { isolatedGitEnvironment } from '../scripts/isolated-git.mjs';

test('temporary Git commands cannot inherit another checkout or index', () => {
  const parent = {
    GIT_DIR: 'repo',
    GIT_COMMON_DIR: 'config',
    GIT_WORK_TREE: 'checkout',
    GIT_INDEX_FILE: 'index',
    PATH: 'tools',
  };
  assert.deepEqual(isolatedGitEnvironment(parent), { PATH: 'tools' });
  assert.equal(parent.GIT_INDEX_FILE, 'index');
});

test('a test-only export fails even on the base and with local hooks absent', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'knip-strict-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = {
    ...isolatedGitEnvironment(),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_COUNT: '0',
    GIT_CONFIG_PARAMETERS: undefined,
    KNIP_EVENT: undefined,
    KNIP_BASE: undefined,
    KNIP_HEAD: undefined,
  };
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  // Copy live sources even before an add or rename is staged. Leave unrelated
  // untracked files and ignored build outputs outside this fixture.
  const paths = (...args) =>
    execFileSync('git', ['ls-files', '-z', ...args], { env, encoding: 'utf8' })
      .split('\0')
      .filter(Boolean);
  const additions = paths(
    '--others',
    '--exclude-standard',
    '--',
    '*.[cm]js',
    '*.[cm]ts',
    '*.ts',
    '*.tsx',
    '*.js',
    '*.jsx',
    '*.json',
    '*.jsonc'
  );
  for (const path of [...paths('--cached'), ...additions]) {
    if (lstatSync(path, { throwIfNoEntry: false })?.isFile()) cpSync(path, join(cwd, path));
  }
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Knip test');
  git('config', 'user.email', 'knip@example.test');
  git('config', 'core.hooksPath', '/dev/null');
  git('add', '.');
  git('commit', '-qm', 'clean');
  symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'), 'dir');
  const base = git('rev-parse', 'HEAD');
  git('switch', '-qc', 'topic');
  appendFileSync(
    join(cwd, 'src/lib/public-installation-count.ts'),
    '\nexport const testOnlyGateProbe = 1;\n'
  );
  writeFileSync(
    join(cwd, 'test/seed.test.ts'),
    "import { testOnlyGateProbe } from '../src/lib/public-installation-count'; console.log(testOnlyGateProbe);"
  );
  git('add', 'src', 'test');
  git('commit', '-qm', 'test-only export');
  const head = git('rev-parse', 'HEAD');
  git('update-ref', 'refs/remotes/origin/main', head);
  const verify = (event, expected) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ['scripts/verify-unused.mjs'], {
      cwd,
      env: { ...env, ...event },
      encoding: 'utf8',
    });
    const log = stdout + stderr;
    assert.equal(status, expected, log);
    assert.match(log, /Knip standard .* 0 findings/);
    assert.match(log, new RegExp('Knip production .* ' + expected + ' findings'));
    if (expected) assert.match(log, /testOnlyGateProbe/);
  };
  verify({}, 1);
  // Deliberately clean integration tree with a bad second parent. Test the event revision.
  git('switch', '-q', 'main');
  git('merge', '--no-ff', '-s', 'ours', '-qm', 'integration', head);
  verify({ KNIP_EVENT: 'pull_request', KNIP_BASE: base, KNIP_HEAD: head }, 1);
  verify({ KNIP_EVENT: 'merge_group', KNIP_BASE: base, KNIP_HEAD: git('rev-parse', 'HEAD') }, 0);
});
