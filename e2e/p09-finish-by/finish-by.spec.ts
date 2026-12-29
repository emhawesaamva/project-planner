// R3-ASSIST (OWN-D138, OWN-D145, UI-364): the finish-by drawer of the project page. The plan is built through the API; the page does every write under test.
// Today of the site is Friday 2026-12-04. Synthetic names only. Alpha has the figures of P09-AC-19: Avery 50 % at a capacity of 80 %, 60 % from Jan 15, Blake 20 % at 80 %.
import type { Page } from '@playwright/test';
import { asRole, entryTest, expect, expectNoSeriousViolations, problem, read, visit, write, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('fb');

interface Doc { id: string; version: number; key: string; startDate: string | null; sizeDays: number | null; remainingDays: number | null }
interface Plan { schedule: { finish: string | null }; milestones: { name: string; date: string | null }[] }

const drawer = (page: Page) => page.getByTestId('drawer-finishby');
const date = (page: Page) => page.getByTestId('project-finishby-date');
const card = (page: Page, kind: 'people' | 'scope' | 'start') => page.getByTestId(`project-finishby-${kind}`);
const show = (page: Page, site: Site, key: string) => visit(page, site, `/projects/${key}`, 'project-ready');
async function openDrawer(page: Page, site: Site, key: string): Promise<void> {
  await show(page, site, key);
  await page.getByRole('button', { name: 'Finish by…' }).click();
  await expect(drawer(page)).toBeVisible();
}
async function ask(page: Page, text: string): Promise<void> {
  await date(page).fill(text);
  await page.getByRole('button', { name: 'Work it out' }).click();
}

// One plan per site, and the site is the worker's; a test that changes it puts it back with Undo. The file runs in parallel, so Playwright hands its tests out
// in groups and runs this hook once per group: a worker that takes a second group (or a repeat) has the plan already. The cancelled project is the last
// thing built, so it says that the whole plan is there.
test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const built = await request.get(`${entrySite.api.baseUrl}/api/v1/projects/iota-closed`, { headers: { authorization: `Bearer ${bearer}` } });
  if (built.status() === 200 && ((await built.json()) as { data: { lifecycle: string } }).data.lifecycle === 'cancelled') {
    await request.dispose();
    return;
  }
  expect(built.status(), 'the site has no plan yet, or all of it').toBe(404);
  const add = (path: string, body: Record<string, unknown>) => write<Doc>(request, entrySite, bearer, 'post', path, body);
  const avery = await add('/people', { name: 'Avery', kind: 'team', capacity: [{ from: '2026-01-01', percent: 80 }, { from: '2027-01-15', percent: 60 }] });
  const blake = await add('/people', { name: 'Blake', kind: 'team', capacity: [{ from: '2026-01-01', percent: 80 }] });
  const casey = await add('/people', { name: 'Casey', kind: 'team', capacity: [{ from: '2026-01-01', percent: 0 }, { from: '2027-03-01', percent: 100 }] });
  const work = async (key: string, body: Record<string, unknown>, people: [Doc, number][] = [[blake, 50]]) => {
    const made = await add('/projects', { key, title: `Title ${key}`, lifecycle: 'active', startDate: '2027-02-01', sizeDays: 10, ...body });
    for (const [person, allocationPercent] of people) await add(`/projects/${key}/assignments`, { personId: person.id, allocationPercent });
    return made;
  };
  await work('alpha-upgrade', {}, [[avery, 50], [blake, 20]]);
  await add('/projects/alpha-upgrade/milestones', { name: 'Go-live', date: '2027-02-24' });
  await add('/projects/alpha-upgrade/milestones', { name: 'Support ends', kind: 'deadline', deadlineType: 'hard', date: '2027-03-31' });
  await work('beta-tasks', { sizeDays: undefined, startDate: '2026-11-02' });
  await add('/projects/beta-tasks/tasks', { name: 'Build', effortDays: 12 });
  await work('gamma-wait', { sizeDays: 2 });
  await add('/projects/gamma-wait/waits', { name: 'Legal review', startDate: '2027-02-22', days: 5 });
  await work('delta-done', {});
  const signed = await add('/projects/delta-done/milestones', { name: 'Signed', date: '2027-03-19' });
  await write(request, entrySite, bearer, 'post', `/milestones/${signed.id}/status`, { status: 'done' }, signed.version);
  await work('epsilon-later', {}, [[casey, 100]]);
  await work('zeta-finished', { sizeDays: undefined, startDate: '2026-11-02' });
  const last = await add('/projects/zeta-finished/tasks', { name: 'Wrap up', effortDays: 2 });
  await write(request, entrySite, bearer, 'post', `/tasks/${last.id}/status`, { status: 'done', actualFinish: '2026-12-03' }, last.version);
  await work('eta-nobody', {}, []);
  await add('/projects', { key: 'theta-event', title: 'Title theta-event', type: 'event', startDate: '2027-03-01', finishDate: '2027-03-03', lifecycle: 'active' });
  const closed = await work('iota-closed', {});
  await write(request, entrySite, bearer, 'post', '/projects/iota-closed/cancel', { date: '2026-12-04', outcome: 'Not needed.' }, closed.version);
  await request.dispose();
});

test.describe('Finish by a date', () => {
  test('P09-AC-19 [e2e] Alpha by 2027-02-26: the field opens empty though the project has a deadline; 0.53 people instead of 0.46, 8.74 days left instead of 10, a start on Wed 1/27/27; Apply of each shows the server\'s preview, writes one change set and nothing before it, the drawer answers again, and Undo puts it back', async ({ page, request, entrySite, bearer }) => {
    const alpha = () => read<Doc>(request, entrySite, bearer, '/projects/alpha-upgrade');
    const plan = async () => { const now = await read<Plan>(request, entrySite, bearer, '/plan/projects/alpha-upgrade'); return [now.schedule.finish, ...now.milestones.map((m) => `${m.name} ${m.date ?? ''}`)]; };
    await openDrawer(page, entrySite, 'alpha-upgrade');
    const sent = writesOf(page);
    await expect(drawer(page).getByRole('heading', { level: 2, name: 'Finish by a date' })).toBeFocused();
    await expect(date(page)).toHaveValue('');
    await expect(drawer(page)).not.toContainText('3/31/27');
    await expect(page.getByTestId('project-finishby-answer')).toHaveCount(0);

    await ask(page, '2/26/27');
    await expect(page.getByTestId('project-finishby-question')).toHaveText('What would it take to finish by 2/26/27?');
    await expect(page.getByTestId('project-finishby-end')).toHaveText('The End date is 3/3/27. Each of these is enough on its own.');
    await expect(drawer(page).getByRole('heading', { level: 4 })).toHaveText(['More people', 'Less scope', 'Earlier start']);
    await expect(card(page, 'people')).toContainText('0.53 people instead of 0.46');
    await expect(card(page, 'people')).toContainText('allocations that add up to 80.1% instead of 70%');
    await expect(card(page, 'people')).toContainText('can give this without anyone going above 110% in a month');
    await expect(card(page, 'people').getByRole('button')).toHaveCount(0); // it does not choose who
    await expect(card(page, 'scope')).toContainText('8.74 days left to do instead of 10 days');
    await expect(card(page, 'start')).toContainText('Start Wed 1/27/27 instead of Mon 2/1/27');
    expect(await drawer(page).innerText()).not.toMatch(/\blate\b|spare|deadline/i);
    expect(sent).toEqual([]);

    // less scope
    await page.getByRole('button', { name: 'Apply: Less scope' }).click();
    await expect(page.getByTestId('project-finishby-step-scope-preview')).toContainText('End date 3/3/27 → 2/26/27.');
    expect(sent).toEqual([]);
    await page.getByTestId('project-finishby-step-scope-save').click();
    await expect(page.getByTestId('toast-finishby')).toContainText('Scope saved. Title alpha-upgrade finishes by 2/26/27.');
    await expect(page.getByTestId('project-finishby-end')).toHaveText('The End date is 2/26/27. It already finishes by 2/26/27.');
    await expect(card(page, 'scope')).toHaveCount(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/changes', body: { operations: [{ op: 'update', entity: 'projects', data: { sizeDays: 8.74 } }] } });
    expect(await alpha()).toMatchObject({ sizeDays: 8.74, startDate: '2027-02-01' });
    expect((await plan())[0]).toBe('2027-02-26');
    await page.getByTestId('toast-finishby').getByRole('button', { name: /^Undo/ }).click();
    await expect(page.getByTestId('project-finishby-end')).toHaveText('The End date is 3/3/27. Each of these is enough on its own.');
    expect(await alpha()).toMatchObject({ sizeDays: 10 });

    // an earlier start takes the milestone along, and the deadline stays
    sent.length = 0;
    await page.getByRole('button', { name: 'Apply: Earlier start' }).click();
    const preview = page.getByTestId('project-finishby-step-start-preview');
    await expect(preview).toContainText('End date 3/3/27 → 2/26/27; moves 1 milestone with it.');
    await expect(preview).toContainText('milestone "Go-live" 2/24/27 → 2/19/27');
    await expect(preview).toContainText('Not moved: deadline "Support ends".');
    await page.getByTestId('project-finishby-step-start-save').click();
    await expect(page.getByTestId('toast-finishby')).toContainText('Start date saved. 1 milestone moved by 3 working days.');
    await expect(page.getByTestId('project-finishby-end')).toContainText('It already finishes by 2/26/27.');
    expect(sent.map((one) => `${one.method} ${one.path}`)).toEqual(['POST /changes']);
    expect((await alpha()).startDate).toBe('2027-01-27');
    expect(await plan()).toEqual(['2027-02-26', 'Go-live 2027-02-19', 'Support ends 2027-03-31']);
    await page.getByTestId('toast-finishby').getByRole('button', { name: /^Undo/ }).click();
    await expect(card(page, 'start')).toContainText('Start Wed 1/27/27');
    expect((await alpha()).startDate).toBe('2027-02-01');
    expect(await plan()).toEqual(['2027-03-03', 'Go-live 2027-02-24', 'Support ends 2027-03-31']);

    // More people: the link closes the drawer and goes to the People section
    await card(page, 'people').getByRole('link', { name: 'Change people' }).click();
    await expect(drawer(page)).toHaveCount(0);
    await expect(page.locator('#project-section-people')).toBeFocused();
    // opened again it is empty again
    await page.getByRole('button', { name: 'Finish by…' }).click();
    await expect(date(page)).toHaveValue('');
  });

  test('P09-AC-38 [e2e] by 2027-02-19 Alpha is held by the milestone Go-live of 2/24/27: more people and less scope say so by name and offer no Apply; an earlier start, which takes the milestone along, is offered; a done milestone stays and then all three say so', async ({ page, entrySite }) => {
    await openDrawer(page, entrySite, 'alpha-upgrade');
    await ask(page, '2/19/27');
    for (const kind of ['people', 'scope'] as const) {
      await expect(card(page, kind)).toContainText('Not possible: milestone "Go-live" is dated 2/24/27, after 2/19/27.');
      await expect(card(page, kind).getByRole('button')).toHaveCount(0);
      await expect(card(page, kind).getByRole('link')).toHaveCount(0);
    }
    await expect(card(page, 'start')).toContainText('Start Wed 1/20/27 instead of Mon 2/1/27');
    await expect(card(page, 'start')).toContainText('The dated milestones that are not done and the waits move with it.');

    await openDrawer(page, entrySite, 'delta-done');
    await ask(page, '2/19/27');
    await expect(card(page, 'people')).toContainText('Not possible: milestone "Signed" is dated 3/19/27, after 2/19/27.');
    await expect(card(page, 'start')).toContainText('Not possible: milestone "Signed" is dated 3/19/27, after 2/19/27. No start from today on changes that.');
    await expect(drawer(page).getByRole('button', { name: /^Apply/ })).toHaveCount(0);
  });

  test('OWN-D145-AC-13 [e2e] every other reason in words: a wait, no day left, no capacity, no work left, the start that has come, a start before today; and a project that cannot be asked', async ({ page, entrySite }) => {
    const says = async (key: string, by: string, kind: 'people' | 'scope' | 'start', words: string) => {
      await openDrawer(page, entrySite, key);
      await ask(page, by);
      await expect(card(page, kind), `${key} ${kind}`).toContainText(words);
      await expect(card(page, kind).getByRole('button')).toHaveCount(0);
    };
    await says('gamma-wait', '2/19/27', 'people', 'Not possible: wait "Legal review" ends 2/26/27, after 2/19/27.');
    await expect(card(page, 'start').getByRole('button', { name: 'Apply: Earlier start' })).toBeVisible(); // the wait goes with the start
    await says('epsilon-later', '1/29/27', 'start', 'Not possible: it would have to start before today.');
    await says('epsilon-later', '1/29/27', 'scope', 'Not possible: the first day to work on it is 2/1/27, after 1/29/27.');
    await says('epsilon-later', '2/26/27', 'people', 'Not possible: the people on it have no capacity up to 2/26/27.');
    await says('zeta-finished', '12/1/26', 'scope', 'Not possible: no work is left on this project.');
    await says('beta-tasks', '12/18/26', 'start', 'Not possible: the work left is already counted from today, so an earlier start changes nothing.');

    // a Scope that comes from tasks is cut there: a link, no Apply
    await expect(card(page, 'scope')).toContainText('The Scope comes from the tasks, so the cut is made there.');
    await card(page, 'scope').getByRole('link', { name: 'Change tasks' }).click();
    await expect(drawer(page)).toHaveCount(0);
    await expect(page.locator('#project-section-tasks')).toBeFocused();

    await openDrawer(page, entrySite, 'eta-nobody');
    await ask(page, '2/26/27');
    await expect(page.getByTestId('project-finishby-refused')).toHaveText('This project has no End date yet: it needs people with an allocation.');
    for (const key of ['theta-event', 'iota-closed']) {
      await show(page, entrySite, key);
      await expect(page.getByRole('button', { name: 'Scope and End date…' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Finish by…' })).toHaveCount(0);
    }
  });

  test('OWN-D145-AC-14 [e2e] by keyboard alone: the button, the date as it is typed on every screen with its weekend warning and fix, the calendar, an empty and a wrong date, Apply and Cancel with Esc, Esc closes and gives the focus back', async ({ page, entrySite }) => {
    await show(page, entrySite, 'alpha-upgrade');
    const opener = page.getByRole('button', { name: 'Finish by…' });
    await opener.focus();
    await page.keyboard.press('Enter');
    await expect(drawer(page).getByRole('heading', { level: 2 })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(date(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-finishby-date-error')).toHaveText('Enter a date.');
    await page.keyboard.type('soon');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-finishby-date-error')).toBeVisible();
    await expect(date(page)).toHaveAttribute('aria-invalid', 'true');
    await date(page).fill('2/27/27'); // a Saturday
    await expect(page.getByTestId('project-finishby-date-note')).toContainText('Sat 2/27/27');
    await page.keyboard.press('Alt+ArrowDown');
    await expect(date(page)).toHaveValue('2/26/27');
    await expect(page.getByTestId('project-finishby-question')).toHaveText('What would it take to finish by 2/26/27?');
    await page.keyboard.type('x'); // another text: the answer goes away
    await expect(page.getByTestId('project-finishby-answer')).toHaveCount(0);
    await date(page).fill('2/26/27');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter'); // the calendar
    await expect(page.getByTestId('project-finishby-date-calendar-panel')).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Enter');
    await expect(date(page)).toHaveValue('2/25/27');
    await expect(date(page)).toBeFocused();
    await expect(page.getByTestId('project-finishby-question')).toHaveText('What would it take to finish by 2/25/27?');

    const apply = page.getByRole('button', { name: 'Apply: Earlier start' });
    await apply.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-finishby-step-start')).toBeVisible();
    await expect(page.getByTestId('project-finishby-step-start').locator('p').first()).toBeFocused();
    await expect(page.getByTestId('project-finishby-step-start-save')).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('project-finishby-step-start')).toHaveCount(0);
    await expect(apply).toBeFocused();
    await expect(drawer(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer(page)).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(new URL(page.url()).search).toBe('');
  });

  test('OWN-D145-AC-15 [e2e] a preview that fails keeps Apply off until it is asked again; a refused save says so, saves nothing and can be sent again; a read that fails can be tried again', async ({ page, request, entrySite, bearer }) => {
    await openDrawer(page, entrySite, 'alpha-upgrade');
    await page.route('**/finish-by?**', (route) => route.fulfill(problem(500, 'internal')));
    await ask(page, '2/26/27');
    const retry = drawer(page).getByRole('button', { name: /try again|retry/i });
    await expect(retry).toBeVisible();
    await page.unroute('**/finish-by?**');
    await retry.click();
    await page.route('**/api/v1/changes/preview', (route) => route.fulfill(problem(500, 'internal')));
    await page.getByRole('button', { name: 'Apply: Less scope' }).click();
    await expect(page.getByTestId('project-finishby-step-scope-preview')).toContainText('could not be worked out');
    await expect(page.getByTestId('project-finishby-step-scope-save')).toBeDisabled();
    await page.unroute('**/api/v1/changes/preview');
    await page.getByTestId('project-finishby-step-scope-retry').click();
    await expect(page.getByTestId('project-finishby-step-scope-save')).toBeEnabled();
    await page.route('**/api/v1/changes', (route) => route.fulfill(problem(409, 'preview_changed')));
    await page.getByTestId('project-finishby-step-scope-save').click();
    await expect(page.getByTestId('project-finishby-step-scope-error')).toBeVisible();
    expect((await read<Doc>(request, entrySite, bearer, '/projects/alpha-upgrade')).sizeDays).toBe(10);
    await page.unroute('**/api/v1/changes');
    await expect(page.getByTestId('project-finishby-step-scope-save')).toBeEnabled();
    await page.getByTestId('project-finishby-step-scope-save').click();
    await expect(page.getByTestId('project-finishby-end')).toContainText('It already finishes by 2/26/27.');
    await page.getByTestId('toast-finishby').getByRole('button', { name: /^Undo/ }).click();
    await expect(card(page, 'scope')).toBeVisible();
  });

  test('OWN-D145-AC-16 [e2e] a viewer sees the three answers and no Apply and no link to change anything; axe and no sideways scroll at 1440, 900 and 390 px', async ({ page, entrySite }) => {
    for (const [width, height] of [[1440, 900], [900, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await openDrawer(page, entrySite, 'alpha-upgrade');
      await expectNoSeriousViolations(page, `the empty drawer at ${width}`);
      await ask(page, '2/26/27');
      await page.getByRole('button', { name: 'Apply: Earlier start' }).click();
      await expect(page.getByTestId('project-finishby-step-start-save')).toBeEnabled();
      await expectNoSeriousViolations(page, `the answers at ${width}`);
      expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'), `${width}`).toBeLessThanOrEqual(0);
      expect(await drawer(page).evaluate((node) => node.scrollWidth - node.clientWidth), `drawer at ${width}`).toBeLessThanOrEqual(0);
    }
    await asRole(page, 'viewer');
    await openDrawer(page, entrySite, 'alpha-upgrade');
    await ask(page, '2/26/27');
    await expect(card(page, 'people')).toContainText('0.53 people instead of 0.46');
    await expect(card(page, 'scope')).toContainText('8.74 days');
    await expect(card(page, 'start')).toContainText('Wed 1/27/27');
    await expect(drawer(page).getByRole('button', { name: /^Apply/ })).toHaveCount(0);
    await expect(drawer(page).getByRole('link')).toHaveCount(0);
    await expectNoSeriousViolations(page, 'the answers for a viewer');
  });
});
