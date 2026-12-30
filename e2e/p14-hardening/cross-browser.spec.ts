// R3-POLISH (P14-AC-03, OWN-D150): one journey over every editing surface, short enough to run on each browser: an edit in place, a dialog, a Roadmap
// bar moved by the keyboard and by the pointer, a What if applied, a quick add, and a search that finds what was added. With the journeys J1 to J3, the route
// walk and the shell specs it is the smoke set of Firefox and WebKit (`pnpm e2e:cross`, playwright.cross.config.ts); Chromium runs it with everything else.
// A database of its own; today of the site is Friday 2026-12-04. Synthetic names only.
import { entryTest, expect, expectNoSeriousViolations, read, visit, write, writesOf } from '../support/entry.ts';
import { drag } from '../r3-drag/bars.ts';

const test = entryTest('hx');

test('P14-AC-03 [e2e] on this browser every editing surface writes what it says: an edit in place, a dialog, a bar moved by keyboard and by pointer, What if applied, quick add, and search finds the new record', async ({ page, request, entrySite, bearer, browserName }) => {
  test.setTimeout(120_000);
  const stored = async () => read<{ title: string; startDate: string; version: number }>(request, entrySite, bearer, '/projects/hx-work');
  await write(request, entrySite, bearer, 'post', '/projects', { key: 'hx-work', title: 'Cross Work', lifecycle: 'active', startDate: '2027-01-04', sizeDays: 10 });
  await write(request, entrySite, bearer, 'post', '/projects', { key: 'hx-other', title: 'Cross Other', lifecycle: 'active', startDate: '2027-02-01', sizeDays: 5 });
  const person = await write(request, entrySite, bearer, 'post', '/people', { name: 'Avery Able', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  for (const key of ['hx-work', 'hx-other']) await write(request, entrySite, bearer, 'post', `/projects/${key}/assignments`, { personId: person.id, allocationPercent: 50 });

  // an edit in place: the title of the project page
  await visit(page, entrySite, '/projects/hx-work', 'project-ready');
  const sent = writesOf(page);
  await page.getByTestId('project-edit-title-display').click();
  await page.getByTestId('project-edit-title-input').fill(`Cross Work on ${browserName}`);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('project-header-title')).toHaveText(`Cross Work on ${browserName}`);
  expect((await stored()).title).toBe(`Cross Work on ${browserName}`);

  // a dialog: a task
  await page.getByRole('button', { name: 'Add task' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Check the wiring');
  await page.getByRole('dialog').getByLabel(/^Days/).fill('3');
  await page.getByTestId('project-taskform-save').click();
  await expect(page.getByTestId('toast-task')).toContainText('Task "Check the wiring" added.');

  // the Roadmap bar by keyboard: M, a working day to the right, Enter to review, Enter to move
  await visit(page, entrySite, '/roadmap?zoom=week', 'roadmap-ready');
  await page.getByTestId('roadmap-bar-hx-work').focus();
  await page.keyboard.press('m');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('roadmap-move-title')).toHaveText(`Move "Cross Work on ${browserName}" to start Tue 1/5/27`);
  await expect(page.getByTestId('roadmap-move-save')).toBeFocused();
  await expect(page.getByTestId('roadmap-move-effect')).toHaveAttribute('data-state', 'ready'); // owner 2026-12-30: Move waits for it
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await stored()).startDate).toBe('2027-01-05');
  // and by the pointer: six days to the right is Mon 1/11
  await expect(page.getByTestId('roadmap-move')).toHaveCount(0);
  await drag(page, 'hx-work', 6);
  await expect(page.getByTestId('roadmap-move-title')).toHaveText(`Move "Cross Work on ${browserName}" to start Mon 1/11/27`);
  await page.getByTestId('roadmap-move-save').click();
  await expect.poll(async () => (await stored()).startDate).toBe('2027-01-11');

  // What if: two start dates held, then applied as one change
  await visit(page, entrySite, '/what-if', 'whatif-ready');
  for (const [key, day] of [['hx-work', '1/19/27'], ['hx-other', '2/8/27']] as const) {
    await page.getByTestId(`whatif-start-${key}`).fill(day);
    await page.getByTestId(`whatif-start-${key}`).press('Enter');
  }
  await expect(page.getByTestId('whatif-banner-count')).toContainText('2 what-if changes not saved.');
  await expect(page.getByTestId('whatif-result')).toHaveAttribute('data-state', 'ready');
  await page.getByTestId('whatif-button-apply').click();
  await expect.poll(async () => (await stored()).startDate).toBe('2027-01-19');
  expect((await read<{ startDate: string }>(request, entrySite, bearer, '/projects/hx-other')).startDate).toBe('2027-02-08');
  await expect(page.getByTestId('whatif-banner')).toHaveCount(0);

  // quick add from the header: a milestone of the first project
  await page.getByTestId('shell-button-add').click();
  await page.getByTestId('shell-add-kind-milestone').click();
  await page.getByTestId('shell-add-find').fill('cross work');
  await expect(page.getByTestId('shell-add-count')).toContainText('Chosen: Cross Work');
  await page.getByTestId('shell-add-find').press('Enter');
  await page.getByRole('dialog').getByLabel('Name').fill('Wiring signed off');
  await page.getByRole('dialog').getByLabel(/^Date/).fill('2/26/27');
  await page.getByTestId('project-milestoneform-save').click();
  await expect(page.getByTestId('toast-milestone')).toContainText('Milestone "Wiring signed off" added.');
  // the toast comes with the server's answer; the dialog closes once the page has been read again, and until then the header behind it takes no keyboard
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // search finds it, and the link goes to its row
  await page.getByTestId('search-input').fill('wiring');
  await expect(page.getByTestId('search-input')).toHaveValue('wiring');
  await page.getByTestId('search-input').press('Enter');
  await expect(page.getByTestId('search-ready')).toBeAttached();
  await expect(page.getByTestId('shell-main')).toContainText('Wiring signed off');
  await expect(page.getByTestId('shell-main')).toContainText('Check the wiring');
  await expectNoSeriousViolations(page, `the search results on ${browserName}`);
  expect(sent.filter((one) => one.method !== 'GET').length).toBe(6); // the title, the task, two moves, the What if, the milestone
});
