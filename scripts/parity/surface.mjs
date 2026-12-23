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
        if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'allowedAttributes')
          for (const item of node.initializer.arguments[0].elements) {
            assert(ts.isStringLiteral(item), 'Dynamic managed attribute');
            attributes.add(item.text);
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
      ts.findAncestor(
        node,
        ancestor =>
          ts.isFunctionDeclaration(ancestor) &&
          [
            'bootstrapClassicWidget',
            'bootstrapManagedWidget',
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
    ['dataset', 'currentScript', 'getAttribute', 'hasAttribute'].includes(
      (node.propertyName ?? node.name).getText(tree)
    )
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
      // Type composition can introduce options without local property nodes.
      if (
        ts.isTypeReferenceNode(node) ||
        ts.isExpressionWithTypeArguments(node) ||
        ts.isIndexedAccessTypeNode(node) ||
        ts.isMappedTypeNode(node) ||
        ts.isIndexSignatureDeclaration(node) ||
        ts.isImportTypeNode(node)
      ) {
        paths.add([...path, node.getText(tree)].join('.'));
      }
      // A property allowed on one alternative is not a proof for any other.
      if (ts.isUnionTypeNode(node)) {
        node.types.forEach((branch, index) => walk(branch, [...path, 'branch' + index]));
        return;
      }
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
    if (paths.size) {
      assert(name, 'Unnamed option group');
      result.set(name, paths);
    }
  }
  return Object.fromEntries([...result].map(([key, paths]) => [key, [...paths].sort().join(' ')]));
}

export function assertScenario(file, title, text = read(file)) {
  const tree = source(file, () => text);
  assert.equal(tree.parseDiagnostics.length, 0, file);
  const disabled = /\.(skip|fixme|todo|only)(?:If)?$/;
  const suites = ['describe', 'test.describe'];
  function checkCases(loop) {
    const values = loop.expression;
    const expression = values.getText(tree);
    if (expression === 'entryPoints' || expression === "['Classic', ...entryPoints] as const") {
      const fixture = source('test/managed-widget-browser/entry-point-fixture.ts');
      const declaration = fixture.statements
        .filter(ts.isVariableStatement)
        .flatMap(statement => [...statement.declarationList.declarations])
        .find(item => item.name.getText(fixture) === 'entryPoints');
      assert.equal(
        declaration?.initializer?.getText(fixture),
        "['script tag', 'packed SDK'] as const"
      );
      return;
    }
    assert(ts.isArrayLiteralExpression(values), 'Indirect proof cases');
    const policies = values.elements.map(item => {
      assert(ts.isObjectLiteralExpression(item));
      const query = item.properties.find(property => property.name?.getText(tree) === 'query');
      return query?.initializer?.text;
    });
    assert.deepEqual(policies, ['showIssueLink=always', 'showIssueLink=never']);
  }
  function check(child, suite = false) {
    if (ts.isBindingElement(child))
      assert(
        !['skip', 'fixme', 'todo', 'only'].includes(
          (child.propertyName ?? child.name).getText(tree)
        ),
        'Indirect proof modifier'
      );
    if (ts.isElementAccessExpression(child))
      assert(
        !['test', 'it', 'describe', 'test.describe'].includes(child.expression.getText(tree)),
        'Indirect proof modifier'
      );
    if (ts.isPropertyAccessExpression(child))
      assert(!disabled.test(child.getText(tree)), 'Skipped proof: ' + title);
    if (ts.isCallExpression(child)) {
      const name = child.expression.getText(tree);
      // Sibling proofs can have their own conditions. Suite modifiers and
      // hooks, including callback forms, apply to the selected proof.
      if (suite && ['it', 'test', ...suites].includes(name)) return;
      if (
        suite &&
        /^(it|test|describe|test\.describe)\.(skip|fixme|todo)$/.test(name) &&
        child.arguments.length &&
        (ts.isStringLiteralLike(child.arguments[0]) ||
          ts.isTemplateExpression(child.arguments[0])) &&
        (child.arguments.length === 1 || ts.isFunctionLike(child.arguments.at(-1)))
      )
        return;
    }
    ts.forEachChild(child, node => check(node, suite));
  }
  let count = 0;
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ['test', 'it'].includes(node.expression.getText(tree)) &&
      node.arguments[0]?.getText(tree).slice(1, -1) === title
    ) {
      assert(ts.isExpressionStatement(node.parent), 'Indirect scenario');
      assert.equal(node.arguments.length, 2, 'Unreviewed proof options');
      for (let owner = node.parent; owner; owner = owner.parent) {
        if (ts.isBlock(owner) || ts.isSourceFile(owner)) {
          check(owner, true);
          for (const statement of owner.statements) {
            if (statement.pos >= node.pos) break;
            assert(
              !ts.isReturnStatement(statement) &&
                !ts.isContinueStatement(statement) &&
                !ts.isBreakStatement(statement),
              'Unreachable proof'
            );
          }
        }
        if (ts.isFunctionLike(owner))
          assert(
            ts.isCallExpression(owner.parent) &&
              suites.includes(owner.parent.expression.getText(tree)),
            'Indirect scenario'
          );
        if (ts.isForOfStatement(owner)) checkCases(owner);
        else
          assert(
            ts.isBlock(owner) ||
              ts.isSourceFile(owner) ||
              ts.isExpressionStatement(owner) ||
              ts.isCallExpression(owner) ||
              ts.isFunctionLike(owner),
            'Conditional scenario'
          );
        if (ts.isCallExpression(owner))
          assert(
            suites.includes(owner.expression.getText(tree)) && owner.arguments.length === 2,
            'Disabled suite'
          );
      }
      const callback = node.arguments.at(-1);
      assert(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback));
      if (node.expression.getText(tree) === 'it')
        assert.equal(callback.parameters.length, 0, 'Unreviewed Vitest context');
      if (ts.isBlock(callback.body)) {
        const first = callback.body.statements[0];
        assert(
          first && !ts.isReturnStatement(first) && !ts.isEmptyStatement(first),
          'Empty scenario'
        );
      }
      check(callback);
      count++;
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  assert.equal(count, 1, file + '#' + title);
}
