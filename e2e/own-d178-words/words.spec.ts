// OWN-D178 (2026-12-29): what a planner's walk found said wrongly or not at all. The plan is built through the API on a database of its own; today of the site is
// Friday 2026-12-04. Synthetic names only.
import type { APIRequestContext, Page } from '@playwright/test';
import { entryTest, expect, expectNoSeriousViolations, read, visit, write } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('wd');
test.describe.configure({ mode: 'default' }); // one plan, one worker; a failure does not stop the others

interface Doc { id: string; version: number }
const ids: Record<string, string> = {};
const version = async (request: APIRequestContext, site: Site, bearer: string, path: string) => (await read<Doc>(request, site, bearer, path)).version;

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const add = async (path: string, body: Record<string, unknown>) => (await write<Doc>(request, entrySite, bearer, 'post', path, body)).id;
  const act = async (path: string, body: Record<string, unknown>, of: string) => write(request, entrySite, bearer, 'post', path, body, await version(request, entrySite, bearer, of));
  const goal = await add('/goals', { name: 'Better service', color: '#2a78d6' });
  ids.robin = await add('/people', { name: 'Robin Reed', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  const staffed = async (key: string, title: string, body: Record<string, unknown>) => {
    await add('/projects', { key, title, lifecycle: 'active', startDate: '2026-11-16', ...body });
    await add(`/projects/${key}/assignments`, { personId: ids.robin, allocationPercent: 50 });
  };
  await staffed('wd-portal', 'Portal Refresh', { sizeDays: 8, goalIds: [goal] });
  await add('/projects/wd-portal/milestones', { name: 'Design agreed', date: '2026-12-02' });
  ids.vendor = await add('/projects/wd-portal/dependencies', { type: 'vendor', title: 'Vendor contract', needBy: '2026-12-03' });
  await write(request, entrySite, bearer, 'patch', `/dependencies/${ids.vendor}`, { status: 'resolved', resolvedOn: '2026-12-04' }, await version(request, entrySite, bearer, `/dependencies/${ids.vendor}`));
  await staffed('wd-closed', 'Closed Early', { sizeDays: 5, remainingDays: 5 });
  await act('/projects/wd-closed/complete', { date: '2026-12-03' }, '/projects/wd-closed');
  // its one task is done; a milestone holds the End date, so the project runs on with nothing to do
  await staffed('wd-held', 'Held Work', {});
  const only = await add('/projects/wd-held/tasks', { name: 'All of it', effortDays: 5 });
  await act(`/tasks/${only}/status`, { status: 'done', actualFinish: '2026-12-03' }, `/tasks/${only}`);
  await add('/projects/wd-held/milestones', { name: 'Handover', date: '2027-01-29' });
  await staffed('wd-later', 'Later Work', { startDate: '2027-02-01' });
  const ready = await add('/projects/wd-later/milestones', { name: 'Ready' });
  await add('/projects/wd-later/tasks', { name: 'Do it', effortDays: 10, milestoneId: ready });
  // away the whole of January, with work before and after it; nothing waits
  ids.sam = await add('/people', { name: 'Sam Stone', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }, { from: '2027-01-01', percent: 0 }, { from: '2027-02-01', percent: 100 }] });
  await add('/projects', { key: 'wd-away', title: 'Away Work', lifecycle: 'active', startDate: '2026-12-07', sizeDays: 25 });
  await add('/projects/wd-away/assignments', { personId: ids.sam, allocationPercent: 100 });
  // OWN-D173: away from 12/14/26 to 1/3/27: one project was to start then, the other had begun; neither waits
  ids.noor = await add('/people', { name: 'Noor Hale', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }, { from: '2026-12-14', percent: 0 }, { from: '2027-01-04', percent: 100 }] });
  for (const [key, title, startDate] of [['wd-leave', 'Leave Work', '2026-12-14'], ['wd-begun', 'Begun Work', '2026-12-07']] as const) {
    await add('/projects', { key, title, lifecycle: 'active', startDate, sizeDays: 10 });
    await add(`/projects/${key}/assignments`, { personId: ids.noor, allocationPercent: 50 });
  }
  // proposed, activated, cancelled, reopened, cancelled again
  await add('/projects', { key: 'wd-shut', title: 'Shut Work', lifecycle: 'proposed' });
  for (const step of ['activate', 'cancel', 'reopen', 'cancel']) await act(`/projects/wd-shut/${step}`, {}, '/projects/wd-shut');
  // deferred, then cancelled: it was closed all along
  await add('/projects', { key: 'wd-twice', title: 'Twice Closed', lifecycle: 'proposed' });
  for (const step of ['defer', 'cancel']) await act(`/projects/wd-twice/${step}`, {}, '/projects/wd-twice');
  await request.dispose();
});

const cell = (page: Page, testId: string) => page.getByTestId(testId);

test('OWN-D178-AC-01 [e2e] Goals and Home say the same of a next milestone whose date has passed', async ({ page, entrySite }) => {
  await visit(page, entrySite, '/goals', 'goals-ready');
  await expect(page.locator('.g-kpis').first()).toContainText('Late 2 days · Design agreed, 12/2/26');
  await visit(page, entrySite, '/', 'projects-ready');
  await expect(cell(page, 'projects-card-next-wd-portal')).toHaveText('Next: Late 2 days · Design agreed, 12/2/26');
});

test('OWN-D178-AC-02 [e2e] a resolved dependency keeps its needed-by date on the project page', async ({ page, entrySite }) => {
  await visit(page, entrySite, '/projects/wd-portal', 'project-ready');
  await expect(cell(page, `project-dependency-${ids.vendor}-need`)).toHaveText('12/3/26 (entered on the dependency)');
});

test('OWN-D178-AC-04 [e2e] a completed project says how much work it was, not that work remains', async ({ page, entrySite }) => {
  await visit(page, entrySite, '/projects/wd-closed', 'project-ready');
  await expect(cell(page, 'project-triangle-scope')).toContainText('5 days of work');
  await expect(cell(page, 'project-triangle')).not.toContainText(/remaining/i);
});

test('OWN-D178-AC-06 [e2e] an earlier start from Finish by: the toast does not say that nothing else moved', async ({ page, entrySite }) => {
  await visit(page, entrySite, '/projects/wd-later', 'project-ready');
  await page.getByRole('button', { name: 'Finish by…' }).click();
  await cell(page, 'project-finishby-date').fill('2/12/27');
  await page.getByRole('button', { name: 'Work it out' }).click();
  await cell(page, 'project-finishby-start').getByRole('button').first().click();
  await cell(page, 'project-finishby-step-start-save').click();
  await expect(cell(page, 'toast-finishby')).toContainText('Start date saved. No other dates you entered were moved.');
});

for (const width of [1440, 390]) {
  test(`OWN-D178-AC-03, -07 [e2e] at ${width} px the Undo history says which way a project was archived and closed, and an unarchived project that is cancelled is not said to be in the plan`, async ({ page, entrySite }) => {
    await page.setViewportSize({ width, height: 900 });
    await visit(page, entrySite, '/settings/projects', 'settings-ready');
    await cell(page, 'settings-project-wd-shut-archive').click();
    await cell(page, 'dialog-project-archive').getByRole('button', { name: 'Archive project' }).click();
    await cell(page, 'settings-project-wd-shut-unarchive').click();
    await expect(cell(page, 'toast-project-unarchive')).toContainText('Project "Shut Work" unarchived. It is still cancelled, so it is not in the plan.');
    await visit(page, entrySite, '/history', 'history-ready');
    const said = (await page.locator('[data-testid^="history-text-"]').allInnerTexts()).filter((text) => text.includes('"Shut Work"'));
    expect(said.slice(0, 2)).toEqual(['Project "Shut Work" unarchived', 'Project "Shut Work" archived']);
    expect(said.slice(-5)).toEqual(['Project "Shut Work" closed', 'Project "Shut Work" reopened', 'Project "Shut Work" closed', 'Project "Shut Work" changed: status', 'Project "Shut Work" added']);
    const twice = (await page.locator('[data-testid^="history-text-"]').allInnerTexts()).filter((text) => text.includes('"Twice Closed"'));
    expect(twice).toEqual(['Project "Twice Closed" changed: closure, status', 'Project "Twice Closed" closed', 'Project "Twice Closed" added']);
    await expectNoSeriousViolations(page, `the Undo history at ${width} px`);
  });

  test(`OWN-D178-AC-11 [e2e] at ${width} px a completed project shows no remaining work in the Projects table and in its header and is not on the Roadmap, and the table says that a next milestone is late`, async ({ page, entrySite }) => {
    await page.setViewportSize({ width, height: 900 });
    await visit(page, entrySite, '/projects?view=table&cols=title,scope,remaining,next&lifecycle=active,complete', 'projects-ready');
    await expect(cell(page, 'projects-cell-wd-closed-scope')).toContainText('5 d');
    await expect(cell(page, 'projects-cell-wd-closed-remaining')).toHaveText('—');
    await expect(cell(page, 'projects-cell-wd-closed-remaining').getByRole('button')).toHaveCount(0); // nothing to enter
    await expect(cell(page, 'projects-cell-wd-portal-remaining')).toContainText('8 d');
    await expect(cell(page, 'projects-cell-wd-portal-remaining').getByRole('button')).toHaveCount(1);
    await expect(cell(page, 'projects-cell-wd-portal-next')).toHaveText('Late 2 days · Design agreed, 12/2/26');
    await expect(cell(page, 'projects-cell-wd-held-next')).toHaveText('Handover, 1/29/27');
    await expectNoSeriousViolations(page, `the Projects table at ${width} px`);

    await visit(page, entrySite, '/roadmap?lifecycle=active,complete', 'roadmap-ready');
    await expect(cell(page, 'roadmap-label-wd-portal')).toBeVisible();
    await expect(cell(page, 'roadmap-label-wd-closed')).toHaveCount(0); // a completed project is never on the Roadmap, so its Scope line is not either

    await visit(page, entrySite, '/projects/wd-closed', 'project-ready');
    await expect(cell(page, 'project-header-remaining-over')).toHaveText('—');
    await expect(cell(page, 'project-edit-remainingdays')).toHaveCount(0);
    await visit(page, entrySite, '/projects/wd-portal', 'project-ready');
    await expect(cell(page, 'project-edit-remainingdays')).toBeVisible();
    await expect(cell(page, 'project-header-remaining-over')).toHaveCount(0);
  });

  test(`OWN-D178-AC-08 [e2e] at ${width} px a month after the work is done is not called paused, on the Person page and in the drawer of Load`, async ({ page, entrySite }) => {
    await page.setViewportSize({ width, height: 900 });
    await visit(page, entrySite, `/people/${ids.robin}`, 'person-ready');
    await expect(cell(page, 'shell-main')).toContainText('Held Work — no work planned this month');
    await expect(cell(page, 'shell-main')).not.toContainText('paused');
    await visit(page, entrySite, '/people', 'load-ready');
    await cell(page, `load-cell-${ids.robin}-2027-01`).click();
    await expect(cell(page, 'load-popover-paused-wd-held')).toHaveText('Held Work — no work planned this month');
    await cell(page, 'load-popover').press('Escape');
    await visit(page, entrySite, `/people/${ids.sam}`, 'person-ready');
    await expect(cell(page, 'person-load-2027-01-projects')).toHaveText('Away Work — not available this month');
    await expect(cell(page, 'person-load-2027-02-projects')).toContainText('days of work');
  });
}

test('OWN-D173-AC-18 [e2e] a month in which the person is away on some days: no project is called paused, on the Person page and in the drawer of Load', async ({ page, entrySite }) => {
  await visit(page, entrySite, `/people/${ids.noor}`, 'person-ready');
  const december = cell(page, 'person-load-2026-12-projects');
  await expect(december).toContainText('Leave Work — no work planned this month');
  // owner 2026-12-30: the line counts the days they are available; the days of leave are not said a second time
  await expect(december).toContainText(/Begun Work — \d+% allocated · \d+ of the \d+ working days they are available \(\d+ in the month\) · .* days of work/);
  await expect(december).not.toContainText('no work on');
  await expect(december).not.toContainText('paused');
  await visit(page, entrySite, '/people', 'load-ready');
  await cell(page, `load-cell-${ids.noor}-2026-12`).click();
  await expect(cell(page, 'load-popover-paused-wd-leave')).toHaveText('Leave Work — no work planned this month');
  await expect(cell(page, 'load-popover-item-wd-begun')).toContainText(/\d+ of the \d+ working days they are available \(\d+ in the month\)/);
  await expect(cell(page, 'load-popover')).not.toContainText('paused');
});

test('OWN-D178-AC-05 [e2e] the name of the app is whole in the header at every width, with an installation name too, and the header does not scroll the page sideways', async ({ page, request, entrySite, bearer }) => {
  // a settings change made with the token carries the hash of its dry run
  const operations = [{ op: 'update', entity: 'settings', id: 'settings', expectedVersion: await version(request, entrySite, bearer, '/settings'), data: { installationName: 'Example Team' } }];
  const { previewHash } = await write<{ previewHash: string }>(request, entrySite, bearer, 'post', '/changes/preview', { operations });
  await write(request, entrySite, bearer, 'patch', '/settings', { installationName: 'Example Team', previewHash }, operations[0]?.expectedVersion);
  await visit(page, entrySite, '/goals', 'goals-ready');
  await expect(cell(page, 'shell-today')).toHaveText('Fri 12/4/26');
  for (const width of [320, 360, 390, 430, 599, 600, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    // the name alone, without the installation name after it
    const seen = await page.evaluate(`(() => {
      const title = document.querySelector('[data-testid="shell-title"]');
      const range = document.createRange();
      range.selectNodeContents(title.firstChild);
      const name = range.getBoundingClientRect();
      return { whole: name.width > 0 && name.right <= title.getBoundingClientRect().right + 0.5 && name.bottom <= title.parentElement.getBoundingClientRect().bottom, sideways: document.documentElement.scrollWidth > window.innerWidth };
    })()`);
    expect(seen, `${width} px`).toEqual({ whole: true, sideways: false });
    if (width === 390 || width === 1440) await expectNoSeriousViolations(page, `the header at ${width} px`);
  }
});
