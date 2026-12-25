import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { compareView, formView, waitForPaint } from './visual.mjs';
import { build } from 'esbuild';
import { chromium, firefox, webkit, expect } from '@playwright/test';

const origin = 'https://bugdrop.localhost';
const app = '40000000-0000-4000-8000-000000000001';
const receiptId = '40000000-0000-4000-8000-000000000002';
const endpoint = '/v1/rich-reports/' + app;
const hash = bytes => createHash('sha256').update(bytes).digest('base64url');
const title = 'Saved report';
const description = 'First step\n\nSecond step 🐞';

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

// Browser transport fixtures only. No media decoder or upload service is involved.
const files = capabilities.mediaTypes.map((mimeType, index) => ({
  name: [
    'shot.png',
    'sample.jpg',
    'icon.gif',
    'review.webp',
    'notes.pdf',
    'clip.mp4',
    'clip.webm',
    'clip.mov',
  ][index],
  mimeType,
  buffer: Buffer.from('Synthetic ' + mimeType),
}));

export async function bundle(directory, entry) {
  const opt = entry === 'opt-in';
  const { outputFiles } = await build({
    stdin: {
      resolveDir: directory,
      contents: `import { ${opt ? 'BugDropOptIn' : 'BugDrop'} as sdk } from '@bugdrophq/bugdrop${opt ? '/opt-in' : ''}'; window.SDK = sdk;
        ${opt ? '' : "import { createAnonymousTokenProvider } from '@bugdrophq/bugdrop'; window.issue = createAnonymousTokenProvider();"}`,
    },
    bundle: true,
    platform: 'browser',
    write: false,
  });
  return outputFiles[0].text;
}

// Compare the Issue fields, retaining the attachment bytes and redacted messages.
// Rich delivery has a receipt instead of an Issue URL and omits classic device metadata.
function issue(bytes, bindings, headers, rich) {
  if (!rich) {
    const body = JSON.parse(bytes);
    assert.equal(body.screenshot, null);
    assert.equal(body.repo, 'example/project');
    assert.equal(body.metadata.url, origin + '/');
    return {
      title: body.title,
      category: body.category,
      description: body.description,
      attachments: body.attachments,
      logs: body.consoleLogs.map(line => line.message),
    };
  }
  const { report, content, data } = decode(bytes, bindings, headers);
  assert.deepEqual(report.consent, {
    report: true,
    console: true,
    attachments: true,
    screenshot: false,
  });

  const { sections, logs } = content;
  assert.deepEqual(
    sections.map(item => item.label),
    ['Category', 'Description']
  );

  return {
    title: report.title,
    category: sections[0].text,
    description: sections[1].text,
    logs,
    attachments: data.map((file, i) => {
      const { kind, name, type } = report.parts[i + 1];
      assert.equal(kind, 'attachment');
      return {
        name,
        type,
        size: file.length,
        dataUrl: 'data:' + type + ';base64,' + file.toString('base64'),
      };
    }),
  };
}
function decode(bytes, bindings, headers) {
  const size = bytes.readUInt32BE();
  const manifest = bytes.subarray(4, 4 + size);
  const report = JSON.parse(manifest);
  assert.deepEqual(bindings, [
    { submissionId: report.submissionId, payloadDigest: hash(manifest) },
  ]);
  assert.equal(headers.authorization, 'Bearer synthetic');
  assert.equal(headers['x-bugdrop-submission-id'], report.submissionId);
  assert.equal(report.applicationId, app);
  assert.equal(report.origin, origin);
  assert.equal(report.policyRevision, 7);
  assert.equal(report.appVersion, null);
  let offset = 4 + size;
  const [content, ...data] = report.parts.map(part => {
    const data = bytes.subarray(offset, offset + part.length);
    assert.equal(hash(data), part.digest);
    offset += part.length;
    return data;
  });
  assert.equal(offset, bytes.length);
  return { report, content: JSON.parse(content), data };
}
// Synthetic rating and conditional quote. A screen condition is supported.
// Applying one to an Issue section must still fail at registration.
async function studio(page, posts, rich) {
  await page.evaluate(async () => {
    await client.close();
    const config = {
      configVersion: 1,
      id: 'studio',
      presentation: { kind: 'modal' },
      forms: [
        {
          id: 'review',
          title: 'Studio',
          fields: [{ id: 'score', type: 'rating', label: 'Score', required: true }],
        },
        {
          id: 'quote',
          title: 'Share a few words',
          fields: [{ id: 'reply', type: 'longText', label: 'Quote' }],
        },
      ],
      screens: [
        { id: 'first', type: 'form', form: 'review' },
        { id: 'last', type: 'form', form: 'quote', when: { answer: 'review.score', equals: 5 } },
      ],
      issue: {
        title: 'Studio review',
        sections: [
          { heading: 'Rating', answer: 'review.score', format: 'stars' },
          { heading: 'Quote', answer: 'quote.reply', format: 'quote', omitWhenEmpty: true },
        ],
      },
    };
    const bad = structuredClone(config);
    bad.id = 'unsupported';
    bad.issue.sections[1].when = config.screens[1].when;
    try {
      client.registerFlow(bad);
      throw Error('Accepted a conditional Issue section');
    } catch (error) {
      if (!error.message.includes('unknown key when')) throw error;
    }
    window.review = client.registerFlow(config).open();
  });
  const form = page.locator('[data-bugdrop-flow="studio"]');
  await form.getByRole('radio', { name: '5 stars' }).click();
  await form.getByRole('button', { name: 'Continue' }).click();
  await form.getByRole('textbox').fill('First line\nSecond line');
  await form.locator('.bdv-submit').click();
  await expect.poll(() => posts.length).toBe(2);
  assert.equal(await page.evaluate(async () => (await review.result).status), 'submitted');
  const bytes = posts[1].postDataBuffer();
  const rating = '★★★★★ (5/5)',
    quote = '> First line\n> Second line';
  if (rich) {
    const { report, content } = decode(
      bytes,
      await page.evaluate(() => bindings.slice(1)),
      posts[1].headers()
    );
    assert.equal(report.title, 'Studio review');
    assert.deepEqual(report.consent, {
      report: true,
      console: false,
      screenshot: false,
      attachments: false,
    });
    assert.equal(report.parts.length, 1);
    assert.deepEqual(content, {
      logs: [],
      sections: [
        { label: 'Rating', text: rating },
        { label: 'Quote', text: quote },
      ],
    });
  } else {
    const body = JSON.parse(bytes);
    assert.equal(body.title, 'Studio review');
    assert.equal(body.description, '## Rating\n\n' + rating + '\n\n## Quote\n\n' + quote);
  }
  assert.equal(posts.length, 2);
}
async function exercise(browser, viewport, entry, code, bytes, out, group = 0) {
  const rich = entry !== 'classic';
  const page = await browser.newPage({
    viewport,
    hasTouch: viewport.width < 1000,
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  });
  const requests = [],
    posts = [],
    unexpected = [];
  const id =
    browser.browserType().name() + '-' + viewport.width + '-' + entry + (group ? '-files' : '');
  try {
    await page.route('**/*', route => {
      const req = route.request(),
        url = new URL(req.url());
      const path = url.pathname;
      if (url.origin === origin) {
        if (path === '/')
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><body></body></html>',
          });
        if (path === '/proxy/widget.js') {
          requests.push(req.url());
          return route.fulfill({ contentType: 'application/javascript', body: bytes });
        }
        if (!rich && path === '/proxy/api/check/example/project')
          return route.fulfill({ json: { installed: true } });
        if (rich && path === endpoint + '/policy' && req.method() === 'GET')
          return route.fulfill({
            headers: { 'Cache-Control': 'no-store' },
            json: {
              format: 'rich-v1',
              applicationId: app,
              origin,
              policyRevision: 7,
              expiresAt: Date.now() + 29000,
              challenge: req.headers()['x-bugdrop-challenge'],
              capabilities,
            },
          });
        if (req.method() === 'POST' && path === (rich ? endpoint : '/proxy/api/feedback')) {
          posts.push(req);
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
      }
      if (req.resourceType() !== 'stylesheet') unexpected.push(req.url());
      return route.abort();
    });
    await page.goto(origin + '/?private=sentinel');
    if (code) await page.addScriptTag({ content: code });
    await page.evaluate(
      async ({ entry, app }) => {
        const signal = new AbortController().signal;
        window.session = () => ({ signal, reportConsent: true });
        window.bindings = [];
        window.authorize = binding => {
          bindings.push(binding);
          return 'synthetic';
        };
        window.original = console.log;
        const widgetUrl = location.origin + '/proxy/widget.js';
        if (window.SDK) {
          const opt = entry === 'opt-in';
          window.client = SDK.init({
            applicationId: app,
            widgetUrl,
            richReports: { sessionProvider: session },
            [opt ? 'tokenProviderWithMetadata' : 'tokenProvider'](binding, metadata) {
              if (opt !== !!metadata) throw Error('Incorrect provider');
              return {
                schemaVersion: 1,
                token: authorize(binding),
                expiresAt: new Date(Date.now() + 240000).toISOString(),
              };
            },
          });
          await client.ready;
        } else {
          const script = document.createElement('script');
          script.src = widgetUrl;
          Object.assign(
            script.dataset,
            entry === 'classic'
              ? {
                  repo: 'example/project',
                  welcome: 'never',
                  font: 'system-ui',
                  showIssueLink: 'never',
                }
              : {
                  contractVersion: '2',
                  applicationId: app,
                  authTokenProvider: 'authorize',
                  sessionProvider: 'session',
                }
          );
          script.addEventListener('bugdrop:rich-ready', e => {
            if (e.detail === 'rich-v1') e.preventDefault();
          });
          await new Promise((resolve, reject) => {
            script.onload = resolve;
            script.onerror = reject;
            document.head.append(script);
          });
          window.client = BugDrop;
        }
        await client.open();
      },
      { entry, app }
    );
    const host = page.locator(rich ? '#bugdrop-managed-host' : '#bugdrop-host');
    const dialog = host.getByRole('dialog');
    await expect(dialog).toHaveAccessibleName(/.+/);
    await expect(host.locator('#title')).toBeFocused();
    await waitForPaint(host);
    await host.locator('#title').fill(title);
    await host.locator('#description').fill(description);
    await waitForPaint(host);
    await host.locator('#include-screenshot').uncheck();
    await host.locator('#title').focus();
    await expect(host.locator('#title')).toHaveValue(title);
    await expect(host.locator('#description')).toHaveValue(description);
    await expect(host.locator('#include-screenshot')).not.toBeChecked();
    const visual = await formView(page, host, id, out);
    if (browser.browserType().name() === 'chromium' && viewport.width === 1280) {
      const batch = files.slice(group * 4, group * 4 + 4);
      await host.locator('#attachment-upload').setInputFiles(batch);
      await expect(host.locator('.bd-upload-item')).toHaveCount(batch.length);
      await host.locator('#send-console-logs').check();
      await page.waitForFunction(() => console.log !== original);
      await page.evaluate(() => console.log('token=synthetic'));
      await host.locator('#submit-btn').click();
      if (rich) await expect(dialog).toContainText(receiptId);
      else await expect(host.locator('.bd-success-issue')).toBeVisible();
      assert.equal(posts.length, 1);
      const data = posts[0].postDataBuffer();
      const report = issue(data, await page.evaluate(() => bindings), posts[0].headers(), rich);
      assert.deepEqual(report, {
        title,
        description,
        category: 'bug',
        logs: ['token=[redacted]'],
        attachments: batch.map(({ name, mimeType, buffer }) => ({
          name,
          type: mimeType,
          size: buffer.length,
          dataUrl: 'data:' + mimeType + ';base64,' + buffer.toString('base64'),
        })),
      });
      if (!group) await studio(page, posts, rich);
    }
    assert.deepEqual(requests, [origin + '/proxy/widget.js']);
    assert.deepEqual(unexpected, []);
    console.log('Compared', id, hash(visual.image));
    return visual;
  } finally {
    await page.close();
  }
}

export async function compareEntries(script, directory, out) {
  const bytes = readFileSync(script);
  const root = await bundle(directory, 'root'),
    opt = await bundle(directory, 'opt-in');
  for (const engine of [chromium, webkit, firefox]) {
    const browser = await engine.launch();
    try {
      for (const [width, height] of [
        [1280, 900],
        [320, 568],
        [390, 844],
        [430, 932],
        [844, 390],
      ]) {
        if (engine === firefox && width !== 1280) continue;
        const check = (entry, code, group = 0) =>
          exercise(browser, { width, height }, entry, code, bytes, out, group);
        if (engine === chromium && width === 1280) {
          await check('classic');
          await check('classic', undefined, 1);
          const files = await check('direct', undefined, 1);
          await compareView(browser, out, files, await check('root', root, 1));
          await compareView(browser, out, files, await check('opt-in', opt, 1));
        }
        const tag = await check('direct');
        await compareView(browser, out, tag, await check('root', root));
        await compareView(browser, out, tag, await check('opt-in', opt));
      }
    } finally {
      await browser.close();
    }
  }
  return { root, 'opt-in': opt };
}

export { app, capabilities, decode, endpoint, origin, receiptId };
