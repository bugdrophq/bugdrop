import { build } from 'esbuild';
import { privateEntries } from './managed-v2-entries.mjs';

await build({
  entryPoints: privateEntries,
  outdir: process.argv[2] ?? 'dist/private/managed-v2',
  outExtension: { '.js': '.mjs' },
  splitting: true,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'es2022',
});
