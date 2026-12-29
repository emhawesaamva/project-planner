// S01-5 (OWN-D126, R2-FORMS): the session ends under an open edit. A database of its own, as the save goes through at the end. Synthetic data only.
import { MongoClient } from 'mongodb';
import { MONGO_URI } from '../support/api-process.ts';
import { entryTest, expect, read, visit, writesOf } from '../support/entry.ts';
import { signInWith } from '../support/site.ts';

const test = entryTest('uv');

test('S01-5 [e2e] the session is removed on the server and a save is attempted: the sign-in dialog opens over the page, and after signing in the pending value is still in the field and can be saved', async ({ page, request, entrySite, bearer }) => {
  await visit(page, entrySite, '/settings/general', 'settings-ready');
  const sent = writesOf(page);
  await page.getByTestId('settings-edit-soon').click();
  const value = page.getByTestId('settings-edit-soon-input');
  await value.fill('33');
  await expect(page.getByTestId('settings-edit-soon-preview')).toBeVisible();
  const handle = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect(); // never through an HTTP endpoint
  try { await handle.db(entrySite.api.dbName).collection('sessions').deleteMany({}); } finally { await handle.close(); }
  await page.keyboard.press('Enter');
  const dialog = page.getByTestId('dialog-signin');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('settings-ready')).toBeAttached(); // over the page, which stays
  expect(new URL(page.url()).pathname).toBe('/settings/general');
  await signInWith(page, entrySite.password);
  await expect(dialog).toBeHidden();
  await expect(value).toHaveValue('33');
  const soon = async () => (await read<{ dependencySoonDays: number }>(request, entrySite, bearer, '/settings')).dependencySoonDays;
  expect(await soon()).not.toBe(33);
  await page.getByTestId('settings-edit-soon-save').click();
  await expect(page.getByTestId('settings-edit-soon')).toHaveText('33 days');
  await expect(value).toHaveCount(0);
  expect(await soon()).toBe(33);
  expect(sent.filter((one) => one.path === '/settings' && one.method === 'PATCH').length).toBeGreaterThanOrEqual(1);
});
