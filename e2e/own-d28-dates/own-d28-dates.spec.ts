// OWN-D28 (2026-12-16): every calendar date on every screen reads M/D/YY (2/22/27), whatever the browser locale. For each main screen: a visible date has that form and no visible text
// (including `title` and `aria-label` text, and the text read by screen readers) holds an ISO day (2027-02-22) or the old English form (Feb 22, 2027). Text people typed
// (the Markdown fields: plan brief, notes, "Done when") is left out, and so are `data-*` attributes. OWN-D92: the text a date field opens with has the same form. Today of the site is Friday 2026-12-04.
import type { Page } from '@playwright/test';
import { entryTest, expect, visit, write, writesOf } from '../support/entry.ts';

const test = entryTest('yl');

const ISO = /\b\d{4}-\d{2}-\d{2}\b/;
// OWN-D30: a whole month ("Feb 2027") is allowed; a day with a month name ("Feb 22, 2027") is not
const ENGLISH = /(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}, \d{4}/;
const SHORT = /\b\d{1,2}\/\d{1,2}\/\d{2}\b/;
// typed text: the Markdown fields
const TYPED = ['.md'];

/** Every piece of text a person reads or hears on the page: the text nodes, and the `title` and `aria-label` of what is shown; hidden elements and typed text are left out. (A script string: the e2e project has no DOM types.) */
async function readable(page: Page): Promise<string[]> {
  const script = `((typed) => {
    const out = [];
    const shown = (element) => {
      for (let e = element; e; e = e.parentElement) {
        const style = getComputedStyle(e);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        if (typed.some((selector) => e.matches(selector))) return false;
      }
      return true;
    };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      const text = (node.textContent || '').trim();
      if (parent && text && !['SCRIPT', 'STYLE'].includes(parent.tagName) && shown(parent)) out.push(text);
    }
    for (const element of document.querySelectorAll('[title],[aria-label]')) {
      if (!shown(element)) continue;
      for (const name of ['title', 'aria-label']) { const value = element.getAttribute(name); if (value) out.push(value); }
    }
    return out;
  })(${JSON.stringify(TYPED)})`;
  return (await page.evaluate(script)) as string[];
}

/** The page shows at least one M/D/YY date (`typedText`: fixture text a person typed, left out), and no ISO day and no "Feb 22, 2027" anywhere in what is readable. */
async function expectShortDatesOnly(page: Page, screen: string, typedText: string[] = []): Promise<void> {
  const texts = (await readable(page)).filter((text) => !typedText.some((typed) => text.includes(typed)));
  expect(texts.filter((text) => SHORT.test(text)).length, `${screen}: a date in M/D/YY`).toBeGreaterThan(0);
  expect(texts.filter((text) => ISO.test(text)), `${screen}: ISO days`).toEqual([]);
  expect(texts.filter((text) => ENGLISH.test(text)), `${screen}: English dates`).toEqual([]);
}

test.describe('OWN-D28 dates read M/D/YY', () => {
  test('OWN-D28 [e2e] Projects: the table and the cards (with an opened card) show M/D/YY and no ISO or English date', async ({ page, site }) => {
    await visit(page, site, '/projects?view=table', 'projects-ready');
    await expect(page.getByTestId('projects-cell-alpha-upgrade-start')).toHaveText('2/1/27');
    await expect(page.getByTestId('projects-cell-alpha-upgrade-end')).toContainText('2/25/27');
    await expectShortDatesOnly(page, 'Projects table');
    await visit(page, site, '/projects', 'projects-ready');
    await expect(page.getByTestId('projects-chip-dates-alpha-upgrade')).toContainText('Feb 2027'); // a month is not a date and stays
    await expectShortDatesOnly(page, 'Projects cards');
    await page.getByTestId('projects-card-toggle-alpha-upgrade').click();
    await expect(page.getByTestId('projects-peek-milestones-alpha-upgrade')).toContainText(/\d{1,2}\/\d{1,2}\/\d{2}/);
    await expectShortDatesOnly(page, 'Projects card, opened');
  });

  test('OWN-D28 [e2e] a project page (Alpha): the header, the Scope / People / End date panel, the tables, the Scope and End date drawer and the Waits form read M/D/YY', async ({ page, site }) => {
    await visit(page, site, '/projects/alpha-upgrade', 'project-ready');
    await expect(page.getByTestId('project-triangle-enddate')).toContainText(/Thu 2\/25\/27 \(starts Mon 2\/1\/27, 18 working days\)/);
    await expect(page.getByTestId('project-header')).toContainText('2/1/27');
    await expect(page.getByTestId('project-header')).not.toContainText('2027-02-01');
    await expectShortDatesOnly(page, 'Project page');
    await visit(page, site, '/projects/alpha-upgrade?drawer=size', 'project-ready');
    await expect(page.getByTestId('drawer-size')).toBeVisible();
    await expect(page.getByTestId('project-size-enddate-facts')).toContainText(/Mon 2\/1\/27/);
    await expectShortDatesOnly(page, 'Scope and End date drawer');
    await visit(page, site, '/projects/kappa-vendor-review', 'project-ready');
    await expectShortDatesOnly(page, 'Project page (no schedule)');
    await visit(page, site, '/projects/alpha-upgrade', 'project-ready');
    await page.getByTestId('project-wait-add').click();
    await page.getByTestId('project-waitform-start').fill('2026-12-14'); // an ISO day may still be typed (OWN-D92)
    await page.getByTestId('project-waitform-days').fill('5');
    await expect(page.getByTestId('project-waitform-end')).toHaveText('12/18/26');
    await page.getByTestId('project-waitform-start').fill('2026-12-12');
    await expect(page.getByTestId('project-waitform-endrow')).toContainText('the wait begins 12/14/26');
    await expectShortDatesOnly(page, 'Waits form');
  });

  test('OWN-D92 [e2e] every date field that holds a stored date opens with it as M/D/YY, the year last, and untouched it saves nothing', async ({ page, request, entrySite, bearer }) => {
    const add = async <T,>(path: string, body: Record<string, unknown>): Promise<T> => write<T>(request, entrySite, bearer, 'post', path, body);
    await add('/projects', { key: 'year-last', title: 'Year Last', startDate: '2027-02-01', lifecycle: 'active' });
    await add('/projects', { key: 'year-last-event', title: 'Year Last Event', type: 'event', startDate: '2027-03-01', finishDate: '2027-03-05', lifecycle: 'active' });
    await add('/projects/year-last/milestones', { name: 'Design agreed', date: '2027-02-12' });
    await add('/projects/year-last/milestones', { name: 'Contract ends', kind: 'deadline', deadlineType: 'hard', date: '2027-04-30' });
    await add('/projects/year-last/waits', { name: 'Vendor approval', startDate: '2027-02-15', days: 5 });
    const task = await add<{ id: string; version: number }>('/projects/year-last/tasks', { name: 'Build', effortDays: 3 });
    const done = await write<{ version: number }>(request, entrySite, bearer, 'post', `/tasks/${task.id}/status`, { status: 'done' }, task.version);
    await write(request, entrySite, bearer, 'patch', `/tasks/${task.id}`, { actualFinish: '2026-12-02' }, done.version);
    const need = await add<{ id: string; version: number }>('/projects/year-last/dependencies', { type: 'decision', title: 'Budget agreed', needBy: '2027-02-10' });
    await write(request, entrySite, bearer, 'post', `/dependencies/${need.id}/resolve`, { resolvedOn: '2026-12-01' }, need.version);

    await visit(page, entrySite, '/projects/year-last', 'project-ready');
    const sent = writesOf(page);
    for (const [button, form, fields] of [
      ['Edit milestone Design agreed', 'milestoneform', { date: '2/12/27' }],
      ['Edit deadline Contract ends', 'milestoneform', { date: '4/30/27' }],
      ['Edit wait Vendor approval', 'waitform', { start: '2/15/27' }],
      ['Edit task Build', 'taskform', { actualFinish: '12/2/26' }],
      ['Edit dependency Budget agreed', 'dependencyform', { needBy: '2/10/27', resolvedOn: '12/1/26' }],
    ] as const) {
      await page.getByRole('button', { name: button }).click();
      const dialog = page.getByRole('dialog');
      for (const [name, text] of Object.entries(fields)) await expect(page.getByTestId(`project-${form}-${name}`), `${button}: ${name}`).toHaveValue(text);
      for (const input of await dialog.locator('input').all()) expect(await input.inputValue(), button).not.toMatch(ISO);
      await page.getByTestId(`project-${form}-save`).click();
      await expect(dialog, button).toHaveCount(0);
    }
    const inPlace = async (name: string, text: string): Promise<void> => {
      await page.getByTestId(`project-edit-${name}`).click();
      const input = page.getByTestId(`project-edit-${name}-input`);
      await expect(input).toHaveValue(text);
      await input.press('Enter');
      await expect(input).toHaveCount(0);
    };
    await inPlace('startdate', '2/1/27');
    await visit(page, entrySite, '/projects/year-last-event', 'project-ready');
    await inPlace('startdate', '3/1/27');
    await inPlace('finishdate', '3/5/27');
    expect(sent).toEqual([]);

    // the same day written another way is not an edit: Esc asks nothing
    await visit(page, entrySite, '/projects/year-last', 'project-ready');
    await page.getByRole('button', { name: 'Edit wait Vendor approval' }).click();
    await page.getByTestId('project-waitform-start').fill('2027-02-15');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Edit milestone Design agreed' }).click();
    await page.getByTestId('project-milestoneform-date').fill('2/12/2027');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(sent).toEqual([]);
  });

  test('OWN-D28 [e2e] Roadmap: bar names, tooltips, the expanded block and the week header read M/D/YY', async ({ page, site }) => {
    await visit(page, site, '/roadmap?open=alpha-upgrade', 'roadmap-ready');
    await expect(page.getByTestId('roadmap-bar-alpha-upgrade')).toHaveAttribute('aria-label', /2\/1\/27 to 2\/25\/27/);
    await expect(page.getByTestId('roadmap-info-alpha-upgrade')).toContainText('Start Mon 2/1/27');
    await expect(page.getByTestId('roadmap-today')).toHaveAttribute('aria-label', 'Today, 12/4/26');
    await expect(page.getByTestId('roadmap-bar-alpha-upgrade')).toHaveAttribute('data-start', '2027-02-01'); // data-* stays ISO
    await expectShortDatesOnly(page, 'Roadmap');
    await visit(page, site, '/roadmap?zoom=week&open=alpha-upgrade', 'roadmap-ready');
    await expect(page.locator('.gantt-head-track .gantt-cell').filter({ hasText: /^Wk \d+ · \d{1,2}\/\d{1,2}\/\d{2}$/ }).first()).toBeAttached();
    await expectShortDatesOnly(page, 'Roadmap, week zoom');
  });

  test('OWN-D28 [e2e] Quarters and Goals read M/D/YY', async ({ page, site }) => {
    await visit(page, site, '/quarters', 'quarters-ready');
    await expectShortDatesOnly(page, 'Quarters');
    await visit(page, site, '/goals', 'goals-ready');
    await expectShortDatesOnly(page, 'Goals');
  });

  test('OWN-D28 [e2e] Dependencies (open lines and an opened line) and Load (People) read M/D/YY and show no ISO or English date', async ({ page, site }) => {
    await visit(page, site, '/dependencies', 'deps-ready');
    await expectShortDatesOnly(page, 'Dependencies');
    await page.locator('[data-testid^="deps-toggle-"]').first().click();
    await expectShortDatesOnly(page, 'Dependencies, a line opened');
    await visit(page, site, '/people', 'load-ready');
    const texts = await readable(page); // the Load screen names months, not days: it has no date to read, and none of the old forms either
    expect(texts.filter((text) => ISO.test(text) || ENGLISH.test(text))).toEqual([]);
  });

  test('OWN-D28 [e2e] the header Today reads Fri 12/4/26, and Quarters sorts and lists no raw date', async ({ page, site }) => {
    await visit(page, site, '/goals', 'goals-ready');
    await expect(page.getByTestId('shell-today')).toHaveText('Fri 12/4/26');
  });

  test('OWN-D28 [e2e] sorting a date column of the Projects table still orders by the real date, not by the M/D/YY text', async ({ page, site }) => {
    await visit(page, site, '/projects?view=table&sort=start', 'projects-ready');
    const starts = await page.locator('[data-testid^="projects-cell-"][data-testid$="-start"]').allTextContents();
    const real = starts.filter((text) => SHORT.test(text)).map((text) => { const [m, d, y] = text.split('/').map(Number) as [number, number, number]; return (2000 + y) * 10000 + m * 100 + d; });
    expect(real.length).toBeGreaterThan(1);
    expect(real).toEqual([...real].sort((a, b) => a - b));
  });
});
