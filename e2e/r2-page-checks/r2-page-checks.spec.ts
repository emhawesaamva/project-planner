// R2-PAGE step 7: cross-checks of the project page data entry. A write from the page is audited as the owner, channel `ui`, with no reason asked
// (REL-AC-08, the UI leg of P09-AC-30); every write of the page is one change set with one Undo (R3-UNDO; before it the page had none), its one write of
// several records goes through `changes.apply` (Entry clause of P03-AC-33); it offers no lifecycle button, Delete project, rename or rank control.
// The plan is built through the API on a database of its own. Today of the site is Friday 2026-12-04. Synthetic names only.
import { entryTest, expect, read, write, visit, writesOf, apiRequests } from '../support/entry.ts';

const test = entryTest('ck');
test.describe.configure({ mode: 'serial' });

const KEY = 'entry-checks';
interface ChangeSet { id: string; actor: { userId: string; tokenId: string | null }; channel: string; reason: string | null; entities: { entityType: string; entityId: string; action: string }[] }

test.describe('Cross-checks (R2-PAGE)', () => {
  test('REL/AC-08 [e2e] writes made on the page are change sets of the owner on channel ui with no reason: none was asked for and none was sent', async ({ page, request, entrySite, bearer }) => {
    const person = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Chen Checks', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    const project = await write<{ id: string }>(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Entry Checks', startDate: '2026-12-07', lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/assignments`, { personId: person.id, allocationPercent: 100 });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);

    await page.getByTestId('project-edit-title-display').click(); // a header fact
    await page.getByTestId('project-edit-title-input').fill('Entry Checks Renamed');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-header-title')).toContainText('Entry Checks Renamed');
    await page.getByRole('button', { name: 'Add milestone' }).click(); // a dialog
    await page.getByTestId('project-milestoneform-name').fill('First cut');
    await page.getByTestId('project-milestoneform-date').fill('2026-12-31');
    await page.getByTestId('project-milestoneform-save').click();
    await expect(page.getByTestId('dialog-milestone-form')).toBeHidden();
    await page.getByRole('button', { name: 'Add task' }).click();
    await page.getByTestId('project-taskform-name').fill('Build');
    await page.getByTestId('project-taskform-days').fill('2');
    await page.getByTestId('project-taskform-save').click();
    await expect(page.getByTestId('dialog-task-form')).toBeHidden();
    await page.locator('[data-testid^="project-task-status-"]').first().click(); // a one-click write
    await page.getByRole('menuitemradio', { name: 'In progress' }).click();
    await expect(page.locator('[data-testid^="project-task-status-"]').first()).toContainText('In progress');

    expect(sent).toHaveLength(4);
    for (const w of sent) {
      expect(JSON.stringify(w.body), w.path).not.toContain('reason'); // no reason in any body
      expect(w.query, w.path).not.toContain('reason');
    }
    await expect(page.getByLabel(/reason/i)).toHaveCount(0); // and no field asked for one

    const sets = await read<ChangeSet[]>(request, entrySite, bearer, '/changes?limit=50');
    const fromPage = sets.filter((set) => set.channel === 'ui');
    expect(fromPage).toHaveLength(4);
    for (const set of fromPage) {
      expect(set.actor.userId).toBe('usr_owner');
      expect(set.actor.tokenId).toBeNull();
    }
    // no reason was sent, so none is stored; a status change is the exception: the server words its own line (the page still sent none)
    expect(fromPage.map((set) => set.reason).sort((a, b) => String(a).localeCompare(String(b)))).toEqual([null, null, null, 'Task Build marked in progress'].sort((a, b) => String(a).localeCompare(String(b))));
    expect(fromPage.flatMap((set) => set.entities.map((entity) => `${entity.entityType} ${entity.action}`))).toEqual(expect.arrayContaining(['projects update', 'milestones create', 'tasks create', 'tasks update']));
    expect(fromPage.some((set) => set.entities.some((entity) => entity.entityId === project.id))).toBe(true);
  });

  test('P03/AC-33 [e2e] moving several milestones at once is one changes.apply, and so one Undo; the page itself holds no Undo control and reads no change set; its writes are undone from the toast or by ⌘Z (R3-UNDO)', async ({ page, request, entrySite, bearer }) => {
    // a second milestone and task, and the first one unpinned, so two milestones have no entered date: only those are offered a pin (owner 2026-12-29)
    const second = await write<{ id: string }>(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { name: 'Second cut' });
    const first = (await read<{ id: string; version: number; name: string }[]>(request, entrySite, bearer, `/projects/${KEY}/milestones`)).find((m) => m.name === 'First cut');
    await write(request, entrySite, bearer, 'patch', `/milestones/${first?.id ?? ''}`, { date: null }, first?.version);
    const tasks = await read<{ id: string; version: number; name: string }[]>(request, entrySite, bearer, `/projects/${KEY}/tasks`);
    await write(request, entrySite, bearer, 'patch', `/tasks/${tasks[0]?.id ?? ''}`, { milestoneId: first?.id ?? '' }, tasks[0]?.version);
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/tasks`, { name: 'Test', effortDays: 3, milestoneId: second.id });

    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const requests = apiRequests(page);
    const sent = writesOf(page);
    await page.getByRole('button', { name: /^Pin all 2 milestones/ }).click();
    await expect(page.getByTestId('toast-milestone-move')).toContainText('2 milestones pinned');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/changes' }); // one change set for both records
    expect((sent[0]?.body as { operations: unknown[] }).operations).toHaveLength(2);

    // one Undo puts both milestones back
    await page.getByTestId('toast-button-undo').click();
    await expect(page.getByTestId('toast-undone')).toContainText('Undone: 2 milestones pinned to their planned dates.');
    await expect(page.getByRole('button', { name: /^Pin all 2 milestones/ })).toBeVisible();

    // another write of the page, then the key
    await page.getByTestId('project-edit-title-display').click();
    await page.getByTestId('project-edit-title-input').fill('Entry Checks Again');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-header-title')).toContainText('Entry Checks Again');
    const before = requests.length;
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByTestId('project-header-title')).toContainText('Entry Checks Renamed');
    expect(requests.slice(before).filter((line) => !line.startsWith('GET')).map((line) => line.split('/').at(-1))).toEqual(['undo']);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(page.getByTestId('project-header-title')).toContainText('Entry Checks Again');
    for (const undo of sent.filter((one) => /\/(undo|redo)$/.test(one.path))) expect(undo.body).toEqual({}); // no reason
    expect(requests.filter((line) => /^GET \/api\/v1\/changes(\/(?!feed$)[^/]+)?$/.test(line))).toEqual([]); // changes.list, changes.get (the feed poll is OWN-D17)
    await expect(page.getByTestId('project-page').getByRole('button', { name: /undo|redo/i })).toHaveCount(0); // only in the toast
  });

  test('R2-PAGE [e2e] the one lifecycle control of the page is the status pill, which opens a dialog (OWN-D84, OWN-D115); no Delete project, no rename of the key, no rank and no Undo control in the page; the type is not editable (OWN-D57, OWN-D47)', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const scope = page.getByTestId('project-page');
    await expect(scope.getByRole('button', { name: /^(activate|pause|resume|complete|defer|cancel project|reopen|close)\b/i })).toHaveCount(0);
    await expect(scope.getByRole('button', { name: /delete project|rename|rank|undo|redo/i })).toHaveCount(0);
    // OWN-D84: the status pill is a button that opens a dialog (e2e/own-d84-project-status, e2e/own-d115-page-status)
    await expect(page.getByTestId('project-header-lifecycle').getByRole('button')).toHaveCount(1);
    await expect(page.getByTestId('project-header-lifecycle').getByRole('button')).toHaveAttribute('aria-haspopup', 'dialog');
    await expect(page.getByTestId('project-header-type').getByRole('button')).toHaveCount(0);
    await expect(page.getByTestId('project-header-end').getByRole('button')).toHaveCount(0); // the End date is calculated, never typed
    await expect(page.locator('[data-testid="project-edit-lifecycle"], [data-testid="project-edit-type"], [data-testid="project-edit-key"], [data-testid="project-edit-rank"]')).toHaveCount(0);
    // the delete buttons there are name what they delete, and it is never the project
    for (const name of await scope.getByRole('button', { name: /^(delete|remove)/i }).evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label') ?? node.textContent ?? ''))) {
      expect(name).toMatch(/^(Delete (milestone|deadline|task|wait) |Remove .+ from the project$)/);
    }
  });
});
