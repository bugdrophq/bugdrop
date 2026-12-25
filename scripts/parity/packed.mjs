import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { join } from 'node:path';
import { paired } from './paired.mjs';

// Supply the same host probes as the direct tag. The controller only replaces
// the test page's global after it has captured the real Widget API.
function host({ app, origin, locale }, code, opt) {
  return `<!DOCTYPE html><html lang="${locale}"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="height:200vh"><main id="slot">Synthetic page</main>
  <script>${code}</script><script>
    window.session = new AbortController();
    window.consent = true;
    window.original = console.log;
    window.bindings = [];
    window.captures = 0;
    const encode = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function(...args) {
      captures++;
      return encode.apply(this, args);
    };
    window.records = [];
    const send = window.fetch.bind(window);
    window.fetch = async (url, init) => {
      if (init?.body instanceof Blob)
        records.push(Array.from(new Uint8Array(await init.body.arrayBuffer())));
      return send(url, init);
    };
    const client = SDK.init({
      applicationId: '${app}', widgetUrl: '${origin}/proxy/widget.js',
      richReports: { sessionProvider: () => ({ signal: session.signal, reportConsent: consent }) },
      async ${opt ? 'tokenProviderWithMetadata' : 'tokenProvider'}(binding, metadata) {
        if (!!metadata !== ${opt}) throw Error('Unexpected provider metadata');
        bindings.push(binding);
        const token = await (window.pendingAuth ?? 'synthetic');
        return { schemaVersion: 1, token, expiresAt: new Date(Date.now() + 240000).toISOString() };
      }
    });
    client.ready.then(() => { window.BugDrop = client; });
  </script></body></html>`;
}

async function checkV1(code, opt, asset, override, rich) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    const seen = [];
    const origin = 'https://bugdrop.localhost/';
    await page.route('**/*', route => {
      const req = route.request();
      seen.push([req.method(), req.url()]);
      if (req.url() === origin)
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' });
      if (req.url() === asset.url)
        return route.fulfill({ contentType: 'application/javascript', path: asset.path });
      return route.abort();
    });
    await page.goto(origin);
    await page.addScriptTag({ content: code });
    const result = await page.evaluate(
      async ({ opt, url, rich }) => {
        const client = SDK.init({
          applicationId: '40000000-0000-4000-8000-000000000001',
          ...(url ? { widgetUrl: url } : {}),
          [opt ? 'tokenProviderWithMetadata' : 'tokenProvider']() {
            throw Error('Unexpected authorization');
          },
          ...(rich ? { richReports: { sessionProvider: () => null } } : {}),
        });
        try {
          await client.ready;
        } catch (e) {
          return e.message;
        }
        await client.open();
        const open = await client.isOpen();
        await client.close();
        return open && !(await client.isOpen());
      },
      { opt, url: override ? asset.url : null, rich }
    );
    if (rich) assert.match(result, /rich reports/);
    else assert.equal(result, true);
    assert.deepEqual(seen, [
      ['GET', origin],
      ['GET', asset.url],
    ]);
  } finally {
    await browser.close();
  }
}

// Keep Widget's candidate and spec independently reviewable. The SDK's own
// runner correctly requires the historical Widget hashes it qualified.
export async function qualifyPacked(script, out, entries, pin) {
  const legacy = {
    path: join(out, 'legacy.js'),
    url: 'https://widget.bugdrop.dev/widget.managed.' + pin + '.js',
  };
  const override = { path: script, url: 'https://bugdrop.localhost/proxy/widget.js' };
  for (const [name, code] of Object.entries(entries)) {
    const opt = name === 'opt-in';
    await checkV1(code, opt, legacy, false, false);
    await checkV1(code, opt, legacy, false, true);
    await checkV1(code, opt, override, true, false);
    await paired(script, join(out, name), args => host(args, code, opt));
  }
}

export function checkCaptures(dir) {
  const names = [];
  for (const browser of ['chromium', 'webkit', 'firefox']) {
    for (const width of browser === 'firefox' ? [1280] : [1280, 320, 390, 430, 844]) {
      for (const mode of ['classic', 'rich']) {
        const views = ['details', 'confirmation', 'flow', 'variant'];
        if (mode === 'rich') views.push('editor', 'send');
        for (const view of views) {
          const name = [browser, width, mode, view].join('-') + '.png';
          names.push(name);
          const bytes = readFileSync(join(dir, name));
          assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', name);
          assert.equal(bytes.readUInt32BE(16), width, name);
        }
      }
    }
  }
  assert.deepEqual(readdirSync(dir).sort(), names.sort());
}
