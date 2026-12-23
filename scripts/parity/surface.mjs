import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const read = file => readFileSync(file, 'utf8');
const source = file => ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
const printer = ts.createPrinter({ removeComments: true });

// Keep full signatures, including nested option shapes, literals and optionality.
function declarations(file, select = () => true) {
  const tree = source(file);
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

export function widgetSurface() {
  const root = 'src/widget/';
  const contract = {};
  for (const name of ['public-api', 'variants/public-types', 'flows/public-types'])
    contract[name] = declarations(root + name + '.d.ts');
  for (const [name, names] of Object.entries({
    'managed/ui': ['ManagedWidgetAPI'],
    'managed/protocol': ['Feedback', 'Binding', 'TokenProvider', 'Outcome', 'ErrorCode'],
    'managed/presentation-types': ['BugDropPresentation'],
    prefill: ['BugDropPrefill', 'BugDropPrefillProvider'],
    'auth-token': ['BugDropAuthTokenProvider'],
  }))
    contract[name] = declarations(root + name + '.ts', node => names.includes(node.name?.text));
  for (const mode of ['classic', 'managed']) {
    const attributes = new Set(),
      events = new Set();
    for (const file of ts.sys.readDirectory(root, ['.ts'])) {
      if (file.includes('/managed/') !== (mode === 'managed') && !file.endsWith('/locale.ts'))
        continue;
      const tree = source(file);
      function visit(node) {
        if (
          ts.isPropertyAccessExpression(node) &&
          node.expression.getText(tree).replaceAll('?', '') === 'script.dataset'
        )
          attributes.add(node.name.text);
        if (
          ts.isElementAccessExpression(node) &&
          node.expression.getText(tree).replaceAll('?', '') === 'script.dataset'
        ) {
          assert(ts.isStringLiteral(node.argumentExpression), 'Unclassified dynamic script option');
          attributes.add(node.argumentExpression.text);
        }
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
  contract.redaction = read(root + 'mask.ts').match(/data-(?:bd|bugdrop)-[\w-]+/g);
  return contract;
}
