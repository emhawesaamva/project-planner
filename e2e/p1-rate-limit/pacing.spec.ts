// OWN-D161: the heavy calls a minute (SEC-210: 40 for a browser session) of the screens that ask the server while the planner works: What if, Shift dates, the
// Start editor, finish-by, the Roadmap move strip, and tasks set to Done one after the other. Every heavy request is counted, an aborted one too: the server
// counts it all the same. The limits of the test server are off, so the pace is seen here and the 429 is faked. Today is Friday 2026-12-04. Synthetic names only.
import type { Page } from '@playwright/test';
import { discardEdit, entryTest, expect, problem, read, visit, write, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('pc');
test.describe.configure({ mode: 'default' }); // one after the other on one plan

const KEY = 'pace-work';
const TASKS = 40;
/** Two changes a second: 120 heavy calls a minute when each one asks. */
const STEPS = 30;
const EVERY = 500;
interface Task { id: string; name: string; status: string }

test.beforeAll(async ({ playwright, entrySite, bearer }) => {
  const request = await playwright.request.newContext();
  const add = <T = { id: string }>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
  const avery = await add('/people', { name: 'Avery Sample', kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
  const made = await add('/projects', { key: KEY, title: 'Pace Work', startDate: '2027-01-04', lifecycle: 'active' });
  await add(`/projects/${KEY}/assignments`, { personId: avery.id, allocationPercent: 100 });
  await add(`/projects/${KEY}/milestones`, { name: 'Handed over', date: '2027-03-10' });
  await add('/changes', { operations: Array.from({ length: TASKS }, (_, at) => ({ op: 'create', entity: 'tasks', data: { projectId: made.id, name: `Task ${at + 1}`, effortDays: 1 } })) });
  await request.dispose();
});

interface Heavy { at: number; kind: 'preview' | 'sizing' | 'finish-by' | 'search' }
function heavyOf(page: Page): Heavy[] {
  const sent: Heavy[] = [];
  page.on('request', (one) => {
    const path = new URL(one.url()).pathname.replace('/api/v1', '');
    const kind = path === '/changes/preview' ? 'preview' : path.startsWith('/plan/sizing/') ? 'sizing' : path.endsWith('/finish-by') ? 'finish-by' : path === '/search' ? 'search' : null;
    if (kind) sent.push({ at: Date.now(), kind });
  });
  return sent;
}
/** Does `step` for each of 0 to `times` - 1, one every `every` ms, whatever a step costs. */
async function atPace(times: number, every: number, step: (at: number) => Promise<void>): Promise<number> {
  const start = Date.now();
  for (let at = 0; at < times; at += 1) {
    const wait = start + at * every - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    await step(at);
  }
  return Date.now() - start;
}
/** Notes what was sent, and checks it against the allowance of the page. */
function paced(label: string, sent: readonly Heavy[], took: number): void {
  const of = (kind: Heavy['kind']) => sent.filter((one) => one.kind === kind).length;
  const text = `${label}: ${sent.length} heavy calls in ${(took / 1000).toFixed(1)} s = ${Math.round((sent.length * 60_000) / took)} a minute (preview ${of('preview')}, sizing ${of('sizing')}, finish-by ${of('finish-by')})`;
  test.info().annotations.push({ type: 'heavy calls', description: text });
  expect(took, 'the pace was kept: slower work would prove nothing').toBeLessThan(STEPS * EVERY * 1.3);
  expect(sent.length, text).toBeLessThanOrEqual(10 + Math.ceil(took / 2500) + 1); // ten at once, then one in 2.5 s
}
/** The next `times` of the heavy calls that match are answered 429. */
async function refuse(page: Page, glob: string, times: number, seconds: number): Promise<void> {
  let left = times;
  await page.route(glob, async (route) => {
    if (left === 0) { await route.fallback(); return; }
    left -= 1;
    await route.fulfill({ ...problem(429, 'rate_limited'), headers: { 'retry-after': String(seconds) } });
  });
}
const LIMITED = 'Too many requests in the last minute. This is asked again by itself, within a minute.';
const DAYS = ['1/5/27', '1/6/27', '1/7/27', '1/8/27', '1/11/27', '1/12/27', '1/13/27', '1/14/27', '1/15/27', '1/19/27', '1/20/27', '1/21/27', '1/22/27', '1/25/27', '1/26/27', '1/27/27', '1/28/27', '1/29/27', '2/1/27', '2/2/27', '2/3/27', '2/4/27', '2/5/27', '2/8/27', '2/9/27', '2/10/27', '2/11/27', '2/12/27', '2/16/27', '2/17/27'];
const day = (at: number): string => DAYS[at] as string;

test.describe('The pace of heavy calls (OWN-D161)', () => {
  test('OWN-D161-AC-03 [e2e] What if, two starts a second: the previews stay under the limit, the last one is for the start on screen; one answered 429 is said and asked again by itself, and Apply is off until then', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/what-if', 'whatif-ready');
    const sent = heavyOf(page);
    const bodies: string[] = [];
    page.on('request', (one) => { if (new URL(one.url()).pathname.endsWith('/changes/preview')) bodies.push(one.postData() ?? ''); });
    const field = page.getByTestId(`whatif-start-${KEY}`);
    const result = page.getByTestId('whatif-result');
    const apply = page.getByTestId('whatif-button-apply');
    const took = await atPace(STEPS, EVERY, async (at) => { await field.fill(day(at)); await field.press('Enter'); });
    await expect(apply).toHaveAttribute('aria-disabled', 'true'); // the last start is not answered yet
    paced('What if', sent, took);
    await expect(result).toHaveAttribute('data-state', 'ready');
    expect(bodies.at(-1)).toContain('"startDate":"2027-02-17"');
    await expect(apply).not.toHaveAttribute('aria-disabled', 'true');

    await refuse(page, '**/api/v1/changes/preview*', 1, 3);
    await field.fill('3/1/27');
    await field.press('Enter');
    await expect(result).toHaveAttribute('data-state', 'limited');
    await expect(page.getByTestId('whatif-limited')).toHaveText(`${LIMITED} Nothing can be applied until it is answered.`);
    await expect(apply).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('whatif-button-retry')).toHaveCount(0);
    await expect(result).toHaveAttribute('data-state', 'ready');
    await expect(apply).not.toHaveAttribute('aria-disabled', 'true');
    expect(bodies.at(-1)).toContain('"startDate":"2027-03-01"');
  });

  test('OWN-D161-AC-03 [e2e] Shift dates, two changes a second: the dry runs stay under the limit; one answered 429 is said and asked again by itself, and Move dates is off until then', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/projects?view=table', 'projects-ready');
    await page.getByTestId('projects-select-all').check();
    await page.getByTestId('projects-bulkbar-shift').click();
    const sent = heavyOf(page);
    const days = page.getByTestId('project-shiftform-days');
    const result = page.getByTestId('project-shift-result');
    const save = page.getByTestId('project-shiftform-save');
    const took = await atPace(STEPS, EVERY, async (at) => { await days.fill(String(at + 1)); });
    await expect(save).toBeDisabled();
    paced('Shift dates', sent, took);
    await expect(result).toHaveAttribute('data-state', 'ready');
    await refuse(page, '**/api/v1/changes/preview*', 1, 3);
    await days.fill('3');
    await expect(result).toHaveAttribute('data-state', 'limited');
    await expect(result).toContainText(`${LIMITED} Nothing can be moved until it is answered.`);
    await expect(save).toBeDisabled();
    await expect(result).toHaveAttribute('data-state', 'ready');
    await expect(save).toBeEnabled();
  });

  test('OWN-D161-AC-04 [e2e] the Start editor, two dates a second: the previews stay under the limit and the line is that of the last date; after a 429 the line comes by itself', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.getByTestId('project-edit-startdate').click();
    const sent = heavyOf(page);
    const input = page.getByTestId('project-edit-startdate-input');
    const line = page.getByTestId('project-edit-startdate-preview');
    paced('Start editor', sent, await atPace(STEPS, EVERY, async (at) => { await input.fill(day(at)); }));
    await expect(line).toContainText('End date');
    await refuse(page, '**/api/v1/changes/preview*', 1, 2);
    const before = sent.length;
    await input.fill('3/2/27');
    await expect(line).toHaveText(LIMITED);
    await expect.poll(() => sent.length).toBe(before + 2); // refused, then asked again
    await expect(line).toContainText('End date');
    await page.keyboard.press('Escape');
    await discardEdit(page);
  });

  test('OWN-D161-AC-04 [e2e] the preview line of a dialog says the limit in the same words, and the line follows by itself', async ({ page, request, entrySite, bearer }) => {
    const [task] = await read<Task[]>(request, entrySite, bearer, `/projects/${KEY}/tasks`);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.getByTestId(`project-task-edit-${task?.id ?? ''}`).click();
    await refuse(page, '**/api/v1/changes/preview*', 1, 2);
    await page.getByTestId('project-taskform-days').fill('9');
    const line = page.getByTestId('project-taskform-preview');
    await expect(line).toHaveText(LIMITED);
    await expect(line).toContainText('End date');
  });

  test('OWN-D161-AC-05 [e2e] finish-by, two dates a second: the questions stay under the limit; one answered 429 is said and asked again by itself', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    await page.getByTestId('project-finishby-open').click();
    const sent = heavyOf(page);
    const ask = async (text: string) => { await page.getByTestId('project-finishby-date').fill(text); await page.getByTestId('project-finishby-ask').click(); };
    paced('Finish by', sent, await atPace(STEPS, EVERY, async (at) => { await ask(day(at)); }));
    await expect(page.getByTestId('project-finishby-question')).toContainText('2/17/27');
    await refuse(page, '**/finish-by?**', 1, 3);
    await ask('3/3/27');
    await expect(page.getByTestId('project-finishby-limited')).toHaveText(LIMITED);
    await expect(page.getByTestId('project-finishby-question')).toContainText('3/3/27');
    await expect(page.getByTestId('project-finishby-limited')).toHaveCount(0);

    await refuse(page, '**/api/v1/changes/preview*', 1, 3);
    await page.getByTestId('project-finishby-start-apply').click();
    const step = page.getByTestId('project-finishby-step-start-preview');
    await expect(step).toHaveAttribute('data-state', 'limited');
    await expect(step).toHaveText(`${LIMITED} Nothing can be applied until it is answered.`);
    await expect(page.getByTestId('project-finishby-step-start-save')).toBeDisabled();
    await expect(step).toHaveAttribute('data-state', 'ready');
  });

  test('OWN-D161-AC-05 [e2e] the Roadmap move strip: a dry run answered 429 is said and asked again by itself, and the bar cannot be moved until it is answered (owner 2026-12-30)', async ({ page, entrySite }) => {
    await visit(page, entrySite, `/roadmap?zoom=week&open=${KEY}`, 'roadmap-ready');
    await refuse(page, '**/api/v1/changes/preview*', 1, 3);
    await page.getByTestId(`roadmap-bar-${KEY}`).focus();
    for (const key of ['m', 'ArrowRight', 'Enter']) await page.keyboard.press(key);
    const effect = page.getByTestId('roadmap-move-effect');
    await expect(effect).toHaveAttribute('data-state', 'limited');
    await expect(effect).toHaveText(`${LIMITED} Nothing can be moved until it is answered.`);
    const move = page.getByTestId('roadmap-move-save');
    await expect(move).toBeDisabled();
    await expect(move).toBeFocused();
    const writes = writesOf(page);
    await page.keyboard.press('Enter');
    await expect(effect).toHaveAttribute('data-state', 'ready');
    await expect(move).toBeEnabled();
    expect(writes).toEqual([]);
    await page.keyboard.press('Escape');
  });

  test('owner 2026-12-30 [e2e] a dialog whose own read is answered 429 says so while it waits, and is there by itself once it is answered', async ({ page, entrySite }) => {
    await visit(page, entrySite, '/projects?view=table', 'projects-ready');
    await page.getByTestId('projects-select-all').check();
    await refuse(page, '**/api/v1/waits?**', 1, 3);
    await page.getByTestId('projects-bulkbar-shift').click();
    const said = page.getByTestId('dialog-shift').getByTestId('dialog-limited');
    await expect(said).toHaveText(LIMITED);
    await expect(said).toHaveAttribute('role', 'status'); // a screen reader says it
    await expect(page.getByTestId('project-shiftform-days')).toBeVisible();
    await expect(page.getByTestId('dialog-limited')).toHaveText('');
  });

  test('owner 2026-12-30 [e2e] the Project status dialog tells a screen reader once that its dry runs wait, however many wait', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/projects', { key: 'pace-heard', title: 'Pace Heard', startDate: '2027-01-04', sizeDays: 5, lifecycle: 'active' });
    await refuse(page, '**/api/v1/changes/preview*', 20, 2);
    await visit(page, entrySite, '/projects/pace-heard', 'project-ready');
    await page.getByTestId('project-header-lifecycle-pill').click();
    const heard = page.getByTestId('project-status-limited');
    await expect(heard).toHaveText(LIMITED);
    await expect(heard).toHaveAttribute('role', 'status');
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await expect(heard).toHaveText('');
  });

  /** The form asks once it has a title. */
  const newProject = async (page: Page, title: string) => { await page.getByTestId('project-newform-title').fill(title); };
  const settings = async (page: Page, site: Site, key: string, action: string) => { await visit(page, site, '/settings/projects', 'settings-ready'); await page.getByTestId(`settings-project-${key}-${action}`).click(); };
  const status = async (page: Page, site: Site, key: string) => { await visit(page, site, `/projects/${key}`, 'project-ready'); await page.getByTestId('project-header-lifecycle-pill').click(); };
  /** `save`: the button that writes; the Project status dialog has none. */
  const dialogs: { name: string; key: string; dialog: string; line: string; figures: string; save?: string; open: (page: Page, site: Site, key: string, personId: string) => Promise<void> }[] = [
    { name: 'Capacity', key: 'pace-capacity', dialog: 'dialog-capacity', line: 'person-capacityform-preview', figures: 'Load: Blake', save: 'person-capacityform-save', open: async (page, site, _key, personId) => {
      await visit(page, site, '/workload', 'load-ready');
      await page.getByTestId(`load-button-capacity-${personId}`).click();
      await page.getByTestId('person-capacityform-percent-0').fill('60');
    } },
    { name: 'Archive project', key: 'pace-archive', dialog: 'dialog-project-archive', line: 'project-archiveform-effect', figures: 'No other End date moves.', save: 'project-archiveform-confirm', open: (page, site, key) => settings(page, site, key, 'archive') },
    { name: 'Delete project', key: 'pace-delete', dialog: 'dialog-project-delete', line: 'project-deleteform-effect', figures: 'No other End date moves.', save: 'project-deleteform-confirm', open: (page, site, key) => settings(page, site, key, 'delete') },
    { name: 'Project status', key: 'pace-status', dialog: 'dialog-project-status', line: 'project-status-effect-paused', figures: 'End date', open: status },
    { name: 'Pause project', key: 'pace-pause', dialog: 'dialog-project-statuschange', line: 'project-statusform-effect', figures: 'End date', save: 'project-statusform-save', open: async (page, site, key) => { await status(page, site, key); await page.getByTestId('project-status-choose-paused').click(); } },
    { name: 'New project', key: 'pace-new', dialog: 'dialog-project-new', line: 'project-newform-line', figures: 'It is added to the plan as Proposed.', save: 'project-newform-save', open: async (page, site) => { await visit(page, site, '/projects', 'projects-ready'); await page.getByTestId('projects-button-new').click(); await newProject(page, 'Pace Made'); } },
    { name: 'New project from Add', key: 'pace-add', dialog: 'dialog-project-new', line: 'project-newform-line', figures: 'It is added to the plan as Proposed.', save: 'project-newform-save', open: async (page, site) => { await visit(page, site, '/roadmap', 'roadmap-ready'); await page.getByTestId('shell-button-add').click(); await page.getByTestId('shell-add-kind-project').click(); await newProject(page, 'Pace Added'); } },
    { name: 'Duplicate project', key: 'pace-copy', dialog: 'dialog-duplicate', line: 'project-copyform-result', figures: "The copy's End date", save: 'project-copyform-save', open: async (page, site, key) => { await visit(page, site, `/projects/${key}`, 'project-ready'); await page.getByTestId('project-button-duplicate').click(); } },
  ];
  for (const { name, key, dialog, line, figures, save, open } of dialogs) {
    test(`OWN-D173-AC-03 [e2e] ${name}: a dry run answered 429 is said and asked again by itself, and nobody is told to close the dialog; a save made meanwhile goes out once`, async ({ page, request, entrySite, bearer }) => {
      const person = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: `Blake ${key}`, kind: 'team', capacity: [{ from: '2026-01-01', percent: 100 }] });
      await write(request, entrySite, bearer, 'post', '/projects', { key, title: key, startDate: '2027-01-04', sizeDays: 5, lifecycle: 'active' });
      await write(request, entrySite, bearer, 'post', `/projects/${key}/assignments`, { personId: person.id, allocationPercent: 50 });
      const said = page.getByTestId(line);
      await refuse(page, '**/api/v1/changes/preview*', 20, 2);
      await open(page, entrySite, key, person.id);
      await expect(said).toContainText(LIMITED);
      await expect(said).not.toContainText('Close this');
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await expect(said).toContainText(figures);
      await expect(said).not.toContainText(LIMITED);
      if (save === undefined) return;

      await refuse(page, '**/api/v1/changes/preview*', 20, 30);
      await page.reload();
      await open(page, entrySite, key, person.id);
      await expect(said).toContainText(LIMITED);
      const writes = writesOf(page);
      await page.getByTestId(save).click();
      await expect(page.getByTestId(dialog)).toBeHidden();
      expect(writes).toHaveLength(1);
    });
  }

  test('OWN-D161-AC-02 [e2e] a Scope saved when the allowance is used up: the field shows the new Scope at once and the End date is marked until it is worked out', async ({ page, request, entrySite, bearer }) => {
    await write(request, entrySite, bearer, 'post', '/projects', { key: 'pace-scope', title: 'Pace Scope', startDate: '2027-01-04', sizeDays: 10, lifecycle: 'active' });
    await visit(page, entrySite, '/projects/pace-scope', 'project-ready');
    await page.getByTestId('project-edit-startdate').click();
    const sent = heavyOf(page);
    await atPace(14, 400, async (at) => { await page.getByTestId('project-edit-startdate-input').fill(day(at)); });
    expect(sent.length).toBeGreaterThanOrEqual(9);
    await page.keyboard.press('Escape');
    await discardEdit(page);
    await page.getByTestId('project-edit-sizedays').click();
    await page.getByTestId('project-edit-sizedays-input').fill('25');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('project-figures-behind')).toBeVisible();
    await expect(page.getByTestId('project-edit-sizedays')).toContainText('25');
    await expect(page.getByTestId('project-figures-behind')).toHaveCount(0);
    await expect(page.getByTestId('project-header-scope')).toContainText('25');
  });

  test('OWN-D161-AC-02 [e2e] thirty tasks set to Done, two a second: every save is sent, the figures are read a few times only and are marked while they are behind, and the last read is for all of them', async ({ page, request, entrySite, bearer }) => {
    const tasks = await read<Task[]>(request, entrySite, bearer, `/projects/${KEY}/tasks`);
    await visit(page, entrySite, `/projects/${KEY}`, 'project-ready');
    const sent = heavyOf(page);
    const writes = writesOf(page);
    const last = page.getByTestId(`project-task-status-${tasks[TASKS - 1]?.id ?? ''}`);
    await last.scrollIntoViewIfNeeded();
    // where the last row stands at every step, with the mark and without it: a row that jumps would be clicked in place of another
    const rows = new Set<number>();
    const marked = new Set<boolean>();
    const set = async (at: number) => {
      const id = `project-task-status-${tasks[at]?.id ?? ''}`;
      await page.getByTestId(id).click();
      await page.getByTestId(`${id}-option-done`).click();
    };
    const look = async () => {
      marked.add(await page.getByTestId('project-figures-behind').isVisible());
      rows.add(Math.round(await last.evaluate((el): number => { const at = el as unknown as { getBoundingClientRect: () => { top: number } }; return at.getBoundingClientRect().top + Number((globalThis as unknown as { scrollY: number }).scrollY); })));
    };
    const took = await atPace(STEPS, EVERY, async (at) => { await look(); await set(at); });
    await expect(page.getByTestId('project-figures-behind')).toBeVisible(); // the figures on screen are those of a few saves ago
    await look();
    paced('Tasks to Done', sent, took);
    await expect(page.getByTestId('project-tasks-summary')).toContainText('30 d done');
    await expect(page.getByTestId('project-figures-behind')).toHaveCount(0);
    expect(writes).toHaveLength(STEPS);
    expect([...marked].sort()).toEqual([false, true]);
    expect([...rows], 'the rows stand still').toHaveLength(1);

    // the re-read of the figures fails, then meets a 429: the save stands, the mark stays, and the figures catch up without a press
    let fails = 0;
    await page.route('**/api/v1/plan/sizing/**', async (route) => {
      fails += 1;
      if (fails === 1) await route.fulfill(problem(500, 'internal'));
      else if (fails === 2) await route.fulfill({ ...problem(429, 'rate_limited'), headers: { 'retry-after': '2' } });
      else await route.fallback();
    });
    await set(STEPS);
    await expect(page.getByTestId('project-figures-behind')).toBeVisible();
    await expect(page.getByTestId('project-tasks-summary')).toContainText('30 d done');
    await expect.poll(() => fails, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
    await expect(page.getByTestId('project-figures-behind')).toBeVisible();
    await set(STEPS + 1); // the next save goes through while the figures wait
    await expect(page.getByTestId(`project-task-status-${tasks[STEPS + 1]?.id ?? ''}`)).toContainText('Done');
    await expect(page.getByTestId('project-tasks-summary')).toContainText('32 d done', { timeout: 15_000 });
    await expect(page.getByTestId('project-figures-behind')).toHaveCount(0);
  });
});
