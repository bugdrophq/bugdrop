import assert from 'node:assert/strict';
import { test } from 'node:test';
import { privateEntries } from '../scripts/managed-v2-entries.mjs';
import {
  checkPrivateRoots,
  checkWorkerRoots,
  changes,
  readReport,
  revisions,
} from '../scripts/knip-gate.mjs';

const item = { kind: 'exports', path: 'src/x.ts', symbol: 'x', parent: 'X' };

test('production allowance follows identity and multiplicity, never counts or line numbers', () => {
  const other = { ...item, parent: 'Y' };
  assert.deepEqual(changes([item], [other]), { added: [other], resolved: [item] });
  assert.deepEqual(changes([item], [{ ...item, line: 25 }]), { added: [], resolved: [] });
  assert.deepEqual(changes([item], [item, item]).added, [item]);
  assert.deepEqual(changes([item], []).resolved, [item]);
  assert.deepEqual(changes([], [item]).added, [item]);
  assert.deepEqual(changes([item], [{ ...item, symbol: 'renamed' }]).resolved, [item]);
});

test('incomplete, stale, suppressed and false-clean scans fail closed', () => {
  const report = {
    profile: 'production',
    version: '6.55.0',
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

test('use PR merge base and queue base, reject absent or mismatched event history', () => {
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
  assert.deepEqual(revisions(env, git), { base: ancestor, head: tip });
  assert.deepEqual(revisions({ ...env, KNIP_EVENT: 'merge_group', KNIP_HEAD: merge }, git), {
    base,
    head: merge,
  });
  const group = { ...env, KNIP_EVENT: 'merge_group', KNIP_BASE: ancestor, KNIP_HEAD: merge };
  assert.deepEqual(revisions(group, git), { base: ancestor, head: merge });
  assert.throws(() =>
    revisions(group, (...args) => (args[0] === 'merge-base' ? tip : git(...args)))
  );
  assert.throws(() => revisions({ ...env, KNIP_BASE: '' }, git));
  assert.throws(() => revisions({ ...env, KNIP_HEAD: merge }, git));
  assert.throws(() => revisions({ ...env, KNIP_EVENT: 'merge_group' }, git));
  assert.throws(() =>
    revisions({}, () => {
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
