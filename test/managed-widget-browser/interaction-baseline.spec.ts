import { expect, test } from '@playwright/test';
import { entryPoints, setupClassicEntryPoint, setupEntryPoint } from './entry-point-fixture';

for (const entryPoint of ['Classic', ...entryPoints] as const) {
  test(`${entryPoint} opens, closes, and handles an unsent draft`, async ({ page }) => {
    const classic = entryPoint === 'Classic';
    const host = classic
      ? await setupClassicEntryPoint(page)
      : (
          await setupEntryPoint(page, entryPoint, async route => {
            await route.abort();
            throw new Error('Dismissing a draft must not send feedback');
          })
        ).host;
    const launcher = host.getByRole('button', {
      name: classic ? 'Report a bug or send feedback' : 'Feedback',
      exact: true,
    });
    const dialog = host.getByRole('dialog', { name: /^send feedback$/i });
    const title = dialog.getByRole('textbox', { name: /^title/i });
    const description = dialog.getByRole('textbox', { name: 'Description', exact: true });
    const draft = { title: 'Keyboard draft', description: 'Entered before dismissal.' };

    await expect(launcher).toBeVisible();
    await expect(dialog).toBeHidden();
    await page.getByRole('button', { name: 'Host app' }).focus();
    await page.keyboard.press('Tab');
    await expect(launcher).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(title).toBeFocused();
    await expect(title).toHaveValue('');
    await expect(description).toHaveValue('');

    await page.keyboard.type(draft.title);
    await page.keyboard.press('Tab');
    await expect(description).toBeFocused();
    await page.keyboard.type(draft.description);
    await expect(title).toHaveValue(draft.title);
    await expect(description).toHaveValue(draft.description);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(launcher).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(title).toBeFocused();
    await expect(title).toHaveValue(classic ? '' : draft.title);
    await expect(description).toHaveValue(classic ? '' : draft.description);
    await dialog.getByRole('button', { name: /^close/i }).click();
    await expect(dialog).toBeHidden();
    await expect(launcher).toBeFocused();
  });
}
