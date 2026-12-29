// P22 (OWN-D79): "The project has no start date, so it cannot be scheduled." is said by the edit that touches the start date, type or status, not by every
// edit; the project page keeps saying it where it stands. A database of its own; synthetic names. Today of the site is Friday 2026-12-04.
import type { Page } from '@playwright/test';
import { entryTest, expect, visit, write } from '../support/entry.ts';

const test = entryTest('ptw');
const KEY = 'warned-once';
const SENTENCE = 'The project has no start date, so it cannot be scheduled.';
const save = async (page: Page, name: string, text: string): Promise<void> => {
  await page.getByTestId(name === 'title' ? 'project-edit-title-display' : `project-edit-${name}`).click(); // OWN-D137: the title opens by a click on its text
  await page.getByTestId(`project-edit-${name}-input`).fill(text);
  const answered = page.waitForResponse((response) => response.request().method() === 'PATCH');
  await page.keyboard.press('Enter');
  expect((await answered).status()).toBe(200);
  await expect(page.getByTestId(`project-edit-${name}-input`)).toHaveCount(0);
};

test('OWN-D79 [e2e] a title edit and a new milestone on a project with no start date do not repeat the warning; clearing the start date says it; the page shows the standing note throughout', async ({ page, request, entrySite, bearer }) => {
  await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Warned Once', lifecycle: 'active' });
  await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
  const standing = async (): Promise<void> => {
    await expect(page.getByTestId('project-header-start')).toContainText('no start date');
    await expect(page.getByTestId('project-section-triangle')).toContainText('No schedule: missing start');
    await expect(page.getByTestId('project-schedule-notes-table')).toContainText('no schedule, no start date');
  };
  await standing();
  await save(page, 'title', 'Warned Once More');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Warned Once More');
  await expect(page.getByText(SENTENCE)).toHaveCount(0);

  await page.getByRole('button', { name: 'Add milestone' }).click();
  await page.getByTestId('project-milestoneform-name').fill('First step');
  await page.getByTestId('project-milestoneform-date').fill('2027-01-15');
  await page.getByTestId('project-milestoneform-save').click();
  await expect(page.getByTestId('toast-milestone')).toContainText('added');
  await expect(page.getByText(SENTENCE)).toHaveCount(0);
  await standing();

  await save(page, 'startdate', '2027-01-04');
  await expect(page.getByTestId('project-header-start')).toContainText('1/4/27');
  await expect(page.getByText(SENTENCE)).toHaveCount(0);
  await save(page, 'startdate', '');
  await expect(page.getByText(SENTENCE)).toBeVisible();
  await standing();
});
