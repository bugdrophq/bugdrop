import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import { expect } from '@playwright/test';

// Filling and immediately blurring the textarea can race the first paint of
// its focus border. Two captures of that same intermediate frame can agree.
export async function waitForPaint(host) {
  await expect
    .poll(() =>
      host.locator('.bd-root').evaluate(async root => {
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        const settled = () =>
          document.fonts.status === 'loaded' &&
          root.getAnimations({ subtree: true }).every(a => a.playState === 'finished');
        await frame();
        if (!settled()) return false;
        await frame();
        await frame();
        return settled();
      })
    )
    .toBe(true);
}

export async function formView(page, host, id, out) {
  await waitForPaint(host);
  const state = () =>
    host.evaluate(el => {
      const root = el.shadowRoot;
      const box = selector => {
        const element = root.querySelector(selector);
        const { x, y, width, height } = element.getBoundingClientRect();
        return {
          x,
          y,
          width,
          height,
          scrollTop: element.scrollTop,
          scrollLeft: element.scrollLeft,
        };
      };
      return {
        focus: root.activeElement?.id,
        body: box('.bd-body'),
        title: box('#title'),
        description: box('#description'),
        submit: box('#submit-btn'),
      };
    });
  let last;
  await expect
    .poll(async () => {
      const before = await state();
      const image = await page.screenshot({ animations: 'disabled', caret: 'hide' });
      const after = await state();
      const stable =
        before.focus === 'title' &&
        isDeepStrictEqual(before, after) &&
        isDeepStrictEqual(last?.geometry, before) &&
        last.image.equals(image);
      last = { id, geometry: after, image };
      return stable;
    })
    .toBe(true);
  writeFileSync(join(out, id + '.png'), last.image);
  return last;
}

// Use original PNG bytes for acceptance. Render a difference image only after
// failure, on a blank page using the original image dimensions.
export async function compareView(browser, out, expected, actual) {
  if (expected.image.equals(actual.image) && isDeepStrictEqual(expected.geometry, actual.geometry))
    return;
  const dir = join(out, 'mismatch');
  mkdirSync(dir, { recursive: true });
  for (const { id, image, geometry } of [expected, actual]) {
    writeFileSync(join(dir, id + '.png'), image);
    writeFileSync(join(dir, id + '.json'), JSON.stringify(geometry, null, 2));
  }
  const page = await browser.newPage();
  try {
    const diff = await page.evaluate(
      async images => {
        const [a, b] = await Promise.all(
          images.map(async src => {
            const img = new Image();
            img.src = 'data:image/png;base64,' + src;
            await img.decode();
            return img;
          })
        );
        const canvas = document.createElement('canvas');
        const width = (canvas.width = Math.max(a.width, b.width));
        const height = (canvas.height = Math.max(a.height, b.height));
        const ctx = canvas.getContext('2d');
        const pixels = img => {
          ctx.clearRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0);
          return ctx.getImageData(0, 0, width, height).data;
        };
        const left = pixels(a),
          right = pixels(b);
        const result = ctx.createImageData(width, height);
        for (let i = 0; i < left.length; i++) {
          if (left[i] !== right[i]) {
            const pixel = i - (i % 4);
            result.data[pixel] = 255;
            result.data[pixel + 3] = 255;
          }
        }
        ctx.putImageData(result, 0, 0);
        return canvas.toDataURL().split(',')[1];
      },
      [expected.image.toString('base64'), actual.image.toString('base64')]
    );
    writeFileSync(join(dir, 'diff.png'), Buffer.from(diff, 'base64'));
  } finally {
    await page.close();
  }
  assert.fail(actual.id + ' differs from ' + expected.id + ' in pixels or geometry');
}
