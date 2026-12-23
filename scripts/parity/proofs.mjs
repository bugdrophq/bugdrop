import assert from 'node:assert/strict';
import { relative, resolve } from 'node:path';
import { scenarios } from './scenarios.mjs';

export function verifyProofs(unit, classic, managed, required = scenarios) {
  assert.equal(unit.success, true);
  const observed = [];
  for (const file of unit.testResults) {
    for (const result of file.assertionResults) {
      observed.push({
        file: relative('.', file.name),
        title: result.title,
        passed: result.status === 'passed',
      });
    }
  }
  for (const report of [classic, managed]) {
    assert.equal(report.stats.unexpected, 0);
    function visit(suite) {
      for (const spec of suite.specs) {
        for (const test of spec.tests) {
          observed.push({
            file: relative('.', resolve(report.config.rootDir, spec.file)),
            title: spec.title,
            suite: suite.title,
            passed:
              test.status === 'expected' &&
              test.expectedStatus === 'passed' &&
              test.results.length === 1 &&
              test.results[0].status === 'passed',
          });
        }
      }
      for (const child of suite.suites ?? []) visit(child);
    }
    report.suites.forEach(visit);
  }
  for (const { file, title, suite } of required) {
    const matches = observed.filter(
      test => test.file === file && test.title === title && (!suite || test.suite === suite)
    );
    assert.deepEqual(
      matches.map(test => test.passed),
      [true],
      file + ' ' + (suite ?? '') + ' ' + title
    );
  }
  return required.length;
}
