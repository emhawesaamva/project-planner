// OWN-D85: the number of a milestone is stored and is the order of the project's milestones. It is changed in the Edit (or Add) dialog: the milestone goes in at the number and
// the others make room; the line under the form says so before the save. Dates never change a number. The plan is built through the API; the page does every write under test.
// The project starts Monday 2026-12-07 at one day of work a day: Kickoff 3 days = Wed 12/9, Design agreed 5 = Wed 12/16, Build done 2 = Fri 12/18, Go-live 1 = Mon 12/21.
import type { APIRequestContext, Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, expectNoSeriousViolations } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';
import { FIXED_TIME } from '../support/site.ts';

const test = entryTest('num');
test.describe.configure({ mode: 'serial' });

const KEY = 'num-main';
interface Row { id: string; version: number; name: string; number: number | null; date: string | null }
const cell = (page: Page, number: number, what = 'date') => page.getByTestId(`project-milestone-${number}-${what}`);
const rowNames = (page: Page) => page.locator('[data-testid="project-milestones-table"] tbody .name-cell-text').allInnerTexts();
const numbersShown = (page: Page) => page.locator('[data-testid="project-milestones-table"] tbody [data-testid$="-number"]').allInnerTexts();
const field = (page: Page) => page.getByTestId('project-milestoneform-number');
const line = (page: Page) => page.getByTestId('project-milestoneform-preview');
const dialog = (page: Page) => page.getByTestId('dialog-milestone-form');
const edit = (page: Page, name: string) => page.getByRole('button', { name: `Edit milestone ${name}` });
const stored = async (request: APIRequestContext, site: Site, bearer: string) =>
  (await read<Row[]>(request, site, bearer, `/projects/${KEY}/milestones`)).filter((m) => m.number !== null).sort((a, b) => Number(a.number) - Number(b.number)).map((m) => [m.number, m.name]);

test.describe('Milestone order by number (OWN-D85)', () => {
  test('OWN-D85 [e2e] typing a number inserts the milestone there: the line says what moves before the save, one write, the others shift, the toast says it, focus goes back; the pinned one that now comes before its tasks end is offered no pin and has its schedule note', async ({ page, request, entrySite, bearer }) => {
    const post = <T,>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
    const person = await post<{ id: string }>('/people', { name: 'Num Ber', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
    await post('/projects', { key: KEY, title: 'Num Main', startDate: '2026-12-07', lifecycle: 'active' });
    await post(`/projects/${KEY}/assignments`, { personId: person.id, allocationPercent: 100 });
    for (const [name, days, date] of [['Kickoff', 3, null], ['Design agreed', 5, '2026-12-16'], ['Build done', 2, null], ['Go-live', 1, '2026-12-21']] as const) {
      const made = await post<Row>(`/projects/${KEY}/milestones`, { name, date });
      await post(`/projects/${KEY}/tasks`, { name: `${name} work`, milestoneId: made.id, effortDays: days });
    }
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    expect(await rowNames(page)).toEqual(['Kickoff', 'Design agreed', 'Build done', 'Go-live']);
    await expect(cell(page, 3, 'calculated')).toContainText('Fri 12/18/26'); // undated, between two dated ones
    await expect(cell(page, 2, 'move')).toHaveCount(0); // dated on its planned day

    const sent = writesOf(page);
    await edit(page, 'Go-live').click();
    await expect(field(page)).toHaveValue('4');
    await expect(dialog(page)).toContainText('1 is first. The others move to make room.');
    await field(page).fill('2');
    await expect(line(page)).toHaveText('Milestone 4 becomes 2. "Design agreed" and "Build done" each move down one. No End date moves. Calculated milestone "Build done" 12/18/26 → 12/21/26. Milestone "Design agreed" would be dated 12/16/26, before its task end date 12/17/26.');
    expect(sent).toEqual([]);
    await page.getByTestId('project-milestoneform-save').click();
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByTestId('toast-milestone')).toHaveText(/Milestone "Go-live" saved\. It is number 2 now\. "Design agreed" and "Build done" each moved down one\./);
    await expect(edit(page, 'Go-live')).toBeFocused();
    expect(sent.map((w) => [w.method, w.body])).toEqual([['PATCH', { number: 2 }]]);
    await expect.poll(() => rowNames(page)).toEqual(['Kickoff', 'Go-live', 'Design agreed', 'Build done']); // by number: 12/21 stands before 12/16
    await expect.poll(() => numbersShown(page)).toEqual(['1', '2', '3', '4']);
    expect(await stored(request, entrySite, bearer)).toEqual([[1, 'Kickoff'], [2, 'Go-live'], [3, 'Design agreed'], [4, 'Build done']]);
    // owner 2026-12-29: the two with an entered date are pinned and are offered nothing, though their planned dates differ (12/17/26: 3 + 1 + 5 days, and 12/10/26); the schedule note says it
    await expect(cell(page, 3, 'move')).toHaveCount(0);
    await expect(cell(page, 2, 'move')).toHaveCount(0);
    await expect(page.getByTestId('project-schedule-notes-table')).toContainText('but its tasks finish on');
    await expect(page.getByTestId('project-milestones-move-all')).toHaveAccessibleDescription(/^Pin all 2 milestones/);
    await expect(page.getByTestId('project-header-end')).toContainText('12/21/26');
  });

  test('OWN-D85 [e2e] "Back to calculated" keeps the milestone at its number and gives the date of its new place; a date typed later moves no number', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.getByRole('button', { name: 'Unpin: milestone Design agreed' }).click();
    await expect(page.getByTestId('project-milestoneform-unpin-confirm-preview')).toHaveText('No End date moves.');
    await page.getByRole('dialog', { name: 'Unpin' }).getByRole('button', { name: 'Unpin' }).click();
    await expect(cell(page, 3, 'calculated')).toContainText('Thu 12/17/26');
    await expect(cell(page, 3, 'name')).toContainText('Design agreed');
    await edit(page, 'Design agreed').click();
    await page.getByTestId('project-milestoneform-date').fill('2027-03-01');
    await expect(line(page)).toContainText('End date 12/21/26 → 3/1/27');
    await expect(line(page)).not.toContainText('becomes');
    await page.getByTestId('project-milestoneform-save').click();
    await expect(cell(page, 3)).toContainText('Mon 3/1/27');
    await page.getByRole('button', { name: 'Unpin: milestone Design agreed' }).click();
    await page.getByRole('dialog', { name: 'Unpin' }).getByRole('button', { name: 'Unpin' }).click();
    await expect(cell(page, 3, 'calculated')).toContainText('Thu 12/17/26');
    expect(await stored(request, entrySite, bearer)).toEqual([[1, 'Kickoff'], [2, 'Go-live'], [3, 'Design agreed'], [4, 'Build done']]);
  });

  test('OWN-D85 [e2e] whole numbers only, from 1 to the last: anything else is refused under the field and nothing is sent; a deadline has no number', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    await edit(page, 'Kickoff').click();
    for (const typed of ['1.5', '-1', '0', '5', 'two', '']) {
      await field(page).fill(typed);
      await page.getByTestId('project-milestoneform-save').click();
      await expect(page.getByTestId('project-milestoneform-error-number'), typed).toHaveText('Enter a whole number from 1 to 4.');
      await expect(field(page)).toBeFocused();
      await expect(field(page)).toHaveAttribute('aria-invalid', 'true');
      await expect(line(page)).toHaveCount(0);
    }
    await expectNoSeriousViolations(page, 'the milestone dialog with a refused number');
    await field(page).fill('1');
    await expect(page.getByTestId('project-milestoneform-error-number')).toHaveCount(0);
    await page.getByTestId('project-milestoneform-save').click(); // nothing changed
    await expect(dialog(page)).toBeHidden();
    await page.getByRole('button', { name: 'Add milestone' }).click();
    await expect(field(page)).toHaveValue('5'); // the end
    await field(page).fill('6');
    await page.getByTestId('project-milestoneform-save').click();
    await expect(page.getByTestId('project-milestoneform-error-number')).toHaveText('Enter a whole number from 1 to 5.');
    await field(page).fill('5');
    await page.getByTestId('project-milestoneform-cancel').click();
    await expect(dialog(page)).toBeHidden();
    await page.getByRole('button', { name: 'Add deadline' }).click();
    await expect(page.getByTestId('project-milestoneform-name')).toBeVisible();
    await expect(field(page)).toHaveCount(0);
    await page.getByTestId('project-milestoneform-cancel').click();
    expect(sent).toEqual([]);
  });

  test('OWN-D85 [e2e] keyboard only: a milestone is added at number 1 and another is renumbered; the delete says who closes the gap; undo through the API puts the numbers back', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const sets: Promise<string>[] = []; // the change set of each write of the page, in order
    page.on('response', (response) => {
      if (response.request().method() !== 'GET' && response.url().includes('/milestones')) sets.push(response.json().then((body: { changeSetId: string }) => body.changeSetId));
    });
    const toNumber = async () => { for (let i = 0; i < 3; i += 1) await page.keyboard.press('Tab'); }; // the date, its calendar button, the number
    await page.getByRole('button', { name: 'Add milestone' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-milestoneform-name')).toBeFocused();
    await page.keyboard.type('Contract signed');
    await toNumber();
    await expect(field(page)).toBeFocused();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('1');
    await expect(line(page)).toHaveText('The new milestone is number 1. 4 milestones each move down one. No End date moves.');
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByTestId('toast-milestone')).toContainText('Milestone "Contract signed" added. It is number 1 now. 4 milestones each moved down one.');
    await expect(page.getByRole('button', { name: 'Add milestone' })).toBeFocused();
    expect(sent[0]?.body).toEqual({ kind: 'milestone', name: 'Contract signed', number: 1, date: null, doneWhen: null });
    await expect.poll(() => rowNames(page)).toEqual(['Contract signed', 'Kickoff', 'Go-live', 'Design agreed', 'Build done']);

    await edit(page, 'Contract signed').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-milestoneform-name')).toBeFocused();
    await toNumber();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('3');
    await expect(line(page)).toContainText('Milestone 1 becomes 3. "Kickoff" and "Go-live" each move up one.');
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeHidden();
    await expect(edit(page, 'Contract signed')).toBeFocused();
    await expect.poll(() => rowNames(page)).toEqual(['Kickoff', 'Go-live', 'Contract signed', 'Design agreed', 'Build done']);
    const undo = async () => { await write(request, entrySite, bearer, 'post', `/changes/${(await Promise.all(sets)).at(-1) ?? ''}/undo`, {}); };
    await undo();
    expect(await stored(request, entrySite, bearer)).toEqual([[1, 'Contract signed'], [2, 'Kickoff'], [3, 'Go-live'], [4, 'Design agreed'], [5, 'Build done']]);

    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.getByRole('button', { name: 'Delete milestone Contract signed' }).click();
    await expect(page.getByTestId('project-milestoneform-delete-preview')).toHaveText('4 milestones each move up one. No End date moves.');
    await page.getByTestId('project-milestoneform-delete-confirm').click();
    await expect(page.getByTestId('toast-milestone')).toContainText('Milestone "Contract signed" deleted. 4 milestones each moved up one.');
    await expect(page.getByTestId('dialog-milestone-delete')).toBeHidden(); // the toast comes first; the dialog closes once the page has been read again
    await expect.poll(() => numbersShown(page)).toEqual(['1', '2', '3', '4']);
    await undo();
    expect((await stored(request, entrySite, bearer))[0]).toEqual([1, 'Contract signed']);
  });

  test('OWN-D85 [e2e] a number that is no longer there (the list got shorter meanwhile) is refused under the field by the server and the input is kept', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await edit(page, 'Kickoff').click();
    const contract = (await read<Row[]>(request, entrySite, bearer, `/projects/${KEY}/milestones`)).find((m) => m.name === 'Build done') as Row; // the last: nobody shifts, Kickoff keeps its version
    const gone = await request.delete(`${entrySite.api.baseUrl}/api/v1/milestones/${contract.id}`, { headers: { authorization: `Bearer ${bearer}`, 'if-match': `"${contract.version}"` }, params: { detach: 'true', reason: 'Synthetic: the list gets shorter.' } });
    expect(gone.status(), await gone.text()).toBe(200);
    await field(page).fill('5');
    await page.getByTestId('project-milestoneform-save').click();
    await expect(page.getByTestId('project-milestoneform-error-number')).toHaveText('Enter a whole number from 1 to 4.');
    await expect(field(page)).toHaveValue('5');
    expect(await stored(request, entrySite, bearer)).toEqual([[1, 'Contract signed'], [2, 'Kickoff'], [3, 'Go-live'], [4, 'Design agreed']]);
  });

  test('OWN-D85 [e2e] an Add form left at the last number still adds at the end when somebody else adds one meanwhile and the page is read again under it', async ({ page, request, entrySite, bearer }) => {
    const post = (path: string, body: Record<string, unknown>) => write(request, entrySite, bearer, 'post', path, body);
    await post('/projects', { key: 'num-open', title: 'Num Open', startDate: '2026-12-07', lifecycle: 'active' });
    await post('/projects/num-open/milestones', { name: 'First' });
    await page.clock.install({ time: FIXED_TIME });
    await visit(page, entrySite, '/projects/num-open', 'project-ready');
    const sent = writesOf(page);
    await page.getByRole('button', { name: 'Add milestone' }).click();
    await expect(field(page)).toHaveValue('2');
    await page.getByTestId('project-milestoneform-name').fill('Mine');
    await post('/projects/num-open/milestones', { name: 'Theirs' });
    await page.clock.runFor(30_000); // the page's own check for changes (OWN-D17)
    await expect(cell(page, 2, 'name')).toHaveText('Theirs');
    await expect(field(page)).toHaveValue('2');
    await page.getByTestId('project-milestoneform-save').click();
    await expect(dialog(page)).toBeHidden();
    expect(sent.map((w) => w.body)).toEqual([{ kind: 'milestone', name: 'Mine', date: null, doneWhen: null }]); // no number: the end
    await expect.poll(() => rowNames(page)).toEqual(['First', 'Theirs', 'Mine']);
  });

  test('OWN-D85 [e2e] the Roadmap places the marks by date and says the stored numbers; the Projects card lists by date with them', async ({ page, request, entrySite, bearer }) => {
    const rows = await read<Row[]>(request, entrySite, bearer, `/projects/${KEY}/milestones`);
    const id = (name: string) => rows.find((m) => m.name === name)?.id ?? '';
    const mark = (name: string) => page.getByTestId(`roadmap-milestone-${id(name)}`);
    await visit(page, entrySite, `/roadmap?from=2026-11&to=2027-06&open=${KEY}`, 'roadmap-chart');
    await expect(mark('Go-live')).toHaveAccessibleName(/^Milestone 3, Go-live, /);
    await expect(mark('Design agreed')).toHaveAccessibleName(/^Milestone 4, Design agreed, /);
    const x = async (name: string) => (await mark(name).boundingBox())?.x ?? NaN;
    expect(await x('Design agreed')).toBeLessThan(await x('Go-live')); // 12/17 is before 12/21, although 4 comes after 3
    await visit(page, entrySite, `/projects?view=cards&open=${KEY}`, 'projects-cards');
    const toggle = page.getByTestId(`projects-card-toggle-${KEY}`);
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
    await expect(page.getByTestId(`projects-peek-milestones-${KEY}`)).toContainText('4. Design agreed, Calculated 12/17/26');
  });

  for (const width of [1440, 900, 390]) {
    test(`OWN-D85 [e2e] the table and the dialog with its preview line have no serious axe violation at ${width} px and nothing scrolls sideways`, async ({ page, entrySite }) => {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await edit(page, 'Go-live').click();
      await field(page).fill('1');
      await expect(line(page)).toContainText('Milestone 3 becomes 1.');
      await expectNoSeriousViolations(page, `the milestone dialog at ${width} px`);
      const box = await dialog(page).boundingBox();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      expect(await page.evaluate<number>('document.documentElement.scrollWidth - document.documentElement.clientWidth')).toBeLessThanOrEqual(0);
    });
  }
});
