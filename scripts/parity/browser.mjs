import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { sdkSurface } from './surface.mjs';
import inventory from '../../test/parity/surface.json' with { type: 'json' };

const versions = {
  '0.3.0': '2dee87066238e4363288403669cd406c67642eacb769b218cdf135de9f395fad',
  '0.2.2': '297f63815c8ff076835ad857b66985eb267b993798e568c1f5c7b9b2dec75a5c',
  '0.2.1': '1373fc14f00834c76648c35f89312c86843fb6706263296139db421fd3e7bf68',
};
const digest = 'ade0221c97c51cc1b9cd28584a4b1b5577d9be1c02218b0739b5563f12fb7ab0';
const url = `https://widget.bugdrop.dev/widget.managed.${digest}.js`;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const response = await fetch(url, { redirect: 'error', credentials: 'omit' });
assert.equal(response.status, 200);
const widget = Buffer.from(await response.arrayBuffer());
const [, , artifact = 'public/widget.js', fixtures] = process.argv;
const candidate = readFileSync(artifact);
const candidateUrl = `https://widget.bugdrop.dev/widget.managed.${hash(candidate)}.js`;
assert.equal(hash(widget), digest);
if (fixtures) writeFileSync(join(fixtures, 'legacy.js'), widget);
const origin = 'https://bugdrop.localhost/';
const browser = await chromium.launch();

async function observe(entry, script, targetUrl = url) {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const requests = [];
  try {
    await page.route('**/*', route => {
      const target = route.request().url();
      if (
        route.request().resourceType() === 'stylesheet' &&
        target.startsWith('https://fonts.googleapis.com/')
      )
        return route.abort();
      requests.push(target);
      if (target === origin)
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><body><script>window.loaded=[];window.addEventListener("bugdrop:ready",()=>loaded.push(Boolean(window.BugDrop)))</script></body>',
        });
      if (target === candidateUrl)
        return route.fulfill({ body: candidate, contentType: 'application/javascript' });
      if (target === url)
        return route.fulfill({ body: widget, contentType: 'application/javascript' });
      if (target === origin + 'widget.js') return route.fulfill({ path: artifact });
      return route.abort();
    });
    await page.goto(origin);
    if (script) await page.addScriptTag({ content: script });
    else
      await page.evaluate(
        src => {
          window.provider = () => {
            throw Error('unexpected authorization');
          };
          const tag = document.createElement('script');
          tag.src = src;
          Object.assign(
            tag.dataset,
            src.endsWith('/widget.js')
              ? { repo: 'example/project' }
              : { contractVersion: '1', applicationId: 'example', authTokenProvider: 'provider' }
          );
          return new Promise((resolve, reject) => {
            tag.onload = () => resolve();
            tag.onerror = () => reject(Error('load'));
            document.body.append(tag);
          });
        },
        entry === 'classic' ? origin + 'widget.js' : targetUrl
      );
    const observed = await page.evaluate(async () => {
      const api = window.controller ?? window.BugDrop;
      await api.ready;
      const keys = object =>
        Object.getOwnPropertyNames(object).filter(name => name !== 'constructor');
      const names = keys(api);
      if (window.controller) names.push(...keys(Object.getPrototypeOf(api)));
      await api.hide();
      const hidden = await api.isButtonVisible();
      await api.show();
      await api.setTheme('dark');
      const visible = await api.isButtonVisible();
      return {
        names: names.sort(),
        loaded: window.loaded,
        hidden,
        visible,
        open: await api.isOpen(),
        registrations: [typeof api.registerFlow, typeof api.registerVariant],
        exports: window.entryExports,
      };
    });
    const classic = entry === 'classic';
    assert.deepEqual(
      observed.names,
      [
        ...inventory.methods.shared,
        ...(classic ? inventory.methods.classic : []),
        ...(script ? ['ready'] : []),
      ].sort()
    );
    assert.deepEqual(observed.registrations, Array(2).fill(classic ? 'function' : 'undefined'));
    assert.deepEqual(observed.loaded, [true]);
    assert.deepEqual([observed.hidden, observed.visible, observed.open], [false, true, false]);
    if (script) assert.deepEqual(observed.exports, inventory.methods[entry]);
    assert.deepEqual(requests, [origin, classic ? origin + 'widget.js' : targetUrl]);
    console.log(entry, observed.names.join(','), 'one script, zero reports');
  } finally {
    await page.close();
  }
}

try {
  await observe('classic');
  await observe('managed');
  await observe('managed', undefined, candidateUrl);
  for (const [version, expected] of Object.entries(versions)) {
    const cwd = mkdtempSync(join(tmpdir(), 'bugdrop-public-'));
    try {
      const packed = execFileSync(
        'npm',
        ['pack', '--ignore-scripts', '--json', `@bugdrophq/bugdrop@${version}`],
        { cwd, encoding: 'utf8' }
      );
      const archive = join(cwd, JSON.parse(packed)[0].filename);
      assert.equal(hash(readFileSync(archive)), expected);
      execFileSync('tar', ['-xzf', archive], { cwd });
      const dir = join(cwd, 'node_modules/@bugdrophq/bugdrop');
      mkdirSync(join(cwd, 'node_modules/@bugdrophq'), { recursive: true });
      renameSync(join(cwd, 'package'), dir);
      assert.deepEqual(
        sdkSurface(dir),
        version === '0.3.0' ? inventory.sdk : { ...inventory.sdk, exports: ['.', './opt-in'] }
      );
      console.log(version, expected);
      for (const [entry, provider] of [
        ['root', 'tokenProvider'],
        ['optIn', 'tokenProviderWithMetadata'],
      ]) {
        const path = entry === 'root' ? '@bugdrophq/bugdrop' : '@bugdrophq/bugdrop/opt-in';
        for (const target of [url, candidateUrl]) {
          const contents = `import * as sdk from '${path}';
     window.entryExports=Object.keys(sdk).sort();
     window.controller=sdk.${entry === 'root' ? 'BugDrop' : 'BugDropOptIn'}.init({${target === url ? '' : 'widgetUrl:' + JSON.stringify(target) + ','}applicationId:'example',${provider}:()=>{throw Error('unexpected authorization')}});`;
          const sdk = await build({
            stdin: { contents, resolveDir: cwd },
            write: false,
            bundle: true,
          });
          await observe(entry, sdk.outputFiles[0].text, target);
        }
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
} finally {
  await browser.close();
}
