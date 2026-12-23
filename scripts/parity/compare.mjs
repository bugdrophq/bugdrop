import assert from 'node:assert/strict';
import { chromium, firefox, webkit, expect } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const [before, after, out] = process.argv.slice(2);
assert(
  before && after && out,
  'Provide original widget.js, candidate widget.js and screenshot directory'
);
mkdirSync(out, { recursive: true });
const hash = data => createHash('sha256').update(data).digest('hex');
const origin = 'https://bugdrop.localhost';
const bundles = [before, after].map(path => readFileSync(path));
for (const bytes of bundles)
  console.log({ digest: hash(bytes), bytes: bytes.length, gzip: gzipSync(bytes).length });

async function sample(browser, width, height, index) {
  const mobile = width < 1000;
  const auth = width !== 390;
  const id = browser.browserType().name() + '-' + width;
  const page = await browser.newPage({
    viewport: { width, height },
    hasTouch: mobile,
    colorScheme: width === 320 || width === 430 ? 'dark' : 'light',
    reducedMotion: mobile ? 'reduce' : 'no-preference',
    serviceWorkers: 'block',
  });
  page.setDefaultTimeout(5000);
  const requests = [],
    posts = [],
    shots = [];
  async function capture(name) {
    const path = join(out, id + '-' + name + '-' + index + '.png');
    const screenshot = () => page.screenshot({ path, animations: 'disabled', caret: 'hide' });
    await page.mouse.move(0, 0);
    let previous;
    await expect
      .poll(
        async () => {
          const current = hash(await screenshot());
          const stable = previous === current;
          previous = current;
          return stable;
        },
        { intervals: [250] }
      )
      .toBe(true);
    shots.push(previous);
  }
  let blocked = true;
  try {
    const start = performance.now();
    await page.clock.setFixedTime(new Date('2026-01-01T00:00:00Z'));
    await page.route('**/*', async route => {
      const req = route.request(),
        url = new URL(req.url());
      requests.push([req.method(), req.url(), req.headers().authorization, req.postData()]);
      if (url.origin !== origin) return route.abort();
      const path = url.pathname;
      if (path === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: `<!DOCTYPE html><html lang="${mobile ? 'de' : 'en'}"><body style="height:200vh"><main id="slot"></main>
    <script>window.token=()=>'synthetic';window.ready=0;addEventListener('bugdrop:ready',()=>ready++)</script>
    <script src="/widget.js" data-repo="example/project" data-font="inherit" data-welcome="never" data-show-issue-link="never" data-app-version="1.2.3" ${auth ? 'data-auth-token-provider="token"' : ''}></script>
    <script>window.sync=ready===1&&typeof BugDrop.registerFlow==='function'</script></body></html>`,
        });
      if (path === '/widget.js')
        return route.fulfill({ body: bundles[index], contentType: 'application/javascript' });
      if (path === '/api/check/example/project') {
        if (blocked) return route.abort();
        await new Promise(resolve => setTimeout(resolve, 60));
        return route.fulfill({ json: { installed: true } });
      }
      if (path === '/api/health')
        return route.fulfill({
          json: { status: 'ok', capabilities: { appVersionMetadata: true } },
        });
      if (path === '/api/feedback') {
        posts.push(req.postDataJSON());
        return route.fulfill({
          json: {
            success: true,
            issueNumber: 7,
            issueUrl: 'https://github.com/example/project/issues/7',
            isPublic: false,
          },
        });
      }
      return route.abort();
    });
    await page.goto(origin + '/?private=sentinel#secret');
    const startup = Math.round(performance.now() - start);
    assert(await page.evaluate(() => window.sync));
    if (width === 1280)
      await page.evaluate(() => {
        document.documentElement.style.zoom = '125%';
      });
    const host = page.locator('#bugdrop-host');
    const dialog = host.getByRole('dialog');
    await page.evaluate(() => {
      scrollTo(0, 200);
      BugDrop.open();
      BugDrop.open();
    });
    await expect(dialog).toBeVisible();
    assert.equal(posts.length, 0);
    blocked = false;
    await page.evaluate(() => {
      BugDrop.close();
      BugDrop.open();
      BugDrop.close();
    });
    await page.waitForTimeout(100);
    await expect(dialog).toBeHidden();
    const launcher = host.locator('.bd-trigger');
    if (mobile) await launcher.tap();
    else {
      await launcher.focus();
      await page.keyboard.press('Enter');
    }
    const title = host.locator('#title');
    await expect(title).toBeFocused();
    await expect(dialog).toHaveAccessibleName(/.+/);
    await title.fill('Synthetic feedback');
    await page.keyboard.press('Tab');
    await expect(host.locator('#description')).toBeFocused();
    await host.locator('#description').fill('Details');
    await host.locator('#include-screenshot').uncheck();
    const submit = host.locator('#submit-btn');
    await submit.focus();
    await submit.scrollIntoViewIfNeeded();
    await expect(submit).toBeInViewport();
    await capture('default');
    await submit.click();
    await expect.poll(() => posts.length).toBe(1);
    const confirmation = host.locator('.bd-success-issue');
    await expect(confirmation).toBeVisible();
    await expect(confirmation).toHaveText(
      mobile
        ? 'Ihr Feedback wurde erfolgreich gesendet.'
        : 'Your feedback has been submitted successfully.'
    );
    await expect(host.locator('.bd-issue-link, a[href*="/issues/"]')).toHaveCount(0);
    await capture('confirmation');
    await host.locator('[data-action="done"]').click();
    await expect(dialog).toBeHidden();
    const handles = await page.evaluate(async () => {
      const field = { id: 'note', type: 'shortText', label: 'Note', required: true };
      const flow = {
        id: 'help',
        configVersion: 1,
        forms: [{ id: 'form', title: 'Help', fields: [field] }],
        screens: [{ type: 'form', id: 'screen', form: 'form' }],
        presentation: { kind: 'modal' },
        issue: {
          title: 'Help',
          sections: [{ heading: 'Quote', answer: 'form.note', format: 'quote' }],
        },
      };
      try {
        BugDrop.registerFlow({
          ...flow,
          id: 'denied',
          issue: {
            ...flow.issue,
            sections: [{ ...flow.issue.sections[0], when: { context: 'consent', equals: true } }],
          },
        });
        throw Error('accepted unsupported condition');
      } catch (error) {
        if (!error.message.includes('unknown key when')) throw error;
      }
      const inline = BugDrop.registerVariant({
        id: 'inline',
        presentation: { kind: 'inline' },
        content: { title: 'Inline' },
        fields: [field],
        issue: { title: 'Review' },
      });
      const mounted = inline.mount(document.querySelector('#slot'));
      mounted.reset();
      mounted.unmount();
      if (document.querySelector('#slot').childElementCount) throw Error('leaked mount');
      const result = await inline.submit({ note: 'Note' }, { submissionId: 'sample' });
      const handle = BugDrop.registerFlow(flow);
      window.opened = handle.open();
      window.opened.result.then(result => (window.flowStatus = result.status));
      return [inline, mounted, result, handle, window.opened].map(value =>
        Object.keys(value).sort()
      );
    });
    assert.deepEqual(handles, [
      ['id', 'mount', 'open', 'submit'],
      ['instanceId', 'reset', 'unmount'],
      ['isPublic', 'issueNumber', 'issueUrl'],
      ['id', 'open'],
      ['close', 'instanceId', 'result'],
    ]);
    const flow = page.locator('[data-bugdrop-flow="help"]');
    await flow.getByRole('textbox').fill('A reply');
    await capture('flow');
    await page.keyboard.press('Tab');
    await flow.locator('.bdv-submit').click();
    await expect.poll(() => page.evaluate(() => window.flowStatus)).toBe('submitted');
    assert.equal(posts.length, 3);
    assert.equal(posts[2].description, '## Quote\n\n> A reply');
    for (const post of posts) {
      assert.equal(post.metadata.url, origin + '/');
      assert.equal(post.metadata.appVersion, '1.2.3');
      assert(!JSON.stringify(post).includes('sentinel'));
    }
    for (const [method, target, header] of requests) {
      const url = new URL(target);
      assert.equal(url.origin, origin);
      if (url.pathname !== '/') assert.equal(url.search, '');
      if (method === 'POST') assert.equal(url.pathname, '/api/feedback');
      if (url.pathname.startsWith('/api/') && url.pathname !== '/api/health')
        assert.equal(header, auth ? 'Bearer synthetic' : undefined);
    }
    console.log(id, index, { startup, requests: requests.length, posts: posts.length, shots });
    return { posts, requests, shots };
  } catch (error) {
    console.log('Observed requests', requests.length);
    throw error;
  } finally {
    await page.close();
  }
}

for (const engine of [webkit, chromium, firefox]) {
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
      const original = await sample(browser, width, height, 0);
      const current = await sample(browser, width, height, 1);
      assert.deepEqual(current, original);
    }
  } finally {
    await browser.close();
  }
}
