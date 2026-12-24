import assert from 'node:assert/strict';
import { chromium, webkit, firefox, expect } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

const app = '40000000-0000-4000-8000-000000000001';
const receiptId = '40000000-0000-4000-8000-000000000002';
const origin = 'https://bugdrop.localhost';
const endpoint = '/v1/rich-reports/' + app;
const digest = bytes => createHash('sha256').update(bytes).digest('base64url');
const file = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);
const capabilities = {
  manifestLimit: 65536,
  contentLimit: 524288,
  fileLimit: 5242880,
  maxAttachments: 5,
  screenshot: 'image/png',
  mediaTypes: [
    'image/png',
    'image/jpeg',
    'image/gif',
    'image/webp',
    'application/pdf',
    'video/mp4',
    'video/webm',
    'video/quicktime',
  ],
  console: true,
};
function decode(bytes, binding) {
  const n = bytes.readUInt32BE();
  const manifest = bytes.subarray(4, 4 + n);
  assert.deepEqual(Object.keys(binding).sort(), ['payloadDigest', 'submissionId']);
  assert.equal(digest(manifest), binding.payloadDigest);
  const report = JSON.parse(manifest);
  assert.equal(report.submissionId, binding.submissionId);
  assert.equal(report.applicationId, app);
  assert.equal(report.origin, origin);
  assert.equal(report.policyRevision, 7);
  let offset = n + 4;
  const parts = report.parts.map(part => {
    const data = bytes.subarray(offset, offset + part.length);
    assert.equal(part.digest, digest(data));
    offset += part.length;
    return data;
  });
  assert.equal(offset, bytes.length);
  return { report, content: JSON.parse(parts[0]), parts };
}

function bootstrap(rich, locale) {
  return `<!DOCTYPE html><html lang="${locale}"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="height:200vh"><main id="slot">Synthetic page</main>
 <script>
 window.session=new AbortController();
 window.consent=true;
 window.original=console.log;
 window.bindings=[];
 window.sessionCheck=()=>({signal:session.signal,reportConsent:consent});
 window.authorize=b=>{bindings.push(b);return window.pendingAuth??'synthetic'};
 window.captures=0;
 const encode=HTMLCanvasElement.prototype.toDataURL;
 HTMLCanvasElement.prototype.toDataURL=function(...args){window.captures++;return encode.apply(this,args)};
 window.records=[];
 const send=window.fetch.bind(window);
 window.fetch=async (url,init)=>{
 if(init?.body instanceof Blob){
 const bytes=new Uint8Array(await init.body.arrayBuffer());
 records.push(Array.from(bytes));
 }
 return send(url,init);
 };
 const script=document.createElement('script');
 script.src='/proxy/widget.js';
 Object.assign(script.dataset,${JSON.stringify(rich ? { contractVersion: '2', applicationId: app, authTokenProvider: 'authorize', sessionProvider: 'sessionCheck' } : { repo: 'example/project', welcome: 'never', font: 'system-ui', showIssueLink: 'never' })});
 script.addEventListener('bugdrop:rich-ready',e=>{if(e.detail==='rich-v1')e.preventDefault()});
 document.head.append(script);
 </script></body></html>`;
}

async function sample(browser, bundle, out, width, height, rich, loader) {
  const engine = browser.browserType().name(),
    mobile = width < 1000;
  const page = await browser.newPage({
    viewport: { width, height },
    hasTouch: mobile,
    colorScheme: [320, 430].includes(width) ? 'dark' : 'light',
    reducedMotion: mobile ? 'reduce' : 'no-preference',
    serviceWorkers: 'block',
  });
  page.setDefaultTimeout(6000);
  const id = [engine, width, rich ? 'rich' : 'classic'].join('-');
  const errors = [],
    posts = [],
    unknown = [],
    challenges = new Set();
  let policy = 'allow',
    outcome = 'delivered',
    requests = 0;
  page.on('pageerror', e => errors.push(e.message));
  const shot = async name => {
    await page.screenshot({
      path: join(out, id + '-' + name + '.png'),
      animations: 'disabled',
      caret: 'hide',
    });
  };
  const locale = mobile ? 'cs' : 'en';
  const start = performance.now();
  try {
    await page.route('**/*', async route => {
      requests++;
      const req = route.request(),
        url = new URL(req.url()),
        path = url.pathname;
      if (url.origin !== origin || (path !== '/' && url.search)) {
        unknown.push(path);
        return route.abort();
      }
      if (path === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: rich && loader ? loader({ app, locale, origin }) : bootstrap(rich, locale),
        });
      if (path === '/proxy/widget.js')
        return route.fulfill({ contentType: 'application/javascript', body: bundle });
      if (!rich && path === '/proxy/api/check/example/project')
        return route.fulfill({ json: { installed: true } });
      if (rich && path === endpoint + '/policy' && req.method() === 'GET') {
        const h = req.headers(),
          challenge = h['x-bugdrop-challenge'];
        if (
          !challenge ||
          challenges.has(challenge) ||
          h.authorization ||
          h.cookie ||
          h.referer ||
          req.postData()
        )
          errors.push('invalid discovery');
        challenges.add(challenge);
        await new Promise(resolve => setTimeout(resolve, 50));
        if (policy === 'deny')
          return route.fulfill({ status: 403, json: { format: 'rich-v1', outcome: 'refused' } });
        return route.fulfill({
          headers: { 'Cache-Control': 'no-store' },
          json: {
            format: 'rich-v1',
            applicationId: app,
            origin,
            policyRevision: policy === 'changed' ? 8 : 7,
            expiresAt: Date.now() + 29000,
            challenge,
            capabilities,
          },
        });
      }
      if (req.method() === 'POST' && path === (rich ? endpoint : '/proxy/api/feedback')) {
        posts.push(rich ? req.headers() : req.postDataJSON());
        if (outcome === 'lost') return route.abort();
        return route.fulfill({
          json: rich
            ? { schemaVersion: 1, status: 'delivered', receiptId }
            : {
                success: true,
                issueNumber: 7,
                issueUrl: 'https://github.com/example/project/issues/7',
                isPublic: false,
              },
        });
      }
      unknown.push(path);
      return route.abort();
    });
    await page.goto(origin + '/?private=sentinel#secret');
    await page.waitForFunction(() => window.BugDrop);
    const startup = Math.round(performance.now() - start);
    const host = page.locator(rich ? '#bugdrop-managed-host' : '#bugdrop-host'),
      dialog = host.getByRole('dialog');
    if (!mobile)
      await page.evaluate(() => {
        document.documentElement.style.zoom = '125%';
      });
    if (rich) {
      assert.equal(challenges.size, 0);
      await page.evaluate(() => {
        consent = false;
        BugDrop.open();
      });
      await expect(dialog).toBeVisible();
      assert.equal(challenges.size, 0);
      await page.evaluate(() => {
        BugDrop.close();
        consent = true;
      });
      policy = 'deny';
      await page.evaluate(() => {
        BugDrop.open();
        BugDrop.open();
      });
      await expect(dialog).toBeVisible();
      await expect(host.locator('input')).toHaveCount(0);
      assert.equal(challenges.size, 1);
      assert(await page.evaluate(() => console.log === original && !bindings.length));
      await page.evaluate(() => BugDrop.close());
      policy = 'allow';
    }
    await page.evaluate(() => {
      scrollTo(0, 130);
      BugDrop.open();
      BugDrop.close();
    });
    await page.waitForTimeout(100);
    await expect(dialog).toHaveCount(0);
    const trigger = host.locator('.bd-trigger');
    if (mobile) await trigger.tap();
    else {
      await trigger.focus();
      await page.keyboard.press('Enter');
    }
    const title = host.locator('#title'),
      description = host.locator('#description');
    await expect(title).toBeFocused();
    await expect(dialog).toHaveAccessibleName(/.+/);
    await title.fill('Synthetic 🐞');
    await page.keyboard.press('Tab');
    await expect(description).toBeFocused();
    await description.fill('Dlouhá zpráva. '.repeat(50));
    const screenshot = host.locator('#include-screenshot');
    if (rich) await expect(screenshot).not.toBeChecked();
    else await screenshot.uncheck();
    const submit = host.locator('#submit-btn');
    await submit.focus();
    await submit.scrollIntoViewIfNeeded();
    await expect(submit).toBeInViewport();
    await submit.click({ trial: true });
    await shot('details');
    const fields = await host
      .locator('input,textarea,select')
      .evaluateAll(els => els.map(el => [el.id, el.type]));
    if (rich) assert(await page.evaluate(() => console.log === original));
    await host
      .locator('#attachment-upload')
      .setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: file });
    await expect(host.locator('.bd-upload-item')).toHaveCount(1);
    await host.locator('#send-console-logs').check();
    if (rich) await page.waitForFunction(() => console.log !== original);
    await page.evaluate(() => console.log('token=synthetic'));
    await submit.click();
    await expect.poll(() => posts.length).toBe(1);
    if (rich) {
      await expect(dialog).toContainText(receiptId);
      const { records, bindings } = await page.evaluate(() => ({ records, bindings }));
      assert.equal(bindings.length, 1);
      const { report, parts, content } = decode(Buffer.from(records[0]), bindings[0]);
      assert.deepEqual(parts[1], file);
      assert.equal(posts[0]['content-type'], 'application/vnd.bugdrop.rich-report.v1');
      assert.equal(posts[0]['x-bugdrop-submission-id'], bindings[0].submissionId);
      assert.equal(posts[0].authorization, 'Bearer synthetic');
      assert.equal(report.title, 'Synthetic 🐞');
      assert.deepEqual(content.logs, ['token=[redacted]']);
      assert(!JSON.stringify({ report, content }).includes('sentinel'));
      assert(await page.evaluate(() => console.log === original));
    } else await expect(host.locator('.bd-success-issue')).toBeVisible();
    await expect(host.locator('a[href*="/issues/"]')).toHaveCount(0);
    await shot('confirmation');
    await page.evaluate(() => BugDrop.close());
    if (rich) {
      await page.evaluate(() => BugDrop.open());
      await expect(title).toBeVisible();
      policy = 'changed';
      await host.locator('#send-console-logs').check();
      await expect(title).toHaveCount(0);
      assert(await page.evaluate(() => console.log === original));
      policy = 'allow';
      await page.evaluate(() => {
        BugDrop.close();
        BugDrop.open();
      });
      await expect(title).toBeVisible();
      await page.evaluate(() => session.abort());
      await expect(title).toHaveCount(0);
      await page.evaluate(() => {
        BugDrop.close();
        window.session = new AbortController();
      });
    }
    const handles = await page.evaluate(async rich => {
      const field = { id: 'note', type: 'shortText', label: 'Note', required: true };
      const variant = {
        id: 'inline',
        presentation: { kind: 'inline' },
        content: { title: 'Inline' },
        fields: [field],
        issue: { title: 'Review', sections: [{ field: 'note', heading: 'Note' }] },
      };
      const inline = BugDrop.registerVariant(variant);
      const mounted = inline.mount(document.querySelector('#slot'));
      await mounted.ready;
      mounted.reset();
      await mounted.ready;
      mounted.unmount();
      if (document.querySelector('#slot').childElementCount) throw Error('stale inline form');
      const result = await inline.submit({ note: 'Example' });
      const flow = BugDrop.registerFlow({
        id: 'help',
        configVersion: 1,
        forms: [{ id: 'details', title: 'Help', fields: [field] }],
        screens: [{ type: 'form', id: 'screen', form: 'details' }],
        presentation: { kind: 'modal' },
        issue: {
          title: 'Help',
          sections: [{ heading: 'Quote', answer: 'details.note', format: 'quote' }],
        },
      });
      window.opened = flow.open();
      window.variant = BugDrop.registerVariant({
        ...variant,
        id: 'modal',
        presentation: { kind: 'modal' },
      });
      return [Object.keys(flow), Object.keys(inline), rich ? result.status : result.issueNumber];
    }, rich);
    assert.equal(handles.pop(), rich ? 'delivered' : 7);
    const flow = page.locator('[data-bugdrop-flow="help"]');
    await flow.getByRole('textbox').fill('A reply');
    await shot('flow');
    await flow.locator('.bdv-submit').focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => posts.length).toBe(3);
    assert.equal(
      (
        await page.evaluate(() =>
          Promise.race([
            opened.result,
            new Promise(resolve => setTimeout(() => resolve({ status: 'timeout' }), 5000)),
          ])
        )
      ).status,
      'submitted'
    );
    await page.evaluate(() => {
      opened.close();
      window.opened = variant.open();
    });
    const variant = page.locator('[data-bugdrop-instance]');
    await variant.getByRole('textbox').fill('Another reply');
    await shot('variant');
    await variant.locator('.bdv-submit').focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => posts.length).toBe(4);
    assert.equal(
      (
        await page.evaluate(() =>
          Promise.race([
            opened.result,
            new Promise(resolve => setTimeout(() => resolve({ status: 'timeout' }), 5000)),
          ])
        )
      ).status,
      'submitted'
    );
    await page.evaluate(() => opened.close());
    assert.equal(posts.length, 4);
    if (rich) {
      const { records, bindings } = await page.evaluate(() => ({ records, bindings }));
      assert.deepEqual(decode(Buffer.from(records[2]), bindings[2]).content.sections, [
        { label: 'Quote', text: '> A reply' },
      ]);
      await page.evaluate(() => BugDrop.open());
      await title.fill('Screenshot test');
      await screenshot.check();
      await submit.click();
      const capture = host.locator('[data-action="capture"]');
      const count = await page.evaluate(() => captures);
      policy = 'deny';
      await capture.click();
      await expect(host.getByRole('status')).toBeVisible();
      assert.equal(await page.evaluate(() => captures), count);
      assert.equal(posts.length, 4);
      policy = 'allow';
      await page.evaluate(() => {
        BugDrop.close();
        BugDrop.open();
      });
      await title.fill('Screenshot test');
      await screenshot.check();
      await submit.click();
      await capture.click();
      await expect(host.locator('#annotation-canvas canvas')).toBeVisible({ timeout: 12000 });
      await shot('editor');
      const review = host.locator('[data-action="review"]');
      const small = await review.isVisible();
      if (small) await review.click();
      const send = host.locator(small ? '[data-action="send-reviewed"]' : '[data-action="done"]');
      await send.scrollIntoViewIfNeeded();
      await expect(send).toBeInViewport();
      await shot('send');
      const edge = await send.evaluate(el => {
        const b = el.getBoundingClientRect();
        const x = Math.floor(b.right - 14),
          y = Math.floor(b.y + b.height / 2);
        const top = el.getRootNode().elementFromPoint(x, y);
        return {
          x,
          y,
          hit: top === el || el.contains(top),
          target: top?.className,
          visible:
            b.bottom <= innerHeight + 1 && b.right <= innerWidth + 1 && b.top >= -1 && b.left >= -1,
        };
      });
      console.log(id, 'editor edge', edge);
      assert(edge.visible && edge.hit, 'Editor submit is obscured');
      const z = await host.evaluate(el => {
        const depth = selector =>
          Number(getComputedStyle(el.shadowRoot.querySelector(selector)).zIndex);
        return depth('.bd-overlay') > depth('.bd-trigger');
      });
      assert(z, 'Launcher must stay behind the editor');
      if (mobile) await page.touchscreen.tap(edge.x, edge.y);
      else await page.mouse.click(edge.x, edge.y);
      await expect(dialog).toContainText(receiptId);
      const shotData = await page.evaluate(() => ({ record: records[4], binding: bindings[4] }));
      const evidence = decode(Buffer.from(shotData.record), shotData.binding);
      assert.equal(evidence.report.consent.screenshot, true);
      assert.equal(evidence.parts[1].subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      await page.evaluate(() => {
        BugDrop.close();
        window.pendingAuth = new Promise(resolve => (window.finishAuth = resolve));
        BugDrop.open();
      });
      await title.fill('Changed session');
      await submit.click();
      await page.waitForFunction(() => bindings.length === 6);
      await page.evaluate(() => {
        session.abort();
        window.session = new AbortController();
        finishAuth('late');
        delete window.pendingAuth;
      });
      await expect(host.getByRole('status')).toBeVisible();
      await page.waitForTimeout(150);
      assert.equal(posts.length, 5);
      await page.evaluate(() => BugDrop.close());
      await page.evaluate(() => {
        const form = {
          id: 'details',
          title: 'Evidence',
          fields: [
            { id: 'files', type: 'attachments', label: 'Upload' },
            { id: 'logs', label: 'Share console', type: 'checkbox' },
          ],
        };
        const config = {
          id: 'evidence',
          configVersion: 1,
          presentation: { kind: 'modal' },
          forms: [form],
          screens: [{ id: 'step', type: 'form', form: 'details' }],
          issue: {
            title: 'With files',
            sections: [{ heading: 'Consent', answer: 'details.logs' }],
          },
          evidence: { attachments: 'details.files', sendConsoleLogs: 'details.logs' },
        };
        const handle = BugDrop.registerFlow(config);
        for (const initialAnswers of [{ 'details.files': [] }, { 'details.logs': true }]) {
          let rejected = false;
          try {
            handle.open({ initialAnswers });
          } catch {
            rejected = true;
          }
          if (!rejected) throw Error('Pre-consented evidence');
        }
        window.opened = handle.open();
      });
      const custom = page.locator('[data-bugdrop-flow="evidence"]');
      await custom
        .locator('input[type=file]')
        .setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: file });
      await expect(custom.locator('li')).toHaveText('sample.png');
      await custom.getByRole('checkbox').check();
      await page.waitForFunction(() => console.log !== original);
      await page.evaluate(() => console.log('token=synthetic'));
      await custom.locator('.bdv-submit').focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => posts.length).toBe(6);
      await expect(custom.locator('.bdv-submit')).toHaveText('Done');
      const customData = await page.evaluate(() => ({ record: records[5], binding: bindings[6] }));
      const sent = decode(Buffer.from(customData.record), customData.binding);
      assert.deepEqual(sent.parts[1], file);
      assert.deepEqual(sent.content.logs, ['token=[redacted]']);
      await page.evaluate(() => opened.close());
      policy = 'deny';
      assert.equal(
        await page.evaluate(async () => {
          window.opened = variant.open();
          return (await opened.result).status;
        }),
        'blocked'
      );
      await expect(host.getByRole('status')).toBeVisible();
      await page.evaluate(() => BugDrop.close());
      policy = 'allow';
      outcome = 'lost';
      await page.evaluate(() => BugDrop.open());
      await title.fill('Lost acknowledgement');
      await submit.click();
      await expect(host.getByRole('status')).toBeVisible();
      await page.evaluate(() => {
        BugDrop.close();
        BugDrop.open();
      });
      await expect(host.getByRole('status')).toBeVisible();
      await expect(title).toHaveCount(0);
      assert.equal(posts.length, 7);
    }
    assert.deepEqual(unknown, []);
    assert.deepEqual(errors, []);
    console.log(id, { startup, requests, posts: posts.length, discoveries: challenges.size });
    return { fields, handles };
  } catch (error) {
    console.log(id, errors, unknown, posts.length, challenges.size);
    await shot('failure');
    throw error;
  } finally {
    await page.close();
  }
}

// A future packed loader can supply the same synthetic host interface without changing the cases.
export async function paired(path, out, loader) {
  const bundle = readFileSync(path);
  console.log({
    sha256: createHash('sha256').update(bundle).digest('hex'),
    bytes: bundle.length,
    gzip: gzipSync(bundle).length,
  });
  mkdirSync(out, { recursive: true });
  for (const engine of [chromium, webkit, firefox]) {
    const browser = await engine.launch();
    try {
      console.log(engine.name(), browser.version());
      for (const [width, height] of [
        [1280, 900],
        [320, 568],
        [390, 844],
        [430, 932],
        [844, 390],
      ]) {
        if (engine === firefox && width !== 1280) continue;
        const classic = await sample(browser, bundle, out, width, height, false);
        const rich = await sample(browser, bundle, out, width, height, true, loader);
        assert.deepEqual(rich, classic);
      }
    } finally {
      await browser.close();
    }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await paired(...process.argv.slice(2, 4));
