import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

const pathKey = 'core.hooksPath';
const savedKey = 'bugdrop.previousHooksPath';
const native = '.githooks';
const husky = '.husky/_';

function git(args, optional = false) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  if (optional && result.status === 1 && !result.stderr) return undefined;
  if (result.status !== 0) throw new Error(result.stderr || 'Git is unavailable');
  return result.stdout.replace(/\n$/, '');
}

const get = (key, scope = []) => git(['config', ...scope, '--get', key], true);
function executable(path) {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function main(operation) {
  if (
    !existsSync('.git') ||
    realpathSync(git(['rev-parse', '--show-toplevel'])) !== process.cwd()
  ) {
    throw new Error('Run this at the BugDrop checkout root with Git metadata.');
  }
  const isolated =
    git(['config', '--local', '--bool', '--get', 'extensions.worktreeConfig'], true) === 'true';
  const scope = isolated ? '--worktree' : '--local';
  const active = get(pathKey);
  const current = get(pathKey, [scope]);
  const saved = get(savedKey, [scope]);
  const hooks = ['pre-commit', 'commit-msg', 'pre-push'];
  const ready = hooks.every(name => executable(join(native, name)));
  const status = () => {
    const path = get(pathKey);
    const enabled = path === native && ready;
    console.log(
      `BugDrop native hooks ${enabled ? 'active' : 'inactive'} (core.hooksPath = ${path ?? 'Git default'})`
    );
    if (path === husky)
      console.log('Legacy Husky path. Run npm run hooks:install in the migrated checkout.');
  };
  if (operation === 'status') return status();
  for (const key of [pathKey, 'extensions.worktreeConfig']) {
    const origin = git(['config', '--show-scope', '--get', key], true);
    if (origin?.startsWith('command\t'))
      throw new Error('Remove Git command overrides before changing hooks.');
  }
  if (current !== undefined && current !== active)
    throw new Error('A Git override masks the stored hook path.');
  if (!['install', 'uninstall'].includes(operation))
    throw new Error('Choose install, status or uninstall.');
  if (
    !isolated &&
    git(['worktree', 'list', '--porcelain'])
      .split('\n')
      .filter(line => line.startsWith('worktree ')).length > 1
  ) {
    throw new Error(
      'Shared checkout. Review extensions.worktreeConfig with the repository owner or use an independent clone.'
    );
  }
  if (operation === 'install') {
    if (!ready) throw new Error('Restore executable files under .githooks before installing.');
    if (active === native) return status();
    if (saved !== undefined)
      throw new Error('Prior installation state exists. Inspect Git configuration first.');
    if (active !== undefined && active !== husky)
      throw new Error('Preserve custom core.hooksPath. Resolve the conflict before installing.');
    if (active === undefined) {
      const dir = git(['rev-parse', '--git-path', 'hooks']);
      if (
        existsSync(dir) &&
        readdirSync(dir).some(name => !name.endsWith('.sample') && executable(join(dir, name)))
      ) {
        throw new Error('Existing Git hooks would be disabled. Reconcile them before installing.');
      }
    }
    git(['config', scope, savedKey, current === husky ? 'husky' : 'inherit']);
    try {
      git(['config', scope, pathKey, native]);
    } catch (error) {
      git(['config', scope, '--unset', savedKey]);
      throw error;
    }
  } else if (saved !== undefined) {
    if (active !== native || current !== native || !['husky', 'inherit'].includes(saved)) {
      throw new Error('Hook settings changed. Inspect Git configuration before uninstalling.');
    }
    if (saved === 'husky') git(['config', scope, pathKey, husky]);
    else git(['config', scope, '--unset', pathKey]);
    git(['config', scope, '--unset', savedKey]);
  } else if (active === native) {
    throw new Error(
      'This hook path is inherited or unmanaged. Inspect git config --show-origin --get core.hooksPath.'
    );
  }
  status();
}
try {
  main(process.argv[2]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
