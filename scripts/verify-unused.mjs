import { createHash } from 'node:crypto';
import { privateEntries } from './managed-v2-entries.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  checkPrivateRoots,
  checkWorkerRoots,
  changes,
  readReport,
  revisions,
} from './knip-gate.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const { base, head } = revisions(process.env, git);
const read = (cwd, file) => readFileSync(join(cwd, file), 'utf8');
const current = process.cwd();
const temp = mkdtempSync(join(tmpdir(), 'bugdrop-unused-'));

function snapshot(sha) {
  const cwd = mkdtempSync(join(temp, 'tree-'));
  const archive = join(temp, 'tree.tar');
  execFileSync('git', ['archive', '--output', archive, sha]);
  execFileSync('tar', ['-xf', archive, '-C', cwd]);
  if (read(cwd, 'package-lock.json') === read(current, 'package-lock.json')) {
    symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'), 'dir');
  } else {
    // In hooks, never download packages. CI can populate a clean install for a different lock.
    const flags = process.env.KNIP_EVENT ? [] : ['--offline'];
    execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', ...flags], {
      cwd,
      stdio: 'inherit',
    });
  }
  return cwd;
}

function scan(cwd, profile) {
  const run = args =>
    spawnSync(process.execPath, args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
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
  const locked = JSON.parse(read(cwd, 'package-lock.json')).packages['node_modules/knip'].version;
  assert.equal(report.version, locked, 'Installed Knip differs from lockfile. Run npm ci.');
  console.log(
    `Knip ${profile} ${report.version}: ${report.sources.length} sources, ${report.findings.length} findings`
  );
  return report;
}

try {
  const reference = snapshot(base);
  const candidate = process.env.KNIP_EVENT === 'pull_request' ? snapshot(head) : current;
  console.log(`Unused gate: ${base} -> ${head} (${process.env.KNIP_EVENT ?? 'working tree'})`);
  for (const file of ['scripts/knip-report.mjs']) {
    assert.ok(
      read(reference, file) === read(candidate, file),
      `Knip comparison policy changed: ${file}`
    );
  }
  // The sole reviewed scope change adds the private outcome build.
  const hash = cwd => createHash('sha256').update(read(cwd, 'knip.json')).digest('hex');
  const migrating = hash(reference) !== hash(candidate);
  if (migrating) {
    assert.ok(
      hash(reference) === '63535110138da671478f14f193bbd526486b4e3c7890acf3dcdf64f0d070318a' &&
        hash(candidate) === '91c30135ddd63d8d57752912b307f2a71efa4cd668312c14cf681ce79b1dcae6',
      'Knip comparison policy changed: knip.json'
    );
  }
  assert.ok(
    !('knip' in JSON.parse(read(candidate, 'package.json'))),
    'Unexpected package Knip overrides'
  );
  const standard = scan(candidate, 'standard');
  const previous = scan(reference, 'production');
  const production = scan(candidate, 'production');
  checkPrivateRoots(file => read(candidate, file), privateEntries, standard, production);
  checkWorkerRoots(file => read(candidate, file), standard, production);
  assert.equal(standard.version, production.version);
  assert.equal(
    production.version,
    previous.version,
    'Knip version changed. Requalify the comparison.'
  );
  const { added, resolved } = changes(previous.findings, production.findings);
  if (migrating) {
    const expected = [
      ...[
        'current-adapter',
        'current-control',
        'current-selection',
        'current-validation',
        'outcome-command',
        'outcome-consumer',
        'outcome-dispatcher',
        'outcome-sql',
      ].map(name => ['files', name + '.ts', '']),
      ...['registered', 'current', 'identity'].map(name => ['exports', 'verifier.ts', name]),
      ['exports', 'pending-work.ts', 'PendingWork'],
      ['types', 'pending-work.ts', 'OriginalDelivery'],
      ['types', 'pending-work.ts', 'PendingCommand'],
    ].map(([kind, file, symbol]) => ({ kind, path: 'src/managed/opt-in/' + file, symbol }));
    assert.deepEqual(changes(expected, resolved), { added: [], resolved: [] });
  }
  console.log(
    `Production findings: ${added.length} new, ${resolved.length} resolved, ${production.findings.length} remaining`
  );
  for (const [label, rows] of [
    ['standard', standard.findings],
    ['new', added],
    ['resolved', resolved],
  ]) {
    for (const item of rows) console.log(label, JSON.stringify(item));
  }
  if (standard.findings.length || added.length) process.exitCode = 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
