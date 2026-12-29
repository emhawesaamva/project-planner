// OWN-D141 (R3-COMFORT): the Person page at /people/:id. The plan fixture on a database of its own; the site's today is Friday 2026-12-04. Every figure
// is compared with what the API's own reads say (`plan.load`, `plan.projects`), never worked out here. Synthetic names only.
import type { Page } from '@playwright/test';
import { asRole, discardEdit, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';
import { personNamed, planTest, setCapacity } from '../p07-capacity/plan-site.ts';
import type { Person } from '../p07-capacity/plan-site.ts';

const test = planTest('pe');
test.describe.configure({ mode: 'serial' });

interface Load { months: { ym: string }[]; rows: { personId: string; allocated: number[]; assigned: boolean[]; band: string[]; over: boolean[] }[] }
interface Assigned { id: string; version: number; personId: string; allocationPercent: number | null }
const strip = (page: Page, ym: string) => page.getByTestId(`person-load-${ym}`);
const flat = async (page: Page, id: string): Promise<string> => (await page.getByTestId(id).innerText()).replace(/\s+/g, ' ').trim();
let casey: Person;
let avery: Person;

test.beforeAll(async ({ request, planSite, bearer }) => {
  casey = await personNamed(request, planSite, bearer, 'Casey');
  avery = await personNamed(request, planSite, bearer, 'Avery');
});

test.describe('Person page (OWN-D141)', () => {
  test('P07-AC-07 [e2e] person-section-assignments lists exactly Casey\'s projects with Allocation % and the End date of each project; no task and no milestone; person-load-strip has the figures of the Load screen, and a changed capacity changes it from the server\'s preview before the save', async ({ page, request, planSite, bearer }) => {
    await visit(page, planSite, `/people/${casey.id}`, 'person-ready');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Casey');
    await expect(page.getByTestId('person-kind')).toHaveText('Team member');
    await expect(page.getByTestId('person-status')).toHaveText('Active');
    const rows = page.getByTestId('person-section-assignments').locator('tbody tr');
    const listed: [string, number, string][] = [['gamma-hand-over', 30, '1/29/27'], ['beta-migration', 40, '2/26/27'], ['restricted-delta', 20, '1/29/27']];
    await expect(rows).toHaveCount(listed.length);
    for (const [key, percent, end] of listed) {
      const own = (await read<Assigned[]>(request, planSite, bearer, `/projects/${key}/assignments`)).find((a) => a.personId === casey.id);
      expect(own?.allocationPercent, key).toBe(percent);
      await expect(page.getByTestId(`person-assignment-${own?.id}-project`)).toHaveAttribute('href', `/projects/${key}`);
      await expect(page.getByTestId(`person-assignment-${own?.id}-allocation`)).toContainText(`${percent}%`);
      await expect(page.getByTestId(`person-assignment-${own?.id}-end`)).toHaveText(end);
    }
    await expect(page.getByTestId('person-page')).not.toContainText(/milestone|task|e-mail|@/i);

    const load = await read<Load>(request, planSite, bearer, '/plan/load');
    const own = load.rows.find((row) => row.personId === casey.id);
    await expect(page.locator('[data-testid^="person-load-row-"]')).toHaveCount(load.months.length);
    for (const [index, month] of load.months.entries()) {
      await expect(strip(page, month.ym)).toHaveAttribute('data-band', own?.band[index] as string);
      await expect(strip(page, month.ym).locator('[aria-hidden]')).toHaveText(own?.assigned[index] ? `${Math.round(own.allocated[index] as number)}%` : '—');
    }

    // the capacity, in the dialog of Team and People: the table follows the server's preview, and Delta still counts in it
    const sent = writesOf(page);
    const preview = page.waitForResponse((response) => response.url().endsWith('/changes/preview') && response.ok());
    await page.getByTestId('person-button-capacity').click();
    await expect(page.getByTestId('person-capacityform')).toBeVisible();
    const at = await page.locator('[data-testid^="person-capacityform-row-"]').count();
    await page.getByTestId('person-capacityform-add').click();
    await page.getByTestId(`person-capacityform-from-${at}`).fill('1/4/27');
    await page.getByTestId(`person-capacityform-percent-${at}`).fill('40');
    const cells = ((await (await preview).json()) as { data: { impact: { load: { changedCells: { personId: string; ym: string; after: number }[] } } } }).data.impact.load.changedCells.filter((cell) => cell.personId === casey.id);
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) {
      await expect(strip(page, cell.ym)).toHaveAttribute('data-preview', 'true');
      await expect(strip(page, cell.ym).locator('[aria-hidden]')).toHaveText(`${Math.round(cell.after)}%`);
    }
    await expect(page.getByTestId('person-load-2026-12-projects')).toContainText('Delta');
    expect(sent).toEqual([]);
    await page.getByTestId('person-capacityform-cancel').click();
    await discardEdit(page);
    await expect(page.locator('[data-preview="true"]')).toHaveCount(0);
    await expect(page.getByTestId('person-button-capacity')).toBeFocused();
  });

  test('OWN-D141-AC-02 [e2e] the End date of each project is the one its own page shows: a scheduled, a closed and an unscheduled project, and an event', async ({ page, request, planSite, bearer }) => {
    test.setTimeout(120_000);
    await write(request, planSite, bearer, 'post', '/projects', { key: 'no-size-yet', title: 'No Size Yet', startDate: '2027-01-04', lifecycle: 'active' });
    await write(request, planSite, bearer, 'post', '/projects/no-size-yet/assignments', { personId: avery.id, allocationPercent: 10 });
    await write(request, planSite, bearer, 'post', '/projects/theta-legacy-retire/assignments', { personId: avery.id, allocationPercent: 10 });
    const seen = new Map<string, string>();
    for (const name of ['Casey', 'Avery', 'New Hire']) {
      const person = await personNamed(request, planSite, bearer, name);
      await visit(page, planSite, `/people/${person.id}`, 'person-ready');
      const projects = await page.locator('[data-testid^="person-assignment-"][data-testid$="-project"]').evaluateAll((links) => links.map((link) => ({ id: link.getAttribute('data-testid')?.replace(/-project$/, '') ?? '', href: link.getAttribute('href') ?? '' })));
      expect(projects.length, name).toBeGreaterThan(0);
      const shown = new Map<string, string>();
      for (const project of projects) shown.set(project.href, await flat(page, `${project.id}-end`));
      for (const [href, end] of shown) {
        seen.set(href, end);
        await visit(page, planSite, href, 'project-ready');
        const own = await flat(page, href.endsWith('/eta-reporting') ? 'project-header-start' : 'project-header-end'); // an event shows its dates in one field
        if (end === 'No End date') expect(own, href).toContain('No schedule');
        else expect(own, href).toContain(end);
      }
    }
expect(seen.get('/projects/no-size-yet')).toBe('No End date');
    expect(seen.get('/projects/theta-legacy-retire')).toBe('10/30/26');
    expect(seen.get('/projects/gamma-hand-over')).toBe('1/29/27');
    expect([...seen.keys()]).toEqual(expect.arrayContaining(['/projects/eta-reporting', '/projects/alpha-upgrade', '/projects/beta-migration']));
  });

  test('OWN-D141-AC-03 [e2e] an allocation changed on the page shows the End date and the load first, in the line and in the table, saves one change set with Undo, and by keyboard; the links from Team and from People lead here', async ({ page, request, planSite, bearer }) => {
    await visit(page, planSite, '/team', 'team-table');
    await page.getByTestId(`team-person-${casey.id}-name`).getByRole('link', { name: 'Casey' }).click();
    await expect(page).toHaveURL(new RegExp(`/people/${casey.id}$`));
    await expect(page.getByTestId('person-ready')).toBeAttached();
    await page.getByTestId('nav-link-people').click();
    await page.getByTestId(`load-person-${casey.id}`).click();
    await expect(page.getByTestId('person-ready')).toBeAttached();
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();

    const sent = writesOf(page);
    const own = (await read<Assigned[]>(request, planSite, bearer, '/projects/beta-migration/assignments')).find((a) => a.personId === casey.id) as Assigned;
    const field = page.getByTestId(`person-allocation-${own.id}`);
    await field.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId(`person-allocation-${own.id}-input`)).toHaveValue('40%');
    await page.getByTestId(`person-allocation-${own.id}-input`).fill('80');
    const line = page.getByTestId(`person-allocation-${own.id}-preview`);
    await expect(line).toContainText('Load: Casey Dec 26');
    await expect(line).toContainText(/beta-migration End date|No End date moves/);
    await expect(strip(page, '2026-12')).toHaveAttribute('data-preview', 'true');
    const previewed = await strip(page, '2026-12').locator('[aria-hidden]').innerText();
    // leaving with the edit asks (OWN-D67)
    await page.getByTestId('nav-link-team').click();
    await expect(page.getByTestId('dialog-unsaved')).toBeVisible();
    await page.getByTestId('dialog-unsaved-keep').click();
    await expect(page.getByTestId('dialog-unsaved')).toBeHidden();
    expect(sent).toEqual([]);
    await page.keyboard.press('Enter');
    await expect(page.getByText('Allocation of Casey on Beta Migration changed to 80%.')).toBeVisible();
    await expect(field).toBeFocused();
    await expect(strip(page, '2026-12')).not.toHaveAttribute('data-preview', 'true');
    await expect(strip(page, '2026-12').locator('[aria-hidden]')).toHaveText(previewed);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PATCH', path: `/assignments/${own.id}`, ifMatch: `"${own.version}"`, body: { allocationPercent: 80 } });
    await page.getByTestId('toast-button-undo').click();
    await expect(field).toHaveText('40%');

    // the capacity is saved here too, by the same dialog
    const start = casey.capacity;
    await page.getByTestId('person-button-capacity').click();
    await expect(page.getByTestId('person-capacityform')).toBeVisible();
    await page.getByTestId('person-capacityform-percent-0').fill('55');
    await page.getByTestId('person-capacityform-save').click();
    await expect(page.getByTestId('dialog-capacity')).toBeHidden();
    await expect(page.getByTestId('person-section-capacity')).toContainText('55%');
    await expect(page.getByTestId('person-button-capacity')).toBeFocused();
    await setCapacity(request, planSite, bearer, casey.id, start);
  });

  test('OWN-D141-AC-09 [e2e] a stakeholder has no capacity and no load, and the page says so; an inactive person has no load; a person over 110% is said to be over-allocated and a project manager never is', async ({ page, request, planSite, bearer }) => {
    const person = async (body: Record<string, unknown>) => (await write(request, planSite, bearer, 'post', '/people', body)).id;
    const assign = (key: string, personId: string, allocationPercent: number) => write(request, planSite, bearer, 'post', `/projects/${key}/assignments`, { personId, allocationPercent });
    for (const key of ['big-one', 'big-two']) await write(request, planSite, bearer, 'post', '/projects', { key, title: `Big ${key.slice(4)}`, startDate: '2026-12-07', sizeDays: 400, lifecycle: 'active' });
    const sam = await person({ name: 'Sam Stake', kind: 'stakeholder' });
    const ida = await person({ name: 'Ida Idle', kind: 'team', active: false, company: 'Example Company' });
    const olga = await person({ name: 'Olga Over', kind: 'team' });
    const mina = await person({ name: 'Mina Manager', kind: 'project-manager' });
    await assign('big-one', sam, 50);
    for (const key of ['big-one', 'big-two']) for (const id of [olga, mina]) await assign(key, id, 60);

    await visit(page, planSite, `/people/${sam}`, 'person-ready');
    await expect(page.getByTestId('person-kind')).toHaveText('Stakeholder');
    await expect(page.getByTestId('person-no-load')).toHaveText('A stakeholder does no project work, so they have no capacity and no load.');
    await expect(page.getByTestId('person-load-strip')).toHaveCount(0);
    await expect(page.getByTestId('person-section-capacity')).toHaveCount(0);
    await expect(page.getByTestId('person-button-capacity')).toHaveCount(0);
    await expect(page.getByTestId('person-assignments-table')).toContainText('50%');

    await visit(page, planSite, `/people/${ida}`, 'person-ready');
    await expect(page.getByTestId('person-status')).toHaveText('Inactive');
    await expect(page.getByTestId('person-company')).toHaveText('Example Company');
    await expect(page.getByTestId('state-empty-person')).toHaveText('Not on any project.');
    await expect(page.getByTestId('person-no-load')).toContainText('An inactive person does no work');

    const load = await read<Load>(request, planSite, bearer, '/plan/load');
    const january = load.months.findIndex((month) => month.ym === '2027-01');
    expect(load.rows.find((row) => row.personId === olga)?.over[january]).toBe(true);
    await visit(page, planSite, `/people/${olga}`, 'person-ready');
    await expect(strip(page, '2027-01').locator('[aria-hidden]')).toHaveText('120% over-allocated');
    await visit(page, planSite, `/people/${mina}`, 'person-ready');
    await expect(strip(page, '2027-01').locator('[aria-hidden]')).toHaveText('120%');
    await expect(strip(page, '2027-01')).toHaveAttribute('data-band', 'light');
  });

  test('OWN-D141-AC-10 [e2e] loading, error with Retry and not-found states; a contributor and a viewer see no control; axe at 1440, 900 and 390 px', async ({ page, planSite }) => {
    const url = `**/api/v1/plan/people/${casey.id}*`;
    await page.route(url, async (route) => { await new Promise((resolve) => setTimeout(resolve, 700)); await route.continue(); });
    await page.clock.setFixedTime('2026-12-04T09:00:00Z');
    await visit(page, planSite, '/team', 'team-table');
    await page.goto(`${planSite.api.baseUrl}/people/${casey.id}`);
    await expect(page.getByTestId('state-loading-person')).toBeVisible();
    await expect(page.getByTestId('person-ready')).toBeAttached();
    await page.unroute(url);

    let failing = true;
    await page.route(url, async (route) => { if (failing) await route.fulfill(problem(500, 'internal_error')); else await route.continue(); });
    await page.goto(`${planSite.api.baseUrl}/people/${casey.id}`);
    await expect(page.getByTestId('state-error-person')).toBeVisible();
    await expectNoSeriousViolations(page, 'the error state');
    failing = false;
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('person-ready')).toBeAttached();
    await page.unroute(url);

    for (const id of ['per_01JD5K8Q2M7R4T9W3XAB6C0DEZ', 'nobody']) {
      await page.goto(`${planSite.api.baseUrl}/people/${id}`);
      await expect(page.getByTestId('state-restricted-person')).toBeVisible();
    }

    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, planSite, `/people/${casey.id}`, 'person-ready');
      await expectNoSeriousViolations(page, `the Person page at ${width} px`);
      expect(await page.locator('html').evaluate((node) => node.scrollWidth <= node.clientWidth), `${width} px`).toBe(true);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const role of ['contributor', 'viewer']) {
      await asRole(page, role);
      await visit(page, planSite, `/people/${casey.id}`, 'person-ready');
      await expect(page.getByTestId('person-page').getByRole('button')).toHaveCount(0);
      await expect(page.getByTestId('person-assignments-table')).toContainText('40%');
    }
  });
});
