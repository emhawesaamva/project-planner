// Owner 2026-12-30: the page of everyone's load is called Workload and lives at `/workload` (before: People, `/people`), and a person's page is under Team, at
// `/team/:id` (before: `/people/:id`). The old addresses do not lead there: they are unknown addresses like any other. Read-only on the plan fixture.
import { test, expect, visit } from '../support/screens.ts';

const at = (url: string): string => { const { pathname, search, hash } = new URL(url); return `${pathname}${search}${hash}`; };

test.describe('Workload, and a person under Team', () => {
  test('[e2e] the page is called Workload in the rail, the heading, the tab, the settings and the list of shortcuts', async ({ page, site }) => {
    await visit(page, site, '/', 'projects-ready');
    await page.getByTestId('nav-link-workload').click();
    await expect(page.getByTestId('load-ready')).toBeAttached();
    expect(at(page.url())).toBe('/workload');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Workload');
    await expect(page).toHaveTitle(/^Workload - /);
    await expect(page.getByTestId('nav-link-workload')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('nav-rail').getByRole('link', { name: 'People', exact: true })).toHaveCount(0);
    await page.getByRole('heading', { level: 1 }).focus();
    await page.keyboard.press('?');
    await expect(page.getByTestId('dialog-shortcuts')).toContainText('Workload, in the table');
    await page.keyboard.press('Escape');
    await visit(page, site, '/settings/general', 'settings-ready');
    await page.getByTestId('settings-people').getByRole('link', { name: 'Workload' }).click();
    await expect(page.getByTestId('load-ready')).toBeAttached();
  });

  test('[e2e] a person: from Team by the name and back by the breadcrumb, and by a link of its own; the page is a file of its own', async ({ page, site }) => {
    await visit(page, site, '/team', 'team-table');
    const people = (await (await page.request.get(`${site.api.baseUrl}/api/v1/people`)).json()) as { data: { id: string; name: string }[] };
    const person = people.data.find((one) => one.name === 'Casey') as { id: string; name: string };
    const [file] = await Promise.all([
      page.waitForResponse((response) => /\/assets\/Person-[^/]+\.js$/.test(response.url())),
      page.getByTestId(`team-person-${person.id}-name`).getByRole('link').click(),
    ]);
    expect(file.status()).toBe(200);
    await expect(page.getByTestId('person-ready')).toBeAttached();
    expect(at(page.url())).toBe(`/team/${person.id}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await expect(page.getByTestId('nav-link-team')).toHaveAttribute('aria-current', 'page');
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Team' }).click();
    await expect(page.getByTestId('team-table')).toBeVisible();
    expect(at(page.url())).toBe('/team');

    await visit(page, site, `/team/${person.id}`, 'person-ready');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Casey');
    await visit(page, site, '/team/nobody', 'state-restricted-person'); // an unknown person is the not-found state
  });

  test('[e2e] the old addresses /people and /people/:id show the not-found page and stay in the address bar', async ({ page, site }) => {
    await visit(page, site, '/team', 'team-table');
    const people = (await (await page.request.get(`${site.api.baseUrl}/api/v1/people`)).json()) as { data: { id: string; name: string }[] };
    const casey = people.data.find((one) => one.name === 'Casey') as { id: string };
    for (const path of ['/people', '/people?q=alpha', `/people/${casey.id}`]) {
      await visit(page, site, path, 'state-restricted-shell');
      await expect(page.getByRole('heading', { level: 1 }), path).toHaveText('Page not found');
      expect(at(page.url())).toBe(path);
    }
  });
});
