import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scenarios } from './scenarios.mjs';
import { verifyProofs } from './proofs.mjs';

// Use the same SDK source and baseline environment as test:widget:managed.
// Consume only fresh reports from these child processes.
const directory = mkdtempSync(join(tmpdir(), 'bugdrop-proofs-'));
function run(command, args, env = {}) {
  execFileSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } });
}
const files = [...new Set(scenarios.map(item => item.file))];
const unit = join(directory, 'unit.json');
const classic = join(directory, 'classic.json');
const managed = join(directory, 'managed.json');
const read = file => JSON.parse(readFileSync(file, 'utf8'));
try {
  run('vitest', [
    'run',
    ...files.filter(file => file.endsWith('.test.ts')),
    '--reporter=json',
    '--outputFile=' + unit,
  ]);
  run('npm', ['run', 'build:widget']);
  const titles = scenarios
    .filter(item => item.file.startsWith('e2e/'))
    .map(item => item.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  run(
    'playwright',
    [
      'test',
      '--grep',
      titles.join('|'),
      '--project=chromium',
      '--workers=4',
      '--retries=0',
      '--reporter=json',
      ...files.filter(file => file.startsWith('e2e/')),
    ],
    { PLAYWRIGHT_JSON_OUTPUT_FILE: classic }
  );
  run('npm', ['run', 'test:widget:managed', '--', '--reporter=json'], {
    PLAYWRIGHT_JSON_OUTPUT_FILE: managed,
  });
  const count = verifyProofs(read(unit), read(classic), read(managed));
  console.log(count + ' required parity scenarios passed');
} finally {
  rmSync(directory, { recursive: true, force: true });
}
