// Owner 2026-12-30: sort and filter of the Team screen. The people are added through the API on a database of its own; today of the site is Friday 2026-12-04.
// Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, expectNoSeriousViolations, visit, write } from '../support/entry.ts';

const test = entryTest('tf2');
test.describe.configure({ mode: 'default' });

const from = (percent: number) => ({ from: null, percent });
const PEOPLE = [
  { name: 'Avery', kind: 'team', company: 'Example Corp', capacity: [from(80), { from: '2027-03-01', percent: 50 }] },
  { name: 'blake', kind: 'consultant', company: 'Vendor, Example Ltd', capacity: [from(50)] },
  { name: 'Casey', kind: 'stakeholder' },
  { name: 'Devon', kind: 'project-manager', company: 'Example Corp', active: false, capacity: [from(100)] },
  { name: 'Eden', kind: 'placeholder', capacity: [from(20)] },
];
const ALL = ['Avery', 'blake', 'Casey', 'Devon', 'Eden'];

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  for (const person of PEOPLE) await write(request, entrySite, bearer, 'post', '/people', person);
  await request.dispose();
});

const names = (page: Page) => page.getByTestId('team-table').locator('[data-testid$="-name"]');
const heading = (page: Page, name: string) => page.getByRole('columnheader', { name, exact: true });
const pick = async (page: Page, menu: string, ...labels: string[]) => {
  await page.getByTestId(`filter-button-${menu}`).click();
  for (const label of labels) await page.getByTestId(`filter-menu-${menu}`).getByLabel(label, { exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(`filter-menu-${menu}`)).toHaveCount(0);
};

test('[e2e] every column but the actions sorts up, down and back to the usual order; the sort is in the URL and a link shows it again', async ({ page, entrySite }) => {
  await visit(page, entrySite, '/team', 'team-table');
  await expect(names(page)).toHaveText(ALL);
  await expect(heading(page, 'Actions').getByRole('button')).toHaveCount(0);
  const cases = [
    ['Name', 'name', ALL, [...ALL].reverse()],
    ['Company', 'company', ['Avery', 'Devon', 'blake', 'Casey', 'Eden'], ['blake', 'Avery', 'Devon', 'Casey', 'Eden']], // no company: last both ways
    ['Kind', 'kind', ['Avery', 'blake', 'Devon', 'Eden', 'Casey'], ['Casey', 'Eden', 'Devon', 'blake', 'Avery']],
    ['Status', 'status', ['Avery', 'blake', 'Casey', 'Eden', 'Devon'], ['Devon', 'Avery', 'blake', 'Casey', 'Eden']],
    ['Capacity today', 'capacity', ['Eden', 'blake', 'Avery', 'Devon', 'Casey'], ['Devon', 'Avery', 'blake', 'Eden', 'Casey']], // a stakeholder has none
    ['Capacity changes', 'changes', ['blake', 'Devon', 'Eden', 'Avery', 'Casey'], ['Avery', 'blake', 'Devon', 'Eden', 'Casey']],
  ] as const;
  for (const [name, key, up, down] of cases) {
    const column = heading(page, name);
    await expect(column).toHaveAttribute('aria-sort', 'none');
    await column.getByRole('button').click();
    await expect(column).toHaveAttribute('aria-sort', 'ascending');
    await expect(names(page), `${name} up`).toHaveText([...up]);
    await expect(page).toHaveURL(new RegExp(`[?&]sort=${key}$`));
    await column.getByRole('button').click();
    await expect(column).toHaveAttribute('aria-sort', 'descending');
    await expect(names(page), `${name} down`).toHaveText([...down]);
    await page.reload();
    await expect(names(page), `${name} down, from the link`).toHaveText([...down]);
    await column.getByRole('button').click();
    await expect(column).toHaveAttribute('aria-sort', 'none');
    await expect(names(page)).toHaveText(ALL);
    await expect(page).not.toHaveURL(/sort=/);
  }
  // by the keyboard; the heading keeps it
  const button = heading(page, 'Name').getByRole('button');
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Name')).toHaveAttribute('aria-sort', 'ascending');
  await page.keyboard.press('Space');
  await expect(names(page)).toHaveText([...ALL].reverse());
  await expect(button).toBeFocused();
});

test('[e2e] kind, company, status and text filter the people; the choices are in the URL, as chips and in the count, and go one by one or all at once', async ({ page, entrySite }) => {
  await visit(page, entrySite, '/team', 'team-table');
  const count = page.getByTestId('filter-count');
  await expect(count).toHaveText('5 people');
  await expect(count).toHaveAttribute('role', 'status');
  await page.getByTestId('filter-button-kind').click();
  await expect(page.getByTestId('filter-menu-kind').locator('label')).toHaveText(['Team member', 'Consultant', 'Project manager', 'Planned hire', 'Stakeholder']);
  await expectNoSeriousViolations(page, 'Team with the Kind menu open');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('filter-button-kind')).toBeFocused();

  await pick(page, 'kind', 'Consultant', 'Stakeholder');
  await expect(names(page)).toHaveText(['blake', 'Casey']);
  await expect(count).toHaveText('2 of 5 people');
  await expect(page.getByTestId('filter-button-kind')).toHaveText('Kind (2)');
  await page.getByTestId('filter-chip-kind-consultant').getByRole('button', { name: 'Remove Kind: Consultant' }).click();
  await expect(names(page)).toHaveText(['Casey']);
  await page.getByTestId('filter-button-clear').click();
  await expect(names(page)).toHaveText(ALL);
  await expect(page).not.toHaveURL(/\?/);

  await page.getByTestId('filter-button-company').click();
  await expect(page.getByTestId('filter-menu-company').locator('label')).toHaveText(['Example Corp', 'Vendor, Example Ltd', 'No company']);
  await page.keyboard.press('Escape');
  await pick(page, 'company', 'Vendor, Example Ltd', 'No company');
  await expect(names(page)).toHaveText(['blake', 'Casey', 'Eden']);
  await expect(page.getByTestId('filter-chip-company-')).toContainText('Company: No company');
  await pick(page, 'status', 'Inactive');
  await expect(page.getByTestId('team-table')).toHaveCount(0);
  await page.goBack(); // the last choice only
  await expect(names(page)).toHaveText(['blake', 'Casey', 'Eden']);
  await page.getByTestId('filter-button-clear').click();
  await pick(page, 'status', 'Inactive');
  await expect(names(page)).toHaveText(['Devon']);
  await page.getByTestId('filter-button-clear').click();

  // the text: in the name or the company, whatever the case
  const box = page.getByRole('searchbox', { name: 'Name or company' });
  await box.fill('EXAMPLE');
  await expect(names(page)).toHaveText(['Avery', 'blake', 'Devon']);
  await expect(page).toHaveURL(/[?&]q=EXAMPLE$/);
  await expect(box).toBeFocused();
  await box.fill('ede');
  await expect(names(page)).toHaveText(['Eden']);
  await page.getByTestId('filter-chip-q').getByRole('button').click();
  await expect(box).toHaveValue('');
  await expect(names(page)).toHaveText(ALL);
});

test('[e2e] a link brings back filters and sort together; nobody matches: said, with a way out that keeps the sort', async ({ page, entrySite }) => {
  await visit(page, entrySite, '/team', 'team-table');
  await pick(page, 'company', 'Example Corp', 'Vendor, Example Ltd');
  await heading(page, 'Capacity today').getByRole('button').click();
  await page.getByTestId('filter-input-q').fill('e');
  await expect(page).toHaveURL(/q=e/);
  await page.goto(page.url());
  await expect(names(page)).toHaveText(['blake', 'Avery', 'Devon']);
  await expect(heading(page, 'Capacity today')).toHaveAttribute('aria-sort', 'ascending');
  await expect(page.getByTestId('filter-chip-company-Vendor, Example Ltd')).toBeVisible();
  await expect(page.getByTestId('filter-input-q')).toHaveValue('e');
  await expectNoSeriousViolations(page, 'Team filtered and sorted');

  await page.getByTestId('filter-input-q').fill('zzz');
  const empty = page.getByTestId('state-filtered-empty-team');
  await expect(empty.getByRole('heading', { name: 'No one matches' })).toBeVisible();
  await expect(empty).toContainText('Text: zzz');
  await expect(page.getByTestId('filter-count')).toHaveText('0 of 5 people');
  await expectNoSeriousViolations(page, 'Team with nobody shown');
  await empty.getByRole('button', { name: 'Clear filters' }).click();
  await expect(names(page)).toHaveText(['Eden', 'blake', 'Avery', 'Devon', 'Casey']);
  await expect(page.getByTestId('filter-input-q')).toHaveValue('');
  await expect(page).toHaveURL(/\?sort=capacity$/);
});

test('[e2e] a person edited out of the filter leaves the list, and the keyboard goes to Add person', async ({ page, entrySite }) => {
  await visit(page, entrySite, '/team?status=inactive', 'team-table');
  await page.getByRole('button', { name: 'Edit… Devon' }).click();
  await page.getByTestId('dialog-person-edit').getByLabel('Status').selectOption({ label: 'Active' });
  await page.getByTestId('dialog-person-edit').getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.getByTestId('state-filtered-empty-team')).toBeVisible();
  await expect(page.getByTestId('team-button-add')).toBeFocused();
});
