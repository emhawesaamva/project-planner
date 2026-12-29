// P7 (OWN-D78): the text fields of the app tell password managers to leave them alone; the sign-in field does not. The attributes are what is tested: no
// password manager extension runs here. A database of its own; synthetic names.
import type { Locator } from '@playwright/test';
import { entryTest, expect, visit, write } from '../support/entry.ts';

const test = entryTest('psv');
const IGNORE = { 'data-1p-ignore': 'true', 'data-lpignore': 'true', 'data-bwignore': 'true', 'data-form-type': 'other', autocomplete: 'off' };
const marked = async (field: Locator, what: string): Promise<void> => {
  await expect(field, what).toBeVisible();
  for (const [name, value] of Object.entries(IGNORE)) await expect(field, `${what} ${name}`).toHaveAttribute(name, value);
};

test('OWN-D78 [e2e] every text field of the milestone, task and wait forms, an inline edit, the brief and the text filter carry the attributes; the sign-in password field carries none of them', async ({ page, request, entrySite, bearer }) => {
  await write(request, entrySite, bearer, 'post', '/projects', { key: 'left-alone', title: 'Left Alone', lifecycle: 'active', startDate: '2026-12-07' });
  await page.goto(`${entrySite.api.baseUrl}/goals`);
  const password = page.getByTestId('auth-input-password');
  await expect(password).toBeVisible();
  await expect(password).toHaveAttribute('autocomplete', 'current-password');
  for (const name of ['data-1p-ignore', 'data-lpignore', 'data-bwignore', 'data-form-type']) expect(await password.getAttribute(name), name).toBeNull();

  await page.goto('about:blank'); // `visit` signs in when the page is not on the site yet
  await visit(page, entrySite, '/projects/left-alone', 'project-ready');
  for (const [button, dialog] of [['Add milestone', 'project-milestoneform'], ['Add task', 'project-taskform'], ['Add wait', 'project-waitform']] as const) {
    await page.getByRole('button', { name: button }).click();
    const fields = page.locator(`form[data-testid="${dialog}"]`).locator('input, textarea');
    await expect(fields.first()).toBeVisible();
    const count = await fields.count();
    expect(count, dialog).toBeGreaterThan(1);
    for (let i = 0; i < count; i += 1) await marked(fields.nth(i), `${dialog} field ${i + 1}`);
    await page.getByTestId(`${dialog}-cancel`).click();
    await expect(page.locator(`form[data-testid="${dialog}"]`)).toBeHidden();
  }
  await page.getByTestId('project-edit-title-display').click();
  await marked(page.getByTestId('project-edit-title-input'), 'the inline title');
  await page.keyboard.press('Escape');
  await page.getByTestId('project-edit-brief-display').click();
  await marked(page.getByTestId('project-edit-brief-input'), 'the brief editor');
  await page.keyboard.press('Escape');
  await visit(page, entrySite, '/projects', 'projects-ready');
  await marked(page.getByTestId('filter-input-q'), 'the text filter');
});
