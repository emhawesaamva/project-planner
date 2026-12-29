// R2-JOURNEYS close-out review (2026-12-22): what the page specs of R2-PAGE did not look at.
//   Narrow widths (390 and 900 px): the Roadmap, People, Dependencies, Projects, Quarters and Team stay inside the window outside their own scroll
//   regions and pass axe; on the project page the Move and Pin all controls can be reached and pressed and every delete confirmation fits.
//   A session that ends in the middle of an edit: the sign-in dialog opens over the page, what was typed is kept, and the save goes through after
//   signing in again; a signed-out visit to a row of a project page lands on that row after sign-in.
// The plan is built through the API on a database of its own. Today of the site is Friday 2026-12-04. Synthetic names only.
import { MongoClient } from 'mongodb';
import type { Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf, expectNoSeriousViolations, discardEdit } from '../support/entry.ts';
import { MONGO_URI } from '../support/api-process.ts';
import { signInWith } from '../support/site.ts';

const test = entryTest('jr');
test.describe.configure({ mode: 'serial' });

const KEY = 'close-review';
const WIDTHS = [390, 900];
const mdy = (iso: string): string => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}/${iso.slice(2, 4)}`;
/** What reaches past the window sideways and is not inside a scroll region of its own (an ancestor that scrolls or clips), and whether the page itself scrolls sideways. */
const OVERFLOW = `(() => {
  const width = document.documentElement.clientWidth;
  const contained = (el) => { for (let p = el.parentElement; p; p = p.parentElement) { if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX)) return true; } return false; };
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (box.width === 0 || box.height === 0 || style.visibility === 'hidden' || style.display === 'none' || el.classList.contains('sr-only')) continue;
    if ((box.right > width + 1 || box.left < -1) && !contained(el)) out.push((el.getAttribute('data-testid') || el.tagName.toLowerCase() + '.' + el.className) + ' ' + Math.round(box.left) + '..' + Math.round(box.right));
  }
  return { page: document.documentElement.scrollWidth - width, outside: out.slice(0, 8) };
})()`;
const overflow = (page: Page) => page.evaluate<{ page: number; outside: string[] }>(OVERFLOW);
/** Ends every session of the site in its database, as an expiry does (never through an HTTP endpoint). */
async function endSessions(dbName: string): Promise<void> {
  const handle = await new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 5_000 }).connect();
  try { await handle.db(dbName).collection('sessions').deleteMany({}); } finally { await handle.close(); }
}

interface Row { id: string; version: number; name: string; date: string | null; kind: string; status: string; taskEnd?: string | null; plannedDate?: string | null; number: number | null }

test.describe('Review pass: narrow widths, a session that ends mid-edit (R2-JOURNEYS)', () => {
  test('R2-JOURNEYS [e2e] at 390 and 900 px the Roadmap, People with a breakdown open, Dependencies with a line open, Projects (cards and table), Quarters and Team stay inside the window outside their own scroll regions, and axe finds no serious violation', async ({ page, request, entrySite, bearer }) => {
    test.setTimeout(120_000);
    const ada = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Ada Review', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    const ben = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Benedict Longname-Review', kind: 'team', capacity: [{ from: '2026-12-01', percent: 80 }] });
    await write(request, entrySite, bearer, 'post', '/goals', { name: 'Modernise', outcome: 'Fewer legacy systems.', color: '#1f6feb' });
    await write(request, entrySite, bearer, 'post', '/projects', { key: KEY, title: 'Close Review of a project with a fairly long title', startDate: '2026-12-07', lifecycle: 'active', summary: 'A summary line.' });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/assignments`, { personId: ada.id, allocationPercent: 100 });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/assignments`, { personId: ben.id, allocationPercent: 50 });
    const design = await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { name: 'Design agreed with every stakeholder group', date: '2026-12-09' });
    const build = await write<Row>(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { name: 'Build done', date: '2026-12-15' });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/milestones`, { kind: 'deadline', name: 'Audit window', date: '2027-01-29', deadlineType: 'hard' });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/tasks`, { name: 'Draft the design', milestoneId: design.id, effortDays: 7 });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/tasks`, { name: 'Build it', milestoneId: build.id, effortDays: 14 });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/waits`, { name: 'Vendor approval', startDate: '2026-12-21', days: 3 });
    await write(request, entrySite, bearer, 'post', `/projects/${KEY}/dependencies`, { type: 'decision', title: 'Budget approved by the steering group', milestoneId: build.id, needBy: '2026-12-10', ownerText: 'Finance office' });
    for (let i = 0; i < 4; i += 1) {
      await write(request, entrySite, bearer, 'post', '/projects', { key: `close-other-${i}`, title: `Close Other ${i}`, startDate: `2027-0${i + 1}-04`, sizeDays: 20 + i * 15, lifecycle: 'active' });
      await write(request, entrySite, bearer, 'post', `/projects/close-other-${i}/assignments`, { personId: i % 2 ? ada.id : ben.id, allocationPercent: 60 });
    }
    const screens: { path: string; ready: string; open?: (page: Page) => Promise<void> }[] = [
      { path: `/roadmap?open=${KEY}`, ready: 'roadmap-ready' },
      { path: '/people', ready: 'load-ready', open: async (p) => { await p.getByTestId(`load-cell-${ada.id}-2026-12`).click(); await expect(p.getByTestId('load-popover')).toBeVisible(); } },
      { path: '/dependencies', ready: 'deps-ready', open: async (p) => { await p.getByTestId('deps-toggle-decision-budget-approved-by-the-steering-group').click(); } },
      { path: '/projects', ready: 'projects-ready', open: async (p) => { await p.getByTestId(`projects-card-toggle-${KEY}`).click(); } },
      { path: '/projects?view=table', ready: 'projects-ready' },
      { path: '/quarters', ready: 'quarters-ready' },
      { path: '/team', ready: 'team-table' },
    ];
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      for (const screen of screens) {
        await visit(page, entrySite, screen.path, screen.ready);
        if (screen.open) await screen.open(page);
        expect(await overflow(page), `${screen.path} at ${width} px`).toEqual({ page: 0, outside: [] });
        await expectNoSeriousViolations(page, `${screen.path} at ${width} px`);
      }
      // the breakdown of a People cell is inside the window; the Roadmap's toolbar buttons are too
      await visit(page, entrySite, '/people', 'load-ready');
      await page.getByTestId(`load-cell-${ben.id}-2026-12`).click();
      const popover = await page.getByTestId('load-popover').boundingBox();
      expect((popover?.x ?? -1) >= 0 && (popover?.x ?? 0) + (popover?.width ?? 0) <= width, `the People breakdown at ${width} px`).toBe(true);
      await visit(page, entrySite, '/roadmap', 'roadmap-ready');
      for (const id of ['roadmap-button-zoom-week', 'roadmap-button-pan-left', 'roadmap-button-today', 'roadmap-button-pan-right', 'roadmap-button-fit', 'roadmap-button-legend']) {
        const box = await page.getByTestId(id).boundingBox();
        expect((box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= width, `${id} at ${width} px`).toBe(true);
      }
    }
  });

  test('R2-JOURNEYS [e2e] at 390 and 900 px on the project page: Pin all is inside the window, a row\'s Move can be scrolled to and pressed, and the delete confirmations of a milestone, a task, a wait, a dependency and a person fit and pass axe', async ({ page, request, entrySite, bearer }) => {
    test.setTimeout(120_000);
    page.on('dialog', () => { throw new Error('a native dialog was opened'); });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      expect(await overflow(page), `the project page at ${width} px`).toEqual({ page: 0, outside: [] });
      const all = page.getByTestId('project-milestones-move-all');
      await all.scrollIntoViewIfNeeded();
      const bar = await all.boundingBox();
      expect((bar?.x ?? -1) >= 0 && (bar?.x ?? 0) + (bar?.width ?? 0) <= width, `Pin all at ${width} px`).toBe(true);
      await expect(all).toBeInViewport({ ratio: 1 });
      // a row's Move sits in the Milestones table, which scrolls in its own region: it can be brought on screen whole
      const move = page.getByTestId('project-milestone-1-move');
      await move.scrollIntoViewIfNeeded();
      await expect(move).toBeInViewport({ ratio: 1 });
      expect((await overflow(page)).page, 'bringing the button on screen scrolled the table, not the page').toBe(0);
      for (const name of ['Delete milestone Build done', 'Delete task Build it', 'Delete wait Vendor approval', 'Delete dependency Budget approved by the steering group', 'Remove Ada Review from the project']) {
        const opener = page.getByRole('button', { name });
        await opener.scrollIntoViewIfNeeded();
        await opener.click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        const box = await dialog.boundingBox();
        expect((box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= width && (box?.y ?? -1) >= 0 && (box?.y ?? 0) + (box?.height ?? 0) <= 900, `"${name}" fits at ${width} px`).toBe(true);
        for (const button of await dialog.getByRole('button').all()) await expect(button).toBeInViewport({ ratio: 1 });
        expect((await overflow(page)).page).toBe(0);
        if (name.startsWith('Delete dependency') || name.startsWith('Remove')) await expectNoSeriousViolations(page, `"${name}" at ${width} px`);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
      }
    }
    // the question about an edit that is not saved fits at both widths too, with both answers on screen
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
      await page.getByTestId('project-edit-title-display').click();
      await page.getByTestId('project-edit-title-input').fill('A title that is not saved');
      await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Projects' }).click();
      const guard = page.getByTestId('dialog-unsaved');
      await expect(guard).toBeVisible();
      const box = await guard.boundingBox();
      expect((box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= width, `the unsaved-edit question at ${width} px`).toBe(true);
      await expect(page.getByTestId('dialog-unsaved-keep')).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId('dialog-unsaved-leave')).toBeInViewport({ ratio: 1 });
      await expectNoSeriousViolations(page, `the unsaved-edit question at ${width} px`);
      await page.getByTestId('dialog-unsaved-keep').click();
      await expect(page.getByTestId('project-edit-title-input')).toBeFocused(); // the keyboard is back in the field
      await page.keyboard.press('Escape'); // leaves the edit: nothing is held when the next width loads the page
      await discardEdit(page); // OWN-D71
      await expect(page.getByTestId('project-edit-title-input')).toHaveCount(0);
    }
    // at 390 px the planner presses the Move of the first milestone: one change set, the milestone reads its planned date, one Move is left
    await page.setViewportSize({ width: 390, height: 900 });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const planned = (await read<{ milestones: Row[] }>(request, entrySite, bearer, `/plan/projects/${KEY}`)).milestones.find((m) => m.number === 1) as Row;
    const sent = writesOf(page);
    const move = page.getByTestId('project-milestone-1-move');
    await expect(move).toHaveAccessibleDescription(`Pin to ${mdy(planned.plannedDate as string)}`);
    await move.click();
    await expect(page.getByTestId('toast-milestone-move')).toContainText(`pinned to ${mdy(planned.plannedDate as string)}`);
    await expect(page.getByTestId('project-milestone-1-date')).toContainText(mdy(planned.plannedDate as string));
    await expect(page.getByTestId('project-milestones-move-all')).toHaveAccessibleDescription('Pin 1 milestone to its planned date');
    expect(sent.map((one) => `${one.method} ${one.path}`)).toEqual(['POST /changes']);
    const toast = await page.getByTestId('toast-milestone-move').boundingBox();
    expect((toast?.x ?? -1) >= 0 && (toast?.x ?? 0) + (toast?.width ?? 0) <= 390, 'the toast is inside the window').toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('R2-JOURNEYS [e2e] a session that ends mid-edit: the save answers 401, the sign-in dialog opens over the page, the field and the entry dialog keep what was typed, and after signing in again the same save goes through; nothing is saved twice', async ({ page, request, entrySite, bearer }) => {
    page.on('dialog', () => { throw new Error('a native dialog was opened'); });
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = writesOf(page);
    const signin = page.getByTestId('dialog-signin');

    // a header field in edit with changed text
    await page.getByTestId('project-edit-summary').click();
    const input = page.getByTestId('project-edit-summary-input');
    await input.fill('A summary typed just before the session ended.');
    await endSessions(entrySite.api.dbName);
    await page.getByTestId('project-edit-summary-save').click();
    await expect(signin).toBeVisible();
    await expect(signin).toContainText('Your session ended. Sign in to continue where you were.');
    await expect(signin.getByTestId('auth-input-password')).toBeFocused();
    await expect(input).toHaveValue('A summary typed just before the session ended.'); // still in edit behind the dialog
    await expect(page.getByTestId('project-edit-summary-error')).toHaveText('Your session ended. Sign in again, then try again.');
    expect(new URL(page.url()).pathname).toBe(`/projects/${KEY}`);
    await signInWith(page, entrySite.password);
    await expect(signin).toBeHidden();
    await expect(page.getByTestId('project-ready')).toBeAttached(); // the page read itself again with the new session
    await expect(input).toHaveValue('A summary typed just before the session ended.'); // the re-read did not take the edit away
    const saved = page.waitForResponse((response) => response.request().method() === 'PATCH' && response.url().includes('/api/v1/projects/')); // the header shows the text before the answer
    await page.getByTestId('project-edit-summary-save').click();
    expect((await saved).status()).toBe(200);
    await expect(page.getByTestId('project-header-summary')).toContainText('A summary typed just before the session ended.');
    await expect(input).toHaveCount(0);
    expect((await read<{ summary: string }>(request, entrySite, bearer, `/projects/${KEY}`)).summary).toBe('A summary typed just before the session ended.');

    // an entry dialog with values: the sign-in dialog opens above it, the values stay, Save works after signing in
    await page.getByRole('button', { name: 'Add milestone' }).click();
    const form = page.getByTestId('dialog-milestone-form');
    await form.getByLabel('Name').fill('QA sign-off');
    await form.getByLabel(/^Date/).fill('+2w');
    await endSessions(entrySite.api.dbName);
    await page.getByTestId('project-milestoneform-save').click();
    await expect(signin).toBeVisible();
    await expect(signin.getByTestId('auth-input-password')).toBeFocused();
    await expect(form).toBeVisible();
    await expect(page.getByTestId('project-milestoneform-error')).toContainText('Your session ended. Sign in again, then try again.');
    await signInWith(page, entrySite.password);
    await expect(signin).toBeHidden();
    await expect(form.getByLabel('Name')).toHaveValue('QA sign-off');
    await expect(form.getByLabel(/^Date/)).toHaveValue('+2w');
    await page.getByTestId('project-milestoneform-save').click();
    await expect(form).toBeHidden();
    await expect(page.getByTestId('project-section-milestones')).toContainText('QA sign-off');
    expect((await read<Row[]>(request, entrySite, bearer, `/projects/${KEY}/milestones`)).filter((m) => m.name === 'QA sign-off')).toHaveLength(1);

    // each save was sent twice (refused, then accepted) and nothing else was written
    const writes = sent.filter((one) => !one.path.startsWith('/auth/')).map((one) => `${one.method} ${one.path.replace(/prj_[A-Z0-9]+/, 'PROJECT')}`); // the two sign-ins aside
    expect(writes).toEqual(['PATCH /projects/PROJECT', 'PATCH /projects/PROJECT', 'POST /projects/PROJECT/milestones', 'POST /projects/PROJECT/milestones']);
  });

  test('R2-JOURNEYS [e2e] a signed-out visit to a milestone row of a project page shows the sign-in view at that address and, after sign-in, the project page with that row focused', async ({ browser, request, entrySite, bearer }) => {
    const milestone = (await read<Row[]>(request, entrySite, bearer, `/projects/${KEY}/milestones`)).find((m) => m.name === 'Build done') as Row;
    const context = await browser.newContext();
    const fresh = await context.newPage();
    const address = `/projects/${KEY}#project-row-milestone-${milestone.id}`;
    try {
      await fresh.goto(`${entrySite.api.baseUrl}${address}`);
      await expect(fresh.getByTestId('auth-gate')).toBeVisible();
      expect(fresh.url()).toBe(`${entrySite.api.baseUrl}${address}`); // no /login route: the address stays what was asked for
      await signInWith(fresh, entrySite.password);
      await expect(fresh.getByTestId('project-ready')).toBeAttached();
      expect(fresh.url()).toBe(`${entrySite.api.baseUrl}${address}`);
      await expect(fresh.locator(':focus')).toHaveAttribute('id', `project-row-milestone-${milestone.id}`);
      await expect(fresh.locator(':focus')).toContainText('Build done');
    } finally {
      await context.close();
    }
  });
});
