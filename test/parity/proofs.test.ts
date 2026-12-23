import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { scenarios } from '../../scripts/parity/scenarios.mjs';
import { verifyProofs } from '../../scripts/parity/proofs.mjs';

const unit = { success: true, testResults: [] };
const noTests = { stats: { unexpected: 0 }, suites: [] };
const pass = { status: 'expected', expectedStatus: 'passed', results: [{ status: 'passed' }] };
const pending = { status: 'skipped', expectedStatus: 'skipped', results: [{ status: 'skipped' }] };
const file = 'entry-points.spec.ts';
const title = 'lost response retries one frozen submission';
const required = scenarios.filter(item => item.title === title);

it('requires an actual pass for both managed entry points', () => {
  const proof = (name: string, test: object) => ({
    title: name,
    specs: [{ title, file, tests: [test] }],
  });
  const tag = proof('script tag', pass);
  const packed = proof('packed SDK', pass);
  const run = (...suites: object[]) =>
    verifyProofs(
      unit,
      noTests,
      {
        stats: { unexpected: 0 },
        config: { rootDir: resolve('test/managed-widget-browser') },
        suites,
      },
      required
    );
  expect(run(tag, packed)).toBe(2);
  expect(() => run(tag)).toThrow();
  expect(() => run(tag, tag)).toThrow();
  expect(() => run(tag, packed, packed)).toThrow();
  for (const skipped of [
    pending,
    { ...pass, results: [{ status: 'skipped' }] },
    { ...pass, expectedStatus: 'failed' },
    { ...pass, results: [{ status: 'failed' }, { status: 'passed' }] },
  ])
    expect(() => run(tag, proof('packed SDK', skipped))).toThrow();
});
it('requires both issue link policy cases even when a loop registers no tests', () => {
  const policies = scenarios.filter(item => item.title.startsWith('pairs issue-link policy '));
  const specs = policies.map(item => ({
    title: item.title,
    file: 'default-flow-compatibility.spec.ts',
    tests: [pass],
  }));
  const run = (entries: object[]) =>
    verifyProofs(
      unit,
      {
        config: { rootDir: resolve('e2e') },
        stats: { unexpected: 0 },
        suites: [{ specs: entries }],
      },
      noTests,
      policies
    );
  expect(run(specs)).toBe(2);
  expect(() => run([])).toThrow();
  expect(() => run(specs.slice(1))).toThrow();
});
it('rejects a missing or skipped Vitest proof while allowing unrelated skips', () => {
  const retry = scenarios.filter(item => item.title.startsWith('retries once without appVersion'));
  const run = (status: string) =>
    verifyProofs(
      {
        success: true,
        testResults: [
          {
            name: resolve('test/variantSubmission.test.ts'),
            assertionResults: [
              { title: retry[0]?.title, status },
              { title: 'unrelated', status: 'pending' },
            ],
          },
        ],
      },
      noTests,
      noTests,
      retry
    );
  expect(run('passed')).toBe(1);
  for (const status of ['pending', 'failed', 'skipped', 'todo'])
    expect(() => run(status)).toThrow();
  expect(() => verifyProofs(unit, noTests, noTests, retry)).toThrow();
});
