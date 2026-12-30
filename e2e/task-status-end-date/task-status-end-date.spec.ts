// Owner 2026-12-30: a status chosen from a task's pill menu on the project page that would move an End date shows the End date before it is saved; one that moves
// none is saved at once. The plan is built through the API; the page does every write under test. Today of the site is Friday 2026-12-04; the
// project starts on Monday 2026-12-07, so with no work left it ends that day. Synthetic names only.
import type { Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, expectNoSeriousViolations } from '../support/entry.ts';

const test = entryTest('ts');
test.describe.configure({ mode: 'serial' });

const KEY = 'status-end';
interface Row { id: string; name: string; version: number; status: string }
const dialog = (page: Page) => page.getByTestId('dialog-task-status');
const pill = (page: Page, id: string) => page.getByTestId(`project-task-status-${id}`);
const choose = async (page: Page, id: string, status: string) => {
  await pill(page, id).click();
  await page.getByRole('menuitemradio', { name: status }).click();
};
const end = (page: Page) => page.getByTestId('project-header-end');

let build = '';
let chat = '';

test.describe('End date of a quick task status (owner 2026-12-30)', () => {
  test('[e2e] a click that moves no End date is saved at once: between the open statuses, and Done on a task with no days while work is left, without a dry run; opened again after one', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Status End', startDate: '2026-12-07', lifecycle: 'active' });
    const person = await write<Row>(request, entrySite, bearer, 'post', '/people', { name: 'Sam Status', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/assignments`, { personId: person.id, allocationPercent: 100 });
    build = (await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/tasks`, { name: 'Build', effortDays: 5 })).id;
    chat = (await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/tasks`, { name: 'Chat' })).id; // no days: it moves nothing
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await expect(end(page)).toContainText('12/11/26');
    const sent = writesOf(page);
    const asked: string[] = [];
    page.on('request', (one) => { if (one.url().endsWith('/changes/preview')) asked.push(one.postData() ?? ''); });
    await choose(page, build, 'In progress');
    await expect(page.getByText('Task "Build" is now In progress.').first()).toBeVisible();
    expect(asked).toEqual([]);
    await choose(page, chat, 'Done');
    await expect(pill(page, chat)).toContainText('Done');
    await expect(pill(page, chat)).toBeFocused();
    await expect(dialog(page)).toHaveCount(0);
    expect(asked).toEqual([]);
    await choose(page, chat, 'Not started');
    await expect(pill(page, chat)).toContainText('Not started');
    await expect(dialog(page)).toHaveCount(0);
    expect(asked).toHaveLength(1);
    await choose(page, chat, 'Done');
    await expect(pill(page, chat)).toContainText('Done');
    expect(sent.filter((one) => one.path !== '/changes/preview').map((one) => one.path)).toEqual([build, chat, chat, chat].map((id) => `/tasks/${id}/status`));
    await expect(end(page)).toContainText('12/11/26');
  });

  test('[e2e] Done on the last open task shows the End date first: Esc and Cancel leave the task as it was, and the keyboard goes back to the pill', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    // by the keyboard
    await pill(page, build).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitemradio', { name: 'In progress' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Mark task done' })).toBeVisible();
    await expect(page.getByTestId('project-taskstatus-change')).toHaveText('Build: In progress → Done');
    await expect(page.getByTestId('project-taskstatus-effect')).toContainText('End date 12/11/26 → 12/7/26');
    await expect(dialog(page)).toHaveAccessibleDescription(/Build: In progress → Done.*End date 12\/11\/26 → 12\/7\/26/); // read out when it opens
    await expect(pill(page, build)).toContainText('In progress');
    await expectNoSeriousViolations(page, 'the task status dialog');
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(pill(page, build)).toBeFocused();
    await choose(page, build, 'Done');
    await page.getByTestId('project-taskstatus-cancel').click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(pill(page, build)).toBeFocused();
    await expect(pill(page, build)).toContainText('In progress');
    await expect(end(page)).toContainText('12/11/26');
    expect(sent.filter((one) => one.path !== '/changes/preview')).toEqual([]);
    expect((await read<Row[]>(request, entrySite, bearer, `/projects/${KEY}/tasks`)).find((row) => row.id === build)?.status).toBe('in-progress');
  });

  test('[e2e] changed by someone while the dialog is open: said, worked out again, and the next press saves; opened again the End date is shown too', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await choose(page, build, 'Done');
    await expect(page.getByTestId('project-taskstatus-effect')).toContainText('End date 12/11/26 → 12/7/26');
    const row = (await read<Row[]>(request, entrySite, bearer, `/projects/${KEY}/tasks`)).find((one) => one.id === build);
    await write(request, entrySite, bearer, 'patch', `/tasks/${build}`, { effortDays: 10 }, row?.version);
    const save = page.getByTestId('project-taskstatus-save');
    await save.click();
    await expect(page.getByTestId('project-taskstatus-error')).toContainText('Someone changed this since you opened it.');
    await expect(page.getByTestId('project-taskstatus-effect')).toContainText('End date 12/18/26 → 12/7/26');
    await save.click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByText('Task "Build" is now Done.').first()).toBeVisible();
    await expect(pill(page, build)).toContainText('Done');
    await expect(pill(page, build)).toBeFocused();
    await expect(end(page)).toContainText('12/7/26');

    await choose(page, build, 'Not started');
    await expect(page.getByRole('dialog', { name: 'Change task status' })).toBeVisible();
    await expect(page.getByTestId('project-taskstatus-effect')).toContainText('End date 12/7/26 → 12/18/26');
    await save.click();
    await expect(pill(page, build)).toContainText('Not started');
    await expect(end(page)).toContainText('12/18/26');
  });

  test('[e2e] two quick clicks are asked one after the other, the second on the plan the first one left', async ({ page, request, entrySite, bearer }) => {
    const more = await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/tasks`, { name: 'Check', effortDays: 5 });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await expect(end(page)).toContainText('12/28/26');
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/v1/changes/preview', async (route) => { await held; await route.continue(); });
    await page.setViewportSize({ width: 390, height: 800 });
    const top = async () => Math.round(((await pill(page, build).boundingBox())?.y ?? 0) + Number(await page.evaluate('window.scrollY')));
    await pill(page, build).scrollIntoViewIfNeeded();
    const stood = await top();
    await choose(page, build, 'Done');
    await expect(pill(page, build)).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByTestId('project-tasks-asking')).toHaveText('Working out whether an End date moves…'); // said only when it takes long
    expect(await top(), 'the rows stand still').toBe(stood);
    await page.setViewportSize({ width: 1280, height: 800 });
    await choose(page, more.id, 'Done');
    release();
    await expect(page.getByTestId('project-taskstatus-change')).toHaveText('Build: Not started → Done');
    await expect(page.getByTestId('project-taskstatus-effect')).toContainText('End date 12/28/26 → 12/11/26');
    await page.getByTestId('project-taskstatus-save').click();
    await expect(page.getByTestId('project-taskstatus-change')).toHaveText('Check: Not started → Done');
    await expect(page.getByTestId('project-taskstatus-effect')).toContainText('End date 12/11/26 → 12/7/26');
    await page.getByTestId('project-taskstatus-cancel').click();
    await expect(pill(page, more.id)).toBeFocused();
    await expect(pill(page, more.id)).toContainText('Not started');
    await expect(pill(page, build)).toContainText('Done');
    await expect(page.getByTestId('project-tasks-asking')).toHaveText('');
  });

  test('[e2e] a milestone holds the End date while enough work is left: Done saves at once then; after an Undo the work counts again, also while the figures are read', async ({ page, request, entrySite, bearer }) => {
    const add = <T = Row>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
    await add('/projects', { key: 'status-held', title: 'Status Held', startDate: '2026-12-07', lifecycle: 'active' });
    const person = await add('/people', { name: 'Hana Held', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    await add('/projects/status-held/assignments', { personId: person.id, allocationPercent: 100 });
    await add('/projects/status-held/milestones', { name: 'Handed over', date: '2026-12-22' }); // after 10 days of work (12/18), before 15 (12/29)
    const ids: string[] = [];
    for (const name of ['First', 'Second', 'Third']) ids.push((await add('/projects/status-held/tasks', { name, effortDays: 5 })).id);
    const [first, second] = ids as [string, string, string];
    await visit(page, entrySite, '/projects/status-held', 'project-ready');
    const before = (await end(page).textContent()) ?? '';
    expect(before).not.toContain('12/22/26');
    const asked: string[] = [];
    page.on('request', (one) => { if (one.url().endsWith('/changes/preview')) asked.push(one.url()); });
    await choose(page, first, 'Done');
    await expect(page.getByTestId('project-taskstatus-effect')).toContainText('→ 12/22/26');
    await page.getByTestId('project-taskstatus-save').click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(end(page)).toContainText('12/22/26');
    // the milestone holds it now: saved at once, without a dry run
    expect(asked).toHaveLength(1);
    await choose(page, second, 'Done');
    await expect(pill(page, second)).toContainText('Done');
    expect(asked).toHaveLength(1);
    await page.getByTestId('toast-button-undo').last().click();
    await expect(pill(page, second)).toContainText('Not started');
    await expect(page.getByTestId('project-figures-behind')).toHaveCount(0);
    // the first one is undone too, and the figures of it are held back
    await page.route('**/api/v1/plan/sizing/**', () => undefined);
    await page.getByRole('button', { name: /^Undo: Task "First"/ }).click();
    await expect(pill(page, first)).toContainText('Not started');
    await choose(page, second, 'Done');
    await expect(page.getByTestId('project-taskstatus-effect')).toContainText('→ 12/22/26');
    expect(asked).toHaveLength(2);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('[e2e] a dry run that gets no answer saves nothing and says so; the next click works', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await page.route('**/api/v1/changes/preview', (route) => route.abort());
    await choose(page, build, 'In progress');
    await expect(page.getByTestId('project-tasks-status-error')).toBeVisible();
    await expect(page.getByTestId('project-tasks-status-error')).not.toContainText('not known whether');
    await expect(pill(page, build)).toContainText('Done');
    expect(sent.filter((one) => one.path !== '/changes/preview')).toEqual([]);
    await page.unroute('**/api/v1/changes/preview');
    await choose(page, build, 'In progress');
    await expect(dialog(page)).toBeVisible();
    await expect(page.getByTestId('project-tasks-status-error')).toHaveCount(0);
  });
});
