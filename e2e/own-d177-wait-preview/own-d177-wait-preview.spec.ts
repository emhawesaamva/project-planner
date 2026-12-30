// OWN-D177: the Add, Edit and Delete dialogs of a wait say what the save does to the End date before it is made, as the other dialogs do (UI-034); a dry run answered 429 is
// said and asked again by itself; saving never waits for it. Ending a wait early is no longer said to change nothing. Today is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, problem, visit, write, writesOf } from '../support/entry.ts';

const test = entryTest('wp');
test.describe.configure({ mode: 'default' });

const LIMITED = 'Too many requests in the last minute. This is asked again by itself, within a minute.';
const field = (page: Page, name: string) => page.getByTestId(`project-waitform-${name}`);
/** The bodies of the dry runs the page sends. */
function asked(page: Page): Record<string, unknown>[] {
  const sent: Record<string, unknown>[] = [];
  page.on('request', (one) => { if (one.url().endsWith('/changes/preview')) sent.push((JSON.parse(one.postData() ?? '{}') as { operations: Record<string, unknown>[] }).operations[0] as Record<string, unknown>); });
  return sent;
}
async function refuse(page: Page, seconds: number, times: number): Promise<void> {
  let left = times;
  await page.route('**/api/v1/changes/preview', async (route) => {
    if (left === 0) { await route.fallback(); return; }
    left -= 1;
    await route.fulfill({ ...problem(429, 'rate_limited'), headers: { 'retry-after': String(seconds) } });
  });
}

test.beforeEach(async ({ page, request, entrySite, bearer }, info) => {
  const key = `wait-${info.testId.slice(-8)}-${info.repeatEachIndex}`.toLowerCase();
  const person = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: `Wren ${key}`, kind: 'team', capacity: [{ from: '2026-01-05', percent: 100 }] });
  await write(request, entrySite, bearer, 'post', '/projects', { key, title: `Wait Preview ${key}`, startDate: '2026-11-30', sizeDays: 10, lifecycle: 'active' });
  await write(request, entrySite, bearer, 'post', `/projects/${key}/assignments`, { personId: person.id, allocationPercent: 100 });
  await write(request, entrySite, bearer, 'post', `/projects/${key}/waits`, { name: 'Vendor approval', startDate: '2026-12-01', days: 10 }); // to 12/14; the work then ends 12/29, over the holiday of 12/25
  await visit(page, entrySite, `/projects/${key}`, 'project-ready');
  await expect(page.getByTestId('project-header-end')).toContainText('12/29/26');
});

test.describe('Waits: the End date before the save (OWN-D177)', () => {
  test('OWN-D177-AC-04 [e2e] Add, Edit and Delete say the End date move of the save; only the start and the days are asked about', async ({ page }) => {
    const sent = asked(page);
    await page.getByRole('button', { name: 'Add wait' }).click();
    await field(page, 'name').fill('Legal');
    await field(page, 'start').fill('12/16/26');
    await expect(field(page, 'preview')).toHaveCount(0); // not a wait yet
    await field(page, 'days').fill('2');
    await expect(field(page, 'preview')).toHaveText('End date 12/29/26 → 12/31/26.');
    await expect(field(page, 'preview')).toHaveAttribute('role', 'status');
    await field(page, 'name').fill('Legal review');
    await field(page, 'description').fill('Contract terms.');
    await field(page, 'save').click();
    await expect(page.getByTestId('dialog-wait-form')).toBeHidden();
    await expect(page.getByTestId('project-header-end')).toContainText('12/31/26'); // what the line said

    await page.getByRole('button', { name: 'Edit wait Vendor approval' }).click();
    const added = sent.splice(0);
    expect(added.map((operation) => operation.data)).toEqual([{ projectId: expect.any(String), name: 'New wait', startDate: '2026-12-16', days: 2 }]); // once: the name typed after it asked nothing
    await field(page, 'name').fill('Vendor approval, renewed');
    await field(page, 'description').fill('Asked again.');
    await expect(field(page, 'preview')).toHaveCount(0);
    await field(page, 'days').fill('2'); // it ended on 12/2, before today
    await expect(field(page, 'preview')).toHaveText('End date 12/31/26 → 12/21/26.');
    await expect(field(page, 'endrow')).toContainText('Wait ends: '); // owner 2026-12-30: "End date" is the project's only
    await expect(field(page, 'endrow')).not.toContainText('End date');
    expect(sent.map((operation) => operation.data)).toEqual([{ days: 2 }]);
    await field(page, 'days').fill('');
    await expect(field(page, 'preview')).toHaveCount(0); // nothing is said of a form that cannot be saved
    await field(page, 'days').fill('2');
    await field(page, 'save').click();
    await expect(page.getByTestId('dialog-wait-form')).toBeHidden();
    const saved = page.getByTestId('toast-wait').filter({ hasText: 'Wait "Vendor approval, renewed" saved.' });
    await expect(saved).toHaveCount(1);
    await expect(saved).not.toContainText('changes nothing');
    await expect(page.getByTestId('project-header-end')).toContainText('12/21/26');

    await page.getByRole('button', { name: 'Delete wait Legal review' }).click();
    await expect(field(page, 'delete-preview')).toHaveText('End date 12/21/26 → 12/17/26.');
    await field(page, 'delete-confirm').click();
    await expect(page.getByTestId('project-header-end')).toContainText('12/17/26');
  });

  test('OWN-D177-AC-05 [e2e] a dry run answered 429 is said in the shared words and asked again by itself; a save and a delete made meanwhile go out once', async ({ page }) => {
    await refuse(page, 2, 1);
    await page.getByRole('button', { name: 'Edit wait Vendor approval' }).click();
    await field(page, 'days').fill('5');
    await expect(field(page, 'preview')).toHaveText(LIMITED);
    await expect(field(page, 'preview')).toHaveText('End date 12/29/26 → 12/21/26.');

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await refuse(page, 30, 20);
    const writes = writesOf(page);
    await field(page, 'days').fill('6');
    await expect(field(page, 'preview')).toHaveText(LIMITED);
    await field(page, 'save').click();
    await expect(page.getByTestId('dialog-wait-form')).toBeHidden();
    expect(writes).toHaveLength(1);

    await page.getByRole('button', { name: 'Delete wait Vendor approval' }).click();
    await expect(field(page, 'delete-confirm')).toBeEnabled(); // before any answer
    await field(page, 'delete-confirm').click();
    await expect(page.getByTestId('dialog-wait-delete')).toBeHidden();
    expect(writes).toHaveLength(2);
  });
});
