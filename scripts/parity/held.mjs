import assert from 'node:assert/strict';
import { expect, chromium, webkit } from '@playwright/test';
import { app, capabilities, decode, endpoint, origin, receiptId } from './entries.mjs';

const file = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

// A real packed root provider stops locally before calling its issuer. Approval
// is deliberately outside the modal. It must not issue or send anything itself.
async function checkHeld(browser, script, code, width, scenario = 'deliver') {
  const mobile = width < 1000;
  const page = await browser.newPage({
    viewport: { width, height: mobile ? 844 : 900 },
    hasTouch: mobile,
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  });
  const issued = [],
    posts = [],
    unexpected = [];
  let revision = 7;
  let clockOffset = 0;
  let discoveries = 0;
  try {
    await page.route('**/*', async route => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin === origin) {
        if (url.pathname === '/')
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><body><button id="arm">Arm</button><button id="open">Open</button></body></html>',
          });
        if (url.pathname === '/proxy/widget.js')
          return route.fulfill({ contentType: 'application/javascript', path: script });
        if (url.pathname === endpoint + '/policy' && req.method() === 'GET') {
          discoveries++;
          return route.fulfill({
            json: {
              format: 'rich-v1',
              applicationId: app,
              origin,
              policyRevision: revision,
              expiresAt: Date.now() + clockOffset + 29000,
              challenge: req.headers()['x-bugdrop-challenge'],
              capabilities,
            },
          });
        }
        if (req.method() === 'POST' && url.pathname === '/api/bugdrop-capability/v1/') {
          issued.push(req.postDataJSON());
          if (scenario === 'remove-owner')
            await page.evaluate(() => {
              const marker = Object.keys(localStorage).find(key =>
                key.startsWith('bugdrop:unresolved:v1:')
              );
              if (!marker) throw Error('Missing active recovery marker');
              localStorage.removeItem(marker);
            });
          if (scenario === 'revoke-during') await page.evaluate(() => principal.abort());
          if (scenario === 'change-during') revision++;
          if (scenario === 'hold-during')
            await page.evaluate(() => (window.hold = { ...bindings[0], phase: 'held' }));
          if (scenario === 'issuer-error') return route.abort();
          return route.fulfill({
            headers: { 'Cache-Control': 'no-store' },
            json: {
              schemaVersion: 1,
              token: 'synthetic',
              expiresAt: new Date(Date.now() + 240000).toISOString(),
            },
          });
        }
        if (req.method() === 'POST' && url.pathname === endpoint) {
          posts.push(req);
          if (scenario === 'lost') return route.abort();
          return route.fulfill({ json: { schemaVersion: 1, status: 'delivered', receiptId } });
        }
      }
      if (req.resourceType() !== 'stylesheet') unexpected.push(req.url());
      return route.abort();
    });
    if (scenario === 'visible-expiry') await page.clock.install();
    await page.goto(origin);
    await page.addScriptTag({ content: code });
    await page.evaluate(
      async ({ app, scenario }) => {
        window.principal = new AbortController();
        window.original = console.log;
        // WebKit does not expose Blob upload bytes on the routed request.
        // Observe just this synthetic report and pass the original arguments through.
        const send = window.fetch;
        window.fetch = function (url, init) {
          if (init?.body?.type === 'application/vnd.bugdrop.rich-report.v1')
            window.sent = init.body;
          return send.call(this, url, init);
        };
        window.bindings = [];
        window.client = SDK.init({
          applicationId: app,
          widgetUrl: location.origin + '/proxy/widget.js',
          richReports: {
            sessionProvider: () => ({
              signal: principal.signal,
              reportConsent: !window.withdrawn,
              rootAuthorization: window.hold,
            }),
          },
          [scenario === 'opt-in' ? 'tokenProviderWithMetadata' : 'tokenProvider'](
            binding,
            metadata
          ) {
            bindings.push(binding);
            if (bindings.length === 1) {
              if (!metadata && scenario !== 'generic') window.hold = { phase: 'held', ...binding };
              if (scenario === 'late') {
                window.hold = undefined;
                queueMicrotask(() => (window.hold = { phase: 'held', ...binding }));
              }
              if (scenario === 'wrong-hold') hold.submissionId = 'different';
              throw Error('Authorization unavailable');
            }
            const grant = window.hold;
            window.hold = undefined;
            if (
              !grant ||
              grant.phase !== 'armed' ||
              grant.submissionId !== binding.submissionId ||
              grant.payloadDigest !== binding.payloadDigest
            )
              throw Error('Unexpected retry');
            return issue(binding);
          },
        });
        await client.ready;
        document.querySelector('#arm').onclick = () => {
          if (window.hold) hold.phase = 'armed';
        };
        document.querySelector('#open').onclick = () => client.open();
        await client.open();
      },
      { app, scenario }
    );
    const host = page.locator('#bugdrop-managed-host');
    const title = host.locator('#title');
    const status = host.getByRole('status');
    const retry = host.locator('[data-action=retry]');
    const activate = async button => {
      if (mobile) await button.tap();
      else {
        await button.focus();
        await expect(button).toBeFocused();
        await page.keyboard.press('Enter');
      }
    };
    await title.fill('Held report');
    await host.locator('#description').fill('First version');
    if (scenario === 'deliver') {
      await host
        .locator('#attachment-upload')
        .setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: file });
      await expect(host.locator('.bd-upload-item')).toHaveCount(1);
      await host.locator('#send-console-logs').check();
      await page.waitForFunction(() => console.log !== original);
      await page.evaluate(() => console.log('Synthetic report'));
      await host.locator('#include-screenshot').check();
    }
    await host.locator('#submit-btn').click();
    if (scenario === 'deliver') {
      await host.locator('[data-action=capture]').click();
      await expect(host.locator('#annotation-canvas canvas')).toBeVisible({ timeout: 12000 });
      const review = host.locator('[data-action=review]');
      const small = await review.isVisible();
      if (small) await review.click();
      await host.locator(small ? '[data-action=send-reviewed]' : '[data-action=done]').click();
    }
    await expect(status).toBeVisible();
    assert.equal(await page.evaluate(() => bindings.length), 1);
    assert.equal(await page.evaluate(() => console.log === original), true);
    if (scenario === 'visible-expiry') {
      await expect(status).toContainText('Authorization paused');
      await page.clock.fastForward(31000);
      await expect(status).toContainText('no longer available');
      assert.deepEqual([issued.length, posts.length], [0, 0]);
      return;
    }
    if (mobile) await host.locator('.bd-close').tap();
    else await page.keyboard.press('Escape');
    await expect(host.getByRole('dialog')).toHaveCount(0);
    if (scenario === 'unarmed') {
      await activate(page.locator('#open'));
      await expect(status).toContainText('Authorization paused');
      await expect(retry).toHaveCount(0);
      await page.keyboard.press('Escape');
    }
    await activate(page.locator('#arm'));
    await page.evaluate(scenario => {
      if (scenario === 'wrong-id') hold.submissionId = 'other';
      if (scenario === 'wrong-digest') hold.payloadDigest = 'other';
      if (scenario === 'revoke') principal.abort();
      if (scenario === 'withdraw') window.withdrawn = true;
      if (scenario === 'visibility') document.dispatchEvent(new Event('visibilitychange'));
      if (scenario === 'pagehide') window.dispatchEvent(new PageTransitionEvent('pagehide'));
    }, scenario);
    if (scenario === 'expiry') {
      clockOffset = 31000;
      await page.clock.setFixedTime(new Date(Date.now() + clockOffset));
    }
    if (scenario === 'policy') revision++;
    if (scenario === 'principal')
      await page.evaluate(() => (window.principal = new AbortController()));
    const before = discoveries;
    await activate(page.locator('#open'));
    await expect(title.or(retry).or(status)).toBeVisible();
    assert.deepEqual([issued.length, posts.length], [0, 0]);
    if (scenario === 'expiry')
      assert.equal(discoveries, before, 'expired report must be dropped before policy refresh');
    if (
      [
        'generic',
        'opt-in',
        'principal',
        'policy',
        'wrong-hold',
        'wrong-id',
        'wrong-digest',
        'revoke',
        'withdraw',
        'visibility',
        'pagehide',
        'expiry',
        'late',
      ].includes(scenario)
    ) {
      await expect(retry).toHaveCount(0);
      assert.equal(await page.evaluate(() => bindings.length), 1);
      return;
    }
    await expect(retry).toBeVisible();
    await expect(title).toHaveCount(0);
    assert(discoveries > before);
    if (scenario === 'edited') {
      await page.evaluate(() => (hold.payloadDigest = 'changed'));
      await activate(retry);
      await expect(status).toContainText('blocked');
      assert.equal(await page.evaluate(() => bindings.length), 1);
      assert.deepEqual([issued.length, posts.length], [0, 0]);
      return;
    }
    if (scenario === 'cancel') await activate(host.locator('[data-action=cancel]'));
    else {
      if (scenario === 'rapid')
        await retry.evaluate(el => {
          el.click();
          el.click();
        });
      else await activate(retry);
      if (
        ['revoke-during', 'change-during', 'issuer-error', 'remove-owner', 'hold-during'].includes(
          scenario
        )
      ) {
        await expect(status).toContainText(scenario === 'issuer-error' ? 'unavailable' : 'blocked');
        assert.deepEqual([issued.length, posts.length], [1, 0]);
        await page.evaluate(() => client.close());
        await activate(page.locator('#open'));
        await expect(title.or(status)).toBeVisible();
        await expect(retry).toHaveCount(0);
        assert.equal(await page.evaluate(() => bindings.length), 2);
        return;
      }
      await expect(status).toContainText(
        scenario === 'lost' ? 'could not be confirmed' : receiptId
      );
      const bindings = await page.evaluate(() => bindings);
      assert.deepEqual(bindings, [bindings[0], bindings[0]]);
      assert.deepEqual(issued, [bindings[0]]);
      assert.equal(posts.length, 1);
      assert(discoveries >= before + 3);
      const bytes = Buffer.from(
        await page.evaluate(async () => Array.from(new Uint8Array(await sent.arrayBuffer())))
      );
      if (browser.browserType().name() === 'chromium')
        assert.deepEqual(posts[0].postDataBuffer(), bytes);
      const { content, report, data } = decode(bytes, issued, posts[0].headers());
      assert.equal(report.title, 'Held report');
      assert.equal(content.sections[1].text, 'First version');
      if (scenario === 'deliver') {
        assert.deepEqual(report.consent, {
          report: true,
          console: true,
          screenshot: true,
          attachments: true,
        });
        assert.deepEqual(content.logs, ['Synthetic report']);
        assert.equal(data.length, 2);
        assert.equal(data[0].subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
        assert.deepEqual(data[1], file);
      }
      await page.evaluate(() => client.close());
    }
    await activate(page.locator('#open'));
    if (scenario === 'lost') await expect(status).toContainText('could not be confirmed');
    else await expect(title).toHaveValue('');
    await expect(retry).toHaveCount(0);
    assert.equal(await page.evaluate(() => bindings.length), scenario === 'cancel' ? 1 : 2);
  } finally {
    await page.close();
    assert.deepEqual(unexpected, []);
  }
}

export async function verifyHeld(script, entries) {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      for (const width of [1440, 390]) {
        await checkHeld(browser, script, entries.root, width);
        console.log(engine.name(), width, 'held root retry passed');
      }
      if (engine === chromium) {
        for (const scenario of [
          'generic',
          'opt-in',
          'unarmed',
          'wrong-id',
          'wrong-digest',
          'wrong-hold',
          'late',
          'cancel',
          'principal',
          'policy',
          'edited',
          'expiry',
          'revoke',
          'withdraw',
          'pagehide',
          'visibility',
          'rapid',
          'lost',
          'change-during',
          'revoke-during',
          'issuer-error',
          'remove-owner',
          'visible-expiry',
          'hold-during',
        ]) {
          await checkHeld(
            browser,
            script,
            scenario === 'opt-in' ? entries['opt-in'] : entries.root,
            1440,
            scenario
          );
          console.log('held retry control', scenario, 'passed');
        }
      }
    } finally {
      await browser.close();
    }
  }
}
