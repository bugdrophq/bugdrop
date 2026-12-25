import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { qualifyPacked, checkCaptures } from './packed.mjs';
import { verifyHeld } from './held.mjs';
import { compareEntries } from './entries.mjs';

const sdk = resolve(process.argv[2]);
const out = resolve(process.argv[3]);
const widget = process.cwd();
const script = join(out, 'release/widget.js');
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const sdkTool = file => import(pathToFileURL(join(sdk, 'scripts', file)));
const run = (cwd, program, ...args) => execFileSync(program, args, { cwd, stdio: 'inherit' });

assert.equal(execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim(), '11.19.1');
assert.equal(process.version, 'v22.22.3');
assert(!process.env.BUGDROP_TEST_HOOKS);
mkdirSync(out);
// Match the SDK's canonical Widget fixture. Review intentional changes here
// independently of the SDK and its hosted default.
run(
  widget,
  'node',
  'scripts/build-widget.js',
  '--mode',
  'release',
  '--version',
  '1.65.2',
  '--timestamp',
  '2026-12-20T17:35:09Z',
  '--target-sha',
  execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  '--repository',
  'bugdrophq/bugdrop',
  '--output-dir',
  join(out, 'release')
);
const expected = 'fadbf63371dcdeee2bbdcb5e38f7406062b67ac7a28cb75d89c1923a95d4aeb0';
assert.equal(hash(script), expected, 'Reviewed Widget bytes changed');
run(widget, 'node', 'scripts/parity/browser.mjs', script, out);
run(sdk, 'npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund');
run(sdk, 'npm', 'run', 'build');
run(sdk, 'node', 'scripts/widget-contract.mjs', widget);
const { installConsumer } = await sdkTool('integration/packed-consumer.mjs');
const { inspectArchive } = await sdkTool('widget-release/classify.mjs');
const consumer = await installConsumer(sdk);
try {
  const packed = '3a7669f4132d32a7bad037d9f124e2101a2921aecc92bbbd6b6db33f5437d65d';
  assert.equal(hash(consumer.browserArchive), packed, 'Reviewed SDK archive changed');
  const pin = inspectArchive(consumer.browserArchive).pin;
  assert.equal(pin, hash(join(out, 'legacy.js')));
  console.log('packed SDK', packed, 'default', pin);
  const entries = await compareEntries(script, consumer.directory, out);
  run(widget, 'node', 'scripts/parity/paired.mjs', script, join(out, 'direct'));
  await qualifyPacked(script, out, entries, pin);
  await verifyHeld(script, entries);
  for (const entry of ['direct', 'root', 'opt-in']) checkCaptures(join(out, entry));
  assert.equal(hash(script), expected);
} finally {
  await consumer.close();
}
