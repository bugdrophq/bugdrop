import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative } from 'node:path';
import { workerRoles, checkWorkerRoots, changes, readReport, revisions } from './knip-gate.mjs';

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
  const reporter = 'scripts/knip-report.mjs';
  assert.ok(
    read(reference, reporter) === read(candidate, reporter),
    'Knip comparison policy changed: ' + reporter
  );
  const config = cwd => read(cwd, 'knip.json');
  const migrating = config(reference) !== config(candidate);
  if (migrating) {
    // Only the reviewed scaffold entry change may cross this comparison boundary.
    const hash = cwd => createHash('sha256').update(config(cwd)).digest('hex');
    assert.ok(
      hash(reference) === '23ee0b76559406363759a21bf4b6235878bb1421167a6e80c1591d109e847b49' &&
        hash(candidate) === '63535110138da671478f14f193bbd526486b4e3c7890acf3dcdf64f0d070318a',
      'Knip comparison policy changed: knip.json'
    );
    for (const dir of ['src', 'managed']) {
      const tree = cwd =>
        readdirSync(join(cwd, dir), { recursive: true, withFileTypes: true })
          .filter(entry => !entry.isDirectory())
          .map(entry => relative(cwd, join(entry.parentPath, entry.name)))
          .sort();
      const files = tree(reference);
      assert.deepEqual(tree(candidate), files);
      for (const file of files)
        assert.ok(
          readFileSync(join(reference, file)).equals(readFileSync(join(candidate, file))),
          'Unexpected change during Knip migration: ' + file
        );
    }
  }
  assert.ok(
    !('knip' in JSON.parse(read(candidate, 'package.json'))),
    'Unexpected package Knip overrides'
  );
  const standard = scan(candidate, 'standard');
  const previous = scan(reference, 'production');
  const production = scan(candidate, 'production');
  checkWorkerRoots(file => read(candidate, file), standard, production);
  assert.equal(standard.version, production.version);
  assert.equal(
    production.version,
    previous.version,
    'Knip version changed. Requalify the comparison.'
  );
  const { added, resolved } = changes(previous.findings, production.findings);
  if (migrating) {
    assert.deepEqual(production.sources, previous.sources);
    assert.deepEqual(
      resolved.map(({ kind, path, symbol }) => [kind, path, symbol]).sort(),
      workerRoles.map(role => ['exports', `src/managed/${role}.ts`, 'default']).sort()
    );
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
