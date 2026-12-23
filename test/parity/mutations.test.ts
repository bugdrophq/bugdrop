import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { widgetSurface, assertScenario, memberPaths } from '../../scripts/parity/surface.mjs';
import inventory from './surface.json';
import members from './members.json';

const read = (file: string) => readFileSync(file, 'utf8');
function mutate(path: string, from: string, to: string) {
  const file = 'src/widget/' + path + '.ts';
  const original = read(file);
  expect(original).toContain(from);
  return () =>
    widgetSurface((input: string) => (input === file ? original.replace(from, to) : read(input)));
}
it.each([
  "script?.getAttribute('data-new-feature')",
  "script?.getAttribute('data-' + key)",
  'script?.dataset[key]',
  "script?.['dataset']?.newFeature",
  '(() => {const alias=script;return alias?.dataset.newFeature})()',
  '(() => {const options=script.dataset;return options.newFeature})()',
  '(() => {const {dataset}=script;return dataset.newFeature})()',
  "document.currentScript?.getAttribute('data-new-feature')",
  '(() => {const alias=script;return alias[key]})()',
  '(() => {const alias=document.currentScript;return alias[key]})()',
])('rejects unreviewed attribute access %s', expression => {
  const scan = mutate(
    'index',
    'const rawTheme = script?.dataset.theme;',
    `const rawTheme = ${expression} ?? script?.dataset.theme;`
  );
  expect(scan).toThrow(/attribute|dataset|script/i);
});
it('detects additional direct attributes, template categories and managed error outcomes', () => {
  expect(
    mutate(
      'index',
      'script?.dataset.theme',
      'script?.dataset.newFeature ?? script?.dataset.theme'
    )().classic.attributes
  ).toContain('newFeature');
  expect(
    mutate('prefill', 'type PrefillCategory =', "type PrefillCategory = 'new' |")().prefill
  ).not.toEqual(inventory.prefill);
  expect(
    mutate('managed/protocol', 'const errors = {', 'const errors = { new_refusal:[422,false],')()[
      'managed/protocol'
    ]
  ).not.toEqual(inventory['managed/protocol']);
});
it('requires separate coverage even after refreshing a nested option signature', () => {
  const refreshed = mutate(
    'flows/public-types.d',
    'screenTransition?:',
    'unclassified?: boolean; screenTransition?:'
  )();
  const paths = memberPaths(refreshed['flows/public-types']);
  expect(paths.FlowConfig).toContain('presentation.unclassified');
  expect(paths).not.toEqual(members['flows/public-types']);
});
it('rejects a commented, skipped or disabled scenario from real test source', () => {
  const file = 'e2e/theme.spec.ts';
  const title = 'setTheme("dark") adds bd-dark to the root';
  const text = read(file);
  const start = "test('" + title + "'";
  const end = text.indexOf('  test(', text.indexOf(start) + start.length);
  const commented =
    text.slice(0, text.indexOf(start)) +
    '/*' +
    text.slice(text.indexOf(start), end) +
    '*/' +
    text.slice(end);
  expect(() => assertScenario(file, title, commented)).toThrow();
  expect(() =>
    assertScenario(file, title, text.replace(start, 'test.skip(' + start.slice(5)))
  ).toThrow();
});
it('rejects a separately queried script even as the first fallback operand', () => {
  expect(
    mutate(
      'index',
      'const rawTheme = script?.dataset.theme;',
      `
    const tag = document.querySelector<HTMLScriptElement>('script[data-repo]');
    const rawTheme = tag?.dataset.newFeature ?? script?.dataset.theme;`
    )
  ).toThrow(/dataset|script/i);
});
it.each([
  ['variants/public-types', "kind: 'inline'; columns", "kind: 'inline'; size?: 'compact'; columns"],
  [
    'flows/public-types',
    'export interface FlowConfig {',
    'export interface FlowConfig { extras?: {extra?:boolean} }\nexport interface FlowConfig {',
  ],
] as const)('keeps branch and merged declaration options distinct for %s', (group, from, to) => {
  const refreshed = mutate(group + '.d', from, to)();
  expect(memberPaths(refreshed[group])).not.toEqual(members[group]);
});
it('rejects a computed attribute method on an independently selected tag', () => {
  const scan = mutate(
    'index',
    'const rawTheme = script?.dataset.theme;',
    `
    const tag = document.querySelector<HTMLScriptElement>('script[data-repo]');
    const method = 'getAttribute';
    const rawTheme = tag?.[method]('data-new-feature') ?? script?.dataset.theme;`
  );
  expect(scan).toThrow(/attribute|script|computed/i);
});
it('tracks qualified public event constructors', () => {
  const code = "window.dispatchEvent(new CustomEvent('bugdrop:ready'));";
  expect(
    mutate('index', code, code + "window.dispatchEvent(new window.CustomEvent('bugdrop:extra'));")()
      .classic.events
  ).toContain('bugdrop:extra');
});
it('rejects disabled registration options in Vitest', () => {
  const file = 'test/variantSubmission.test.ts';
  const title = 'retries once without appVersion after a stale positive capability result';
  const start = "it('" + title + "',";
  const text = read(file);
  expect(text).toContain(start);
  expect(() => assertScenario(file, title, text.replace(start, start + ' {skip:true},'))).toThrow();
});
it('requires coverage for inherited options after signature refresh', () => {
  const refreshed = mutate(
    'flows/public-types.d',
    'content?: {',
    "content?: Partial<Pick<import('../variants/public-types').VariantContent,'submitLabel'>> & {"
  )();
  expect(memberPaths(refreshed['flows/public-types'])).not.toEqual(members['flows/public-types']);
});
it.each([
  "const tag=document.querySelector<HTMLScriptElement>('script[data-repo]'); const key='dataset'; const rawTheme=tag?.[key].newFeature ?? script?.dataset.theme;",
  "const rawTheme=Object.keys(script.dataset).includes('newFeature') ? 'dark' : script?.dataset.theme;",
])('rejects unchecked bootstrap input %s', source => {
  expect(mutate('index', 'const rawTheme = script?.dataset.theme;', source)).toThrow(
    /script|dataset|computed/i
  );
});
it('requires coverage for an index signature on a nested option', () => {
  const refreshed = mutate(
    'flows/public-types.d',
    'content?: {',
    'content?: { [key: `extra-${string}`]: string;'
  )();
  expect(memberPaths(refreshed['flows/public-types'])).not.toEqual(members['flows/public-types']);
});
it('allows an unrelated sibling to be skipped', () => {
  const file = 'e2e/theme.spec.ts';
  const text = read(file).replace(
    'test(\'setTheme("light") removes',
    'test.skip(\'setTheme("light") removes'
  );
  expect(text).not.toEqual(read(file));
  assertScenario(file, 'setTheme("dark") adds bd-dark to the root', text);
});
it('rejects quoted script destructuring', () => {
  expect(
    mutate(
      'index',
      'const rawTheme = script?.dataset.theme;',
      `
    const {'currentScript': tag} = document;
    const {'dataset': options} = tag as HTMLScriptElement;
    const rawTheme = options.newFeature ?? script?.dataset.theme;`
    )
  ).toThrow(/attribute|script/i);
});
it('distinguishes managed admission from reading a setting', () => {
  expect(mutate('managed/index', "'theme',", '')).toThrow(/attribute|theme/i);
});
it('requires coverage for a new nested literal option', () => {
  const refreshed = mutate(
    'flows/public-types.d',
    "size?: 'compact'",
    "size?: 'fullscreen' | 'compact'"
  )();
  expect(memberPaths(refreshed['flows/public-types'])).not.toEqual(members['flows/public-types']);
});
it.each([
  ["size?: 'compact'", "size?: number | 'compact'"],
  ["'default' | 'wide';", "'default' | 'wide' | number;"],
  ["'default' | 'wide';", "'default' | 'wide' | `${number}px`;"],
  ['content?: {', 'content?: { get newFeature(): string;'],
])('classifies nested property types and accessors independently: %s to %s', (before, after) => {
  const refreshed = mutate('flows/public-types.d', before, after)();
  expect(memberPaths(refreshed['flows/public-types'])).not.toEqual(members['flows/public-types']);
});
it.each([
  "allowedAttributes.add('newFeature')",
  "allowedAttributes.delete('theme')",
  'allowedAttributes.clear()',
  "const alias=allowedAttributes; alias.add('newFeature')",
])('requires a single literal managed allowlist: %s', operation => {
  const next = 'function validApplicationId';
  expect(mutate('managed/index', next, operation + ';\n' + next)).toThrow(/allowlist/);
});
