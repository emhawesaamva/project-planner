// OWN-D150 (b): a change that moves a project says which other projects wait on it, or on one of its milestones, and get it later: in the Start editor of the
// project page, in the strip of the Roadmap bar move, in Shift dates and on the What if screen. The words are the server's list (`impact.waitingChanges`).
// The plan is built through the API on a database of its own. Today of the site is Friday 2026-12-04. Synthetic names only.
import { entryTest, expect, expectNoSeriousViolations, read, visit, write, writesOf } from '../support/entry.ts';

const test = entryTest('dw');
test.describe.configure({ mode: 'serial' });

const UP = 'dep-up';
// Upstream Alpha starts Mon 12/14/26 with 10 days at 100%: it ends Mon 12/28 (12/25 is a holiday). A week later (Mon 12/21): milestone "Design" goes from Fri 12/18 to
// Mon 12/28 (five working days on), and the End date to Tue 1/5/27 (1/1 is a holiday).
const LINE = 'Waiting projects get it later: "Downstream Beta" waits on Upstream Alpha milestone 1, 12/18/26 → 12/28/26 (needed by 12/21/26); "Downstream Beta" waits on Upstream Alpha, 12/28/26 → 1/5/27.';

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const add = <T,>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  const blake = await add<{ id: string }>('/people', { name: 'Blake', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  const up = await add<{ id: string }>('/projects', { key: UP, title: 'Upstream Alpha', startDate: '2026-12-14', lifecycle: 'active', sizeDays: 10 });
  await add(`/projects/${UP}/assignments`, { personId: blake.id, allocationPercent: 100 });
  const design = await add<{ id: string }>(`/projects/${UP}/milestones`, { name: 'Design', date: '2026-12-18' });
  await add('/projects', { key: 'dep-down', title: 'Downstream Beta', startDate: '2027-01-11', lifecycle: 'active', sizeDays: 5 });
  await add('/projects/dep-down/dependencies', { type: 'project', title: 'Needs the design', target: { projectId: up.id, milestoneId: design.id }, needBy: '2026-12-21' });
  await add('/projects/dep-down/dependencies', { type: 'project', title: 'Needs all of it', target: { projectId: up.id } });
  await add('/projects', { key: 'dep-alone', title: 'Alone Gamma', startDate: '2026-12-14', lifecycle: 'active', sizeDays: 5 });
  await request.dispose();
});

test.describe('A move says who waits on what moves (OWN-D150 b)', () => {
  test('OWN-D150-AC-06 [e2e] the Start editor of the project page names the waiting project, what it waits on, the day before and after and the day it is needed; a project nobody waits on shows no such line', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${UP}`, 'project-ready');
    const sent = writesOf(page);
    await page.getByTestId('project-edit-startdate').click();
    await page.getByTestId('project-edit-startdate-input').fill('12/21/26');
    const line = page.getByTestId('project-edit-startdate-dependents');
    await expect(line).toHaveText(LINE);
    await expect(line).toHaveAttribute('role', 'status');
    await expectNoSeriousViolations(page, 'the Start editor with the line of waiting projects');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(line).toBeVisible();
    expect(await page.evaluate<number>('document.documentElement.scrollWidth')).toBeLessThanOrEqual(390);
    await page.setViewportSize({ width: 1440, height: 900 });
    // an earlier start delivers nothing later: the line goes
    await page.getByTestId('project-edit-startdate-input').fill('12/7/26');
    await expect(page.getByTestId('project-edit-startdate-preview')).toContainText('End date');
    await expect(line).toHaveCount(0);
    expect(sent).toEqual([]);
    expect((await read<{ startDate: string }>(request, entrySite, bearer, `/projects/${UP}`)).startDate).toBe('2026-12-14');

    await visit(page, entrySite, '/projects/dep-alone', 'project-ready');
    await page.getByTestId('project-edit-startdate').click();
    await page.getByTestId('project-edit-startdate-input').fill('12/21/26');
    await expect(page.getByTestId('project-edit-startdate-preview')).toContainText('End date');
    await expect(page.getByTestId('project-edit-startdate-dependents')).toHaveCount(0);
  });

  test('OWN-D150-AC-07 [e2e] the strip of a Roadmap bar moved by the keyboard says the same line before Move', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/roadmap?zoom=week', 'roadmap-ready');
    const sent = writesOf(page);
    await page.getByTestId(`roadmap-bar-${UP}`).focus();
    await page.keyboard.press('m');
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('roadmap-move-title')).toHaveText('Move "Upstream Alpha" to start Mon 12/21/26');
    await expect(page.getByTestId('roadmap-move-dependents')).toHaveText(LINE);
    await expectNoSeriousViolations(page, 'the move strip with the line of waiting projects');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('roadmap-move')).toHaveCount(0);
    expect(sent).toEqual([]);
  });

  test('OWN-D150-AC-08 [e2e] Shift dates says the same line with the End dates, before anything is saved', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/projects?view=table', 'projects-ready');
    const sent = writesOf(page);
    await page.getByTestId(`projects-select-${UP}`).check();
    await page.getByTestId('projects-bulkbar-shift').click();
    await expect(page.getByRole('dialog', { name: 'Shift dates' })).toBeVisible();
    await page.getByTestId('project-shiftform-from').fill('12/14/26');
    await page.getByTestId('project-shiftform-days').fill('5');
    await expect(page.getByTestId('project-shift-result')).toHaveAttribute('data-state', 'ready');
    await expect(page.getByTestId('project-shift-dependents')).toHaveText(LINE);
    await expectNoSeriousViolations(page, 'Shift dates with the line of waiting projects');
    await page.keyboard.press('Escape');
    expect(sent).toEqual([]);
  });

  test('OWN-D150-AC-09 [e2e] the What if screen says the same line while the start date is held, and no longer after Discard', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/what-if', 'whatif-ready');
    const sent = writesOf(page);
    await page.getByTestId(`whatif-start-${UP}`).fill('12/21/26');
    await page.getByTestId(`whatif-start-${UP}`).press('Enter');
    await expect(page.getByTestId('whatif-result')).toHaveAttribute('data-state', 'ready');
    await expect(page.getByTestId('whatif-dependents')).toHaveText(LINE);
    await expectNoSeriousViolations(page, 'What if with the line of waiting projects');
    await page.getByTestId('whatif-button-discard').click();
    await page.getByRole('dialog').getByRole('button', { name: /Discard/ }).click();
    await expect(page.getByTestId('whatif-dependents')).toHaveCount(0);
    expect(sent).toEqual([]);
  });
});
