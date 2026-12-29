// P5 (OWN-D76): a new start date says what goes with it BEFORE the save, the planner may leave it all where it is, and the toast says what moved.
// The plan is built through the API on a database of its own; the page does the writes under test. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { APIRequestContext, Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, discardEdit, expectNoSeriousViolations } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('sc');

const EDIT = 'project-edit-startdate';
const at = (page: Page, suffix = '') => page.getByTestId(`${EDIT}${suffix}`);
const box = (page: Page) => page.getByRole('checkbox', { name: 'Move the milestones and waits with the start' });
const focused = (page: Page) => page.evaluate<string>("document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? ''");
interface Row { id: string; name: string; date: string | null }

/** Starts Mon 12/7/26: a done milestone, two open ones, a deadline and a wait of 3 days from Mon 12/14/26. */
async function plan(request: APIRequestContext, site: Site, bearer: string, key: string): Promise<void> {
  const add = (path: string, body: Record<string, unknown>) => write(request, site, bearer, 'post', path, body);
  await add('/projects', { key, title: `Start ${key}`, startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
  await add(`/projects/${key}/milestones`, { name: 'Kickoff held', date: '2026-12-08', status: 'done' });
  await add(`/projects/${key}/milestones`, { name: 'Design agreed', date: '2026-12-11' });
  await add(`/projects/${key}/milestones`, { name: 'Build done', date: '2027-01-08' });
  await add(`/projects/${key}/milestones`, { kind: 'deadline', name: 'Audit window', date: '2027-01-29', deadlineType: 'soft' });
  await add(`/projects/${key}/waits`, { name: 'Vendor approval', startDate: '2026-12-14', days: 3 });
}
const dates = async (request: APIRequestContext, site: Site, bearer: string, key: string) => ({
  start: (await read<{ startDate: string }>(request, site, bearer, `/projects/${key}`)).startDate,
  milestones: Object.fromEntries((await read<Row[]>(request, site, bearer, `/projects/${key}/milestones`)).map((m) => [m.name, m.date])),
  waits: (await read<{ startDate: string }[]>(request, site, bearer, `/projects/${key}/waits`)).map((w) => w.startDate),
});

test.describe('A new start date says what goes with it (P5)', () => {
  test('OWN-D76 [e2e] before the save the notice names what moves and what does not; the save moves it and the toast says so', async ({ page, request, entrySite, bearer }) => {
    await plan(request, entrySite, bearer, 'sc-on');
    await visit(page, entrySite, '/projects/sc-on', 'project-ready');
    const sent = writesOf(page);
    await at(page).click();
    await expect(box(page)).toBeChecked();
    const notice = at(page, '-carry-notice');
    await expect(notice, 'the live region is there before it has something to say').toHaveText('');
    await expect(notice).toHaveAttribute('role', 'status');
    await at(page, '-input').fill('+2w');
    await expect(notice).toHaveText('Moves with the start, 10 working days later: milestone "Design agreed" 12/11/26 → 12/28/26; milestone "Build done" 1/8/27 → 1/25/27; wait "Vendor approval" 12/14/26 → 12/29/26. Not moved: milestone "Kickoff held" (done); deadline "Audit window".');
    expect(sent).toEqual([]);
    await expectNoSeriousViolations(page, 'the start date in edit with its notice');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('toast-startdate')).toContainText('Start date saved. 2 milestones and 1 wait moved by 10 working days.');
    expect(sent.map((one) => one.body)).toEqual([{ startDate: '2026-12-21' }]);
    expect(await dates(request, entrySite, bearer, 'sc-on')).toEqual({ start: '2026-12-21', milestones: { 'Kickoff held': '2026-12-08', 'Design agreed': '2026-12-28', 'Build done': '2027-01-25', 'Audit window': '2027-01-29' }, waits: ['2026-12-29'] }); // over the holidays 12/25, and 1/1 and 1/18 (OWN-D99)
  });

  test('OWN-D76 [e2e] with the box off, by keyboard, the start alone is saved; the notice and then the page say what is left before the start; the box is on again at the next edit', async ({ page, request, entrySite, bearer }) => {
    await plan(request, entrySite, bearer, 'sc-off');
    const before = await dates(request, entrySite, bearer, 'sc-off');
    await visit(page, entrySite, '/projects/sc-off', 'project-ready');
    const sent = writesOf(page);
    await at(page).focus();
    await page.keyboard.press('Enter');
    await expect(at(page, '-input')).toBeFocused();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('12/21/26');
    await page.keyboard.press('Tab'); // the month button
    await page.keyboard.press('Tab');
    await expect(box(page)).toBeFocused();
    await page.keyboard.press('Space');
    await expect(box(page)).not.toBeChecked();
    const notice = at(page, '-carry-notice');
    await expect(notice).toContainText('Only the start date changes. Every milestone and wait stays where it is. Check afterwards:');
    await expect(notice).toContainText("12/11/26 is outside the project's dates");
    await expect(notice).toContainText('The wait "Vendor approval" ends on 12/16/26, before the project starts on 12/21/26; it pauses nothing');
    await page.keyboard.press('Enter'); // on the box: saves, as in the field
    await expect(page.getByTestId('toast-startdate')).toContainText('Start date saved. The milestones and waits were not moved.');
    await expect(page.getByTestId('toast-startdate')).toContainText('ends on 12/16/26, before the project starts on 12/21/26'); // one toast for the save and its warning (R3-UNDO)
    expect(sent.map((one) => one.body)).toEqual([{ startDate: '2026-12-21', carry: false }]);
    expect(await dates(request, entrySite, bearer, 'sc-off')).toEqual({ ...before, start: '2026-12-21' });
    await expect(page.getByTestId('project-schedule-notes')).toContainText("12/11/26 is outside the project's dates"); // the standing note
    await expect(at(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(box(page)).toBeChecked();
    // Esc on the box leaves the edit, as in the field
    await at(page, '-input').fill('+1w');
    await box(page).focus();
    await page.keyboard.press('Escape');
    await discardEdit(page);
    await expect(at(page, '-input')).toHaveCount(0);
    expect(sent).toHaveLength(1);
  });

  test('OWN-D76 [e2e] the Tab order is the same whatever is typed; a project with nothing to move, or no start date yet, has no box', async ({ page, request, entrySite, bearer }) => {
    await plan(request, entrySite, bearer, 'sc-tab');
    await visit(page, entrySite, '/projects/sc-tab', 'project-ready');
    await at(page).click();
    for (const text of ['2026-12-07', '12/14/26', '12/12/26', 'soon', '']) {
      await at(page, '-input').fill(text);
      if (text === '12/14/26') await expect(at(page, '-carry-notice')).not.toHaveText('');
      await at(page, '-input').focus();
      const path: string[] = [];
      for (let i = 0; i < 4; i += 1) { await page.keyboard.press('Tab'); path.push(await focused(page)); }
      expect(path, `typed "${text}"`).toEqual(['-calendar', '-carry', '-save', '-cancel'].map((suffix) => `${EDIT}${suffix}`));
    }
    await at(page, '-cancel').click();
    await discardEdit(page);
    await write(request, entrySite, bearer, 'post', '/projects', { key: 'sc-bare', title: 'Start Bare', startDate: '2026-12-07', sizeDays: 5, lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', '/projects', { key: 'sc-first', title: 'Start First', sizeDays: 5, lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', '/projects/sc-first/milestones', { name: 'Dated first', date: '2027-01-08' });
    for (const [key, text] of [['sc-bare', '+1w'], ['sc-first', '12/14/26']] as const) {
      await visit(page, entrySite, `/projects/${key}`, 'project-ready');
      await at(page).click();
      await at(page, '-input').fill(text);
      await expect(page.getByRole('checkbox', { name: /with the start/ })).toHaveCount(0);
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('toast-startdate')).toContainText('Start date saved. No other dates you entered were moved.');
    }
    expect((await dates(request, entrySite, bearer, 'sc-first')).milestones).toEqual({ 'Dated first': '2027-01-08' });
  });

  test('OWN-D76 [e2e] an event: the end date and milestones move by working days (OWN-D150); left alone past the end date, the notice says it cannot be saved', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/projects', { key: 'sc-event', title: 'Start Event', type: 'event', startDate: '2027-03-01', finishDate: '2027-03-05', lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', '/projects/sc-event/milestones', { name: 'Keynote', date: '2027-03-02' });
    await visit(page, entrySite, '/projects/sc-event', 'project-ready');
    await at(page).click();
    await at(page, '-input').fill('+1w');
    const notice = at(page, '-carry-notice');
    await expect(notice).toHaveText('Moves with the start, 5 working days later: end date 3/5/27 → 3/12/27; milestone "Keynote" 3/2/27 → 3/9/27.');
    const choice = page.getByRole('checkbox', { name: 'Move the end date and milestones with the start' });
    await choice.uncheck();
    await expect(notice).toHaveText('This cannot be saved: The start is after the end date.');
    await choice.check();
    await at(page, '-save').click();
    await expect(page.getByTestId('toast-startdate')).toContainText('Start date saved. The end date and 1 milestone moved by 5 working days.');
    await expect(page.getByTestId('project-summary')).toContainText('3/12/27');
    // OWN-D150 (a): Mon 3/8 to Fri 3/12, four working days on: the end goes to Thu 3/18 and the milestone from Tue 3/9 to Mon 3/15, as the Roadmap bar would
    // move them. By calendar days the milestone would land on Sat 3/13.
    await at(page).click();
    await at(page, '-input').fill('3/12/27');
    await expect(notice).toHaveText('Moves with the start, 4 working days later: end date 3/12/27 → 3/18/27; milestone "Keynote" 3/9/27 → 3/15/27.');
    await at(page, '-save').click();
    await expect(page.getByTestId('toast-startdate').last()).toContainText('Start date saved. The end date and 1 milestone moved by 4 working days.');
    expect(await dates(request, entrySite, bearer, 'sc-event')).toMatchObject({ milestones: { Keynote: '2027-03-15' } });
  });

  test('OWN-D76 [e2e] when the server cannot say what moves, the notice says that; the editor fits at 390 px', async ({ page, request, entrySite, bearer }) => {
    await plan(request, entrySite, bearer, 'sc-fail');
    await page.setViewportSize({ width: 390, height: 844 });
    await visit(page, entrySite, '/projects/sc-fail', 'project-ready');
    await at(page).click();
    await at(page, '-input').fill('+1w');
    await expect(at(page, '-carry-notice')).toContainText('Moves with the start, 5 working days later');
    expect(await page.evaluate<number>('document.documentElement.scrollWidth')).toBeLessThanOrEqual(390);
    await page.route('**/api/v1/changes/preview', (route) => route.abort());
    await at(page, '-input').fill('+2w');
    await expect(at(page, '-carry-notice')).toHaveText('What moves with the start could not be checked. While the box is ticked, open milestones and waits move with it.');
  });
});
