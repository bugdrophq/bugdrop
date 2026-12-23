import assert from 'node:assert/strict';
import members from './members.json';
import { expect, it } from 'vitest';
import { widgetSurface, memberPaths, assertScenario } from '../../scripts/parity/surface.mjs';
import inventory from './surface.json';
import { canonicalFlowCoverage } from '../fixtures/flow-coverage';
import { rules } from '../../scripts/parity/scenarios.mjs';

const { methods, sdk, interactions, ...widget } = inventory;
function check(observed: typeof widget, rows = rules) {
  assert.deepEqual(observed, widget);
  const required = new Set([
    ...Object.keys(observed).filter(key => key !== 'classic' && key !== 'managed'),
    ...observed.classic.attributes,
    ...observed.managed.attributes,
    ...observed.classic.events,
    ...observed.managed.events,
    ...methods.classic,
    ...methods.shared,
    ...interactions,
    'sdk',
    'root',
    'optIn',
  ]);
  const groups = { ...observed, sdk: sdk.types };
  const actual = Object.fromEntries(
    Object.entries(groups)
      .filter(([, entries]) => Array.isArray(entries))
      .map(([key, entries]) => [key, memberPaths(entries)])
  );
  assert.deepEqual(actual, members);
  const covered = rows.flatMap(row => row.items);
  assert.deepEqual(covered.sort(), [...required].sort());
  for (const row of rows) {
    assert(
      row.classification &&
        row.owner &&
        row.reason &&
        row.compatibility &&
        row.positive !== row.negative
    );
    for (const proof of [row.positive, row.negative]) {
      const [path, title] = proof.split('#');
      assertScenario(path, title);
    }
  }
}
it('classifies every signature, attribute, event and interaction family', () => {
  check(widgetSurface());
  expect(methods.shared).toHaveLength(7);
  expect(sdk.types.length).toBeGreaterThan(0);
  expect(
    canonicalFlowCoverage
      .filter(row => row.gapStatus !== 'covered')
      .map(row => row.primitiveOrState)
  ).toEqual(['unsupported.multi-select']);
});
it('fails on drift, an excluded registration or an unclassified new option', () => {
  const changed = structuredClone(widget);
  changed['flows/public-types'][0] += 'changed';
  expect(() => check(changed)).toThrow();
  expect(() =>
    check(
      widget,
      rules.filter(row => !row.items.includes('registerFlow'))
    )
  ).toThrow();
  const extended = structuredClone(widget);
  extended.classic.attributes.push('newFeature');
  expect(() => check(extended)).toThrow();
  expect(() =>
    check(
      widget,
      rules.map(row => ({ ...row, negative: 'e2e/theme.spec.ts#excluded' }))
    )
  ).toThrow();
});
