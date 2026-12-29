// OWN-D165: the project page says nothing untrue about finished work, a closed project or one with no schedule. The plan is built through the API on a
// database of its own; today of the site is Friday 2026-12-04. Synthetic names only.
import { entryTest, expect, expectNoSeriousViolations, visit, write } from '../support/entry.ts';

const test = entryTest('cs');

test.describe('The sentences of the project page (OWN-D165)', () => {
  test('OWN-D165 [e2e] finished work is not "Remaining scope ÷ people", a closed project with people is not "No one allocated yet", and people are loaded only once there is a schedule; axe is clean and nothing scrolls sideways at 1440, 900 and 390 px', async ({ page, request, entrySite, bearer }) => {
    const post = <T = { id: string; version: number }>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
    const ana = await post('/people', { name: 'Ana Able', kind: 'team' });
    for (const [key, body] of [['said-done', { startDate: '2026-11-02', sizeDays: 5, remainingDays: 0 }], ['said-later', { startDate: '2026-11-02', sizeDays: 5 }], ['said-never', { startDate: '2026-11-02', sizeDays: 5 }]] as const) {
      await post('/projects', { key, title: `Sentences ${key}`, lifecycle: 'active', ...body });
      await post(`/projects/${key}/assignments`, { personId: ana.id, allocationPercent: 50 });
    }
    await post('/projects', { key: 'said-open', title: 'Sentences open', lifecycle: 'active' });
    for (const [key, lifecycle] of [['said-later', 'deferred'], ['said-never', 'cancelled']] as const) {
      const now = await (await request.get(`${entrySite.api.baseUrl}/api/v1/projects/${key}`, { headers: { authorization: `Bearer ${bearer}` } })).json() as { data: { version: number } };
      await write(request, entrySite, bearer, 'patch', `/projects/${key}`, { lifecycle, closure: { date: '2026-12-04' } }, now.data.version);
    }

    await visit(page, entrySite, '/projects/said-done', 'project-ready');
    const panel = page.getByTestId('project-triangle');
    await expect(panel).toContainText('No work remains: whole scope ÷ people from the start. Complete the project to record the End date');
    await expect(panel).not.toContainText('Remaining scope');

    for (const [key, word] of [['said-later', 'deferred'], ['said-never', 'cancelled']] as const) {
      await visit(page, entrySite, `/projects/${key}`, 'project-ready');
      await expect(page.getByTestId('project-triangle-people')).toHaveText(`Not counted: the project is ${word}`);
      await expect(page.getByTestId('project-section-people')).toContainText('Ana Able');
    }

    await visit(page, entrySite, '/projects/said-open', 'project-ready');
    await page.getByTestId('project-header-lifecycle-pill').click();
    await expect(page.getByTestId('project-status-meaning-active')).toContainText('its people are loaded once it has a schedule');
    await expect(page.getByTestId('project-status-meaning-paused')).toContainText('its people are loaded again, if it has a schedule');
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoSeriousViolations(page, `the status dialog at ${width} px`);
      expect(await page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth), `${width}`).toBeLessThanOrEqual(0);
    }
  });
});
