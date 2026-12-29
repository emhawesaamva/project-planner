// OWN-D163: a milestone holds the End date, so an allocation cut does not move it; the preview line then says that the work ends later and how little is left.
// The plan is built through the API on a database of its own. Today of the site is Friday 2026-12-04. Synthetic names only.
import { entryTest, expect, expectNoSeriousViolations, read, visit, write, writesOf } from '../support/entry.ts';

const test = entryTest('wn');
const KEY = 'work-end';

test('OWN-D163-AC-10 [e2e] an allocation cut from 100% to 30% under a later milestone says "No End date moves" and that the work ends later, with the working days left; a small cut says no more than before; nothing is written before the save', async ({ page, request, entrySite, bearer }) => {
  const avery = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Avery', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
  // 10 days from Mon 1/4/27: at 100% to Fri 1/15, at 30% (34 working days; 1/18 and 2/15 are holidays) to Mon 2/22, at 80% (13) to Thu 1/21
  await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Work End', startDate: '2027-01-04', sizeDays: 10, lifecycle: 'active' });
  const assignment = await write<{ id: string }>(request, entrySite, bearer, 'post', `/projects/${KEY}/assignments`, { personId: avery.id, allocationPercent: 100 });
  await write(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { name: 'Go-live', date: '2027-02-26' });

  await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
  await expect(page.getByTestId('project-header-end')).toContainText('2/26/27');
  const sent = writesOf(page);
  const cell = `project-assignment-allocation-${assignment.id}`;
  await page.getByTestId(cell).click();
  await page.getByTestId(`${cell}-input`).fill('30');
  const line = page.getByTestId(`${cell}-preview`);
  await expect(line).toHaveText('Load changes: Avery, Jan to Feb 2027, most in Jan: 52.6% → 30%. No End date moves. The work ends 1/15/27 → 2/22/27, with 4 working days left before the End date moves.');
  await expectNoSeriousViolations(page, 'the allocation editor with the end of the work');
  await page.setViewportSize({ width: 390, height: 844 });
  await line.scrollIntoViewIfNeeded(); // the page is laid out again: the row is further down
  await expect(line).toBeInViewport({ ratio: 1 }); // the whole line, wrapped, none of it cut off by its table or the window
  await page.screenshot({ path: test.info().outputPath('line-390.png') });
  expect(await page.evaluate<number>('document.documentElement.scrollWidth')).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId(`${cell}-input`).fill('80');
  await expect(line).toHaveText('No load changes. No End date moves.'); // the same ten days of work, still all in January
  expect(sent).toEqual([]);
  expect((await read<{ id: string; allocationPercent: number }[]>(request, entrySite, bearer, `/projects/${KEY}/assignments`))[0]?.allocationPercent).toBe(100);
});
