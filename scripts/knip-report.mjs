import { readdirSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { createOptions, createSession, version } from 'knip/session';

const profile = process.argv[2];
if (!['standard', 'production'].includes(profile))
  throw new Error('Specify standard or production');
const isProduction = profile === 'production';
const options = await createOptions({ isSession: true, isProduction });
const session = await createSession(options);
const { issues, counters, hasConfigLoadErrors, suppressedCount } = session.getResults();
if (hasConfigLoadErrors || suppressedCount) throw new Error('Invalid or suppressed Knip results');

const project = readdirSync('src', { recursive: true })
  .filter(path => path.endsWith('.ts'))
  .map(path => 'src/' + path.replaceAll('\\', '/'));
// Knip may create empty descriptors for excluded but referenced files.
// Only these two dynamic harness roots are standard-only under src.
const harness = isProduction
  ? ['src/managed/local/ingress.ts', 'src/managed/local/uninstall.ts']
  : [];
const sources = project
  .filter(path => !harness.includes(path))
  .filter(path => session.describeFile(path, { isShowContention: false }))
  .sort();

// Check the observed graph independently of Knip's configured glob matches.
const required = [
  'src/index.ts',
  'src/widget/index.ts',
  'src/widget/public-api.d.ts',
  'src/widget/managed/index.ts',
  'src/widget/screenshot.ts',
  ...readdirSync('managed/staging')
    .filter(path => path.endsWith('.json'))
    .map(path => JSON.parse(readFileSync('managed/staging/' + path, 'utf8')).main)
    .map(path => relative('.', 'managed/staging/' + path).replaceAll('\\', '/')),
];
const entries = options.parsedConfig.entry ?? [];
const missing = required.filter(
  path =>
    !sources.includes(path) ||
    (path !== 'src/widget/screenshot.ts' && !entries.includes(path + '!'))
);
if (isProduction) {
  for (const entry of entries) {
    if (entry.startsWith('src/') && !entry.endsWith('!') && !harness.includes(entry))
      missing.push(entry);
  }
}
if (missing.length) throw new Error('Missing Knip coverage for ' + missing.join(', '));

const findings = [];
for (const [kind, files] of Object.entries(issues)) {
  const entries = Object.values(files).flatMap(file => Object.values(file));
  if (entries.length !== counters[kind]) throw new Error('Incomplete Knip results for ' + kind);
  for (const issue of entries) {
    findings.push({
      kind,
      path: relative('.', issue.filePath).replaceAll('\\', '/'),
      symbol: kind === 'files' ? '' : issue.symbol,
      parent: issue.parentSymbol,
      members: issue.symbols?.map(item => item.symbol).sort(),
      line: issue.line,
    });
  }
}
// Knip reports orphans separately from reachable files.
const covered = new Set([
  ...sources,
  ...harness,
  ...findings.filter(f => f.kind === 'files').map(f => f.path),
]);
const skipped = project.filter(path => !covered.has(path));
if (skipped.length) throw new Error('Incomplete Knip coverage for ' + skipped.join(', '));
console.log(JSON.stringify({ profile, version, processed: counters.processed, sources, findings }));
