import { test, expect, type Page } from '@playwright/test';

import type { RichWidgetAPI } from '../../src/widget/managed/rich-api';

declare const BugDrop: RichWidgetAPI;
declare let mounted: ReturnType<ReturnType<RichWidgetAPI['registerVariant']>['mount']>;
declare const principal: AbortController;
declare const sent: { title: string; logs: string[]; consoleConsent: boolean };
declare const originalLog: typeof console.log;
declare let consent: boolean;
declare let diagnosticCount: number;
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
  let revision = 7;
  let denyAt = 0;
  let waitForPost = false;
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
   window.originalLog = console.log;
   const nativeFetch=window.fetch.bind(window);
   window.fetch=async (url,options)=>{
     if(options?.body instanceof Blob){
       const bytes=await options.body.arrayBuffer();
       const end=4+new DataView(bytes).getUint32(0);
       const decode=(a,b)=>JSON.parse(new TextDecoder().decode(bytes.slice(a,b)));
       const manifest=decode(4,end);
       window.sent={title:manifest.title,consoleConsent:manifest.consent.console,logs:decode(end,end+manifest.parts[0].length).logs};
     }
     return nativeFetch(url,options);
   };
   window.principal = new AbortController();
   window.diagnosticCount = 0;
   window.sessionCheck = () => {
     if(location.hash === '#diagnostic' && ++window.diagnosticCount < 10) console.info('Checking consent');
     return {reportConsent:window.consent,signal:window.principal.signal};
   };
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
      if (queries === denyAt)
        return route.fulfill({ status: 403, json: { format: 'rich-v1', outcome: 'refused' } });
      if (delay) await waiting.promise;
      return route.fulfill({
        headers: { 'Cache-Control': 'no-store' },
        json: {
          applicationId: app,
          origin,
          challenge: req.headers()['x-bugdrop-challenge'],
          format: 'rich-v1',
          policyRevision: revision,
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
      if (waitForPost) await waiting.promise;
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
    holdPost: () => {
      waitForPost = true;
    },
    revoke: () => {
      revision++;
      waiting.resolve();
    },
    resume: () => waiting.resolve(),
    posts: () => posts,
    queries: () => queries,
    refuse: (n: number) => {
      denyAt = n;
    },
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

test('rich editor bounds inputs before losing the draft', async ({ page }) => {
  const { host } = await launch(page);
  await page.evaluate(() => BugDrop.open());
  const title = host.locator('#title'),
    description = host.locator('#description');
  await title.fill('a'.repeat(257));
  expect((await title.inputValue()).length).toBe(256);
  await expect(description).toHaveAttribute('maxlength', '65536');
  await description.fill('Correctable text');
  await title.fill('Invalid\u202e');
  await host.locator('#submit-btn').click();
  await expect(description).toHaveValue('Correctable text');
  await title.fill('Corrected');
  await host.locator('#submit-btn').click();
  await expect(host.getByRole('status')).toContainText(receiptId);
});
test('rich upload keeps the chooser and submission disabled while reading', async ({ page }) => {
  const fixture = await launch(page);
  await page.evaluate(() => BugDrop.open());
  const host = fixture.host;
  await host.locator('#title').fill('Files');
  fixture.delay();
  await host.locator('#attachment-upload').setInputFiles({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64'
    ),
  });
  await expect.poll(fixture.queries).toBe(2);
  const choose = host.locator('[data-action="choose-uploads"]');
  expect(await choose.isDisabled()).toBe(true);
  await expect(host.locator('#submit-btn')).toBeDisabled();
  fixture.resume();
  await expect(choose).toBeEnabled();
  await expect(host.locator('#submit-btn')).toBeEnabled();
});
test('rich console cap preserves Unicode boundaries', async ({ page }) => {
  const { host } = await launch(page);
  await page.evaluate(() => BugDrop.open());
  await host.locator('#title').fill('Unicode');
  await host.locator('#send-console-logs').check();
  await page.waitForFunction(() => originalLog !== console.log);
  await page.evaluate(() => console.log('界'.repeat(999) + '🐞'));
  await host.locator('#submit-btn').click();
  await expect(host.getByRole('status')).toContainText(receiptId);
  expect(await page.evaluate(() => sent.logs)).toEqual(['界'.repeat(999)]);
});
test('rich headless submit freezes the caller’s answers before discovery', async ({ page }) => {
  await launch(page);
  const title = await page.evaluate(async input => {
    const a = { answer: 'First' };
    const pending = BugDrop.registerVariant(input).submit(a);
    a.answer = 'Second';
    await pending;
    return sent.title;
  }, config);
  expect(title).toBe('Feedback First');
});

test('rich inline reset preserves the active POST', async ({ page }) => {
  const fixture = await launch(page);
  fixture.holdPost();
  await page.evaluate(async input => {
    mounted = BugDrop.registerVariant(input).mount(document.getElementById('a')!);
    await mounted.ready;
  }, config);
  await page.locator('#a input').fill('First');
  await page.locator('#a .bdv-submit').click();
  await expect.poll(fixture.posts).toBe(1);
  const same = await page.evaluate(() => {
    const initial = mounted.ready;
    mounted.reset();
    return mounted.ready === initial;
  });
  fixture.resume();
  expect(same).toBe(true);
  await expect(page.getByText('Your response was submitted.')).toBeVisible();
  expect(fixture.posts()).toBe(1);
});

test('rich variant interpolation respects the title boundary', async ({ page }) => {
  await launch(page);
  const result = await page.evaluate(
    input => BugDrop.registerVariant(input).submit({ answer: 'a'.repeat(246) + '🐞' }),
    config
  );
  expect(result).toEqual({ status: 'delivered', receiptId });
  expect(await page.evaluate(() => sent.title)).toBe('Feedback ' + 'a'.repeat(246));
});
test('rich flow renders a multiline answer as a single-line title', async ({ page }) => {
  const { posts } = await launch(page);
  await page.evaluate(() => {
    BugDrop.registerFlow({
      id: 'feedback',
      configVersion: 1,
      presentation: { kind: 'modal' },
      forms: [
        {
          id: 'form',
          title: 'Feedback',
          fields: [{ type: 'longText', id: 'note', label: 'Note', required: true }],
        },
      ],
      screens: [{ type: 'form', form: 'form', id: 'entry' }],
      issue: {
        title: 'Feedback {{form.note}}',
        sections: [{ heading: 'Note', answer: 'form.note' }],
      },
    }).open();
  });
  const flow = page.locator('[data-bugdrop-flow="feedback"]');
  await flow.getByRole('textbox').fill('First\nSecond');
  await flow.locator('.bdv-submit').click();
  await expect.poll(posts, { timeout: 2000 }).toBe(1);
  expect(await page.evaluate(() => sent.title)).toBe('Feedback First Second');
});
test('rich logs keep control characters out of the report and redact secrets', async ({ page }) => {
  const { host, posts } = await launch(page);
  await page.evaluate(() => BugDrop.open());
  await host.locator('#title').fill('Colors');
  await host.locator('#send-console-logs').check();
  await page.waitForFunction(() => originalLog !== console.log);
  await page.evaluate(() => console.warn('\u001b[33mwarning\u001b[0m token=example'));
  await host.locator('#submit-btn').click();
  await expect.poll(posts, { timeout: 2000 }).toBe(1);
  const logs = await page.evaluate(() => sent.logs);
  expect(logs).toEqual(['[redacted]']);
  expect(logs[0]).toContain('[redacted]');
  expect(logs[0]).not.toContain('\u001b');
  expect(logs[0]).not.toContain('example');
});
test('empty rich attachments leave the draft editable', async ({ page }) => {
  const { host, posts } = await launch(page);
  await page.evaluate(() => BugDrop.open());
  await host.locator('#title').fill('A report');
  await host
    .locator('#attachment-upload')
    .setInputFiles({ name: 'empty.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0) });
  await expect(host.locator('#attachment-error')).toBeVisible({ timeout: 2000 });
  await host.locator('#attachment-error button').click();
  await host.locator('#submit-btn').click();
  await expect(host.getByRole('dialog')).toContainText(receiptId);
  expect(posts()).toBe(1);
});

test('rich log bounds never leave a partial redaction or block the report', async ({ page }) => {
  const { host, posts } = await launch(page);
  await page.evaluate(() => BugDrop.open());
  await host.locator('#title').fill('Long warning');
  await host.locator('#send-console-logs').check();
  await page.waitForFunction(() => originalLog !== console.log);
  await page.evaluate(() => console.warn('a '.repeat(495) + 'token=abc'));
  await host.locator('#submit-btn').click();
  await expect.poll(posts, { timeout: 2000 }).toBe(1);
  expect(await page.evaluate(() => sent.logs)).toEqual(['[redacted]']);
});

test('rich log control separators cannot defeat redaction', async ({ page }) => {
  const { host, posts } = await launch(page);
  await page.evaluate(() => BugDrop.open());
  await host.locator('#title').fill('Long warning');
  await host.locator('#send-console-logs').check();
  await page.waitForFunction(() => originalLog !== console.log);
  await page.evaluate(() => console.warn('login' + String.fromCharCode(12) + 'token=abc123'));
  await host.locator('#submit-btn').click();
  await expect.poll(posts, { timeout: 2000 }).toBe(1);
  expect((await page.evaluate(() => sent.logs))[0]).not.toContain('abc123');
});

test('inline reset never reuses a previous principal’s answers or context', async ({ page }) => {
  await launch(page);
  await page.evaluate(async input => {
    mounted = BugDrop.registerVariant({
      ...input,
      issue: { title: 'Report {{answer}} {{context.owner}}' },
    }).mount(document.getElementById('a')!, {
      initialAnswers: { answer: 'Private' },
      context: { owner: 'First' },
    });
    await mounted.ready;
  }, config);
  await expect(page.locator('#a input')).toHaveValue('Private');
  await page.evaluate(async () => {
    principal.abort();
    Object.assign(window, { principal: new AbortController() });
    mounted.reset();
    await mounted.ready;
  });
  await expect(page.locator('#a input')).toHaveValue('', { timeout: 1000 });
  await page.locator('#a input').fill('Second');
  await page.locator('#a .bdv-submit').click();
  await expect(page.getByText('Your response was submitted.')).toBeVisible();
  expect(await page.evaluate(() => sent.title)).toBe('Report Second');
});

test('inline confirmation removes submitted fields before account changes', async ({ page }) => {
  await launch(page);
  await page.evaluate(async input => {
    mounted = BugDrop.registerVariant(input).mount(document.getElementById('a')!);
    await mounted.ready;
  }, config);
  await page.locator('#a input').fill('Private');
  await page.locator('#a .bdv-submit').click();
  await expect(page.getByText('Your response was submitted.')).toBeVisible();
  await page.evaluate(() => principal.abort());
  await expect(page.locator('#a input')).toHaveCount(0, { timeout: 1000 });
});

test('rich logs with hidden boundaries never expose colored secrets', async ({ page }) => {
  const { host } = await launch(page);
  await page.evaluate(() => BugDrop.open());
  await host.locator('#title').fill('Colored logs');
  await host.locator('#send-console-logs').check();
  await page.waitForFunction(() => originalLog !== console.log);
  await page.evaluate(() => console.warn('\u001b[33mtoken=example\u001b[0m'));
  await host.locator('#submit-btn').click();
  await expect(host.getByRole('status')).toContainText(receiptId);
  expect(await page.evaluate(() => sent.logs)).toEqual(['[redacted]']);
});
test('consent callback diagnostics never recurse into rich capture', async ({ page }) => {
  const { host } = await launch(page);
  await page.evaluate(() => BugDrop.open());
  await host.locator('#title').fill('Diagnostics');
  await host.locator('#send-console-logs').check();
  await page.waitForFunction(() => originalLog !== console.log);
  const calls = await page.evaluate(() => {
    diagnosticCount = 0;
    location.hash = 'diagnostic';
    console.warn('Public message');
    return diagnosticCount;
  });
  expect(calls).toBe(1);
  await host.locator('#submit-btn').click();
  await expect(host.getByRole('status')).toContainText(receiptId);
  expect(await page.evaluate(() => sent.logs)).toEqual(['Public message']);
});

test('rich capture excludes substitutions and multi-argument values', async ({ page }) => {
  const { host } = await launch(page);
  await page.evaluate(() => BugDrop.open());
  await host.locator('#title').fill('Format strings');
  await host.locator('#send-console-logs').check();
  await page.waitForFunction(() => originalLog !== console.log);
  await page.evaluate(() => {
    console.warn('token=%s', 'synthetic');
    console.info('token:', 'example');
    console.log('Public message');
  });
  await host.locator('#submit-btn').click();
  await expect(host.getByRole('status')).toContainText(receiptId);
  expect(await page.evaluate(() => sent.logs)).toEqual([
    '[redacted]',
    '[redacted]',
    'Public message',
  ]);
});

test('another session’s consent callback is excluded from active capture', async ({ page }) => {
  const { host } = await launch(page);
  await page.evaluate(() => BugDrop.open());
  await host.locator('#title').fill('Concurrent forms');
  await host.locator('#send-console-logs').check();
  await page.waitForFunction(() => originalLog !== console.log);
  await page.evaluate(async input => {
    location.hash = 'diagnostic';
    const handle = BugDrop.registerVariant(input).mount(document.getElementById('a')!);
    await handle.ready;
    handle.unmount();
    console.warn('Public message');
  }, config);
  await host.locator('#submit-btn').click();
  await expect(host.getByRole('status')).toContainText(receiptId);
  expect(await page.evaluate(() => sent.logs)).toEqual(['Public message']);
});

test('unchecking logs cannot suppress a pending policy revocation', async ({ page }) => {
  const fixture = await launch(page);
  await page.evaluate(() => BugDrop.open());
  const host = fixture.host;
  await host.locator('#title').fill('Draft');
  const logs = host.locator('#send-console-logs');
  fixture.delay();
  await logs.check();
  await expect.poll(fixture.queries).toBe(2);
  await logs.uncheck();
  fixture.revoke();
  await expect(host.locator('#title')).toHaveCount(0, { timeout: 2000 });
  await expect(host.getByRole('status')).toBeVisible();
  expect(await page.evaluate(() => originalLog === console.log)).toBe(true);
  expect(fixture.posts()).toBe(0);
});

test('delayed flow attachments respect the latest console choice', async ({ page }) => {
  const fixture = await launch(page);
  await page.evaluate(() => {
    BugDrop.registerFlow({
      id: 'evidence',
      configVersion: 1,
      presentation: { kind: 'modal' },
      forms: [
        {
          id: 'form',
          title: 'Files',
          fields: [
            { type: 'checkbox', id: 'logs', label: 'Share logs' },
            { type: 'attachments', id: 'files', label: 'Upload' },
          ],
        },
      ],
      screens: [{ type: 'form', form: 'form', id: 'entry' }],
      issue: { title: 'Report' },
      evidence: { sendConsoleLogs: 'form.logs', attachments: 'form.files' },
    }).open();
  });
  const flow = page.locator('[data-bugdrop-flow="evidence"]');
  const logs = flow.getByRole('checkbox');
  await logs.check();
  await page.waitForFunction(() => originalLog !== console.log);
  await page.evaluate(() => console.log('Withdrawn'));
  fixture.delay();
  await flow.locator('input[type=file]').setInputFiles({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64'
    ),
  });
  await expect.poll(fixture.queries).toBe(3);
  await flow.locator('.bdv-submit').click();
  await logs.uncheck();
  fixture.resume();
  await expect.poll(fixture.posts).toBe(1);
  expect(await page.evaluate(() => sent.logs)).toEqual([]);
  expect(await page.evaluate(() => sent.consoleConsent)).toBe(false);
});

test('rich capture never forwards a partially redacted authorization line', async ({ page }) => {
  const { host } = await launch(page);
  await page.evaluate(() => BugDrop.open());
  await host.locator('#title').fill('Auth header');
  await host.locator('#send-console-logs').check();
  await page.waitForFunction(() => originalLog !== console.log);
  await page.evaluate(() => {
    console.warn(
      JSON.stringify({ headers: 'Accept: text/plain\r\nAuthorization: Basic syntheticTail' })
    );
    console.warn(String([...new Headers({ Authorization: 'Basic syntheticTail' })]));
    console.warn('Authorization: Basic synthetic');
    console.warn('https://example.test/app.js?Authorization%3DBasic%20syntheticTail');
    console.warn('["Authorization","Basic syntheticTail"]');
    console.warn('Authorization: [redacted] synthetic');
    console.warn('token=sample extra words');
    console.warn('Public message');
  });
  await host.locator('#submit-btn').click();
  await expect(host.getByRole('status')).toContainText(receiptId);
  expect(await page.evaluate(() => sent.logs)).toEqual([
    '[redacted]',
    '[redacted]',
    '[redacted]',
    '[redacted]',
    '[redacted]',
    '[redacted]',
    '[redacted]',
    'Public message',
  ]);
});

test('denied modal attempts never read host answers', async ({ page }) => {
  const fixture = await launch(page);
  const observed = await page.evaluate(async input => {
    const variant = BugDrop.registerVariant({ ...input, presentation: { kind: 'modal' } });
    const flow = BugDrop.registerFlow({
      id: 'answers',
      configVersion: 1,
      presentation: { kind: 'modal' },
      forms: [
        {
          id: 'form',
          title: 'Feedback',
          fields: [{ id: 'detail', type: 'shortText', label: 'Details' }],
        },
      ],
      screens: [{ type: 'form', id: 'entry', form: 'form' }],
      issue: { title: 'Report' },
    });
    consent = false;
    let reads = 0;
    const options = {
      get initialAnswers() {
        reads++;
        return {};
      },
    };
    const first = await variant.open(options).result;
    BugDrop.close();
    const second = await flow.open(options).result;
    return { reads, first: first.status, second: second.status };
  }, config);
  expect(observed).toEqual({ reads: 0, first: 'blocked', second: 'blocked' });
  expect(fixture.queries()).toBe(0);
  expect(fixture.posts()).toBe(0);
});

test('rejected flow options preserve an existing rich draft', async ({ page }) => {
  const fixture = await launch(page);
  await page.evaluate(input => {
    BugDrop.registerVariant({ ...input, presentation: { kind: 'modal' } }).open();
  }, config);
  const answer = page.getByRole('textbox');
  await answer.fill('Unsent');
  const message = await page.evaluate(() => {
    const flow = BugDrop.registerFlow({
      id: 'photo',
      configVersion: 1,
      presentation: { kind: 'modal' },
      forms: [
        {
          id: 'form',
          title: 'Files',
          fields: [{ type: 'attachments', id: 'files', label: 'Upload' }],
        },
      ],
      screens: [{ type: 'form', form: 'form', id: 'entry' }],
      issue: { title: 'Report' },
      evidence: { attachments: 'form.files' },
    });
    try {
      flow.open({ initialAnswers: { 'form.files': [] } });
    } catch (e) {
      return String(e);
    }
    return '';
  });
  expect(message).toContain('explicit user choice');
  await expect(answer).toHaveValue('Unsent', { timeout: 1000 });
  expect(fixture.posts()).toBe(0);
});
for (const check of [3, 4]) {
  test('policy refusal stays blocked during submission check ' + check, async ({ page }) => {
    const fixture = await launch(page);
    fixture.refuse(check);
    const pending = page.evaluate(
      input => BugDrop.registerVariant({ ...input, presentation: { kind: 'modal' } }).open().result,
      config
    );
    await page.getByRole('textbox').fill('Feedback');
    await page.locator('.bdv-submit').click();
    expect((await pending).status).toBe('blocked');
    expect(fixture.queries()).toBe(check);
    expect(fixture.posts()).toBe(0);
  });
}

test('rejected variant options preserve an existing rich draft', async ({ page }) => {
  const fixture = await launch(page);
  await page.evaluate(input => {
    BugDrop.registerVariant({ ...input, presentation: { kind: 'modal' } }).open();
  }, config);
  const answer = page.getByRole('textbox');
  await answer.fill('Unsent');
  const message = await page.evaluate(input => {
    const other = BugDrop.registerVariant({
      ...input,
      id: 'another',
      presentation: { kind: 'modal' },
    });
    try {
      other.open({ initialAnswers: { unknown: 'value' } });
    } catch (e) {
      return String(e);
    }
    return '';
  }, config);
  expect(message).toContain('Unknown BugDrop variant answer');
  await expect(answer).toHaveValue('Unsent');
  expect(fixture.posts()).toBe(0);
});

test('a denied reopen replaces the previous confirmation with one usable status', async ({
  page,
}) => {
  const fixture = await launch(page);
  const variant = await page.evaluateHandle(
    input => BugDrop.registerVariant({ ...input, presentation: { kind: 'modal' } }),
    config
  );
  const result = variant.evaluate(v => v.open().result);
  await page.getByRole('textbox').fill('Unsent');
  await page.locator('.bdv-submit').click();
  expect((await result).status).toBe('submitted');
  await expect(page.getByText('Your response was submitted.')).toBeVisible();
  const next = await variant.evaluate(v => {
    principal.abort();
    return v.open().result;
  });
  expect(next.status).toBe('blocked');
  await expect(page.locator('[data-bugdrop-instance]')).toHaveCount(0);
  await fixture.host.locator('.bd-close').click();
  await expect(fixture.host.getByRole('dialog')).toHaveCount(0);
  expect(fixture.posts()).toBe(1);
});
for (const kind of ['flow', 'variant']) {
  test('closing after dispatch keeps the recovery lock for ' + kind, async ({ page }) => {
    const fixture = await launch(page);
    fixture.holdPost();
    const handle = await page.evaluateHandle(
      ({ kind, config }) =>
        kind === 'flow'
          ? BugDrop.registerFlow({
              id: 'feedback',
              configVersion: 1,
              presentation: { kind: 'modal' },
              forms: [{ id: 'form', title: 'Feedback', fields: config.fields }],
              screens: [{ type: 'form', form: 'form', id: 'entry' }],
              issue: { title: 'Report' },
            }).open()
          : BugDrop.registerVariant({ ...config, presentation: { kind: 'modal' } }).open(),
      { kind, config }
    );
    await page.getByRole('textbox').fill('Sent');
    await page.locator('.bdv-submit').click();
    await expect.poll(fixture.posts).toBe(1);
    const outcome = await handle.evaluate(h => {
      h.close();
      return h.result;
    });
    fixture.resume();
    expect(outcome.status).toBe('closed');
    const next = await page.evaluate(
      input =>
        BugDrop.registerVariant({
          ...input,
          id: 'replacement',
          presentation: { kind: 'modal' },
        }).open().result,
      config
    );
    expect(next.status).toBe('unresolved');
    expect(fixture.posts()).toBe(1);
  });
}

test('rich confirmation keeps Tab and Escape inside the modal after delivery', async ({ page }) => {
  const fixture = await launch(page);
  const submitted = page.evaluate(
    input => BugDrop.registerVariant({ ...input, presentation: { kind: 'modal' } }).open().result,
    config
  );
  await page.getByRole('textbox').fill('Feedback');
  await page.locator('.bdv-submit').click();
  expect((await submitted).status).toBe('submitted');
  await expect(page.locator('.bdv-success')).toBeFocused();
  const close = page.locator('.bdv-close');
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(close).toHaveCount(0);
  expect(fixture.posts()).toBe(1);
});
