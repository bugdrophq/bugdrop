import { expect, test, type Page, type Route } from '@playwright/test';
import {
  corsHeaders,
  entryPoints,
  setupClassicEntryPoint,
  setupEntryPoint,
} from './entry-point-fixture';

test.use({ locale: 'cs-CZ' });

type EntryPoint = 'Classic' | (typeof entryPoints)[number];
type Options = { pageLanguage?: string; scriptLocale?: string };

async function unexpectedSubmission(route: Route) {
  await route.abort();
  throw new Error('No submission expected');
}

async function openDialog(page: Page, entryPoint: EntryPoint, options: Options, czech: boolean) {
  const classic = entryPoint === 'Classic';
  const host = classic
    ? await setupClassicEntryPoint(page, options)
    : (await setupEntryPoint(page, entryPoint, unexpectedSubmission, options)).host;
  const launcher = classic
    ? czech
      ? 'Nahlásit chybu nebo odeslat zpětnou vazbu'
      : 'Report a bug or send feedback'
    : czech
      ? 'Zpětná vazba'
      : 'Feedback';
  await host.getByRole('button', { name: launcher, exact: true }).click();
  const dialog = host.getByRole('dialog', {
    name: czech ? 'Odeslat zpětnou vazbu' : /^send feedback$/i,
  });
  await expect(dialog.getByRole('textbox', { name: czech ? /^Název/ : /^Title/ })).toBeFocused();
  await expect(
    dialog.getByRole('textbox', { name: czech ? 'Popis' : 'Description', exact: true })
  ).toBeVisible();
  await expect(
    classic
      ? dialog.getByRole('radio', { name: czech ? /Chyba/ : /Bug/ })
      : dialog.getByRole('option', { name: czech ? 'Chyba' : 'Bug', exact: true })
  ).toBeAttached();
  return dialog;
}

for (const entryPoint of ['Classic', ...entryPoints] as const) {
  test(`${entryPoint} uses Czech from the page language`, async ({ page }) => {
    await openDialog(page, entryPoint, { pageLanguage: 'cs-CZ' }, true);
  });

  test(`${entryPoint} defaults to English without a page language`, async ({ page }) => {
    await openDialog(page, entryPoint, {}, false);
  });

  if (entryPoint !== 'packed SDK') {
    test(`${entryPoint} honors an explicit Czech locale over the page language`, async ({
      page,
    }) => {
      await openDialog(page, entryPoint, { pageLanguage: 'en', scriptLocale: 'CS_cz' }, true);
    });

    test(`${entryPoint} falls back to English for an unsupported explicit locale`, async ({
      page,
    }) => {
      await openDialog(page, entryPoint, { pageLanguage: 'cs', scriptLocale: 'fr-FR' }, false);
    });
  }
}

test('the packed SDK falls back to English on a page with an unsupported managed locale', async ({
  page,
}) => {
  await openDialog(page, 'packed SDK', { pageLanguage: 'de-DE' }, false);
  await expect(page.locator('#bugdrop-managed-host')).toHaveAttribute('lang', 'en');
});

test('the packed SDK keeps the Czech draft and retry status on a lost response', async ({
  page,
}) => {
  const receiptId = '00000000-0000-4000-8000-000000000001';
  const requests: string[] = [];
  const { host } = await setupEntryPoint(
    page,
    'packed SDK',
    async route => {
      requests.push(route.request().postData()!);
      if (requests.length === 1) {
        await route.abort('failed');
        return;
      }
      await route.fulfill({
        headers: corsHeaders,
        json: { schemaVersion: 1, status: 'delivered', receiptId },
      });
    },
    { pageLanguage: 'cs-CZ' }
  );
  await host.getByRole('button', { name: 'Zpětná vazba', exact: true }).click();
  const dialog = host.getByRole('dialog', { name: 'Odeslat zpětnou vazbu' });
  const send = dialog.getByRole('button', { name: 'Odeslat zpětnou vazbu' });
  await send.click();
  await expect(dialog.getByRole('alert')).toHaveText('Zadejte název.');
  expect(requests).toHaveLength(0);
  await dialog.getByRole('textbox', { name: 'Název' }).fill('Česká zpětná vazba');
  await dialog.getByRole('textbox', { name: 'Popis' }).fill('Popis návrhu');
  await dialog.getByRole('combobox', { name: 'Kategorie (volitelná)' }).selectOption({
    label: 'Návrh',
  });
  await send.click();
  await expect(dialog.getByRole('status')).toContainText('Ověřit výsledek');
  await dialog.getByRole('button', { name: 'Ověřit výsledek' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Zpětná vazba byla doručena.');
  await expect(dialog.locator('[data-role="receipt"]')).toHaveText(`Potvrzení: ${receiptId}`);
  expect(requests).toHaveLength(2);
  expect(requests[1]).toBe(requests[0]);
  expect(JSON.parse(requests[0])).toEqual({
    schemaVersion: 1,
    title: 'Česká zpětná vazba',
    description: 'Popis návrhu',
    category: 'feature',
  });
});
