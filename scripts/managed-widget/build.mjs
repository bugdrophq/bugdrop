import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Deliberately outside public/: the legacy deployment never serves this artifact.
const directory = 'dist/managed-widget';
const filename = 'widget.managed.v1.js';
const outfile = join(directory, filename);
const { outputFiles } = await build({
  entryPoints: ['src/widget/managed/index.ts'],
  outfile,
  write: false,
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
});
const bytes = outputFiles[0].contents;
const sha256 = createHash('sha256').update(bytes).digest('hex');
const manifest = {
  schemaVersion: 1,
  filename,
  sizeBytes: bytes.byteLength,
  sha256,
  hostedFilename: `widget.managed.${sha256}.js`,
};

await mkdir(directory, { recursive: true });
await writeFile(outfile, bytes);
await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
