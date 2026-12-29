// OWN-D21 (2026-12-15): "Open in Jira" before "Group by milestone" above the Plan tasks table: a link that opens a Jira search for the Jira keys of
// the project's tasks in a new tab. `settings.jiraBaseUrl` is set through the API (a token write needs the previewHash of a preview of the same update),
// on a worker database of its own (`jiraSite`); the external address is never opened (the suite's guard fails on a foreign request), only the link's
// attributes are asserted. Synthetic names and keys only.
import { test, expect, read, write, visit, expectNoSeriousViolations } from '../support/screens.ts';
import type { Page } from '@playwright/test';

const BASE = 'https://jira.invalid';

async function setJiraBase(request: Parameters<typeof read>[0], site: Parameters<typeof read>[1], bearer: string, value: string | null): Promise<void> {
  const reason = 'OWN-D21 e2e fixture data (synthetic)';
  const settings = await read<{ version: number }>(request, site, bearer, '/settings');
  const headers = { authorization: `Bearer ${bearer}` };
  const operation = { op: 'update', entity: 'settings', id: 'settings', expectedVersion: settings.version, data: { jiraBaseUrl: value } };
  const preview = await request.post(`${site.api.baseUrl}/api/v1/changes/preview`, { headers, data: { operations: [operation], reason } });
  expect(preview.status(), await preview.text()).toBe(200);
  const previewHash = ((await preview.json()) as { data: { previewHash: string } }).data.previewHash;
  const patched = await request.patch(`${site.api.baseUrl}/api/v1/settings`, { headers: { ...headers, 'if-match': `"${settings.version}"` }, data: { jiraBaseUrl: value, reason, previewHash } });
  expect(patched.status(), await patched.text()).toBe(200);
}

const ref = (system: string, key: string) => ({ system, key, url: null, note: null });

/** The top of the link and of the checkbox label: the same line when they differ by a few pixels at most. */
async function tops(page: Page): Promise<{ link: number; check: number; linkRight: number; checkLeft: number }> {
  const link = (await page.getByTestId('project-tasks-jira').boundingBox()) as { y: number; x: number; width: number; height: number };
  const check = (await page.locator('label.project-check').boundingBox()) as { y: number; x: number; width: number; height: number };
  return { link: link.y + link.height / 2, check: check.y + check.height / 2, linkRight: link.x + link.width, checkLeft: check.x };
}

test.describe('Open in Jira (OWN-D21)', () => {
  test('OWN-D21 [e2e] the Plan tasks section has an "Open in Jira" link before "Group by milestone", on the same line, that opens a Jira search for the tasks\' Jira keys in a new tab; no link without Jira keys; axe is green', async ({ page, request, jiraSite, bearer }) => {
    await setJiraBase(request, jiraSite, bearer, BASE);
    const withJira = await write(request, jiraSite, bearer, 'post', '/projects', { key: 'jira-one', title: 'Jira One', lifecycle: 'active', rank: 1, startDate: '2027-02-01', sizeDays: 10 });
    await write(request, jiraSite, bearer, 'post', `/projects/${withJira.key}/tasks`, { name: 'Task one', externalRefs: [ref('jira', 'SYN-101'), ref('github', 'SYN-555')] });
    await write(request, jiraSite, bearer, 'post', `/projects/${withJira.key}/tasks`, { name: 'Task two', externalRefs: [ref('jira', 'SYN-202')] });
    await write(request, jiraSite, bearer, 'post', `/projects/${withJira.key}/tasks`, { name: 'Task three (duplicate key)', externalRefs: [ref('jira', 'SYN-101')] });
    const without = await write(request, jiraSite, bearer, 'post', '/projects', { key: 'jira-two', title: 'Jira Two', lifecycle: 'active', rank: 2, startDate: '2027-02-01', sizeDays: 10, epic: 'SYN-900' }); // OWN-D44: a project's own reference is its one Epic (`externalRefs` on a project is refused)
    await write(request, jiraSite, bearer, 'post', `/projects/${without.key}/tasks`, { name: 'Task with another system only', externalRefs: [ref('github', 'SYN-777')] });

    await visit(page, jiraSite, `/projects/${withJira.key}`, 'project-ready');
    const link = page.getByTestId('project-tasks-jira');
    await expect(link).toHaveAttribute('href', `${BASE}/issues?jql=key%20IN(SYN-101%2C%20SYN-202)%20ORDER%20BY%20status%20ASC`);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    await expect(link).toHaveAttribute('aria-label', 'Open in Jira (opens in a new tab)');
    await expect(link).toHaveText('Open in Jira');
    await expect(link).toHaveClass(/\bbtn\b/);

    // before the checkbox, on the same line, at a desktop width and at 390 px
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(link).toBeVisible();
      const at = await tops(page);
      expect(Math.abs(at.link - at.check), `${width} px: same line`).toBeLessThanOrEqual(4);
      expect(at.linkRight, `${width} px: link before the checkbox`).toBeLessThanOrEqual(at.checkLeft);
      expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), `${width} px: no sideways scroll`).toBe(true);
    }
    await expectNoSeriousViolations(page, 'the project page with the Open in Jira link');

    // the Epic of the project itself (OWN-D44) is not used, and another system's keys are not: no button
    await visit(page, jiraSite, `/projects/${without.key}`, 'project-ready');
    await expect(page.getByTestId('project-tasks-group')).toBeVisible();
    await expect(page.getByTestId('project-tasks-jira')).toHaveCount(0);

    // no base address: no button on the first project either
    await setJiraBase(request, jiraSite, bearer, null);
    await visit(page, jiraSite, `/projects/${withJira.key}`, 'project-ready');
    await expect(page.getByTestId('project-tasks-group')).toBeVisible();
    await expect(page.getByTestId('project-tasks-jira')).toHaveCount(0);
  });
});
