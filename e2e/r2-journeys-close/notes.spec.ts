// OWN-D67 (R2-JOURNEYS close-out, 2026-12-22): the two notes added on 2026-12-22 appear where a planner looks.
//   (a) A milestone marked done on the project page while a task that leads to it is open: after the write the page's Schedule notes say so, the
//       Projects table counts the note, and the note goes away when the task is done.
//   (b) A dependency whose needed-by date is earlier than the milestone it is tied to: the Dependencies screen and the dependency row of the
//       project page carry the same note, with its dates written as every other date on those screens is (M/D/YY; the API text holds ISO days).
// The plan is built through the API on a database of its own; the page does the status writes. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { Locator } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf } from '../support/entry.ts';

const test = entryTest('jn');
test.describe.configure({ mode: 'serial' });

const KEY = 'close-notes';
const flat = async (locator: Locator): Promise<string> => (await locator.innerText()).replace(/\s+/g, ' ').trim();
/** The API's text as the screens write it: every ISO day as M/D/YY. */
const asScreen = (text: string): string => text.replace(/(\d{4})-(\d{2})-(\d{2})/g, (_all, y: string, m: string, d: string) => `${Number(m)}/${Number(d)}/${y.slice(2)}`);

interface Row { id: string; version: number; name: string }
interface Notes { notes: { code: string; text: string; projectKey: string }[] }
interface Tracker { groups: { rows: { dependencyId: string; notes: string[] }[] }[] }
interface ProjectRow { key: string; noteCount: number | null }

test.describe('The notes of OWN-D67 where a planner looks', () => {
  test('OWN-D67 [e2e] a milestone marked done on the project page while a task that leads to it is open: the Schedule notes say "marked done, and 1 task that leads to it is not done", the Projects table counts it, and it goes when the task is done', async ({ page, request, entrySite, bearer }) => {
    const person = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Nia Notes', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Close Notes', startDate: '2026-12-07', lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/assignments`, { personId: person.id, allocationPercent: 100 });
    const design = await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { name: 'Design agreed', date: '2026-12-11' });
    await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { name: 'Go-live', date: '2026-12-18' });
    const task = await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/tasks`, { name: 'Draft the design', milestoneId: design.id, effortDays: 5 });
    const doneNotes = async (): Promise<string[]> => (await read<Notes>(request, entrySite, bearer, '/plan/schedule-notes')).notes.filter((note) => note.code === 'milestone.done_tasks_open').map((note) => note.text);
    const noteCount = async (): Promise<number | null> => (await read<ProjectRow[]>(request, entrySite, bearer, '/plan/projects')).find((row) => row.key === KEY)?.noteCount ?? null;
    expect(await doneNotes()).toEqual([]);
    const countBefore = await noteCount();

    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const notes = page.getByTestId('project-schedule-notes');
    const note = page.getByTestId('project-schedule-note-milestone-done_tasks_open');
    await expect(note).toHaveCount(0);

    // the planner marks the milestone done from its status menu
    const marked = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/v1/changes');
    await page.getByTestId(`project-milestone-status-${design.id}`).click();
    await page.getByRole('menuitemradio', { name: 'Done' }).click();
    await expect(page.getByRole('checkbox', { name: 'Draft the design' })).not.toBeChecked(); // R3-FLUENT: the open task is listed, and stays open here
    await page.getByTestId('project-followups-save').click();
    expect((await marked).status()).toBe(201);
    await expect(page.getByTestId('toast-warning')).toContainText('marked done'); // said once at the write
    // ... and it stays said, in the Schedule notes, against the milestone
    await expect(note).toHaveCount(1);
    const shown = await flat(note);
    expect(shown).toBe('Close Notes milestone 1 (Design agreed): marked done, and 1 task that leads to it is not done');
    expect(await doneNotes(), 'the page shows the API text').toEqual([shown]);
    await expect(notes.locator('tbody tr').filter({ has: note })).toContainText('Design agreed'); // the Milestone column of the note's row
    expect(await noteCount()).toBe((countBefore ?? 0) + 1);

    // the Projects table counts it: the Notes cell is the number of rows the project page lists
    const rowsOnPage = await notes.locator('tbody tr').count();
    await visit(page, entrySite, '/projects?view=table&cols=title,notes', 'projects-ready');
    expect(Number((await flat(page.getByTestId(`projects-cell-${KEY}-notes`))).replace(/[^0-9]/g, ''))).toBe(rowsOnPage);
    expect(rowsOnPage).toBe(await noteCount());

    // the task is done: the note goes, on the page and in the API
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await expect(note).toHaveCount(1);
    const finished = page.waitForResponse((response) => response.url().includes(`/tasks/${task.id}/status`));
    await page.getByTestId(`project-task-status-${task.id}`).click();
    await page.getByRole('menuitemradio', { name: 'Done' }).click();
    expect((await finished).status()).toBe(200);
    await expect(note).toHaveCount(0);
    expect(await doneNotes()).toEqual([]);
    expect(sent.map((one) => `${one.method} ${one.path}`)).toEqual(['POST /changes', `POST /tasks/${task.id}/status`]);
  });

  test('OWN-D67 [e2e] a dependency needed earlier than the milestone it is tied to: the Dependencies screen and the dependency row of the project page carry the same note, with its two dates written M/D/YY like the dates around it', async ({ page, request, entrySite, bearer }) => {
    const milestones = await read<Row[]>(request, entrySite, bearer, `/projects/${KEY}/milestones`);
    const goLive = milestones.find((m) => m.name === 'Go-live') as Row;
    const dependency = await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/dependencies`, { type: 'decision', title: 'Budget approved', milestoneId: goLive.id, needBy: '2026-12-10' });
    const tracker = await read<Tracker>(request, entrySite, bearer, '/plan/dependency-tracker');
    const apiNotes = tracker.groups.flatMap((group) => group.rows).find((row) => row.dependencyId === dependency.id)?.notes ?? [];
    expect(apiNotes).toEqual(['Close Notes: needed by 2026-12-10, before milestone 2 (2026-12-18)']); // the API text, with ISO days

    // Dependencies: the Needed by cell and the Notes cell of the line
    await visit(page, entrySite, '/dependencies', 'deps-ready');
    await expect(page.getByTestId('deps-need-decision-budget-approved')).toContainText('12/10/26');
    const onTracker = await flat(page.getByTestId('deps-notes-decision-budget-approved'));
    expect(onTracker).toBe('Close Notes: needed by 12/10/26, before milestone 2 (12/18/26)');
    expect(onTracker).toBe(asScreen(apiNotes[0] as string));
    expect(onTracker).not.toMatch(/\d{4}-\d{2}-\d{2}/); // no ISO day beside the M/D/YY dates
    // the detail of the line (one row per project) says it too
    await page.getByTestId('deps-toggle-decision-budget-approved').click();
    await expect(page.getByTestId(`deps-row-${dependency.id}`)).toContainText(onTracker);

    // the project page: the dependency row's Needed by and Notes cells
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await expect(page.getByTestId(`project-dependency-${dependency.id}-need`)).toContainText('12/10/26');
    const onPage = await flat(page.getByTestId(`project-dependency-${dependency.id}-note`));
    expect(onPage, 'the project page and the Dependencies screen').toBe(onTracker);
    // once the needed-by date is the milestone's day or later in the right order, the note is gone from both screens
    const stored = await read<Row>(request, entrySite, bearer, `/dependencies/${dependency.id}`);
    await write(request, entrySite, bearer, 'patch', `/dependencies/${dependency.id}`, { needBy: '2026-12-18' }, stored.version);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await expect(page.getByTestId(`project-dependency-${dependency.id}-note`)).toHaveCount(0);
    await visit(page, entrySite, '/dependencies', 'deps-ready');
    await expect(page.getByTestId('deps-notes-decision-budget-approved')).toHaveText('');
  });
});
