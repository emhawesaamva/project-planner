// OWN-D168 (2) to (7): what a planner's walk through the app found. The plan is built through the API on a database of its own; synthetic names only.
// Today of the site is Friday 2026-12-04.
import type { Page } from '@playwright/test';
import { entryTest, expect, expectNoSeriousViolations, read, visit, write } from '../support/entry.ts';

const test = entryTest('pw');

const WIDTHS = [1440, 900, 390];
const ids: Record<string, string> = {};
const sideways = (page: Page) => page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
const lines = async (page: Page): Promise<string[]> => (await page.locator('button[data-line-button]').allTextContents()).map((text) => text.replace(/^[▸▾]/, '').trim()).sort();

// The file runs in parallel, so a worker can take a second group of its tests and run this again on the same site: the plan, which no test changes, is there.
test.beforeAll(async ({ request, entrySite, bearer }) => {
  const people = await read<{ id: string; name: string }[]>(request, entrySite, bearer, '/people');
  if (people.length > 0) {
    for (const person of people) ids[person.name.toLowerCase()] = person.id;
    return;
  }
  const add = async (path: string, data: Record<string, unknown>): Promise<string> => ((await write(request, entrySite, bearer, 'post', path, data)) as { id: string }).id;
  const goal = await add('/goals', { name: 'Goal One', color: '#2a78d6' });
  ids.robin = await add('/people', { name: 'Robin', kind: 'team' });
  ids.sasha = await add('/people', { name: 'Sasha', kind: 'team' });
  await add('/projects', { key: 'pw-active', title: 'Active Work', lifecycle: 'active', startDate: '2026-11-02', sizeDays: 10, goalIds: [goal] });
  await add('/projects', { key: 'pw-proposed', title: 'Proposed Work', lifecycle: 'proposed', startDate: '2026-12-07', sizeDays: 5, goalIds: [goal] });
  await add('/projects/pw-active/assignments', { personId: ids.robin, allocationPercent: 50 });
  await add('/projects/pw-active/milestones', { name: 'Requirements agreed', date: '2026-12-01' });
  await add('/projects', { key: 'pw-today', title: 'Due Today', lifecycle: 'active', startDate: '2026-11-02', sizeDays: 5 });
  await add('/projects/pw-today/milestones', { name: 'Kick-off', date: '2026-12-04' });
  await add('/projects/pw-active/dependencies', { type: 'vendor', title: 'Owned by Robin', ownerId: ids.robin, needBy: '2026-12-10' });
  await add('/projects/pw-active/dependencies', { type: 'vendor', title: 'Owned by Sasha', ownerId: ids.sasha, needBy: '2026-12-11' });
  await add('/projects/pw-active/dependencies', { type: 'vendor', title: 'Owned by nobody', needBy: '2026-12-12' });
});

for (const width of WIDTHS) {
  test.describe(`at ${width} px`, () => {
    test.beforeEach(async ({ page }) => { await page.setViewportSize({ width, height: 900 }); });

    test(`OWN-D168 [e2e] ${width}: Goals says Proposed for a proposed project`, async ({ page, entrySite }) => {
      await visit(page, entrySite, '/goals', 'goals-ready');
      await expect(page.getByTestId('goals-project-pw-proposed').locator('.chip')).toHaveText('Proposed');
      await expect(page.getByTestId('goals-project-pw-active').locator('.chip')).toHaveText('Active');
      expect(await sideways(page)).toBe(0);
      await expectNoSeriousViolations(page, `Goals at ${width} px`);
    });

    test(`OWN-D168 [e2e] ${width}: Quarters says No schedule, not Starts and ends, for a project that has a start and cannot be scheduled`, async ({ page, entrySite }) => {
      await visit(page, entrySite, '/quarters', 'quarters-ready');
      await expect(page.getByTestId('quarters-chip-status-pw-proposed')).toHaveText('No schedule');
      await expect(page.getByTestId('quarters-chip-status-pw-active').first()).toHaveText(/Starts/);
      expect(await sideways(page)).toBe(0);
      await expectNoSeriousViolations(page, `Quarters at ${width} px`);
    });

    test(`OWN-D168 [e2e] ${width}: the closed Home card says a late next milestone is late, in the words of the open card; one due today is not late`, async ({ page, entrySite }) => {
      await visit(page, entrySite, '/', 'projects-ready');
      const next = page.getByTestId('projects-card-next-pw-active');
      await expect(next).toHaveText('Next: Late 3 days · Requirements agreed, 12/1/26');
      await expect(page.getByTestId('projects-card-next-pw-today')).toHaveText('Next: Kick-off, 12/4/26');
      await page.getByTestId('projects-card-toggle-pw-active').click();
      await expect(page.getByTestId('projects-peek-milestones-pw-active').getByRole('listitem')).toHaveText('Late 3 days · 1. Requirements agreed, 12/1/26');
      await expect(next).toHaveText(/^Next: Late 3 days · /);
      expect(await sideways(page)).toBe(0);
      await expectNoSeriousViolations(page, `Home at ${width} px`);
    });

    test(`OWN-D168 [e2e] ${width}: Dependencies by person: owner or on the project (a link without a role), or owner only, in the URL; the tiles follow`, async ({ page, entrySite }) => {
      await visit(page, entrySite, '/dependencies', 'deps-ready');
      await expect(page.getByTestId('deps-select-role')).toHaveCount(0); // nothing to choose without a person
      await visit(page, entrySite, `/dependencies?person=${ids.robin}`, 'deps-ready');
      const role = page.getByLabel('Person is');
      await expect(role).toHaveValue('any');
      expect(await lines(page)).toEqual(['Owned by Robin', 'Owned by Sasha', 'Owned by nobody']);
      await role.selectOption('owner');
      await expect(page).toHaveURL(new RegExp(`person=${ids.robin}.*role=owner`));
      await expect.poll(() => lines(page)).toEqual(['Owned by Robin']);
      await expect(page.getByTestId('deps-kpi-value-open')).toHaveText('1');
      await expect(page.getByTestId('deps-kpi-value-noOwner')).toHaveText('0');
      await expect(page.getByTestId('filter-count')).toHaveText('1 dependency');
      expect(await sideways(page)).toBe(0);
      await expectNoSeriousViolations(page, `Dependencies at ${width} px`);
      // Sasha is on no project: the owner's own line is there all the same
      await visit(page, entrySite, `/dependencies?person=${ids.sasha}&role=owner`, 'deps-ready');
      expect(await lines(page)).toEqual(['Owned by Sasha']);
      await visit(page, entrySite, `/dependencies?person=${ids.sasha}&role=owner&type=staffing`, 'deps-ready');
      await expect(page.getByTestId('state-filtered-empty-deps')).toContainText('Owner: Sasha');
      await page.getByRole('button', { name: 'Clear filters' }).click();
      await expect(page).not.toHaveURL(/person=|role=|type=/);
      await expect.poll(() => lines(page)).toHaveLength(3);
    });
  });
}

test('OWN-D168 [e2e] on a phone More closes when a page is chosen from it, also the page that is open', async ({ page, entrySite }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await visit(page, entrySite, '/', 'projects-ready');
  const more = page.getByTestId('nav-button-more');
  const panel = page.locator('.rail-more-panel');
  for (const [slug, heading] of [['what-if', 'What if'], ['team', 'Team'], ['team', 'Team']] as const) {
    await more.click();
    await expect(panel).toBeVisible();
    await panel.getByTestId(`nav-link-${slug}`).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
    await expect(panel).toHaveCount(0);
    await expect(more).toHaveAttribute('aria-expanded', 'false');
  }
  await more.focus();
  await page.keyboard.press('Enter');
  await panel.getByTestId('nav-link-quarters').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('quarters-ready')).toBeAttached();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused(); // the keyboard goes on in the page that was chosen
  expect(await sideways(page)).toBe(0);
  await expectNoSeriousViolations(page, 'the page chosen from More');
});

for (const width of WIDTHS) {
  test(`OWN-D168 [e2e] ${width}: one hover card at a time on the Roadmap: the newest, from the pointer or from the keyboard`, async ({ page, entrySite }) => {
    await page.setViewportSize({ width, height: 900 });
    await visit(page, entrySite, '/roadmap', 'roadmap-ready');
    const cards = page.locator('.gantt-card:popover-open');
    const card = (key: string) => page.getByTestId(`roadmap-card-${key}`);
    await page.getByTestId('roadmap-people-pw-active').focus();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('roadmap-bar-pw-active')).toBeFocused();
    await expect(card('pw-active')).toBeVisible();
    await page.getByTestId('roadmap-bar-pw-proposed').hover();
    await expect(card('pw-proposed')).toBeVisible();
    await expect(cards).toHaveCount(1);
    await expect(card('pw-active')).toHaveCount(0);
    await page.getByTestId('roadmap-people-pw-active').focus(); // the pointer stays on the other bar
    await page.keyboard.press('Tab');
    await expect(card('pw-active')).toBeVisible();
    await expect(cards).toHaveCount(1);
    await expect(card('pw-proposed')).toHaveCount(0);
    expect(await sideways(page)).toBe(0);
    await expectNoSeriousViolations(page, `the Roadmap with a card at ${width} px`);
  });
}

test('OWN-D168 [e2e] Owner only without the names of the people says so and offers to read again; it does not say that nothing matches', async ({ page, entrySite }) => {
  await visit(page, entrySite, '/', 'projects-ready');
  let fail = true;
  await page.route('**/api/v1/people?*', (route) => (fail ? route.fulfill({ status: 500, contentType: 'application/problem+json', body: JSON.stringify({ type: 'about:blank', title: 'Something went wrong', status: 500, detail: 'The people could not be read.', code: 'internal_error' }) }) : route.continue()));
  await page.goto(`${entrySite.api.baseUrl}/dependencies?person=${ids.robin}&role=owner`);
  await expect(page.getByTestId('state-error-deps')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('state-filtered-empty-deps')).toHaveCount(0);
  fail = false;
  await page.getByTestId('state-error-deps').getByRole('button', { name: 'Retry' }).click();
  await expect.poll(() => lines(page)).toEqual(['Owned by Robin']);
});
