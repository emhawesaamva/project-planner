// R3-UNDO (OWN-D138): the P9 criteria of the Undo toasts, the refusal and the warnings after a save, on the synthetic `plan` fixture in a database of its own.
// The other rules of the slice (keys, the history screen, the shortcut map, roles) are in e2e/r3-undo. Today of the site is Friday 2026-12-04.
import type { APIRequestContext, Page } from '@playwright/test';
import { personNamed, planTest } from '../p07-capacity/plan-site.ts';
import { expect, read, visit, write } from '../support/screens.ts';
import { writesOf } from '../support/entry.ts';
import type { Site } from '../support/site.ts';

const test = planTest('un');
test.describe.configure({ mode: 'serial' });

interface Milestone { id: string; version: number; name: string; number: number | null; date: string | null; doneWhen: string | null; kind: string; status: string }
interface Tracker { groups: { name: string; state: string }[] }
const ALPHA = '/projects/alpha-upgrade';
const undoButton = (page: Page) => page.getByTestId('toast-button-undo').last();
const milestones = async (request: APIRequestContext, site: Site, bearer: string): Promise<Milestone[]> => (await read<Milestone[]>(request, site, bearer, `${ALPHA}/milestones`)).filter((m) => m.kind === 'milestone');
const reversals = (sent: { path: string }[]): string[] => sent.map((one) => one.path).filter((path) => /\/(undo|redo)$/.test(path)).map((path) => path.split('/').at(-1) as string);

/** Opens the Edit dialog of a milestone and saves another date. */
async function moveMilestone(page: Page, id: string, date: string): Promise<void> {
  await page.getByTestId(`project-milestone-edit-${id}`).click();
  await page.getByTestId('project-milestoneform-date').fill(date);
  await page.getByTestId('project-milestoneform-save').click();
  await expect(page.getByTestId('dialog-milestone-form')).toBeHidden();
}

test('P09-AC-07 [e2e] a save shows a toast with Undo; Undo puts the value back and offers Redo; after someone else changed the record the toast says why Undo is blocked; the Undo history lists the change of the page and that of the connector with their channel, and undoes and redoes', async ({ page, request, planSite, bearer }) => {
  const target = (await milestones(request, planSite, bearer)).find((m) => m.date !== null && m.status !== 'done') as Milestone;
  await visit(page, planSite, ALPHA, 'project-ready');
  const sent = writesOf(page);
  const stored = async () => (await milestones(request, planSite, bearer)).find((m) => m.id === target.id) as Milestone;

  await moveMilestone(page, target.id, '2027-02-22');
  await expect(page.getByTestId('toast-milestone')).toContainText(`Milestone "${target.name}" saved.`);
  expect((await stored()).date).toBe('2027-02-22');
  await undoButton(page).click();
  await expect(page.getByTestId('toast-undone')).toContainText(`Undone: Milestone "${target.name}" saved.`);
  await expect(page.getByTestId('toast-milestone')).toHaveCount(0); // the same toast, not a second one
  expect((await stored()).date).toBe(target.date);
  await page.getByTestId('toast-button-redo').click();
  await expect(page.getByTestId('toast-redone')).toBeVisible();
  expect((await stored()).date).toBe('2027-02-22');
  expect(reversals(sent)).toEqual(['undo', 'redo']);
  expect(sent.filter((one) => /undo|redo/.test(one.path)).map((one) => one.body)).toEqual([{}, {}]); // no reason is asked or sent

  // someone else changes the same date; the page has not been read again (another field of it would not be in the way, owner 2026-12-30)
  await write(request, planSite, bearer, 'patch', `/milestones/${target.id}`, { date: '2027-03-08' }, (await stored()).version);
  await undoButton(page).click();
  await expect(page.getByTestId('toast-undo-blocked')).toContainText(`Can't undo: milestone "${target.name}" was changed after this.`);
  await expect(page.getByTestId('toast-undo-blocked').getByRole('button')).toHaveCount(1); // Dismiss: nothing forces it
  expect((await stored()).date).toBe('2027-03-08');

  // the history: a change through the connector beside the ones of the page
  const task = (await read<{ id: string; version: number; name: string; status: string }[]>(request, planSite, bearer, '/projects/beta-migration/tasks')).find((one) => one.status === 'not-started');
  const called = await request.post(`${planSite.api.baseUrl}/mcp`, {
    headers: { authorization: `Bearer ${bearer}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_task_status', arguments: { taskId: task?.id, expectedVersion: task?.version, status: 'in-progress' } } },
  });
  const answer = (await called.json()) as { result?: { isError?: boolean } };
  expect(answer.result?.isError ?? false, JSON.stringify(answer)).toBe(false);
  const [connector] = await read<{ id: string }[]>(request, planSite, bearer, '/changes?channel=mcp&limit=1');
  await page.getByTestId('shell-link-history').click();
  await expect(page.getByTestId('history-ready')).toBeAttached();
  const row = page.getByTestId(`history-row-${connector?.id}`);
  await expect(page.getByTestId(`history-channel-${connector?.id}`)).toHaveText('Connector');
  await expect(row).toContainText(`Task "${task?.name}" changed: status`);
  await expect(page.locator('[data-testid^="history-channel-"]').filter({ hasText: 'On screen' }).first()).toBeVisible();
  await row.getByRole('button', { name: /^Undo/ }).click();
  await expect(page.getByTestId(`history-state-${connector?.id}`)).toContainText('Undone 12/4/26');
  const taskNow = () => read<{ status: string }>(request, planSite, bearer, `/tasks/${task?.id}`).then((one) => one.status);
  expect(await taskNow()).toBe('not-started');
  await row.getByRole('button', { name: /^Redo/ }).click();
  await expect(page.getByTestId(`history-state-${connector?.id}`)).toContainText('then redone');
  expect(await taskNow()).toBe('in-progress');
});

test('S09-6 [e2e] a change that was edited again since cannot be undone from the history: the toast and the row say why, and nothing is written', async ({ page, request, planSite, bearer }) => {
  const target = (await milestones(request, planSite, bearer)).at(-1) as Milestone;
  const answer = await request.patch(`${planSite.api.baseUrl}/api/v1/milestones/${target.id}`, { headers: { authorization: `Bearer ${bearer}`, 'if-match': `"${target.version}"` }, data: { doneWhen: 'First text.', reason: 'Synthetic: the first of two edits.' } });
  const first = ((await answer.json()) as { changeSetId: string }).changeSetId;
  await write(request, planSite, bearer, 'patch', `/milestones/${target.id}`, { doneWhen: 'Second text.' }, target.version + 1);
  await visit(page, planSite, '/history', 'history-ready');
  await page.getByTestId(`history-button-${first}`).click();
  const why = `Can't undo: milestone "${target.name}" was changed after this.`;
  await expect(page.getByTestId('toast-undo-blocked')).toContainText(why);
  await expect(page.getByTestId(`history-refused-${first}`)).toHaveText(why);
  expect((await read<Milestone>(request, planSite, bearer, `/milestones/${target.id}`)).doneWhen).toBe('Second text.');
});

test('OWN-D164-AC-05 [e2e] the edit of a milestone is undone from the history after another milestone was put before it: the text goes back, the new order stays', async ({ page, request, planSite, bearer }) => {
  const patch = async (row: Milestone, data: Record<string, unknown>): Promise<string> => {
    const { version } = await read<Milestone>(request, planSite, bearer, `/milestones/${row.id}`);
    const answer = await request.patch(`${planSite.api.baseUrl}/api/v1/milestones/${row.id}`, { headers: { authorization: `Bearer ${bearer}`, 'if-match': `"${version}"` }, data: { ...data, reason: 'Synthetic: a milestone is edited, another is moved.' } });
    expect(answer.status(), await answer.text()).toBe(200);
    return ((await answer.json()) as { changeSetId: string }).changeSetId;
  };
  const numbered = async () => (await milestones(request, planSite, bearer)).filter((row) => row.number !== null).sort((a, b) => Number(a.number) - Number(b.number));
  // a milestone of its own at the end of the list, so that the test does not depend on how many the fixture has
  const added = await write<Milestone>(request, planSite, bearer, 'post', `${ALPHA}/milestones`, { name: 'Put first' });
  const [first] = (await numbered()) as [Milestone];
  const before = (await read<Milestone>(request, planSite, bearer, `/milestones/${first.id}`)).doneWhen;
  const edited = await patch(first, { doneWhen: 'Edited, then renumbered.' });
  const moved = await patch(added, { number: 1 });
  await visit(page, planSite, '/history', 'history-ready');
  await page.getByTestId(`history-button-${edited}`).click();
  await expect(page.getByTestId('toast-undone')).toBeVisible();
  expect(await read<Milestone>(request, planSite, bearer, `/milestones/${first.id}`)).toMatchObject({ doneWhen: before, number: 2 });
  await page.getByTestId(`history-button-${moved}`).click(); // and the move itself, for the tests after this one
  await expect.poll(async () => (await numbered()).map((row) => row.id).indexOf(first.id)).toBe(0);
});

test('P09-AC-10 [e2e] the writes of Settings, the Projects table, the project page, Workload and the tracker each show Undo and ask no reason; undoing the resolve puts the line back under Overdue', async ({ page, request, planSite, bearer }) => {
  const undone = async (): Promise<void> => {
    await undoButton(page).click();
    await expect(page.getByTestId('toast-undone').last()).toBeVisible();
    await expect(page.getByLabel(/reason/i)).toHaveCount(0);
  };

  // Settings, in place
  await visit(page, planSite, '/settings/general', 'settings-ready');
  const soon = page.getByTestId('settings-edit-soon');
  const was = await soon.innerText();
  await soon.click();
  await page.getByTestId('settings-edit-soon-input').fill('33');
  await page.keyboard.press('Enter');
  await expect(soon).toHaveText('33 days');
  await expect(page.getByTestId('toast-saved')).toContainText('Dependency due soon changed to 33 days.');
  await undone();
  await expect(soon).toHaveText(was); // the settings on screen are read again too

  // the Projects table, in place
  await visit(page, planSite, '/projects?view=table&cols=title,health', 'projects-ready');
  const health = page.getByTestId('projects-edit-beta-migration-health');
  const before = await health.innerText();
  await health.click();
  await page.getByTestId('projects-edit-beta-migration-health-input').selectOption('off-track');
  await page.getByTestId('projects-edit-beta-migration-health-save').click();
  await expect(page.getByTestId('toast-saved')).toContainText('Health of Beta Migration changed to Off track.');
  await undone();
  await expect(health).toHaveText(before);

  // the project page: one click on a status, and an allocation
  await visit(page, planSite, '/projects/beta-migration', 'project-ready');
  const status = page.locator('[data-testid^="project-task-status-"]').filter({ hasText: 'Not started' }).first();
  const statusId = await status.getAttribute('data-testid') as string;
  await status.click();
  await page.getByRole('menuitemradio', { name: 'In progress' }).click();
  await expect(page.getByTestId(statusId)).toContainText('In progress');
  await expect(page.getByText(/^Task ".+" is now In progress\./)).toBeVisible();
  await undone();
  await expect(page.getByTestId(statusId)).toContainText('Not started');
  await visit(page, planSite, ALPHA, 'project-ready');
  const share = page.locator('[data-testid^="project-assignment-allocation-"]').filter({ hasText: '50%' }).first();
  const shareId = await share.getAttribute('data-testid') as string;
  await share.click();
  await page.getByTestId(`${shareId}-input`).fill('40');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId(shareId)).toHaveText('40%');
  await undone();
  await expect(page.getByTestId(shareId)).toHaveText('50%');

  // Workload: the capacity
  const avery = await personNamed(request, planSite, bearer, 'Avery');
  await visit(page, planSite, '/workload', 'load-ready');
  await page.getByTestId(`load-button-capacity-${avery.id}`).click();
  await page.getByTestId('person-capacityform-percent-0').fill('70');
  await page.getByTestId('person-capacityform-save').click();
  await expect(page.getByTestId('dialog-capacity')).toBeHidden();
  await expect(page.getByTestId('toast-capacity')).toContainText('Capacity of Avery saved.');
  expect((await personNamed(request, planSite, bearer, 'Avery')).capacity).not.toEqual(avery.capacity);
  await undone();
  expect((await personNamed(request, planSite, bearer, 'Avery')).capacity).toEqual(avery.capacity);

  // the tracker: resolve an overdue line
  await visit(page, planSite, '/dependencies', 'deps-ready');
  const line = page.getByTestId('deps-line-vendor-vendor-licence-key');
  await expect(page.getByTestId('deps-section-overdue')).toContainText('Vendor licence key');
  await page.getByRole('button', { name: 'Resolve dependency Vendor licence key' }).click();
  await page.getByRole('dialog', { name: 'Resolve dependency' }).getByRole('button', { name: 'Resolve' }).click();
  await expect(line).toHaveCount(0);
  await undone();
  await expect(page.getByTestId('deps-section-overdue')).toContainText('Vendor licence key');
  expect((await read<Tracker>(request, planSite, bearer, '/plan/dependency-tracker')).groups.find((group) => group.name === 'Vendor licence key')?.state).toBe('overdue');
});

test('P09-AC-36 [e2e] a save whose answer carries a warning says it after the save with Undo beside it; nothing is asked of the server before the save', async ({ page, request, planSite, bearer }) => {
  await visit(page, planSite, ALPHA, 'project-ready');
  const asked: string[] = [];
  page.on('request', (one) => { if (one.method() !== 'GET') asked.push(`${one.method()} ${new URL(one.url()).pathname.replace('/api/v1', '')}`); });
  const brief = async () => (await read<{ brief: string | null }>(request, planSite, bearer, ALPHA)).brief;
  const was = await brief();
  await page.getByTestId('project-edit-brief-display').click();
  await page.getByTestId('project-edit-brief-input').fill('The salary of a new hire would be $1,000 (synthetic).');
  await expect(page.getByTestId('project-edit-brief-error')).toHaveCount(0); // a warning does not hold the save
  await page.getByTestId('project-edit-brief-save').click();
  const toast = page.getByTestId('toast-warning');
  await expect(toast).toContainText('Plan brief saved. The text looks like it mentions a pay figure.');
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatch(/^PATCH \/projects\//);
  expect(await brief()).toContain('$1,000');
  await toast.getByTestId('toast-button-undo').click();
  await expect(page.getByTestId('toast-undone')).toContainText('Undone: Plan brief saved.');
  expect(await brief()).toBe(was);
});
