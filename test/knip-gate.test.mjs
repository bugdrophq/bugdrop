import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { privateEntries } from '../scripts/managed-v2-entries.mjs';
import {
  checkPrivateRoots,
  checkWorkerRoots,
  checkPolicy,
  requireClean,
  readReport,
  candidateRevision,
} from '../scripts/knip-gate.mjs';

const item = { kind: 'exports', path: 'src/x.ts', symbol: 'x', parent: 'X' };

test('both profiles must run and any finding fails independently', () => {
  const standard = { profile: 'standard', findings: [] };
  const production = { profile: 'production', findings: [] };
  requireClean(standard, production);
  for (const missing of [[standard], [production], [standard, standard], [production, production]])
    assert.throws(() => requireClean(...missing), /Both Knip profiles/);
  assert.throws(() => requireClean({ ...standard, findings: [item] }, production), /standard must/);
  assert.throws(
    () => requireClean(standard, { ...production, findings: [item] }),
    /production must/
  );
});

test('configuration, project coverage, scanner and suppression changes require review', () => {
  const read = file => readFileSync(file, 'utf8');
  const override = (file, value) => name => (name === file ? value : read(name));
  assert.equal(checkPolicy(read, ['knip.json']), '6.58.0');
  for (const path of [
    '.knip.json',
    'knip.config.ts',
    'knip.jsonc',
    '.knip-suppressions.json',
    '.knip-suppressions.production.json',
  ])
    assert.throws(() => checkPolicy(read, [path]), /Unexpected Knip/);
  assert.throws(
    () =>
      checkPolicy(
        override('knip.json', read('knip.json').replace('src/**/*.ts!', 'src/lib/*.ts!')),
        []
      ),
    /policy/
  );
  assert.throws(() => checkPolicy(override('scripts/knip-report.mjs', ''), []), /policy/);
  assert.throws(() => checkPolicy(override('package.json', '{"knip":{}}'), []), /overrides/);
  assert.throws(
    () =>
      checkPolicy(
        override('package-lock.json', '{"packages":{"node_modules/knip":{"version":"6.56.2"}}}'),
        []
      ),
    /version/
  );
});

test('incomplete, stale, suppressed and false-clean scans fail closed', () => {
  const report = {
    profile: 'production',
    version: '6.58.0',
    processed: 1,
    sources: ['src/index.ts'],
    findings: [item],
  };
  const raw = {
    issues: [{ file: 'src/x.ts', exports: [{ namespace: 'X', name: 'x' }] }],
    suppressed: [],
  };
  const read = (changes, code = 1, cli = raw) =>
    readReport('production', JSON.stringify({ ...report, ...changes }), code, JSON.stringify(cli));
  assert.deepEqual(read({}).findings, [item]);
  for (const patch of [
    { profile: 'standard' },
    { sources: [] },
    { processed: 0 },
    { findings: [] },
    { findings: [{}] },
  ])
    assert.throws(() => read(patch));
  for (const code of [0, 2, null]) assert.throws(() => read({}, code));
  assert.throws(() => read({}, 1, { ...raw, suppressed: [item] }));
  assert.throws(() => readReport('production', '{', 1, ''));
  assert.throws(() => read({}, 1, {}));
});

test('select exact PR head or queue revision, reject mismatched event history', () => {
  const base = 'a'.repeat(40),
    tip = 'b'.repeat(40),
    merge = 'c'.repeat(40),
    ancestor = 'd'.repeat(40);
  const env = { KNIP_EVENT: 'pull_request', KNIP_BASE: base, KNIP_HEAD: tip };
  const git = (...args) => {
    if (args[0] === 'merge-base') return args[2] === tip ? ancestor : args[1];
    if (args[1] === 'HEAD^1') return base;
    if (args[1] === 'HEAD^2') return tip;
    return merge;
  };
  assert.equal(candidateRevision(env, git), tip);
  assert.equal(
    candidateRevision({ ...env, KNIP_EVENT: 'merge_group', KNIP_HEAD: merge }, git),
    merge
  );
  const group = { ...env, KNIP_EVENT: 'merge_group', KNIP_BASE: ancestor, KNIP_HEAD: merge };
  assert.equal(candidateRevision(group, git), merge);
  assert.throws(() =>
    candidateRevision(group, (...args) => (args[0] === 'merge-base' ? tip : git(...args)))
  );
  assert.equal(
    candidateRevision({}, (...args) => {
      assert.deepEqual(args, ['rev-parse', 'HEAD']);
      return tip;
    }),
    tip
  );
  assert.throws(() => candidateRevision({ ...env, KNIP_BASE: ancestor }, git));
  assert.throws(() => candidateRevision({ ...env, KNIP_BASE: '' }, git));
  assert.throws(() => candidateRevision({ ...env, KNIP_HEAD: merge }, git));
  assert.throws(() => candidateRevision({ ...env, KNIP_EVENT: 'merge_group' }, git));
  assert.throws(() =>
    candidateRevision({}, () => {
      throw new Error('missing history');
    })
  );
});

test('each managed manifest must have its own marked and reachable target', () => {
  const files = new Map();
  const sources = ['ingress', 'delivery', 'consumer'].map(role => {
    const path = `src/managed/${role}.ts`;
    files.set(`managed/${role}.json`, JSON.stringify({ main: '../' + path }));
    return path;
  });
  files.set('knip.json', JSON.stringify({ entry: sources.map(path => path + '!') }));
  const read = file => files.get(file);
  checkWorkerRoots(read, { sources }, { sources });
  for (const [i, role] of ['ingress', 'delivery', 'consumer'].entries()) {
    const file = `managed/${role}.json`;
    const replace = (key, value) => name => (name === key ? value : read(name));
    assert.throws(() => checkWorkerRoots(replace(file, undefined), { sources }));
    assert.throws(
      () => checkWorkerRoots(replace(file, '{"main":"../src/index.ts"}'), { sources }),
      /target/
    );
    assert.throws(
      () =>
        checkWorkerRoots(
          replace('knip.json', read('knip.json').replace(sources[i] + '!', sources[i])),
          { sources }
        ),
      /entry/
    );
    assert.throws(
      () => checkWorkerRoots(read, { sources }, { sources: sources.filter(p => p !== sources[i]) }),
      /coverage/
    );
  }
});

test('private builds must match their marked and reachable roots in both profiles', () => {
  const sources = Object.values(privateEntries);
  const config = () => JSON.stringify({ entry: sources.map(path => path + '!') });
  checkPrivateRoots(config, privateEntries, { sources }, { sources });
  assert.throws(() => checkPrivateRoots(config, {}, { sources }));
  for (const path of sources) {
    assert.throws(
      () =>
        checkPrivateRoots(() => config().replace(path + '!', path), privateEntries, { sources }),
      /entry/
    );
    assert.throws(
      () =>
        checkPrivateRoots(
          config,
          privateEntries,
          { sources },
          { sources: sources.filter(file => file !== path) }
        ),
      /coverage/
    );
  }
});
