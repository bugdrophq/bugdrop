import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  readFileSync,
  cpSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

function report(profile, cwd = process.cwd(), status = 0) {
  const result = spawnSync(process.execPath, [resolve('scripts/knip-report.mjs'), profile], {
    cwd,
    encoding: 'utf8',
  });
  assert.equal(result.status, status, result.stderr);
  return status ? result.stderr : JSON.parse(result.stdout);
}

test('both graphs cover runtime sources and their package imports', () => {
  for (const profile of ['standard', 'production']) {
    const scan = report(profile);
    assert.equal(scan.profile, profile);
    for (const path of ['src/widget/screenshot.ts', 'src/managed/staging/reconciliation.ts']) {
      assert.ok(scan.sources.includes(path), path);
    }
    assert.ok(!scan.findings.some(f => ['pg', 'html-to-image'].includes(f.symbol)));
  }
});

test('test consumers cannot mask unused runtime exports or missing roots', t => {
  const root = mkdtempSync(join(tmpdir(), 'knip-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['src', 'managed']) cpSync(dir, join(root, dir), { recursive: true });
  symlinkSync(resolve('node_modules'), join(root, 'node_modules'), 'dir');
  cpSync('knip.json', join(root, 'knip.json'));
  mkdirSync(join(root, 'test'));
  const put = (name, content) => writeFileSync(join(root, name), content);
  put(
    'package.json',
    JSON.stringify({
      name: 'sample',
      dependencies: { unused: '1', pg: '1', 'html-to-image': '1' },
      devDependencies: { vitest: '5' },
    })
  );
  put(
    'src/probe.ts',
    'export const testOnly = 1; export const live = 2; export const unusedExport = 3; export type UnusedType = number;'
  );
  put('test/probe.test.ts', "import {testOnly} from '../src/probe'; console.log(testOnly);");
  put(
    'src/index.ts',
    "import {live} from './probe'; console.log(live); export const publicEntry = 1;"
  );
  put('src/orphan.ts', 'export const orphan = 0;');
  // Staging imports these modules even though the local harness also loads them.
  for (const path of ['managed/local/delivery', 'managed/uninstall/reconciliation']) {
    const file = join(root, 'src', path + '.ts');
    appendFileSync(file, '\nexport const runtimeProbe = 1;');
  }
  const standard = report('standard', root);
  const production = report('production', root);
  assert.equal(production.findings.filter(f => f.symbol === 'runtimeProbe').length, 2);
  for (const scan of [standard, production]) {
    assert.ok(scan.findings.some(f => f.kind === 'types' && f.symbol === 'UnusedType'));
    assert.ok(scan.findings.some(f => f.kind === 'exports' && f.symbol === 'unusedExport'));
  }
  assert.ok(!standard.findings.some(f => f.symbol === 'testOnly'));
  assert.ok(production.findings.some(f => f.kind === 'exports' && f.symbol === 'testOnly'));
  assert.ok(production.findings.some(f => f.kind === 'dependencies' && f.symbol === 'unused'));
  assert.ok(production.findings.some(f => f.kind === 'files' && f.path === 'src/orphan.ts'));
  assert.ok(!production.findings.some(f => ['publicEntry', 'live'].includes(f.symbol)));
  rmSync(join(root, 'src/index.ts'));
  assert.match(report('production', root, 1), /src\/index.ts/);
  put('src/index.ts', 'export default {};');
  const config = readFileSync('knip.json', 'utf8');
  put('knip.json', config.replace('staging/ingress.ts!', 'staging/ingress.ts'));
  assert.match(report('production', root, 1), /coverage/);
  put('knip.json', JSON.stringify({ entry: [], project: [] }));
  assert.match(report('production', root, 1), /coverage/);
});

test('managed Worker defaults belong to manifest roots in both graphs', () => {
  for (const profile of ['standard', 'production']) {
    const scan = report(profile);
    for (const role of ['ingress', 'delivery', 'consumer']) {
      const path = `src/managed/${role}.ts`;
      assert.ok(scan.sources.includes(path));
      assert.ok(!scan.findings.some(f => f.path === path && f.symbol === 'default'), path);
    }
  }
});
