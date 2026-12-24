import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const read = file => readFileSync(file, 'utf8');
// Several scenarios share a spec, and mutations replace one input at a time.
// Only reuse a parsed tree for byte-identical source at the same path.
const parsed = new Map();
function source(file, load = read) {
  const text = load(file);
  const existing = parsed.get(file);
  if (existing?.text === text) return existing;
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  parsed.set(file, tree);
  return tree;
}
const printer = ts.createPrinter({ removeComments: true });

// Keep full signatures, including nested option shapes, literals and optionality.
function declarations(file, select = () => true, load = read) {
  const tree = source(file, load);
  return tree.statements
    .filter(select)
    .map(node => printer.printNode(ts.EmitHint.Unspecified, node, tree).replace(/\s+/g, ' '));
}
export function sdkSurface(directory) {
  const dist = join(directory, 'dist');
  return {
    exports: Object.keys(JSON.parse(read(join(directory, 'package.json'))).exports).sort(),
    types: readdirSync(dist)
      .filter(file => file.endsWith('.d.ts'))
      .sort()
      .flatMap(file => declarations(join(dist, file))),
  };
}

export function widgetSurface(load = read) {
  const root = 'src/widget/';
  const contract = {};
  for (const name of ['public-api', 'variants/public-types', 'flows/public-types'])
    contract[name] = declarations(root + name + '.d.ts', undefined, load);
  for (const [name, names] of Object.entries({
    'managed/rich-api': [
      'ReportConsent',
      'SessionProvider',
      'Receipt',
      'RichOutcome',
      'OpenedReport',
      'RichWidgetAPI',
    ],
    'managed/ui': ['ManagedWidgetAPI'],
    'managed/protocol': ['Feedback', 'Binding', 'TokenProvider', 'Outcome', 'ErrorCode', 'errors'],
    'managed/presentation-types': ['BugDropPresentation'],
    prefill: ['PrefillCategory', 'BugDropPrefill', 'BugDropPrefillProvider'],
    'auth-token': ['BugDropAuthTokenProvider'],
  }))
    contract[name] = declarations(
      root + name + '.ts',
      node =>
        names.includes(node.name?.text) ||
        (ts.isVariableStatement(node) &&
          node.declarationList.declarations.some(item => names.includes(item.name.getText()))),
      load
    );
  for (const mode of ['classic', 'managed']) {
    let admissionChecks = 0;
    const accepted = new Set(),
      attributes = new Set(),
      events = new Set();
    for (const file of ts.sys.readDirectory(root, ['.ts', '.tsx', '.js', '.mjs']).sort()) {
      if (file.includes('/managed/') !== (mode === 'managed') && !file.endsWith('/locale.ts'))
        continue;
      const tree = source(file, load);
      assert.equal(tree.parseDiagnostics.length, 0, file);
      function visit(node) {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'dispatchEvent'
        ) {
          const event = node.arguments[0];
          assert(
            event &&
              ts.isNewExpression(event) &&
              event.arguments?.[0] &&
              ts.isStringLiteral(event.arguments[0]),
            'Unclassified event dispatch'
          );
          if (event.arguments[0].text.startsWith('bugdrop:')) events.add(event.arguments[0].text);
        }
        checkAttribute(node, tree, attributes);
        // A literal initializer is authoritative only while the set cannot
        // be mutated or passed to another consumer.
        if (mode === 'managed' && ts.isIdentifier(node) && node.text === 'allowedAttributes') {
          const parent = node.parent;
          if (ts.isVariableDeclaration(parent) && parent.name === node) {
            const init = parent.initializer;
            assert(
              init &&
                ts.isNewExpression(init) &&
                init.expression.getText(tree) === 'Set' &&
                init.arguments?.length === 1 &&
                ts.isArrayLiteralExpression(init.arguments[0]),
              'Dynamic managed allowlist'
            );
            for (const item of init.arguments[0].elements) {
              assert(ts.isStringLiteral(item), 'Dynamic managed attribute');
              accepted.add(item.text);
            }
          } else {
            assert(
              parent.parent.getText(tree) === 'allowedAttributes.has(key)',
              'Unreviewed allowlist use'
            );
            admissionChecks++;
          }
        }
        if (
          ts.isNewExpression(node) &&
          ['Event', 'CustomEvent'].includes(
            ts.isPropertyAccessExpression(node.expression)
              ? node.expression.name.text
              : node.expression.getText(tree)
          )
        ) {
          const event = node.arguments[0];
          if (!ts.isStringLiteral(event)) throw Error('Unclassified dynamic event');
          if (event.text.startsWith('bugdrop:')) events.add(event.text);
        }
        ts.forEachChild(node, visit);
      }
      visit(tree);
    }
    if (mode === 'managed') {
      assert.equal(admissionChecks, 1, 'Missing or repeated allowlist check');
      // An SDK version marker also prevents a mixed install from falling back to classic.
      assert(attributes.has('sdkVersion'), 'Missing SDK marker check');
      assert.deepEqual(accepted, attributes, 'Managed attribute mismatch');
    }
    contract[mode] = { attributes: [...attributes].sort(), events: [...events].sort() };
  }
  contract.redaction = load(root + 'mask.ts').match(/data-(?:bd|bugdrop)-[\w-]+/g);
  return contract;
}

// Restrict bootstrap reads to reviewed literal dataset properties. Reject
// aliases and alternate DOM access until the extractor understands them.
function checkAttribute(node, tree, attributes) {
  const parent = node.parent;
  if (ts.isIdentifier(node) && node.text === 'script') {
    if (
      (ts.isVariableDeclaration(parent) && parent.name === node) ||
      (ts.isParameter(parent) && parent.name === node) ||
      (ts.isPropertyAccessExpression(parent) && parent.name === node)
    )
      return;
    if (
      ts.isPropertyAccessExpression(parent) &&
      ['dataset', 'src', 'dispatchEvent'].includes(parent.name.text)
    )
      return;
    if (
      ts.isBinaryExpression(parent) &&
      parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword
    )
      return;
    if (
      ts.isCallExpression(parent) &&
      [
        'widgetLocaleSetting',
        'resolveWidgetApiUrl',
        'endpointFromScript',
        'resolveProvider',
        'requestsManaged',
        'bootstrapClassicWidget',
      ].includes(parent.expression.getText(tree))
    )
      return;
    throw Error('Unclassified script use: ' + parent.getText(tree));
  }
  if (ts.isElementAccessExpression(node)) {
    const key = node.argumentExpression;
    if (
      ts.findAncestor(
        node,
        ancestor =>
          ts.isFunctionDeclaration(ancestor) &&
          [
            'bootstrapClassicWidget',
            'bootstrapManagedWidget',
            'bootstrapWidget',
            'requestsManaged',
            'widgetLocaleSetting',
            'endpointFromScript',
          ].includes(ancestor.name?.text)
      )
    )
      throw Error('Unclassified computed script access');
    if (ts.isCallExpression(parent) && parent.expression === node)
      throw Error('Unclassified computed method');
    if (
      ts.isStringLiteral(key) &&
      ['dataset', 'currentScript', 'getAttribute', 'hasAttribute'].includes(key.text)
    )
      throw Error('Indirect attribute access');
  }
  if (
    ts.isBindingElement(node) &&
    (ts.isComputedPropertyName(node.propertyName ?? node.name) ||
      [
        'dataset',
        'currentScript',
        'scripts',
        'attributes',
        'getAttribute',
        'hasAttribute',
      ].includes((node.propertyName ?? node.name).text))
  )
    throw Error('Unclassified attribute binding');
  if (!ts.isPropertyAccessExpression(node)) return;
  if (node.name.text === 'scripts') throw Error('Indirect script collection');
  if (
    ['querySelector', 'querySelectorAll', 'getElementsByTagName'].includes(node.name.text) &&
    ts.isCallExpression(parent) &&
    parent.arguments[0] &&
    (/\bscript\b/i.test(parent.arguments[0].getText(tree)) ||
      parent.typeArguments?.some(arg => arg.getText(tree) === 'HTMLScriptElement'))
  ) {
    assert(
      tree.fileName === 'src/widget/index.ts' &&
        ts.isBinaryExpression(parent.parent) &&
        parent.parent.left.getText(tree) === 'document.currentScript' &&
        parent.arguments[0].text === 'script[src*="bugdrop"][src*="widget"]',
      'Unclassified script selection'
    );
  }
  if (
    [
      'attributes',
      'getAttributeNames',
      'getAttributeNS',
      'getAttributeNodeNS',
      'hasAttributeNS',
    ].includes(node.name.text)
  )
    throw Error('Unclassified attribute access');
  if (['getAttribute', 'hasAttribute', 'getAttributeNode'].includes(node.name.text)) {
    const arg = ts.isCallExpression(parent) && parent.arguments[0];
    assert(
      arg && ts.isStringLiteral(arg) && !arg.text.toLowerCase().startsWith('data-'),
      'Unclassified attribute read'
    );
  }
  if (node.name.text === 'currentScript') {
    const initializer = ts.isVariableDeclaration(parent) && parent.name.getText(tree) === 'script';
    const fallback =
      ts.isBinaryExpression(parent) &&
      parent.left === node &&
      parent.operatorToken.kind === ts.SyntaxKind.BarBarToken &&
      ts.isVariableDeclaration(parent.parent.parent.parent) &&
      parent.parent.parent.parent.name.getText(tree) === 'script';
    assert(
      initializer ||
        fallback ||
        (ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.ExclamationToken),
      'Unclassified currentScript reference'
    );
  }
  if (node.name.text === 'dataset') {
    if (
      tree.fileName === 'src/widget/managed/index.ts' &&
      ts.isCallExpression(parent) &&
      parent.parent.parent.getText(tree) ===
        'Object.keys(script.dataset).every(key => allowedAttributes.has(key))'
    )
      return;
    assert(
      ts.isPropertyAccessExpression(parent) && parent.expression === node,
      'Indirect dataset read'
    );
    if (node.expression.getText(tree) === 'script') attributes.add(parent.name.text);
    else if (!(
      ts.isBinaryExpression(parent.parent) &&
      parent.parent.left === parent &&
      parent.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
    )) {
      assert(
        [
          'button.dataset.view',
          'target.dataset.tool',
          'container.dataset.flowCapture',
          'container.dataset.flowProgress',
          '(button as HTMLElement).dataset.index',
        ].includes(parent.getText(tree)),
        'Unclassified dataset read'
      );
    }
  }
}

// Independent option paths are classified by the proof owner of the declaring
// interface. Updating the signature snapshot cannot add a covered property.
export function memberPaths(statements) {
  const tree = ts.createSourceFile(
    'public.ts',
    statements.join('\n'),
    ts.ScriptTarget.Latest,
    true
  );
  const result = new Map();
  for (const declaration of tree.statements) {
    const name =
      declaration.name?.getText(tree) ??
      declaration.declarationList?.declarations[0].name.getText(tree);
    const paths = result.get(name) ?? new Set();
    function walk(node, path) {
      // Keep alternatives distinct and let TypeScript classify the full
      // range of type nodes, including primitive and template literal types.
      if (ts.isUnionTypeNode(node)) {
        node.types.forEach((branch, index) => walk(branch, [...path, 'branch' + index]));
        return;
      }
      if (ts.isTypeElement(node) || ts.isClassElement(node) || ts.isPropertyAssignment(node)) {
        path = [...path, node.name?.getText(tree) ?? node.getText(tree)];
        paths.add(path.join('.') + (node.questionToken ? '?' : ''));
      }
      if (ts.isTypeNode(node) && !ts.isTypeLiteralNode(node)) {
        paths.add([...path, node.getText(tree)].join('.'));
      }
      ts.forEachChild(node, child => walk(child, path));
    }
    walk(declaration, []);
    if (paths.size) {
      assert(name, 'Unnamed option group');
      result.set(name, paths);
    }
  }
  return Object.fromEntries([...result].map(([key, paths]) => [key, [...paths].sort().join(' ')]));
}

// This only locates the declaration. The execution gate checks each expanded
// case against fresh Vitest and Playwright results, including runtime skips.
export function assertScenario(file, title, text = read(file)) {
  const tree = source(file, () => text);
  assert.equal(tree.parseDiagnostics.length, 0, file);
  let count = 0;
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ['test', 'it'].includes(node.expression.getText(tree)) &&
      node.arguments[0]?.getText(tree).slice(1, -1) === title
    ) {
      assert.equal(node.arguments.length, 2, 'Unreviewed proof options');
      const callback = node.arguments[1];
      assert(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback));
      assert(!ts.isBlock(callback.body) || callback.body.statements.length, 'Empty proof');
      count++;
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  assert.equal(count, 1, file + '#' + title);
}
