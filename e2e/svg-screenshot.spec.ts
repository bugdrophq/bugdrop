import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';

const origin = 'http://bugdrop.localhost';
const externalSprite = 'http://sprites.bugdrop.localhost/toggle.svg#icon';
const title = 'Feedback from a page with SVG icons';

test.use({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });

async function openFixture(page: Page) {
  const submissions: { title: string; screenshot: string | null }[] = [];
  await page.route('http://sprites.bugdrop.localhost/**', route => route.abort());
  await page.route(`${origin}/**`, route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/widget.js') {
      return route.fulfill({
        contentType: 'application/javascript',
        path: resolve('public/widget.js'),
      });
    }
    if (pathname.startsWith('/api/check/')) {
      return route.fulfill({ json: { installed: true } });
    }
    if (pathname === '/api/feedback') {
      submissions.push(route.request().postDataJSON());
      return route.fulfill({ json: { success: true, issueNumber: 1, issueUrl: '#' } });
    }
    if (pathname !== '/') return route.fulfill({ status: 404 });
    return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><meta charset="utf-8">
        <style>
          body { margin: 0; min-height: 100vh; background: white; }
          #icon-panel { display: block; position: relative; width: 176px; height: 80px;
            border: 0; padding: 0; background: white; }
          .icon { position: absolute; top: 24px; width: 24px; height: 24px; }
        </style>
        <svg width="0" height="0" aria-hidden="true" style="position:absolute">
          <defs>
            <symbol id="legacy:icon" viewBox="0 0 24 24">
              <rect width="24" height="24" fill="#22c55e"/>
            </symbol>
            <symbol id="encoded-icon" viewBox="0 0 24 24">
              <rect width="24" height="24" fill="#ea580c"/>
            </symbol>
          </defs>
        </svg>
        <button id="icon-panel" aria-label="Icon panel">
          <svg class="icon" style="left:24px">
            <use href="${externalSprite}" xlink:href="${externalSprite}"/>
          </svg>
          <svg class="icon" style="left:56px">
            <use xlink:href="#legacy:icon"/>
          </svg>
          <svg class="icon" style="left:88px">
            <defs>
              <symbol id="modern:icon" viewBox="0 0 24 24">
                <rect width="24" height="24" fill="#2563eb"/>
              </symbol>
            </defs>
            <use href="#modern:icon" xlink:href="/old.svg#icon"/>
          </svg>
          <svg class="icon" style="left:120px">
            <use href="#%65ncoded-icon" xlink:href="#encoded-icon"/>
          </svg>
        </button>
        <script src="/widget.js" data-repo="example/svg-test" data-screenshot="optional"
          data-screenshot-scale="1"></script>`,
    });
  });
  await page.goto(origin);
  return submissions;
}

async function openScreenshotOptions(page: Page) {
  const host = page.locator('#bugdrop-host');
  await host.locator('.bd-trigger').click();
  await host.locator('[data-action="continue"]').click();
  await host.locator('#title').fill(title);
  await host.locator('#include-screenshot').check();
  await host.locator('#submit-btn').click();
  return host;
}

for (const mode of ['full page', 'selected area', 'selected element'] as const) {
  test(`${mode} screenshot tolerates an external SVG reference and preserves local icons`, async ({
    page,
  }) => {
    const captureLogs: string[] = [];
    page.on('console', message => {
      if (message.text().includes('Screenshot capture failed')) captureLogs.push(message.text());
    });
    const submissions = await openFixture(page);
    const host = await openScreenshotOptions(page);
    const offset = mode === 'selected area' ? 8 : 0;
    if (mode === 'full page') {
      await host.locator('[data-action="capture"]').click();
    } else if (mode === 'selected area') {
      await host.locator('[data-action="area"]').click();
      await expect(page.locator('#bugdrop-area-picker-overlay')).toBeVisible();
      await page.mouse.move(offset, offset);
      await page.mouse.down();
      await page.mouse.move(160, 72, { steps: 5 });
      await page.mouse.up();
    } else {
      await host.locator('[data-action="element"]').click();
      await expect(page.locator('#bugdrop-element-picker-overlay')).toBeVisible();
      await page.mouse.move(12, 64);
      await page.mouse.click(12, 64);
    }

    const canvas = host.locator('#annotation-canvas canvas');
    const captureError = host.locator('.bd-error-message__text');
    await expect(canvas.or(captureError)).toBeVisible();
    await expect(captureError, captureLogs.join('\n')).toBeHidden({ timeout: 1000 });
    await expect(canvas).toBeVisible();
    await host.locator('[data-action="done"]').click();
    await expect(host.locator('.bd-success-icon')).toBeVisible();
    expect(submissions).toEqual([
      expect.objectContaining({ title, screenshot: expect.stringMatching(/^data:image\/png/) }),
    ]);

    const pixels = await page.evaluate(
      async ({ screenshot, offset }) => {
        const image = new Image();
        image.src = screenshot!;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        return [68, 100, 132].map(x =>
          Array.from(context.getImageData(x - offset, 36 - offset, 1, 1).data)
        );
      },
      { screenshot: submissions[0].screenshot, offset }
    );
    expect(pixels).toEqual([
      [34, 197, 94, 255],
      [37, 99, 235, 255],
      [234, 88, 12, 255],
    ]);
  });
}

test('submits without a screenshot after a capture failure on the SVG page', async ({ page }) => {
  await page.addInitScript(() => {
    window.__bugdropMockToPng = async () => {
      throw new Error('Simulated screenshot renderer failure');
    };
  });
  const submissions = await openFixture(page);
  const host = await openScreenshotOptions(page);
  await host.locator('[data-action="capture"]').click();
  await expect(host.locator('.bd-error-message__text')).toContainText(
    'Failed to capture screenshot'
  );
  await host.locator('[data-action="skip"]').click();
  await expect(host.locator('.bd-success-icon')).toBeVisible();
  expect(submissions).toEqual([expect.objectContaining({ title, screenshot: null })]);
});
