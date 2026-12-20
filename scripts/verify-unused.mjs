import assert from 'node:assert/strict';
import { isolatedGitEnvironment } from './isolated-git.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import {
  checkPrivateRoots,
  checkWorkerRoots,
  checkPolicy,
  requireClean,
  readReport,
  candidateRevision,
} from './knip-gate.mjs';

const env = isolatedGitEnvironment();
const git = (...args) => execFileSync('git', args, { env, encoding: 'utf8' }).trim();
const head = candidateRevision(process.env, git);
const current = process.cwd();
const temp = process.env.KNIP_EVENT ? mkdtempSync(join(tmpdir(), 'bugdrop-unused-')) : undefined;

// Only CI needs a detached snapshot. The PR checkout is a synthetic merge.
function snapshot() {
  const cwd = join(temp, 'candidate');
  git('clone', '-q', '--shared', '--no-checkout', '--', current, cwd);
  git('-C', cwd, 'checkout', '--quiet', '--detach', head);
  const lock = dir => readFileSync(join(dir, 'package-lock.json'), 'utf8');
  if (lock(cwd) === lock(current)) {
    symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'), 'dir');
  } else {
    // A PR head may have a different lock from the integration checkout.
    execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], {
      cwd,
      env,
      stdio: 'inherit',
    });
  }
  return cwd;
}

function scan(cwd, profile, locked) {
  const run = args =>
    spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const result = run(['scripts/knip-report.mjs', profile]);
  assert.equal(result.status, 0, result.stderr || 'Knip coverage scan failed');
  const raw = run([
    'node_modules/knip/bin/knip.js',
    '--reporter',
    'json',
    ...(profile === 'production' ? ['--production'] : []),
  ]);
  if (raw.stderr) process.stderr.write(raw.stderr);
  const report = readReport(profile, result.stdout, raw.status, raw.stdout);
  assert.equal(report.version, locked, 'Installed Knip differs from lockfile. Run npm ci.');
  console.log(
    `Knip ${profile} ${report.version}: ${report.sources.length} sources, ${report.findings.length} findings`
  );
  return report;
}

try {
  const candidate = temp ? snapshot() : current;
  console.log(`Unused gate: ${head} (${process.env.KNIP_EVENT ?? 'working tree'})`);
  const read = file => readFileSync(join(candidate, file), 'utf8');
  const locked = checkPolicy(read, readdirSync(candidate));
  const standard = scan(candidate, 'standard', locked);
  const production = scan(candidate, 'production', locked);
  for (const { profile, findings } of [standard, production]) {
    for (const item of findings) console.log(profile, JSON.stringify(item));
  }
  requireClean(standard, production);
  const { privateEntries } = await import(
    pathToFileURL(join(candidate, 'scripts/managed-v2-entries.mjs')).href
  );
  checkPrivateRoots(read, privateEntries, standard, production);
  checkWorkerRoots(read, standard, production);
} finally {
  if (temp) rmSync(temp, { recursive: true, force: true });
}
