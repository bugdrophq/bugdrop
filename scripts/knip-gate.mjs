import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

function key({ kind, path, symbol, parent, members }) {
  assert.ok(kind && path && typeof symbol === 'string', 'Malformed Knip finding');
  return JSON.stringify([kind, path.replaceAll('\\', '/'), symbol, parent, members]);
}

// Requalify scope, reporting and scanner upgrades together with their regression tests.
export function checkPolicy(read, files) {
  for (const [file, expected] of [
    ['knip.json', 'b1af85ac528f65c60e5ea370efab386cd672a922311594798be4ea8717a57e4a'],
    ['scripts/knip-report.mjs', 'd3bf921e3ce7324033614768a02a8814b88257b9cc31a8f8f290cc62a19c63a7'],
  ]) {
    const hash = createHash('sha256').update(read(file).replaceAll('\r\n', '\n')).digest('hex');
    assert.equal(hash, expected, 'Unreviewed Knip policy change: ' + file);
  }
  assert.ok(!('knip' in JSON.parse(read('package.json'))), 'Unexpected package Knip overrides');
  for (const file of files) {
    if (file === 'knip.json') continue;
    assert.doesNotMatch(
      file,
      /^\.?knip(?:-suppressions(?:\.production)?\.json|(?:\.config)?\.(?:jsonc?|[cm]?[jt]s))$/i,
      'Unexpected Knip configuration or suppression file: ' + file
    );
  }
  const locked = JSON.parse(read('package-lock.json')).packages['node_modules/knip'].version;
  assert.equal(locked, '6.56.2', 'Requalify the Knip version');
  return locked;
}

export function requireClean(...reports) {
  assert.deepEqual(
    reports.map(report => report.profile),
    ['standard', 'production'],
    'Both Knip profiles are required'
  );
  for (const { profile, findings } of reports)
    assert.equal(findings.length, 0, 'Knip ' + profile + ' must have zero findings');
}

// Cross-check the coverage reporter against the raw CLI, including its exit code.
export function readReport(profile, output, status, raw) {
  const report = JSON.parse(output);
  const { issues, suppressed } = JSON.parse(raw);
  assert.equal(report.profile, profile);
  assert.ok(report.version && Array.isArray(report.sources) && report.sources.length > 0);
  assert.ok(Number.isInteger(report.processed) && report.processed >= report.sources.length);
  assert.deepEqual(suppressed, []);
  const keys = [];
  for (const { file, owners, ...groups } of issues) {
    for (const [kind, entries] of Object.entries(groups)) {
      for (const issue of entries) {
        const grouped = Array.isArray(issue);
        keys.push(
          key({
            path: file,
            kind,
            symbol: grouped || kind === 'files' ? '' : issue.name,
            parent: issue.namespace,
            members: grouped ? issue.map(member => member.name).sort() : undefined,
          })
        );
      }
    }
  }
  assert.equal(status, keys.length ? 1 : 0, 'Unexpected Knip exit status');
  assert.deepEqual(
    report.findings.map(f => key(f.members ? { ...f, symbol: '' } : f)).sort(),
    keys.sort(),
    'Knip reports disagree'
  );
  return report;
}

export function candidateRevision(env, git) {
  const { KNIP_EVENT: event, KNIP_BASE: base, KNIP_HEAD: head } = env;
  if (event === undefined) return git('rev-parse', 'HEAD');
  assert.match(base, /^[0-9a-f]{40}$/);
  assert.match(head, /^[0-9a-f]{40}$/);
  if (event === 'pull_request') {
    assert.equal(git('rev-parse', 'HEAD^1'), base, 'Unexpected integration base');
    assert.equal(git('rev-parse', 'HEAD^2'), head, 'Unexpected PR head');
    return head;
  }
  assert.equal(event, 'merge_group');
  assert.equal(git('rev-parse', 'HEAD'), head, 'Unexpected queue candidate');
  assert.equal(git('merge-base', base, head), base, 'Queue base must be an ancestor');
  return head;
}

const workerRoles = ['ingress', 'delivery', 'consumer'];

export function checkWorkerRoots(read, ...reports) {
  const { entry } = JSON.parse(read('knip.json'));
  for (const role of workerRoles) {
    const path = `src/managed/${role}.ts`;
    const manifest = JSON.parse(read(`managed/${role}.json`));
    assert.equal(manifest.main, '../' + path, `Unexpected Worker target for ${role}`);
    assert.ok(entry.includes(path + '!'), `Missing production entry for ${path}`);
    for (const report of reports) {
      assert.ok(report.sources.includes(path), `Missing Worker coverage for ${path}`);
    }
  }
}

export function checkPrivateRoots(read, entries, ...reports) {
  const { entry } = JSON.parse(read('knip.json'));
  assert.deepEqual(entries, {
    admission: 'src/managed/opt-in/admission-entry.ts',
    outcomes: 'src/managed/opt-in/outcomes-entry.ts',
  });
  for (const path of Object.values(entries)) {
    assert.ok(entry.includes(path + '!'), 'Missing private production entry for ' + path);
    for (const report of reports)
      assert.ok(report.sources.includes(path), 'Missing private coverage for ' + path);
  }
}
