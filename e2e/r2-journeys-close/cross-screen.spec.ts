// OWN-D134-AC-01 and -AC-02 (R2-CHECK): a change made on one Release 2 screen is on the others when the planner goes there through the links of the app. Every
// screen is opened first, so each holds its older answer in the page's cache: a reload would hide a screen that keeps showing it. The plan fixture on a
// database of its own; today of the site is Friday 2026-12-04. Synthetic names only.
import type { Locator, Page } from '@playwright/test';
import { expect, read, visit, writesOf } from '../support/entry.ts';
import { personNamed, planTest } from '../p07-capacity/plan-site.ts';

const test = planTest('xs');
test.describe.configure({ mode: 'serial' });

interface Load { months: { ym: string }[]; rows: { personId: string; allocated: number[]; availabilityToday: number | null }[] }
interface Tracker { groups: { name: string; rows: { dependencyId: string; projectKey: string }[] }[] }
const mdy = (iso: string): string => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}/${iso.slice(2, 4)}`;
const flat = async (locator: Locator): Promise<string> => (await locator.innerText()).replace(/\s+/g, ' ').trim();

/** Goes to a screen with a click on the rail (no page load). */
async function rail(page: Page, name: string, ready: string): Promise<void> {
  await page.getByTestId(`nav-link-${name}`).click();
  await expect(page.getByTestId(ready)).toBeAttached();
}
async function openAlpha(page: Page): Promise<void> {
  await rail(page, 'roadmap', 'roadmap-ready');
  await page.getByTestId('roadmap-open-alpha-upgrade').click();
  await expect(page.getByTestId('project-ready')).toBeAttached();
}

test.describe('A change on one screen is on the others (R2-CHECK)', () => {
  test('OWN-D134-AC-01 [e2e] a capacity edited on Team reads the same on Team, Workload, the project page and the Roadmap, and is what the API holds; no page is loaded again', async ({ page, request, planSite, bearer }) => {
    const avery = await personNamed(request, planSite, bearer, 'Avery');
    expect(avery.capacity).toEqual([expect.objectContaining({ from: null, percent: 80 })]);
    const assignment = (await read<{ id: string; personId: string }[]>(request, planSite, bearer, '/projects/alpha-upgrade/assignments')).find((row) => row.personId === avery.id);

    /** What each screen shows, read by walking the app. */
    const walk = async () => {
      await rail(page, 'workload', 'load-ready');
      const workload = { today: await flat(page.getByTestId(`load-availability-${avery.id}`)), february: await flat(page.getByTestId(`load-cell-${avery.id}-2027-02`)) };
      await openAlpha(page);
      const project = { capacity: await flat(page.getByTestId(`project-assignment-${assignment?.id ?? ''}-availability`)), end: await flat(page.getByTestId('project-header-end')) };
      await rail(page, 'roadmap', 'roadmap-ready');
      return { workload, project, bar: await page.getByTestId('roadmap-bar-alpha-upgrade').getAttribute('data-end') };
    };
    await visit(page, planSite, '/team', 'team-table');
    let loads = 0;
    page.on('request', (one) => { if (one.isNavigationRequest()) loads += 1; });
    const before = await walk();
    expect(before.workload.today).toContain('80%');
    expect(before.project.capacity).toContain('80%');
    expect(before.bar).toBe('2027-02-25');

    await rail(page, 'team', 'team-table');
    await page.getByTestId(`team-person-${avery.id}-setcapacity`).click();
    await page.getByTestId('person-capacityform-percent-0').fill('40');
    await expect(page.getByTestId('person-capacityform-preview')).toContainText('alpha-upgrade End date 2/25/27 →');
    const said = /alpha-upgrade End date 2\/25\/27 → (\d+\/\d+\/\d+)/.exec(await flat(page.getByTestId('person-capacityform-preview')))?.[1] ?? '';
    await page.getByTestId('person-capacityform-save').click();
    await expect(page.getByTestId('dialog-capacity')).toBeHidden();
    await expect(page.getByTestId(`team-person-${avery.id}`)).toContainText('40%');

    const after = await walk();
    const load = await read<Load>(request, planSite, bearer, '/plan/load');
    const row = load.rows.find((one) => one.personId === avery.id);
    const finish = (await read<{ schedule: { finish: string } }>(request, planSite, bearer, '/plan/projects/alpha-upgrade')).schedule.finish;
    expect(row?.availabilityToday).toBe(40);
    expect(mdy(finish), 'the End date the dialog said before the save').toBe(said);
    expect(after.workload.today).toContain('40%');
    expect(after.workload.february).toBe(`${Math.round(row?.allocated[load.months.findIndex((month) => month.ym === '2027-02')] ?? Number.NaN)}%`);
    expect(after.workload.february).not.toBe(before.workload.february);
    expect(after.project.capacity).toContain('40%');
    expect(after.project.end).toContain(mdy(finish));
    expect(after.bar).toBe(finish);
    expect(loads, 'the walk used the links of the app').toBe(0);
  });

  test('OWN-D134-AC-02 [e2e] a line resolved on the Dependencies tracker reads Resolved on the project page of each project it holds, and offers no Resolve there', async ({ page, request, planSite, bearer }) => {
    const rows = (await read<Tracker>(request, planSite, bearer, '/plan/dependency-tracker')).groups.find((group) => group.name === 'Vendor licence key')?.rows ?? [];
    expect(rows.map((row) => row.projectKey).sort()).toEqual(['alpha-upgrade', 'beta-migration']);
    const statusOf = (key: string) => page.getByTestId(`project-dependency-${rows.find((row) => row.projectKey === key)?.dependencyId ?? ''}-status`);
    const openProject = async (key: string) => {
      await rail(page, 'roadmap', 'roadmap-ready');
      await page.getByTestId(`roadmap-open-${key}`).click();
      await expect(page.getByTestId('project-ready')).toBeAttached();
    };
    await visit(page, planSite, '/roadmap', 'roadmap-ready');
    for (const row of rows) { await openProject(row.projectKey); await expect(statusOf(row.projectKey)).not.toHaveText('Resolved'); }

    await rail(page, 'dependencies', 'deps-ready');
    const sent = writesOf(page);
    await page.getByRole('button', { name: 'Resolve dependency Vendor licence key' }).click();
    await page.getByRole('dialog', { name: 'Resolve dependency' }).getByRole('button', { name: 'Resolve' }).click();
    await expect(page.getByTestId('toast-dependency')).toContainText('"Vendor licence key" resolved for all 2 dependencies.');
    expect(sent).toHaveLength(1);

    for (const row of rows) {
      await openProject(row.projectKey);
      await expect(statusOf(row.projectKey)).toHaveText('Resolved');
      await expect(page.getByRole('button', { name: 'Resolve dependency Vendor licence key' })).toHaveCount(0);
    }
  });
});
