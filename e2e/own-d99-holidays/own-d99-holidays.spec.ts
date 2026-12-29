// OWN-D99 (2026-12-23): a holiday is a non-working day on the screens as a weekend day is: the date field warns and offers the working day before, the
// month grid shows it in the weekend style with its name, a wait does not count it, and the day header of the Roadmap names it. Today of the site is
// Friday 2026-12-04. Synthetic names only.
import { entryTest, expect, read, write, visit, expectNoSeriousViolations } from '../support/entry.ts';

const test = entryTest('hd');
test.describe.configure({ mode: 'serial' });

const KEY = 'holiday-demo';

test.describe('Holidays are non-working days (OWN-D99)', () => {
  test('OWN-D99 [e2e] a milestone dated 12/25/26: the field warns as it does on a weekend and offers 12/24/26; the month grid marks the day like a Saturday and names it; the date is stored as typed and raises the note', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Holiday Demo', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.getByRole('button', { name: 'Add milestone', exact: true }).click();
    const field = (name: string) => page.getByTestId(`project-milestoneform-${name}`);
    await field('name').fill('Party');
    await field('date').fill('12/25/26');
    await expect(field('weekend-date')).toHaveText('Holiday (Christmas Day)');
    await expect(field('status-date')).toHaveText('Holiday (Christmas Day). Press Alt or Option with Down Arrow for Thu 12/24/26.');
    await page.keyboard.press('Alt+ArrowDown');
    await expect(field('date')).toHaveValue('12/24/26');
    await expect(field('weekend-date')).toHaveCount(0);

    await field('date-calendar').click();
    const day = (date: string) => field(`date-calendar-day-${date}`);
    await expect(day('2026-12-26')).toHaveClass(/entry-cal-weekend/);
    await expect(day('2026-12-25')).toHaveClass(/entry-cal-weekend/);
    await expect(day('2026-12-25')).toHaveAttribute('title', 'Fri 12/25/26 · Christmas Day');
    await expect(day('2026-12-25')).toHaveAccessibleName('Friday, December 25, 2026, Christmas Day');
    await expect(day('2026-12-24')).not.toHaveClass(/entry-cal-weekend/);
    await expectNoSeriousViolations(page, 'the month grid with a holiday');
    await day('2026-12-25').click(); // a warning, never a block
    await expect(field('weekend-date')).toHaveText('Holiday (Christmas Day)');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('dialog-milestone-form')).toBeHidden();
    expect((await read<{ name: string; date: string }[]>(request, entrySite, bearer, `/projects/${KEY}/milestones`)).map((m) => [m.name, m.date])).toEqual([['Party', '2026-12-25']]);
    await expect(page.getByTestId('project-schedule-notes')).toContainText('12/25/26 is a holiday (Christmas Day)');
  });

  test('OWN-D99 [e2e] a wait that starts on 12/25/26 begins on Monday 12/28/26, and the form says why', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.getByRole('button', { name: 'Add wait' }).click();
    await page.getByTestId('project-waitform-start').fill('12/25/26');
    await page.getByTestId('project-waitform-days').fill('5');
    await expect(page.getByTestId('project-waitform-end')).toHaveText('1/4/27'); // 12/28 to 12/31, over 1/1 and the weekend
    await expect(page.getByTestId('project-waitform-endrow')).toContainText('(the start is a holiday, Christmas Day, so the wait begins 12/28/26)');
    await expect(page.getByTestId('dialog-wait-form')).toContainText('Weekends and holidays do not count.');
  });

  test('OWN-D99 [e2e] the day header of the Roadmap names the holiday in the week zoom', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/roadmap?zoom=week', 'roadmap-ready');
    const header = page.getByTestId('roadmap-header');
    await expect(header.locator('[title="Fri 12/25/26 · Christmas Day"]')).toHaveText('F');
    await expect(header.locator('[title="Thu 12/24/26"]')).toHaveText('T');
    await expect(header.locator('[title="Fri 1/1/27 · New Year\'s Day"]')).toHaveCount(1);
  });
});
