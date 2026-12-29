// OWN-D26 (2026-12-16): the Waits add / edit / delete form on the project page. The plan is built through the API on a database of its own (`formSite`);
// every wait of these tests is made, changed or removed through the form, except where a test must change the data behind the page's back (the 409).
// Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { test, expect, read, write, visit, apiRequests, expectNoSeriousViolations, discardEdit } from '../support/screens.ts';

test.describe.configure({ mode: 'serial' });

interface WaitRow { id: string; version: number; name: string }

const PROJECT = 'form-demo';
const section = (page: Page) => page.getByTestId('project-section-waits');
const dialog = (page: Page) => page.getByTestId('dialog-wait-form');

async function fill(page: Page, values: { name?: string; start?: string; days?: string; description?: string }): Promise<void> {
  if (values.name !== undefined) await page.getByTestId('project-waitform-name').fill(values.name);
  if (values.start !== undefined) await page.getByTestId('project-waitform-start').fill(values.start);
  if (values.days !== undefined) await page.getByTestId('project-waitform-days').fill(values.days);
  if (values.description !== undefined) await page.getByTestId('project-waitform-description').fill(values.description);
}

test.describe('Waits form (OWN-D26)', () => {
  test('OWN-D26 [e2e] the owner adds a wait with the form: the live End date, Enter saves, a toast, focus back on Add wait, the page and the Roadmap show it', async ({ page, request, formSite, bearer }) => {
    const person = await write<{ id: string }>(request, formSite, bearer, 'post', '/people', { name: 'Wren Waiter', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    await write(request, formSite, bearer, 'post', '/projects', { key: PROJECT, title: 'Form Demo', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
    await write(request, formSite, bearer, 'post', `/projects/${PROJECT}/assignments`, { personId: person.id, allocationPercent: 100 });

    // the Roadmap is read first, so its data is cached; the page is then reached by following the bar (no reload)
    await visit(page, formSite, '/roadmap', 'roadmap-ready');
    await expect(page.locator('[data-testid^="roadmap-wait-wat_"]')).toHaveCount(0);
    await page.getByTestId(`roadmap-bar-${PROJECT}`).click();
    await expect(page.getByTestId('project-ready')).toBeAttached();
    await expect(page.getByTestId('project-header-end')).toContainText('12/18/26');
    await expect(section(page)).toContainText('No waits');

    const add = page.getByRole('button', { name: 'Add wait' });
    await expect(add).toBeVisible(); // also in the empty state
    await add.click();
    await expect(dialog(page)).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Add wait' })).toBeVisible();
    await expect(page.getByLabel('Name')).toBeFocused(); // focus moves into the dialog
    await expect(page.getByTestId('project-waitform-end')).toHaveText('Enter a start date and working days');
    await fill(page, { name: 'Vendor approval', start: '2026-12-14', days: '5', description: 'Waiting for the sandbox\nto be approved.' });
    await expect(page.getByTestId('project-waitform-end')).toHaveText('12/18/26'); // the engine's calculation, live
    await page.getByLabel('Working days').fill('6');
    await expect(page.getByTestId('project-waitform-end')).toHaveText('12/21/26'); // across the weekend
    await page.getByLabel('Working days').fill('5');
    await page.getByLabel('Start date').fill('2026-12-12'); // a Saturday: the wait begins on the next working day
    await expect(page.getByTestId('project-waitform-endrow')).toContainText('begins 12/14/26');
    await page.getByLabel('Start date').fill('12/14/26');

    const sent = apiRequests(page);
    await page.getByLabel('Working days').press('Enter'); // Enter saves
    await expect(dialog(page)).toBeHidden();
    expect(sent.filter((line) => line.startsWith('POST'))).toEqual([`POST /api/v1/projects/${await projectId(request, formSite, bearer)}/waits`]);
    await expect(page.getByTestId('toast-wait')).toContainText('Wait "Vendor approval" added.');
    await expect(add).toBeFocused(); // back on the control that opened it

    await expect(page.getByTestId('project-waits-summary')).toContainText('1 wait, 5 working days in all');
    await expect(section(page).locator('[data-testid$="-name"]')).toHaveText('Vendor approval');
    await expect(section(page).locator('[data-testid$="-end"]')).toHaveText('12/18/26');
    await expect(page.getByTestId('project-header-end')).toContainText('12/28/26'); // the page re-read: header, panel; 12/25 is a holiday (OWN-D99)
    await expect(page.getByTestId('project-triangle')).toContainText('End date includes 5 working days of waiting');

    // the Roadmap was cached before the write; following the rail shows the new wait, not the old data
    await page.getByTestId('nav-link-roadmap').click();
    await expect(page.getByTestId('roadmap-ready')).toBeAttached();
    await expect(page.locator('[data-testid^="roadmap-wait-wat_"]')).toHaveCount(1);
  });

  test('OWN-D26 [e2e] a blank name, days of 0 or 1306 and a fraction send no request, are written under their fields and announced, and focus goes to the first fault', async ({ page, formSite }) => {
    await visit(page, formSite, `/projects/${PROJECT}`, 'project-ready');
    const sent = apiRequests(page);
    const asked: unknown[] = []; // the dry runs of the preview line (OWN-D177): they write nothing, and only a valid form may ask one
    page.on('request', (one) => { if (one.url().endsWith('/changes/preview')) asked.push((JSON.parse(one.postData() ?? '{}') as { operations: { data?: unknown }[] }).operations.map((operation) => operation.data)); });
    const written = () => sent.filter((line) => !line.startsWith('GET') && line !== 'POST /api/v1/changes/preview');
    await page.getByRole('button', { name: 'Add wait' }).click();
    await page.getByTestId('project-waitform-save').click();
    await expect(page.getByTestId('project-waitform-error-name')).toHaveText('Enter a name.');
    await expect(page.getByTestId('project-waitform-error-startDate')).toHaveText('Enter a start date.');
    await expect(page.getByTestId('project-waitform-error-days')).toHaveText('Enter the working days.');
    await expect(page.getByTestId('project-waitform-error-name')).toHaveAttribute('role', 'alert');
    await expect(page.getByLabel('Name')).toBeFocused();
    await expect(page.getByLabel('Name')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByLabel('Name')).toHaveAccessibleDescription('Enter a name.');
    await fill(page, { name: 'Legal review', start: 'soon' }); // OWN-D92: the start is read by the grammar of the other date fields
    await page.getByTestId('project-waitform-save').click();
    await expect(page.getByTestId('project-waitform-error-startDate')).toHaveText('Not a date — try +2w, mon, eom or 2/17/27');
    await expect(page.getByLabel('Start date')).toBeFocused();
    await fill(page, { start: '2027-01-11' });
    for (const days of ['0', '1306', '1.5', '-3']) {
      await page.getByLabel('Working days').fill(days);
      await page.getByTestId('project-waitform-save').click();
      await expect(page.getByTestId('project-waitform-error-days'), days).toContainText('whole number from 1 to 1305');
      await expect(page.getByLabel('Working days')).toBeFocused();
      await expect(page.getByTestId('project-waitform-end')).toHaveText('Enter a start date and working days');
    }
    await expectNoSeriousViolations(page, 'the Waits dialog with errors');
    expect(sent.filter((line) => !line.startsWith('GET'))).toEqual([]); // nothing was sent, a dry run neither
    await page.getByLabel('Working days').fill('1305'); // the largest allowed
    await expect(page.getByTestId('project-waitform-error-days')).toHaveCount(0); // errors clear as soon as the field is right
    await expect(page.getByTestId('project-waitform-preview')).toBeVisible(); // valid now: the dry run is asked
    await page.keyboard.press('Escape'); // Escape cancels
    await discardEdit(page); // OWN-D71
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByRole('button', { name: 'Add wait' })).toBeFocused();
    expect(asked).toEqual([[expect.objectContaining({ startDate: '2027-01-11', days: 1305 })]]); // one, for the valid form; none for what came before it
    expect(written()).toEqual([]); // and nothing was saved
  });

  test('OWN-D26 [e2e] the owner edits a wait: only the changed field is sent with If-Match, the page shows the new End date, focus returns to Edit', async ({ page, formSite }) => {
    await visit(page, formSite, `/projects/${PROJECT}`, 'project-ready');
    const requests: { method: string; ifMatch: string | undefined; body: string | null }[] = [];
    page.on('request', (request) => { if (request.method() === 'PATCH') requests.push({ method: 'PATCH', ifMatch: request.headers()['if-match'], body: request.postData() }); });
    const edit = page.getByRole('button', { name: 'Edit wait Vendor approval' });
    await edit.click();
    await expect(page.getByRole('dialog', { name: 'Edit wait' })).toBeVisible();
    await expect(page.getByLabel('Name')).toHaveValue('Vendor approval');
    await expect(page.getByLabel('Start date')).toHaveValue('12/14/26');
    await expect(page.getByLabel('Working days')).toHaveValue('5');
    await expect(page.getByLabel(/Description/)).toHaveValue('Waiting for the sandbox\nto be approved.');
    await expect(page.getByTestId('project-waitform-end')).toHaveText('12/18/26');
    await page.getByLabel('Working days').fill('10');
    await expect(page.getByTestId('project-waitform-end')).toHaveText('12/28/26');
    await page.getByTestId('project-waitform-save').click();
    await expect(dialog(page)).toBeHidden();
    expect(requests).toHaveLength(1);
    expect(requests[0]?.ifMatch).toBe('"1"');
    expect(JSON.parse(requests[0]?.body ?? '{}')).toEqual({ days: 10 });
    await expect(page.getByTestId('toast-wait')).toContainText('Wait "Vendor approval" saved.');
    await expect(section(page).locator('[data-testid$="-end"]')).toHaveText('12/28/26');
    await expect(section(page).locator('[data-testid$="-days"]')).toHaveText('10');
    await expect(page.getByTestId('project-header-end')).toContainText('1/5/27'); // over 12/25 and 1/1
    await expect(edit).toBeFocused();

    // Save with nothing changed sends nothing
    await edit.click();
    await page.getByTestId('project-waitform-save').click();
    await expect(dialog(page)).toBeHidden();
    expect(requests).toHaveLength(1);
  });

  test('OWN-D26 [e2e] a server refusal stays in the dialog with the input kept: a real 409 after the wait changed meanwhile, then a 403 and a 422', async ({ page, request, formSite, bearer }) => {
    await visit(page, formSite, `/projects/${PROJECT}`, 'project-ready');
    const edit = page.getByRole('button', { name: 'Edit wait Vendor approval' });
    await edit.click();
    await fill(page, { name: 'Vendor approval (renewed)' });
    // someone else changes the wait through the API while the dialog is open: its version moves on
    const [wait] = await read<WaitRow[]>(request, formSite, bearer, `/projects/${PROJECT}/waits`);
    await write(request, formSite, bearer, 'patch', `/waits/${wait?.id ?? ''}`, { description: 'Changed elsewhere.' }, wait?.version);
    await page.getByTestId('project-waitform-save').click();
    const error = page.getByTestId('project-waitform-error');
    await expect(error).toContainText('changed by someone else');
    await expect(error).toHaveAttribute('role', 'alert');
    await expect(dialog(page)).toBeVisible();
    await expect(page.getByLabel('Name')).toHaveValue('Vendor approval (renewed)'); // the input is kept
    await expect(page.getByTestId('project-waitform-save')).toBeEnabled();

    // a 403 and a 422 as the server words them (the answers are faked: the single owner always passes the real checks)
    const problem = (status: number, code: string, errors: object[] = []) => ({ status, contentType: 'application/problem+json', body: JSON.stringify({ type: 'about:blank', title: 'Refused', status, code, detail: 'Refused.', instance: '/api/v1/waits/x', requestId: 'req_synthetic', errors }) });
    await page.route('**/api/v1/waits/*', (route) => route.request().method() === 'PATCH' ? route.fulfill(problem(403, 'forbidden')) : route.continue());
    await page.getByTestId('project-waitform-save').click();
    await expect(error).toHaveText('You do not have permission to change waits.');
    await page.unroute('**/api/v1/waits/*');
    await page.route('**/api/v1/waits/*', (route) => route.request().method() === 'PATCH' ? route.fulfill(problem(422, 'validation', [{ source: 'body', path: '/days', code: 'wait.days_invalid', message: 'Wait days must be a whole number from 1 to 1305' }])) : route.continue());
    await page.getByTestId('project-waitform-save').click();
    await expect(page.getByTestId('project-waitform-error-days')).toHaveText('Wait days must be a whole number from 1 to 1305');
    await expect(dialog(page)).toBeVisible();
    await page.unroute('**/api/v1/waits/*');

    await page.getByTestId('project-waitform-cancel').click(); // Cancel closes without a write and returns focus
    await discardEdit(page); // OWN-D71
    await expect(dialog(page)).toBeHidden();
    await expect(edit).toBeFocused();
    await expect(section(page).locator('[data-testid$="-name"]')).toHaveText('Vendor approval'); // unchanged
  });

  test('OWN-D26 [e2e] the owner deletes a wait through a confirmation dialog that names it: focus starts on Cancel, Delete sends If-Match, focus goes to Add wait', async ({ page, formSite }) => {
    await visit(page, formSite, `/projects/${PROJECT}`, 'project-ready');
    const requests: { ifMatch: string | undefined }[] = [];
    page.on('request', (request) => { if (request.method() === 'DELETE') requests.push({ ifMatch: request.headers()['if-match'] }); });
    page.on('dialog', () => { throw new Error('a native dialog was opened'); });
    const remove = page.getByRole('button', { name: 'Delete wait Vendor approval' });
    await remove.click();
    const confirm = page.getByRole('dialog', { name: 'Delete wait' });
    await expect(confirm).toContainText('Vendor approval');
    await expect(page.getByTestId('project-waitform-delete-cancel')).toBeFocused();
    await expectNoSeriousViolations(page, 'the delete confirmation');
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    await expect(remove).toBeFocused();
    expect(requests).toHaveLength(0);

    await remove.click();
    await page.getByTestId('project-waitform-delete-confirm').click();
    await expect(confirm).toBeHidden();
    expect(requests).toHaveLength(1);
    expect(requests[0]?.ifMatch).toMatch(/^"\d+"$/);
    await expect(page.getByTestId('toast-wait')).toContainText('Wait "Vendor approval" deleted.');
    await expect(section(page)).toContainText('No waits');
    await expect(page.getByTestId('project-header-end')).toContainText('12/18/26'); // the End date is calculated again
    await expect(page.getByRole('button', { name: 'Add wait' })).toBeFocused(); // the row is gone, so focus goes to Add wait
  });

  test('OWN-D26 [e2e] at 390 px the form and the table fit without a sideways scroll and axe finds no serious violation', async ({ page, request, formSite, bearer }) => {
    await write(request, formSite, bearer, 'post', `/projects/${PROJECT}/waits`, { name: 'A wait with a rather long name to test the narrow screen', startDate: '2026-12-14', days: 3 });
    await page.setViewportSize({ width: 390, height: 800 });
    await visit(page, formSite, `/projects/${PROJECT}`, 'project-ready');
    expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true);
    await expectNoSeriousViolations(page, 'the Waits section with controls at 390 px');
    await page.getByRole('button', { name: /^Edit wait/ }).click();
    await expect(dialog(page)).toBeVisible();
    const box = await dialog(page).boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
    await expectNoSeriousViolations(page, 'the Waits dialog at 390 px');
    await page.keyboard.press('Escape');
  });

  test('OWN-D26 [e2e] a session whose role may not write waits sees the section without Add, Edit and Delete', async ({ page, formSite }) => {
    // The release has one user, the owner, so the role is changed in the answer of `auth.session` (a mocked answer). The server is not involved:
    // this checks only what the page draws for a role that may not write.
    for (const role of ['viewer', 'contributor']) {
      await page.route('**/api/v1/auth/session', async (route) => {
        const response = await route.fetch();
        const body = (await response.json()) as { data: { user?: { role: string } } };
        if (body.data.user) body.data.user.role = role;
        await route.fulfill({ response, json: body });
      });
      await visit(page, formSite, `/projects/${PROJECT}`, 'project-ready');
      await expect(section(page)).toContainText('A wait with a rather long name');
      await expect(section(page).getByRole('button')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Add wait' })).toHaveCount(0);
      await expect(section(page).getByRole('columnheader', { name: 'Actions' })).toHaveCount(0);
      await expect(section(page).getByRole('columnheader')).toHaveCount(4);
      await page.unroute('**/api/v1/auth/session');
    }
  });
});

async function projectId(request: Parameters<typeof read>[0], site: Parameters<typeof read>[1], bearer: string): Promise<string> {
  return (await read<{ id: string }>(request, site, bearer, `/projects/${PROJECT}`)).id;
}
