import assert from 'node:assert/strict';

function key({ kind, path, symbol, parent, members }) {
  assert.ok(kind && path && typeof symbol === 'string', 'Malformed Knip finding');
  return JSON.stringify([kind, path.replaceAll('\\', '/'), symbol, parent, members]);
}

export function changes(before, after) {
  const remaining = new Map();
  for (const finding of before) {
    const id = key(finding);
    if (!remaining.has(id)) remaining.set(id, []);
    remaining.get(id).push(finding);
  }
  const added = after.filter(finding => !remaining.get(key(finding))?.pop());
  return { added, resolved: [...remaining.values()].flat() };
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

export function revisions(env, git) {
  const { KNIP_EVENT: event, KNIP_BASE: base, KNIP_HEAD: head } = env;
  if (event === undefined) {
    return {
      base: git('merge-base', 'refs/remotes/origin/main', 'HEAD'),
      head: git('rev-parse', 'HEAD'),
    };
  }
  assert.match(base, /^[0-9a-f]{40}$/);
  assert.match(head, /^[0-9a-f]{40}$/);
  if (event === 'pull_request') {
    assert.equal(git('rev-parse', 'HEAD^1'), base, 'Unexpected integration base');
    assert.equal(git('rev-parse', 'HEAD^2'), head, 'Unexpected PR head');
    return { base: git('merge-base', base, head), head };
  }
  assert.equal(event, 'merge_group');
  assert.equal(git('rev-parse', 'HEAD'), head, 'Unexpected queue candidate');
  assert.equal(git('merge-base', base, head), base, 'Queue base must be an ancestor');
  return { base, head };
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
