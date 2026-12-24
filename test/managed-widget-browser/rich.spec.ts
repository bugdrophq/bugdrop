import { test, expect, type Page } from '@playwright/test';

import type { RichWidgetAPI } from '../../src/widget/managed/rich-api';

declare const BugDrop: RichWidgetAPI;
declare const principal: AbortController;
declare let consent: boolean;
const origin = 'https://bugdrop.localhost';
const app = '40000000-0000-4000-8000-000000000001';
const endpoint = '/v1/rich-reports/' + app;
const receiptId = '40000000-0000-4000-8000-000000000002';
const config = {
  id: 'review',
  presentation: { kind: 'inline' as const },
  content: { title: 'Review' },
  fields: [{ type: 'shortText' as const, id: 'answer', label: 'Answer' }],
  issue: { title: 'Feedback {{answer}}' },
};

async function launch(page: Page) {
  let delay = false,
    posts = 0,
    queries = 0;
  const waiting = Promise.withResolvers<void>();
  await page.route('**/*', async route => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><body><div id="a"></div><div id="b"></div>
   <script>
   window.consent = true;
   window.principal = new AbortController();
   window.sessionCheck = () => ({reportConsent:window.consent,signal:window.principal.signal});
   window.token = () => location.hash==='#wait'?new Promise(()=>{}):'synthetic';
   const tag=document.createElement('script');
   tag.src='/widget.js';
   Object.assign(tag.dataset,{applicationId:'${app}',contractVersion:'2',authTokenProvider:'token',sessionProvider:'sessionCheck'});
   tag.addEventListener('bugdrop:rich-ready',e=>e.preventDefault());
   document.head.append(tag);
   </script>`,
      });
    if (url.pathname === '/widget.js')
      return route.fulfill({ path: 'public/widget.js', contentType: 'application/javascript' });
    if (url.pathname === endpoint + '/policy') {
      queries++;
      if (delay) await waiting.promise;
      return route.fulfill({
        headers: { 'Cache-Control': 'no-store' },
        json: {
          applicationId: app,
          origin,
          challenge: req.headers()['x-bugdrop-challenge'],
          format: 'rich-v1',
          policyRevision: 7,
          expiresAt: Date.now() + 25000,
          capabilities: {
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
          },
        },
      });
    }
    if (url.pathname === endpoint && req.method() === 'POST') {
      posts++;
      return route.fulfill({ json: { schemaVersion: 1, status: 'delivered', receiptId } });
    }
    return route.abort();
  });
  await page.goto(origin);
  await page.waitForFunction(() => window.BugDrop);
  return {
    host: page.locator('#bugdrop-managed-host'),
    delay: () => {
      delay = true;
    },
    resume: () => waiting.resolve(),
    posts: () => posts,
    queries: () => queries,
  };
}
test('submitting during consent discovery waits for permission', async ({ page }) => {
  const fixture = await launch(page);
  await page.evaluate(() => BugDrop.open());
  await fixture.host.locator('#title').fill('A report');
  fixture.delay();
  await fixture.host.locator('#send-console-logs').check();
  await expect.poll(fixture.queries).toBe(2);
  await fixture.host.locator('#submit-btn').click();
  expect(fixture.posts()).toBe(0);
  fixture.resume();
  await expect(fixture.host.getByRole('dialog')).toContainText(receiptId);
  expect(fixture.posts()).toBe(1);
});
test('explicitly dismissing a failed file choice preserves the report', async ({ page }) => {
  const { host, posts } = await launch(page);
  await page.evaluate(() => BugDrop.open());
  await host.locator('#title').fill('A report');
  await host
    .locator('#attachment-upload')
    .setInputFiles({ name: 'bad.txt', mimeType: 'text/plain', buffer: Buffer.from('synthetic') });
  await expect(host.locator('#attachment-error')).toBeVisible();
  await host.locator('#submit-btn').click();
  expect(posts()).toBe(0);
  await host.locator('#attachment-error button').click({ timeout: 2000 });
  await host.locator('#submit-btn').click();
  await expect(host.getByRole('dialog')).toContainText(receiptId);
  expect(posts()).toBe(1);
});
test('title-only variants submit with a receipt and no public Issue fields', async ({ page }) => {
  await launch(page);
  const result = await page.evaluate(
    input => BugDrop.registerVariant(input).submit({ answer: 'Hello' }),
    config
  );
  expect(result).toEqual({ status: 'delivered', receiptId });
});
test('multiple inline reports revoke without stacking dialogs', async ({ page }) => {
  const { host } = await launch(page);
  await page.evaluate(async input => {
    const variant = BugDrop.registerVariant(input);
    await Promise.all(['a', 'b'].map(id => variant.mount(document.getElementById(id)!).ready));
    principal.abort();
  }, config);
  await expect(page.locator('[data-bugdrop-instance]')).toHaveCount(0);
  expect(await host.getByRole('dialog').count()).toBeLessThanOrEqual(1);
  await page.evaluate(() => BugDrop.close());
  await expect(host.getByRole('dialog')).toHaveCount(0);
});
test('failed inline initialization can reset with a fresh live session', async ({ page }) => {
  await launch(page);
  const recovered = await page.evaluate(async input => {
    const originalConsent = consent;
    consent = false;
    const handle = BugDrop.registerVariant(input).mount(document.getElementById('a')!);
    const first = handle.ready;
    await first.catch(() => {});
    consent = originalConsent;
    handle.reset();
    await handle.ready;
    return first !== handle.ready;
  }, config);
  expect(recovered).toBe(true);
  await expect(page.locator('#a input')).toBeVisible();
});
test('revocation rejects pending inline readiness', async ({ page }) => {
  const fixture = await launch(page);
  fixture.delay();
  const ready = page.evaluate(
    input =>
      BugDrop.registerVariant(input)
        .mount(document.getElementById('a')!)
        .ready.then(
          () => true,
          () => false
        ),
    config
  );
  await expect.poll(fixture.queries).toBe(1);
  await page.evaluate(() => principal.abort());
  fixture.resume();
  expect(await ready).toBe(false);
});

test('pending rich guidance matches the lifetime of the session', async ({ page }) => {
  const { host } = await launch(page);
  await page.evaluate(() => {
    location.hash = 'wait';
    BugDrop.open();
  });
  await host.locator('#title').fill('Pending');
  await host.locator('#submit-btn').click();
  await expect(host.getByRole('dialog')).toContainText('Keep this tab open');
  await page.evaluate(() => principal.abort());
  await expect(host.getByRole('status')).toBeVisible();
});

test('flow admission uses the same answer snapshot as rendering', async ({ page }) => {
  await launch(page);
  const count = await page.evaluate(() => {
    const flow = BugDrop.registerFlow({
      id: 'demo',
      configVersion: 1,
      presentation: { kind: 'modal' },
      forms: [
        {
          id: 'form',
          title: 'Feedback',
          fields: [{ type: 'attachments', id: 'files', label: 'Files' }],
        },
      ],
      screens: [{ type: 'form', form: 'form', id: 'entry' }],
      issue: { title: 'Request' },
      evidence: { attachments: 'form.files' },
    });
    let reads = 0;
    flow.open({
      get initialAnswers() {
        return ++reads === 1
          ? {}
          : {
              'form.files': [
                {
                  name: 'sample.png',
                  type: 'image/png',
                  size: 1,
                  dataUrl: 'data:image/png;base64,YQ==',
                },
              ],
            };
      },
    });
    return reads;
  });
  expect(count).toBe(1);
  await expect(page.locator('input[type=file]')).toBeAttached();
  await expect(page.getByText('sample.png')).toHaveCount(0);
});
