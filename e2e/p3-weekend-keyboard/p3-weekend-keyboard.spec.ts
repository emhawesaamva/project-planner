// P3 (OWN-D70): a weekend date in a form is a warning only: the Tab order is the one of a weekday, every way of saving from the keyboard saves
// the date as typed, and the Friday before is taken from the keyboard without losing the keyboard. Keyboard only, except where a click is said.
// Today of the site is Friday 2026-12-04. Synthetic names only.
import type { APIRequestContext, Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, expectNoSeriousViolations, discardEdit } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('wk');
test.describe.configure({ mode: 'serial' });

const KEY = 'entry-weekend';
const FORM = 'project-milestoneform';
interface Row { id: string; name: string; date: string | null; deadlineType?: string | null }
const dlg = (page: Page) => page.getByTestId('dialog-milestone-form');
const field = (page: Page, name: string) => page.getByTestId(`${FORM}-${name}`);
const focused = (page: Page) => page.evaluate<string>("document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? ''");
const stored = async (request: APIRequestContext, site: Site, bearer: string, name: string) => (await read<Row[]>(request, site, bearer, `/projects/${KEY}/milestones`)).find((row) => row.name === name);

async function press(page: Page, keys: readonly string[]): Promise<void> {
  for (const key of keys) await page.keyboard.press(key);
}
/** Replaces the text of the focused field by typing. */
async function retype(page: Page, text: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(text);
}
/** Opens a dialog of the section from the keyboard and types the name and the date; the keyboard is left in the date. */
async function fillIn(page: Page, button: string, name: string, date: string): Promise<void> {
  await page.getByRole('button', { name: button, exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(field(page, 'name')).toBeFocused();
  await retype(page, name);
  await page.keyboard.press('Tab');
  await expect(field(page, 'date')).toBeFocused();
  await retype(page, date);
}
/** The test ids Tab goes through, from the focused element to `last`. */
async function tabPath(page: Page, last: string): Promise<string[]> {
  const path = [await focused(page)];
  while (path.at(-1) !== last && path.length < 15) {
    await page.keyboard.press('Tab');
    path.push(await focused(page));
  }
  return path;
}

test.describe('A weekend date and the keyboard (P3)', () => {
  test('P3 [e2e] Tab goes through the same controls with a weekday and with a weekend date, in Add and in Edit; the warning is said and does not take the keyboard', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Entry Weekend', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { name: 'Go-live', date: '2027-01-15' });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const path = ['date', 'date-calendar', 'number', 'doneWhen', 'cancel', 'save'].map((name) => `${FORM}-${name}`);
    for (const button of ['Add milestone', 'Edit milestone Go-live']) {
      for (const [text, warning] of [['1/8/27', ''], ['1/9/27', 'Saturday'], ['2027-01-10', 'Sunday'], ['sat', 'Saturday']] as const) {
        await fillIn(page, button, 'Walk', '');
        const status = field(page, 'status-date');
        await expect(status, 'the live region is there before the warning').toHaveText('');
        await page.keyboard.type(text);
        await expect(field(page, 'date'), text).toBeFocused();
        if (warning === '') await expect(status).toHaveText('');
        else {
          await expect(field(page, 'weekend-date')).toHaveText(warning);
          await expect(status).toHaveText(new RegExp(`^${warning}\\. Press Alt or Option with Down Arrow for Fri `));
          await expect(field(page, 'note-date')).toContainText('Alt/Option+↓'); // the way for a planner who sees the button and has no mouse
        }
        expect(await tabPath(page, `${FORM}-save`), `${button}, ${text}`).toEqual(path);
        await page.keyboard.press('Escape');
        await discardEdit(page); // OWN-D71
        await expect(dlg(page)).toBeHidden();
      }
    }
  });

  test('P3 [e2e] every way of saving from the keyboard stores the weekend date as typed: Enter in the date, Enter in the name, Tab to Save with Enter or Space', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const ways: readonly (readonly [string, string, string, readonly string[]])[] = [
      ['Enter in the date', '1/9/27', '2027-01-09', ['Enter']],
      ['Enter in the date, sat', 'sat', '2026-12-05', ['Enter']],
      ['Enter in the name', '2027-01-10', '2027-01-10', ['Shift+Tab', 'Enter']],
      ['Enter on Save', '1/9/27', '2027-01-09', ['Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Enter']], // the fifth since OWN-D85 (Number); before P3 a Tab too few ended on Cancel: nothing was saved
      ['Space on Save', '1/9/27', '2027-01-09', ['Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Space']],
    ];
    for (const [name, text, date, keys] of ways) {
      await fillIn(page, 'Add milestone', name, text);
      await expect(field(page, 'weekend-date')).toBeVisible();
      await press(page, keys);
      await expect(dlg(page), name).toBeHidden();
      expect((await stored(request, entrySite, bearer, name))?.date, name).toBe(date);
    }
    await fillIn(page, 'Edit milestone Go-live', 'Go-live', '1/16/27');
    await press(page, ['Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Enter']);
    await expect(dlg(page)).toBeHidden();
    expect((await stored(request, entrySite, bearer, 'Go-live'))?.date).toBe('2027-01-16');
  });

  test('P3 [e2e] the Friday before is taken with Alt+ArrowDown, from the calendar or with a click: the keyboard is in the date and the next Enter saves', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const date = field(page, 'date');
    const friday = async (name: string) => {
      await expect(date).toHaveValue('1/8/27');
      await expect(date).toBeFocused();
      await expect(field(page, 'fix-date')).toHaveCount(0);
      await expect(field(page, 'status-date')).toHaveText('');
      await page.keyboard.press('Enter');
      await expect(dlg(page)).toBeHidden();
      expect((await stored(request, entrySite, bearer, name))?.date).toBe('2027-01-08');
    };
    await fillIn(page, 'Add milestone', 'By key', '1/9/27');
    await expect(date).toHaveAttribute('aria-keyshortcuts', 'Alt+ArrowDown');
    await expectNoSeriousViolations(page, 'the milestone dialog with a weekend warning');
    await page.keyboard.press('ArrowDown'); // alone it changes nothing
    await expect(date).toHaveValue('1/9/27');
    await page.keyboard.press('Alt+ArrowDown');
    await friday('By key');

    await fillIn(page, 'Add milestone', 'By calendar', '1/9/27');
    await press(page, ['Tab', 'Enter']);
    await expect(field(page, 'date-calendar-day-2027-01-09')).toBeFocused();
    await press(page, ['ArrowLeft', 'Enter']);
    await friday('By calendar');

    await fillIn(page, 'Add milestone', 'By click', '1/9/27');
    await field(page, 'fix-date').click();
    await friday('By click');

    // with no fix on offer the key does nothing
    await fillIn(page, 'Add milestone', 'No fix', '1/7/27');
    await page.keyboard.press('Alt+ArrowDown');
    await expect(date).toHaveValue('1/7/27');
    await page.keyboard.press('Escape');
    await discardEdit(page); // OWN-D71
    await expect(dlg(page)).toBeHidden();
  });

  test('P3 [e2e] the other dated forms behave the same: a deadline, "Needed by" and "Resolved on" of a dependency', async ({ page, request, entrySite, bearer }) => {
    const made = await write<{ id: string }>(request, entrySite, bearer, 'post', `/projects/${KEY}/dependencies`, { type: 'decision', title: 'Budget agreed' });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await fillIn(page, 'Add deadline', 'Audit', '1/9/27');
    await press(page, ['Tab', 'Tab']);
    await expect(field(page, 'deadlineType')).toBeFocused();
    await page.keyboard.type('Hard');
    await press(page, ['Tab', 'Tab', 'Enter']);
    await expect(dlg(page)).toBeHidden();
    expect(await stored(request, entrySite, bearer, 'Audit')).toMatchObject({ date: '2027-01-09', deadlineType: 'hard' });

    const dependency = async () => (await read<{ id: string; needBy: string | null; resolvedOn: string | null }[]>(request, entrySite, bearer, `/projects/${KEY}/dependencies`)).find((row) => row.id === made.id);
    for (const [button, form, name, text] of [
      ['Edit dependency Budget agreed', 'project-dependencyform', 'needBy', '1/9/27'],
      ['Resolve dependency Budget agreed', 'project-dependencyform-resolve', 'resolvedOn', '2026-11-28'],
    ] as const) {
      const input = page.getByTestId(`${form}-${name}`);
      const save = `${form}-save`;
      const paths: string[][] = [];
      for (const day of ['1/8/27', text]) {
        await page.getByRole('button', { name: button, exact: true }).focus();
        await page.keyboard.press('Enter');
        await expect(page.getByTestId(form)).toBeVisible();
        await input.focus();
        await retype(page, day);
        paths.push(await tabPath(page, save));
        if (day !== text) { await page.keyboard.press('Escape'); await discardEdit(page); await expect(page.getByTestId(form)).toBeHidden(); }
      }
      expect(paths[0]?.at(-1)).toBe(save);
      expect(paths[1], button).toEqual(paths[0]);
      await page.keyboard.press('Enter'); // on Save
      await expect(page.getByTestId(form)).toBeHidden();
    }
    expect(await dependency()).toMatchObject({ needBy: '2027-01-09', resolvedOn: '2026-11-28' });
  });

  test('P3 [e2e] a date edited in place: the same Tab order, the same key for the Friday before, and Enter saves the weekend date', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const start = 'project-edit-startdate';
    const input = page.getByTestId(`${start}-input`);
    await page.getByTestId(start).focus();
    await page.keyboard.press('Enter');
    await expect(input).toBeFocused();
    const next: string[] = [];
    for (const text of ['12/11/26', '12/12/26']) {
      await input.focus();
      await retype(page, text);
      await press(page, ['Tab', 'Tab', 'Tab', 'Tab']); // the month button, the box of P5 (OWN-D76), Save, Cancel
      expect(await focused(page)).toBe(`${start}-cancel`);
      await page.keyboard.press('Tab');
      next.push(await focused(page));
    }
    expect(next[1]).toBe(next[0]); // what follows Cancel is not the fix
    await input.focus();
    await expect(page.getByTestId(`${start}-status`)).toHaveText('Saturday. Press Alt or Option with Down Arrow for Fri 12/11/26.');
    await page.keyboard.press('Alt+ArrowDown');
    await expect(input).toHaveValue('12/11/26');
    await expect(input).toBeFocused();
    expect(sent).toEqual([]);
    await retype(page, '12/12/26');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-header-start')).toContainText('12/12/26');
    await expect(page.getByTestId(start)).toBeFocused(); // the save is done (the new value shows before it is)
    expect((await read<{ startDate: string }>(request, entrySite, bearer, `/projects/${KEY}`)).startDate).toBe('2026-12-12');
  });
});
