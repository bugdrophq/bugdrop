import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const read = file => readFileSync(file, 'utf8');
const source = (file, load = read) =>
  ts.createSourceFile(file, load(file), ts.ScriptTarget.Latest, true);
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
    const attributes = new Set(),
      events = new Set();
    for (const file of ts.sys.readDirectory(root, ['.ts'])) {
      if (file.includes('/managed/') !== (mode === 'managed') && !file.endsWith('/locale.ts'))
        continue;
      const tree = source(file, load);
      function visit(node) {
        checkAttribute(node, tree, attributes);
        if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'allowedAttributes')
          for (const item of node.initializer.arguments[0].elements) attributes.add(item.text);
        if (
          ts.isNewExpression(node) &&
          ['Event', 'CustomEvent'].includes(node.expression.getText(tree))
        ) {
          const event = node.arguments[0];
          if (!ts.isStringLiteral(event)) throw Error('Unclassified dynamic event');
          if (event.text.startsWith('bugdrop:')) events.add(event.text);
        }
        ts.forEachChild(node, visit);
      }
      visit(tree);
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
      ].includes(parent.expression.getText(tree))
    )
      return;
    throw Error('Unclassified script use: ' + parent.getText(tree));
  }
  if (ts.isElementAccessExpression(node)) {
    const key = node.argumentExpression;
    if (
      ts.isStringLiteral(key) &&
      ['dataset', 'currentScript', 'getAttribute', 'hasAttribute'].includes(key.text)
    )
      throw Error('Indirect attribute access');
  }
  if (
    ts.isBindingElement(node) &&
    ['dataset', 'currentScript', 'getAttribute', 'hasAttribute'].includes(
      (node.propertyName ?? node.name).getText(tree)
    )
  )
    throw Error('Unclassified attribute binding');
  if (!ts.isPropertyAccessExpression(node)) return;
  if (
    ['getAttribute', 'hasAttribute', 'getAttributeNS', 'getAttributeNode'].includes(node.name.text)
  ) {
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
    if (ts.isCallExpression(parent) && parent.getText(tree) === 'Object.keys(script.dataset)')
      return;
    assert(
      ts.isPropertyAccessExpression(parent) && parent.expression === node,
      'Indirect dataset read'
    );
    if (node.expression.getText(tree) === 'script') attributes.add(parent.name.text);
    else if (!(ts.isBinaryExpression(parent.parent) && parent.parent.left === parent)) {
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
  const result = {};
  for (const declaration of tree.statements) {
    const paths = new Set();
    function walk(node, path) {
      if (
        ts.isPropertySignature(node) ||
        ts.isMethodSignature(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isPropertyDeclaration(node) ||
        ts.isPropertyAssignment(node)
      ) {
        path = [...path, node.name.getText(tree)];
        paths.add(path.join('.'));
      }
      ts.forEachChild(node, child => walk(child, path));
    }
    walk(declaration, []);
    if (paths.size)
      result[
        declaration.name?.getText(tree) ??
          declaration.declarationList.declarations[0].name.getText(tree)
      ] = [...paths].sort().join(' ');
  }
  return result;
}

export function assertScenario(file, title, text = read(file)) {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  assert.equal(tree.parseDiagnostics.length, 0, file);
  const disabled = /\.(skip|fixme|todo|only)(?:If)?$/;
  let count = 0;
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ['test', 'it'].includes(node.expression.getText(tree)) &&
      node.arguments[0]?.getText(tree).slice(1, -1) === title
    ) {
      assert(ts.isExpressionStatement(node.parent), 'Indirect scenario');
      for (let owner = node.parent; owner; owner = owner.parent) {
        if (ts.isBlock(owner) || ts.isSourceFile(owner)) {
          for (const statement of owner.statements) {
            if (ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression)) {
              const call = statement.expression;
              if (
                disabled.test(call.expression.getText(tree)) &&
                !call.arguments.some(arg => ts.isArrowFunction(arg) || ts.isFunctionExpression(arg))
              )
                throw Error('Skipped suite');
            }
          }
        }
        assert(
          !ts.isIfStatement(owner) && !ts.isConditionalExpression(owner),
          'Conditional scenario'
        );
        if (ts.isCallExpression(owner))
          assert(
            ['describe', 'test.describe'].includes(owner.expression.getText(tree)),
            'Disabled suite'
          );
      }
      const callback = node.arguments.at(-1);
      assert(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback));
      assert(!ts.isBlock(callback.body) || callback.body.statements.length > 0, 'Empty scenario');
      function check(child) {
        if (ts.isCallExpression(child))
          assert(!disabled.test(child.expression.getText(tree)), 'Skipped proof: ' + title);
        ts.forEachChild(child, check);
      }
      check(callback);
      count++;
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  assert.equal(count, 1, file + '#' + title);
}
