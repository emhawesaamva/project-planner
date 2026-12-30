// R3-DRAG (OWN-D138, OWN-D143): the criteria of P9b that are kept: a project bar moves the start date, by mouse and by keyboard. The plan is built through the API on
// a database of its own; the page does every write under test. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { APIRequestContext, Page } from '@playwright/test';
import { asRole, entryTest, expect, read, visit, write, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';
import { DAY, bar, cancel, drag, drawn, effect, label, pull, save, strip, title, undo } from '../r3-drag/bars.ts';

const test = entryTest('dg');
test.describe.configure({ mode: 'serial' });

const WORK = 'drag-work';
const EVENT = 'drag-event';
const PATH = `/roadmap?zoom=week&open=${WORK},${EVENT}`;
interface Project { id: string; version: number; startDate: string; finishDate: string | null }
interface Dated { id: string; version: number; name: string; date: string | null }
interface Wait { id: string; version: number; startDate: string }
let marks: Record<'design' | 'closed' | 'contract' | 'dayOne', Dated>;
let wait: Wait;

const project = (request: APIRequestContext, site: Site, bearer: string, key: string) => read<Project>(request, site, bearer, `/projects/${key}`);
const dates = async (request: APIRequestContext, site: Site, bearer: string, key: string) => Object.fromEntries((await read<Dated[]>(request, site, bearer, `/projects/${key}/milestones?kind=milestone,deadline`)).map((row) => [row.name, row.date]));
const previewsOf = (page: Page): unknown[] => {
  const asked: unknown[] = [];
  page.on('request', (request) => { if (new URL(request.url()).pathname === '/api/v1/changes/preview') asked.push(request.postDataJSON()); });
  return asked;
};

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const add = <T,>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  const avery = await add<{ id: string }>('/people', { name: 'Avery', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  await add('/projects', { key: WORK, title: 'Drag Work', startDate: '2026-12-18', lifecycle: 'active', sizeDays: 8 });
  await add(`/projects/${WORK}/assignments`, { personId: avery.id, allocationPercent: 100 });
  const design = await add<Dated>(`/projects/${WORK}/milestones`, { name: 'Design', date: '2026-12-22' });
  const closed = await add<Dated>(`/projects/${WORK}/milestones`, { name: 'Kick-off', date: '2026-12-18' });
  await write(request, entrySite, bearer, 'post', `/milestones/${closed.id}/status`, { status: 'done' }, closed.version);
  const contract = await add<Dated>(`/projects/${WORK}/milestones`, { kind: 'deadline', name: 'Contract', date: '2027-01-15', deadlineType: 'hard' });
  wait = await add<Wait>(`/projects/${WORK}/waits`, { name: 'Review', startDate: '2026-12-29', days: 2 });
  await add('/projects', { key: EVENT, title: 'Drag Event', type: 'event', startDate: '2027-01-04', finishDate: '2027-01-06', lifecycle: 'active' });
  const dayOne = await add<Dated>(`/projects/${EVENT}/milestones`, { name: 'Last day', date: '2027-01-06' });
  marks = { design, closed, contract, dayOne };
  await request.dispose();
});

test.describe('Moving a project bar (P9b)', () => {
  test('P09-AC-13 [e2e] dragging the bar of a work project over a weekend writes its start date alone, once, and only on Move; the strip has said the End date, the milestones and the waits that follow; the audit names what the preview named, and Undo takes it all back; an event moves whole', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, PATH, 'roadmap-ready');
    const sent = writesOf(page);
    const before = await project(request, entrySite, bearer, WORK);
    const end = await bar(page, WORK).getAttribute('data-end');
    await pull(page, WORK, 1); // Friday to Saturday
    await expect(label(page)).toHaveText('Start Mon 12/21/26');
    await page.mouse.up();
    await expect(label(page)).toHaveCount(0);
    await expect(title(page)).toHaveText('Move "Drag Work" to start Mon 12/21/26');
    await expect(effect(page)).toHaveAttribute('data-state', 'ready');
    await expect(effect(page).getByRole('listitem').first()).toHaveText(/^End date \d+\/\d+\/\d+ → \d+\/\d+\/\d+; moves 1 milestone and 1 wait with it\./);
    const said = /→ (\d+)\/(\d+)\/(\d+);/.exec((await effect(page).textContent()) ?? '') as RegExpExecArray;
    expect(sent).toEqual([]);
    expect((await project(request, entrySite, bearer, WORK)).startDate).toBe('2026-12-18');

    const preview = await page.request.post(`${entrySite.api.baseUrl}/api/v1/changes/preview`, { headers: { authorization: `Bearer ${bearer}` }, data: { operations: [{ op: 'update', entity: 'projects', id: before.id, expectedVersion: before.version, data: { startDate: '2026-12-21' } }] } });
    const effects = ((await preview.json()) as { data: { sideEffects: { id: string; field: string }[] } }).data.sideEffects.map((one) => `${one.id} ${one.field}`).sort();
    const written = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/changes' && response.request().method() === 'POST');
    await save(page).click();
    const answer = ((await (await written).json()) as { data: { changeSetId: string; sideEffects: { id: string; field: string }[] } }).data;
    await expect(page.getByTestId('toast-startdate')).toContainText('"Drag Work" starts Mon 12/21/26. 1 milestone and 1 wait moved with it.');
    await expect(strip(page)).toHaveCount(0);
    await expect(bar(page, WORK)).toHaveAttribute('data-start', '2026-12-21');
    await expect(bar(page, WORK)).toHaveAttribute('data-end', `20${said[3]}-${said[1]?.padStart(2, '0')}-${said[2]?.padStart(2, '0')}`);
    expect(sent.map(({ method, path, body }) => ({ method, path, body }))).toEqual([{ method: 'POST', path: '/changes', body: { operations: [{ op: 'update', entity: 'projects', id: before.id, expectedVersion: before.version, data: { startDate: '2026-12-21' } }] } }]);
    expect(answer.sideEffects.map((one) => `${one.id} ${one.field}`).sort()).toEqual(effects);
    expect(effects).toEqual([`${marks.design.id} date`, `${wait.id} startDate`].sort());
    const audit = await read<{ entities: { entityId: string }[] }>(request, entrySite, bearer, `/changes/${answer.changeSetId}`);
    expect(audit.entities.map((one) => one.entityId).sort()).toEqual([before.id, marks.design.id, wait.id].sort());
    expect(await dates(request, entrySite, bearer, WORK)).toEqual({ Design: '2026-12-23', 'Kick-off': '2026-12-18', Contract: '2027-01-15' }); // done, and a deadline: they stay

    await undo(page);
    await expect(bar(page, WORK)).toHaveAttribute('data-start', '2026-12-18');
    await expect(bar(page, WORK)).toHaveAttribute('data-end', end ?? '');
    expect(await dates(request, entrySite, bearer, WORK)).toEqual({ Design: '2026-12-22', 'Kick-off': '2026-12-18', Contract: '2027-01-15' });
    expect((await read<Wait[]>(request, entrySite, bearer, `/projects/${WORK}/waits`))[0]?.startDate).toBe('2026-12-29');

    // the event: three working days before and after, and its milestone keeps its place in it
    await drag(page, EVENT, 3); // Monday to Thursday
    await expect(title(page)).toHaveText('Move "Drag Event" to start Thu 1/7/27');
    await expect(effect(page).getByRole('listitem').first()).toHaveText('End date 1/6/27 → 1/11/27.');
    await expect(effect(page)).toContainText('1 milestone moves with it.');
    sent.length = 0;
    await save(page).click();
    await expect(bar(page, EVENT)).toHaveAttribute('data-start', '2027-01-07');
    await expect(bar(page, EVENT)).toHaveAttribute('data-end', '2027-01-11');
    expect(sent).toHaveLength(1);
    expect(await dates(request, entrySite, bearer, EVENT)).toEqual({ 'Last day': '2027-01-11' });
    await undo(page);
    await expect(bar(page, EVENT)).toHaveAttribute('data-start', '2027-01-04');
    await expect(bar(page, EVENT)).toHaveAttribute('data-end', '2027-01-06');
    expect(await dates(request, entrySite, bearer, EVENT)).toEqual({ 'Last day': '2027-01-06' });
  });

  test('P09-AC-12 [e2e] Esc during a drag leaves the chart and the plan as they were: the release then opens no strip and no project', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, PATH, 'roadmap-ready');
    const sent = writesOf(page);
    const asked = previewsOf(page);
    const before = await drawn(page, WORK);
    const stored = await project(request, entrySite, bearer, WORK);
    await pull(page, WORK, 7);
    await expect(bar(page, WORK)).toHaveAttribute('data-moved-to', '2026-12-28');
    await expect(page.getByTestId('roadmap-chart')).toHaveClass(/gantt-dragging/);
    await page.keyboard.press('Escape');
    await expect(label(page)).toHaveCount(0);
    expect(await drawn(page, WORK)).toBe(before);
    await page.mouse.move(700, 400, { steps: 3 }); // the button is still down: the bar no longer follows
    expect(await drawn(page, WORK)).toBe(before);
    await page.mouse.up();
    await expect(page.getByTestId('roadmap-chart')).not.toHaveClass(/gantt-dragging/);
    await expect(strip(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/roadmap\?/);
    expect(sent).toEqual([]);
    expect(asked).toEqual([]);
    expect(await project(request, entrySite, bearer, WORK)).toEqual(stored);
  });

  test('P09-AC-15 [e2e] keyboard move mode: M on a focused bar, the arrows move by one working day and with Shift by five, each new date is announced, Enter opens the same strip, a second Enter saves, and Esc leaves at any point', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, PATH, 'roadmap-ready');
    const sent = writesOf(page);
    const said = page.getByTestId('roadmap-move-said');
    const one = bar(page, WORK);
    await one.focus();
    await page.keyboard.press('m');
    await expect(said).toContainText('Moving Drag Work. Start Fri 12/18/26.');
    await expect(said).toHaveAttribute('role', 'status');
    await page.keyboard.press('ArrowRight');
    await expect(said).toHaveText('Start Mon 12/21/26.');
    await expect(label(page)).toHaveText('Start Mon 12/21/26');
    await page.keyboard.press('Shift+ArrowRight'); // 12/25 is a holiday
    await expect(said).toHaveText('Start Tue 12/29/26.');
    await page.keyboard.press('ArrowLeft');
    await expect(said).toHaveText('Start Mon 12/28/26.');
    await page.keyboard.press('Escape');
    await expect(said).toHaveText('Drag Work is not moved.');
    await expect(one).not.toHaveAttribute('data-moved-to');
    await expect(one).toBeFocused();

    await page.keyboard.press('m');
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Enter');
    await expect(title(page)).toHaveText('Move "Drag Work" to start Fri 12/11/26');
    await expect(save(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(strip(page)).toHaveCount(0);
    await expect(one).toBeFocused();
    await expect(one).not.toHaveAttribute('data-moved-to');

    // the keyboard leaves the bar: the mode is over
    await page.keyboard.press('m');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Tab');
    await expect(label(page)).toHaveCount(0);
    await expect(one).not.toHaveAttribute('data-moved-to');
    // nothing moved: Enter asks nothing
    await one.focus();
    await page.keyboard.press('m');
    await page.keyboard.press('Enter');
    await expect(strip(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/roadmap\?/);
    expect(sent).toEqual([]);

    await page.keyboard.press('m');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.down('Enter');
    await expect(strip(page)).toBeVisible();
    await page.keyboard.down('Enter'); // held down: it saves nothing
    await page.keyboard.up('Enter');
    await expect(effect(page)).toHaveAttribute('data-state', 'ready');
    expect(sent).toEqual([]);
    await page.keyboard.press('Enter');
    await expect(one).toHaveAttribute('data-start', '2026-12-21');
    await expect(one).toBeFocused();
    expect(sent).toHaveLength(1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(one).toHaveAttribute('data-start', '2026-12-18');
    expect((await project(request, entrySite, bearer, WORK)).startDate).toBe('2026-12-18');
  });

  test('P09-AC-16 [e2e] a milestone, a deadline and the End date edge of a bar have no handle and are not dragged by themselves; a viewer and a contributor can move no bar, by mouse or by keyboard', async ({ page, entrySite }) => {
    await visit(page, entrySite, PATH, 'roadmap-ready');
    const sent = writesOf(page);
    await expect(page.locator('[data-testid*="-drag-handle"]')).toHaveCount(0);
    for (const mark of [page.getByTestId(`roadmap-milestone-${marks.design.id}`), page.getByTestId(`roadmap-deadline-${marks.contract.id}`)]) {
      const was = await mark.getAttribute('data-date');
      const box = await mark.boundingBox();
      if (!box) throw new Error('no mark');
      await page.mouse.move(box.x + 12, box.y + 12);
      await page.mouse.down();
      await page.mouse.move(box.x + 12 + 4 * DAY, box.y + 12, { steps: 6 });
      await expect(label(page)).toHaveCount(0);
      await expect(page.locator('[data-moved-to]')).toHaveCount(0);
      await page.mouse.up();
      await expect(strip(page)).toHaveCount(0);
      await expect(mark).toHaveAttribute('data-date', was ?? '');
      await mark.focus();
      await page.keyboard.press('m');
      await expect(label(page)).toHaveCount(0);
    }
    // the last day of the bar is a place to hold it like any other: the whole bar moves
    // (on a page read again: after a press on a mark, which is a link, WebKit's driver holds the pointer for a link drag of its own and starts no new gesture)
    await visit(page, entrySite, PATH, 'roadmap-ready');
    const box = await bar(page, WORK).boundingBox();
    if (!box) throw new Error('no bar');
    const middle = box.y + box.height / 2; // the bar's own middle: its box is not the same height in every browser
    await page.mouse.move(box.x + box.width - 3, middle);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 3 + 3 * DAY, middle + 3, { steps: 6 }); // a little down too, as a hand moves (and as `pull` does)
    const moved = await bar(page, WORK).boundingBox();
    expect(moved?.x).toBeCloseTo(box.x + 3 * DAY, 0);
    expect(moved?.width).toBeCloseTo(box.width, 0);
    await page.keyboard.press('Escape');
    await page.mouse.up();

    for (const role of ['viewer', 'contributor']) {
      await asRole(page, role);
      await visit(page, entrySite, PATH, 'roadmap-ready');
      await expect(page.locator('[data-movable]')).toHaveCount(0);
      await drag(page, WORK, 3);
      await expect(page.locator('[data-moved-to]')).toHaveCount(0);
      await expect(strip(page)).toHaveCount(0);
      await visit(page, entrySite, PATH, 'roadmap-ready');
      await bar(page, WORK).focus();
      await page.keyboard.press('m');
      await expect(label(page)).toHaveCount(0);
      await page.unroute('**/api/v1/auth/session');
    }
    expect(sent).toEqual([]);
  });

  test('P09-AC-17 [e2e] the server is asked nothing while a bar moves and once on release; when that fails the strip says so, and nothing can be moved until it is answered (owner 2026-12-30)', async ({ page, request, entrySite, bearer }) => {
    await visit(page, entrySite, PATH, 'roadmap-ready');
    const asked = previewsOf(page);
    await pull(page, WORK, 5);
    await expect(label(page)).toHaveText('Start Wed 12/23/26');
    const box = await bar(page, WORK).boundingBox();
    if (!box) throw new Error('no bar');
    await page.mouse.move(box.x + 6 + 5 * DAY, box.y + 12, { steps: 10 });
    await expect(label(page)).toHaveText('Start Mon 12/28/26');
    expect(asked).toEqual([]);
    await page.mouse.up();
    await expect(effect(page)).toHaveAttribute('data-state', 'ready');
    // a question put off during the movement would have been asked by now: the one of the release is put off longer
    expect(asked).toMatchObject([{ operations: [{ data: { startDate: '2026-12-28' } }] }]);
    await cancel(page).click();
    await expect(strip(page)).toHaveCount(0);

    await page.route('**/api/v1/changes/preview', (route) => route.abort());
    await drag(page, WORK, 3);
    await expect(effect(page)).toHaveText('What this changes could not be worked out. Nothing can be moved until it is. Try again');
    const writes = writesOf(page);
    await expect(save(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(save(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await save(page).click({ force: true });
    await expect(bar(page, WORK)).toHaveAttribute('data-moved-to', '2026-12-21');
    expect(writes).toEqual([]);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.getByTestId('roadmap-move-retry').click();
    await expect(save(page)).toBeFocused();
    await expect(effect(page)).toHaveAttribute('data-state', 'ready');
    await expect(save(page)).not.toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Enter');
    await expect(bar(page, WORK)).toHaveAttribute('data-start', '2026-12-21');
    await undo(page);
    await expect(bar(page, WORK)).toHaveAttribute('data-start', '2026-12-18');
    expect((await project(request, entrySite, bearer, WORK)).startDate).toBe('2026-12-18');
  });

  test('P09-AC-18 [e2e] a project someone changed since it was picked up is not overwritten: the strip says so, the bar stands where the server has it, Move again moves it as it is now and Cancel leaves theirs', async ({ page, request, entrySite, bearer }) => {
    const theirs = async (startDate: string) => { const now = await project(request, entrySite, bearer, WORK); await write(request, entrySite, bearer, 'patch', `/projects/${WORK}`, { startDate }, now.version); };
    const error = page.getByTestId('roadmap-move-error');
    await visit(page, entrySite, PATH, 'roadmap-ready');
    await drag(page, WORK, 5); // Wednesday 12/23
    await expect(effect(page)).toHaveAttribute('data-state', 'ready');
    await theirs('2026-12-22');
    await save(page).click();
    await expect(error).toHaveText('Someone changed this since you opened it. Move again to move it as it is now, or Cancel.');
    await expect(bar(page, WORK)).toHaveAttribute('data-start', '2026-12-22');
    await expect(bar(page, WORK)).not.toHaveAttribute('data-moved-to');
    expect((await project(request, entrySite, bearer, WORK)).startDate).toBe('2026-12-22');
    await save(page).click();
    await expect(bar(page, WORK)).toHaveAttribute('data-start', '2026-12-23');
    await expect(strip(page)).toHaveCount(0);

    await drag(page, WORK, 5); // Monday 12/28
    await expect(title(page)).toContainText('Mon 12/28/26');
    await expect(effect(page)).toHaveAttribute('data-state', 'ready');
    await theirs('2026-12-21');
    await save(page).click();
    await expect(error).toBeVisible();
    await cancel(page).click();
    await expect(strip(page)).toHaveCount(0);
    await expect(bar(page, WORK)).toHaveAttribute('data-start', '2026-12-21');

    // they moved it to the very same day: nothing is left to move
    await drag(page, WORK, 1);
    await expect(effect(page)).toHaveAttribute('data-state', 'ready');
    await theirs('2026-12-22');
    await save(page).click();
    await expect(error).toHaveText('Someone has moved it to this day already. Nothing is left to move.');
    await expect(save(page)).toBeDisabled();
    await expect(cancel(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(strip(page)).toHaveCount(0);
    await theirs('2026-12-18');
  });

  test('owner 2026-12-30 [e2e] a project someone changed before the dry run was asked: the strip says so, reads it again by itself, and Move comes on for the project as it is now; when they moved it to the same day nothing is left to move', async ({ page, request, entrySite, bearer }) => {
    const theirs = async (startDate: string) => { const now = await project(request, entrySite, bearer, WORK); await write(request, entrySite, bearer, 'patch', `/projects/${WORK}`, { startDate }, now.version); };
    for (const [day, text] of [['2026-12-21', 'This is for the project as it is now.'], ['2026-12-23', 'Nothing is left to move.']] as const) {
      await theirs('2026-12-18');
      await visit(page, entrySite, PATH, 'roadmap-ready');
      await pull(page, WORK, 5); // Wednesday 12/23
      await theirs(day);
      await page.mouse.up();
      await expect(effect(page)).toContainText(text);
      if (day === '2026-12-21') {
        await expect(save(page)).toBeEnabled();
        await expect(effect(page)).toHaveAttribute('data-state', 'ready');
        await save(page).click();
        await expect(strip(page)).toHaveCount(0);
        expect((await project(request, entrySite, bearer, WORK)).startDate).toBe('2026-12-23');
      } else {
        await expect(save(page)).toBeDisabled();
        await page.keyboard.press('Escape');
      }
    }
    await theirs('2026-12-18');
  });
});
