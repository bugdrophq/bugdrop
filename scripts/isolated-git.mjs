import { execFileSync } from 'node:child_process';

// Changing cwd alone does not isolate a child repository from the caller's index or config.
export function isolatedGitEnvironment(env = process.env) {
  const child = { ...env };
  const local = execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' });
  for (const name of local.trim().split(/\s+/)) delete child[name];
  return child;
}
