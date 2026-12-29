// OWN-D150 (c): the More people card of the finish-by drawer. Someone on the project who is above 110% already is named, and then the card does not say that
// nobody goes above 110%; the figure "now" is called an average when the People panel of the page, which shows the first day, reads differently.
// The plan is built through the API on a database of its own. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, expectNoSeriousViolations, visit, write } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('dx');
test.describe.configure({ mode: 'serial' });

const card = (page: Page) => page.getByTestId('project-finishby-people');
async function ask(page: Page, site: Site, key: string, text: string): Promise<void> {
  await visit(page, site, `/projects/${key}`, 'project-ready');
  await page.getByRole('button', { name: 'Finish by…' }).click();
  await expect(page.getByTestId('drawer-finishby')).toBeVisible();
  await page.getByTestId('project-finishby-date').fill(text);
  await page.getByRole('button', { name: 'Work it out' }).click();
}

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const add = <T,>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  const person = (name: string, capacity: Record<string, unknown>[]) => add<{ id: string }>('/people', { name, kind: 'team', capacity });
  const avery = await person('Avery', [{ from: '2026-01-01', percent: 100 }]);
  const blake = await person('Blake', [{ from: '2026-01-01', percent: 100 }]);
  const casey = await person('Casey', [{ from: '2026-01-01', percent: 100 }, { from: '2027-02-15', percent: 50 }]);
  const work = async (key: string, title: string, sizeDays: number, people: [{ id: string }, number][]) => {
    await add('/projects', { key, title, lifecycle: 'active', startDate: '2027-02-01', sizeDays });
    for (const [who, allocationPercent] of people) await add(`/projects/${key}/assignments`, { personId: who.id, allocationPercent });
  };
  // Avery: 100% on the other project and 40% here is 140% in February
  await work('over-there', 'Over There', 200, [[avery, 100]]);
  await work('over-here', 'Over Here', 10, [[avery, 40], [blake, 10]]);
  // Casey at 50% of the project: 0.5 people on Feb 1, and half of that from Feb 15 on
  await work('avg-here', 'Average Here', 10, [[casey, 50]]);
  await request.dispose();
});

test.describe('The More people card of the finish-by drawer (OWN-D150 c)', () => {
  test('OWN-D150-AC-14 [e2e] someone above 110% already is named, and the card does not say that nobody goes above 110%', async ({ page, entrySite }) => {
    await ask(page, entrySite, 'over-here', '2/26/27');
    await expect(card(page)).toContainText('Avery is above 110% in a month already and can give no more. The others on it now can give this, and nobody else goes above 110%.');
    await expect(card(page)).not.toContainText('without anyone going above 110%');
    await expectNoSeriousViolations(page, 'the finish-by drawer naming who is above 110%');
  });

  test('OWN-D150-AC-15 [e2e] the figure now is called an average when the People panel, which shows the first day, reads differently, and both figures are given', async ({ page, entrySite }) => {
    await ask(page, entrySite, 'avg-here', '2/26/27');
    // 10 days by Feb 26 on 19 working days: 0.53 people. Now: 0.5 for 10 days and 0.25 for 9 = 7.25 days on 19: 0.38
    await expect(card(page)).toContainText('0.53 people instead of 0.38 on average');
    await expect(card(page)).toContainText('0.38 people is the average up to 2/26/27; on 2/1/27 it is 0.5 people, the figure of the People panel.');
    await expect(card(page)).toContainText('can give this without anyone going above 110% in a month');
    await expect(page.getByTestId('project-triangle-people')).toContainText('0.5 people');
    // where the two agree, nothing is called an average
    await ask(page, entrySite, 'over-here', '2/26/27');
    await expect(card(page)).toContainText('instead of 0.5');
    await expect(card(page)).not.toContainText('on average');
  });
});
