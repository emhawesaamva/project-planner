// R3-POLISH (QA-300 as amended by OWN-D37, OWN-D74, OWN-D138 and OWN-D150): the journeys J1 and J2, end to end on the screens as they are. J3 is
// `e2e/r3-load-drawer` (OWN-D141-AC-04). No rank, no milestone owner, no reason asked for, no Compare; over-allocated is above 110%.
// Each journey builds what it is given through the API on a database of its own and does every step of its "When" on the screens. Today of the site is
// Friday 2026-12-04. Synthetic names only. The figures are worked out by hand beside them and checked against what the server says.
import type { Page } from '@playwright/test';
import { entryTest, expect, expectNoSeriousViolations, read, visit, write, writesOf } from '../support/entry.ts';
import { drag } from '../r3-drag/bars.ts';

const test = entryTest('hj');
test.describe.configure({ mode: 'serial' });

interface Doc { id: string; version: number }
interface Change { id: string; channel: string; reason: string | null; summary?: string }
const dlg = (page: Page) => page.getByRole('dialog');
const md = (day: string): string => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}/${day.slice(2, 4)}`;

test.describe('the journeys of QA-300 as they stand', () => {
  test.setTimeout(120_000);

  test('J1 [e2e] plan a new project from scratch: create it, write its brief, add two milestones, three tasks, two people, a deadline and a dependency on another project, read Scope, People and End date, make it active, ask the finish-by helper, and find it on the Roadmap, in the load and in the Undo history', async ({ page, request, entrySite, bearer }) => {
    // Given: a goal, Casey at a capacity of 90%, Devon with no capacity entered (100%), and Alpha with its milestone 2
    const add = <T = Doc>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
    await add('/goals', { name: 'Operational efficiency', outcome: 'Less manual work.', color: '#1f6feb' });
    const casey = await add('/people', { name: 'Casey Cole', kind: 'team', capacity: [{ from: '2026-01-01', percent: 90 }] });
    await add('/people', { name: 'Devon Dale', kind: 'team' });
    await add('/projects', { key: 'alpha-upgrade', title: 'Alpha Upgrade', lifecycle: 'active', startDate: '2027-01-04', sizeDays: 20 });
    await add('/projects/alpha-upgrade/milestones', { name: 'Design', date: '2027-01-29' });
    await add('/projects/alpha-upgrade/milestones', { name: 'Go-live', date: '2027-02-26' });

    // When
    await visit(page, entrySite, '/projects', 'projects-ready');
    const sent = writesOf(page);
    await page.getByTestId('projects-button-new').click();
    await page.getByTestId('project-newform-title').fill('Omega Test');
    await expect(page.getByTestId('project-newform-key')).toHaveValue('omega-test');
    await page.getByTestId('project-newform-startDate').fill('3/1/27');
    await page.getByRole('checkbox', { name: 'Operational efficiency' }).check();
    await page.getByTestId('project-newform-save').click();
    await expect(page.getByTestId('project-header-title')).toHaveText('Omega Test');
    await expect(page.getByTestId('project-header-lifecycle-pill')).toHaveText('Proposed');

    await page.getByTestId('project-edit-brief-display').click();
    await page.getByTestId('project-edit-brief-input').fill('Replace the **old** intake form.\n\n- one list\n- of two');
    await page.getByTestId('project-edit-brief-save').click();
    await expect(page.getByTestId('project-brief-text').locator('strong')).toHaveText('old');

    const milestone = async (button: string, name: string, date: string, type?: string) => {
      await page.getByRole('button', { name: button }).click();
      await dlg(page).getByLabel('Name').fill(name);
      await dlg(page).getByLabel(/^Date/).fill(date);
      if (type) await dlg(page).getByLabel('Type').selectOption({ label: type });
      await page.getByTestId('project-milestoneform-save').click();
      await expect(dlg(page)).toBeHidden();
    };
    await milestone('Add milestone', 'Kick-off', '3/15/27');
    await milestone('Add milestone', 'Release', '4/30/27');
    const task = async (name: string, days: string, to: string) => {
      await page.getByRole('button', { name: 'Add task' }).click();
      await dlg(page).getByLabel('Name').fill(name);
      await dlg(page).getByLabel(/^Milestone/).selectOption({ label: to });
      await dlg(page).getByLabel(/^Days/).fill(days);
      await page.getByTestId('project-taskform-save').click();
      await expect(dlg(page)).toBeHidden();
    };
    await task('Plan', '5', '1. Kick-off');
    await task('Build', '12', '2. Release');
    await task('Vendor wait', '', 'No milestone');
    const person = async (name: string, allocation: string) => {
      await page.getByRole('button', { name: 'Add person' }).click();
      await dlg(page).getByLabel('Person').selectOption({ label: name });
      await dlg(page).getByLabel(/^Allocation/).fill(allocation);
      await page.getByTestId('project-assignmentform-save').click();
      await expect(dlg(page)).toBeHidden();
    };
    await person('Casey Cole', '20');
    await person('Devon Dale', '10');
    await milestone('Add deadline', 'Launch', '6/30/27', 'Hard');
    await page.getByRole('button', { name: 'Add dependency' }).click();
    await dlg(page).getByLabel('Depends on').fill('Alpha is live');
    await dlg(page).getByLabel(/^Target project/).selectOption({ label: 'Alpha Upgrade' });
    await dlg(page).getByLabel(/^Target milestone/).selectOption({ label: '2. Go-live' });
    await page.getByTestId('project-dependencyform-save').click();
    await expect(dlg(page)).toBeHidden();

    // Then: Scope 5 + 12 = 17 days. People: Casey 20% x 90% + Devon 10% x 100% = 0.28. End date: 17 / 0.28 = 60.7, so the 61st working day from
    // Mon 3/1/27 (March 23, April 22, and 16 of May: no holiday on the way): Mon 5/24/27. The deadline of 6/30 plays no part in it.
    const plan = await read<{ schedule: { finish: string; sizeDays: number; ratePerDay: number } }>(request, entrySite, bearer, '/plan/projects/omega-test');
    expect(plan.schedule).toMatchObject({ finish: '2027-05-24', sizeDays: 17 });
    expect(Math.round(plan.schedule.ratePerDay * 100) / 100).toBe(0.28);
    await expect(page.getByTestId('project-triangle-scope')).toContainText('17 d');
    await expect(page.getByTestId('project-triangle-people')).toContainText('0.28 people');
    await expect(page.getByTestId('project-triangle-enddate')).toContainText('5/24/27');
    await expect(page.getByTestId('project-triangle')).not.toContainText(/late|to spare/i); // OWN-D4

    const uiChanges = async () => read<Change[]>(request, entrySite, bearer, '/changes?channel=ui&limit=50');
    const beforeStatus = new Set((await uiChanges()).map((change) => change.id));
    await page.getByTestId('project-header-lifecycle-pill').click();
    await page.getByTestId('project-status-choose-active').click();
    await page.getByTestId('project-statusform-save').click();
    await expect(page.getByTestId('toast-project-status')).toContainText('Omega Test is now Active.');
    await expect(page.getByTestId('project-header-lifecycle-pill')).toHaveText('Active');
    const writes = sent.filter((one) => one.method !== 'GET').length;
    expect(writes).toBe(12); // one write an action: the project, the brief, 2 milestones, 3 tasks, 2 people, the deadline, the dependency, the status

    // the finish-by helper answers with the server's figures and writes nothing
    await page.getByRole('button', { name: 'Finish by…' }).click();
    await page.getByTestId('project-finishby-date').fill('5/14/27');
    await page.getByRole('button', { name: 'Work it out' }).click();
    const by = await read<{ morePeople: { peopleNeeded: number }; lessScope: { remainingDays: number }; earlierStart: { startDate: string } }>(request, entrySite, bearer, '/plan/projects/omega-test/finish-by?date=2027-05-14');
    await expect(page.getByTestId('project-finishby-people')).toContainText(`${by.morePeople.peopleNeeded} people instead of 0.28`);
    await expect(page.getByTestId('project-finishby-scope')).toContainText(`${by.lessScope.remainingDays} days left to do instead of 17 days`);
    await expect(page.getByTestId('project-finishby-start')).toContainText(md(by.earlierStart.startDate));
    await expectNoSeriousViolations(page, 'J1: the finish-by drawer');
    await page.keyboard.press('Escape');
    expect(sent.filter((one) => one.method !== 'GET')).toHaveLength(writes);

    // on the Roadmap, in the load, and in the Undo history
    await visit(page, entrySite, '/roadmap', 'roadmap-ready');
    await expect(page.getByTestId('roadmap-bar-omega-test')).toBeVisible();
    const load = await read<{ months: { ym: string }[]; rows: { personId: string; allocated: number[] }[] }>(request, entrySite, bearer, '/plan/load');
    const march = load.months.findIndex((month) => month.ym === '2027-03');
    const share = load.rows.find((row) => row.personId === casey.id)?.allocated[march] ?? -1;
    expect(share).toBeCloseTo(20, 5); // 20% of her capacity for the whole month
    await visit(page, entrySite, '/workload', 'load-ready');
    await expect(page.getByTestId(`load-cell-${casey.id}-2027-03`)).toHaveText('20%');
    const changes = await uiChanges();
    expect(changes).toHaveLength(12);
    expect(changes.every((change) => change.reason === null)).toBe(true); // no screen asks for a reason
    await visit(page, entrySite, '/history', 'history-ready');
    await expect(page.getByTestId('history-table').locator('tbody tr')).toHaveCount(12 + 6); // with the six writes of the token that built the Given
    // Undo of the last change, the status, from the history: Proposed again; Redo: Active. (It is found by what it is: the clock of the test site stands
    // still, so the changes of this journey all carry one time.)
    const last = changes.find((change) => !beforeStatus.has(change.id)) as Change;
    await page.getByTestId(`history-button-${last.id}`).click();
    await expect.poll(async () => (await read<{ lifecycle: string }>(request, entrySite, bearer, '/projects/omega-test')).lifecycle).toBe('proposed');
    await expect(page.getByTestId(`history-button-${last.id}`)).toHaveText('Redo');
    await page.getByTestId(`history-button-${last.id}`).click();
    await expect.poll(async () => (await read<{ lifecycle: string }>(request, entrySite, bearer, '/projects/omega-test')).lifecycle).toBe('active');
    const feed = await read<{ channel: string; entities: { entityType: string; action: string }[] }[]>(request, entrySite, bearer, '/changes/feed?after=start&limit=200');
    expect(feed.filter((item) => item.channel === 'ui').flatMap((item) => item.entities).filter((entity) => entity.action === 'create').map((entity) => entity.entityType)).toEqual(expect.arrayContaining(['projects', 'milestones', 'tasks', 'assignments', 'dependencies']));
    await expectNoSeriousViolations(page, 'J1: the Undo history');
  });

  test('J2 [e2e] re-plan after a slip: with a lower capacity the End date is later; the bar is dragged to a later start and its milestone goes with it; the finish-by helper says what it takes; the allocation it names is set; each End date shown before a save is the server\'s; both changes are undone and one is redone', async ({ page, request, entrySite, bearer }) => {
    // Given: Beta, 20 days from Mon 1/4/27 with Avery at 50% of a capacity of 80%, and its milestone on Fri 2/12/27 ...
    const add = <T = Doc>(path: string, body: Record<string, unknown>) => write<T>(request, entrySite, bearer, 'post', path, body);
    const avery = await add('/people', { name: 'Avery Able', kind: 'team', capacity: [{ from: '2026-01-01', percent: 80 }] });
    await add('/projects', { key: 'beta-migration', title: 'Beta Migration', lifecycle: 'active', startDate: '2027-01-04', sizeDays: 20 });
    const assignment = await add('/projects/beta-migration/assignments', { personId: avery.id, allocationPercent: 50 });
    const cutover = await add('/projects/beta-migration/milestones', { name: 'Cutover', date: '2027-02-12' });
    const state = async () => ({
      start: (await read<{ startDate: string }>(request, entrySite, bearer, '/projects/beta-migration')).startDate,
      milestone: (await read<{ date: string }>(request, entrySite, bearer, `/milestones/${cutover.id}`)).date,
      allocation: (await read<{ id: string; allocationPercent: number }[]>(request, entrySite, bearer, '/projects/beta-migration/assignments'))[0]?.allocationPercent,
      end: (await read<{ schedule: { finish: string } }>(request, entrySite, bearer, '/plan/projects/beta-migration')).schedule.finish,
    });
    const planned = await state();
    // ... and the slip: from 1/18 Avery has a capacity of 40%, so the same work ends later
    const person = await read<Doc>(request, entrySite, bearer, `/people/${avery.id}`);
    await write(request, entrySite, bearer, 'patch', `/people/${avery.id}`, { capacity: [{ from: '2026-01-01', percent: 80 }, { from: '2027-01-18', percent: 40 }] }, person.version);
    const slipped = await state();
    expect(slipped.end > planned.end).toBe(true);
    const before = await read<Change[]>(request, entrySite, bearer, '/changes?channel=ui&limit=50');

    // When: the bar is dragged five working days later (a week at Week zoom); the strip says what the server says, then Move
    const previews: { finishChanges: { projectKey: string; before: string; after: string }[]; milestoneChanges: { name: string; dateBefore: string; dateAfter: string }[] }[] = [];
    page.on('response', (response) => { if (response.url().endsWith('/api/v1/changes/preview') && response.ok()) void response.json().then((body: { data: { impact: (typeof previews)[number] | null } }) => { if (body.data.impact) previews.push(body.data.impact); }).catch(() => undefined); });
    await visit(page, entrySite, '/roadmap?zoom=week', 'roadmap-ready');
    await drag(page, 'beta-migration', 7);
    await expect(page.getByTestId('roadmap-move-title')).toHaveText('Move "Beta Migration" to start Mon 1/11/27');
    await expect(page.getByTestId('roadmap-move-effect')).toHaveAttribute('data-state', 'ready');
    const moved = previews.at(-1)?.finishChanges.find((change) => change.projectKey === 'beta-migration');
    expect(moved?.before).toBe(slipped.end);
    await expect(page.getByTestId('roadmap-move-effect')).toContainText(`End date ${md(slipped.end)} → ${md(moved?.after ?? '')}`);
    await page.getByTestId('roadmap-move-save').click();
    await expect(page.getByTestId('toast-startdate')).toContainText('"Beta Migration" starts Mon 1/11/27. 1 milestone moved with it.');
    const afterMove = await state();
    // five working days on from Fri 2/12: Mon 2/15 is a holiday, so Tue 2/16 to Fri 2/19 and Mon 2/22
    expect(afterMove).toMatchObject({ start: '2027-01-11', milestone: '2027-02-22', allocation: 50, end: moved?.after });

    // the finish-by helper: what would it take to finish by Fri 4/30/27, weeks before the End date it has now?
    expect(afterMove.end > '2027-04-30').toBe(true);
    await visit(page, entrySite, '/projects/beta-migration', 'project-ready');
    await page.getByRole('button', { name: 'Finish by…' }).click();
    await page.getByTestId('project-finishby-date').fill('4/30/27');
    await page.getByRole('button', { name: 'Work it out' }).click();
    const by = await read<{ date: string; morePeople: { possible: boolean; allocationNeeded: number; finish: string } }>(request, entrySite, bearer, '/plan/projects/beta-migration/finish-by?date=2027-04-30');
    expect(by.morePeople.possible).toBe(true);
    await expect(page.getByTestId('project-finishby-people')).toContainText(`allocations that add up to ${by.morePeople.allocationNeeded}% instead of 50%`);
    await page.getByTestId('project-finishby-people').getByRole('link', { name: 'Change people' }).click();
    // the allocation the answer gives, set in the People section; the End date of the preview line is the server's, and it is by the date asked for
    const edit = page.getByTestId(`project-assignment-allocation-${assignment.id}`);
    await edit.click();
    await page.getByTestId(`project-assignment-allocation-${assignment.id}-input`).fill(String(by.morePeople.allocationNeeded));
    const line = page.getByTestId(`project-assignment-allocation-${assignment.id}-preview`);
    await expect(line).toContainText(`End date ${md(afterMove.end)} → ${md(by.morePeople.finish)}`);
    expect(previews.at(-1)?.finishChanges.find((change) => change.projectKey === 'beta-migration')).toMatchObject({ before: afterMove.end, after: by.morePeople.finish });
    expect(by.morePeople.finish <= by.date).toBe(true);
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await state()).allocation).toBe(by.morePeople.allocationNeeded);
    expect((await state()).end).toBe(by.morePeople.finish);

    // Then: two changes of the screen, each with its values before and after and no reason
    const had = new Set(before.map((change) => change.id));
    const made = (await read<Change[]>(request, entrySite, bearer, '/changes?channel=ui&limit=50')).filter((change) => !had.has(change.id));
    expect(made).toHaveLength(2);
    const detail = async (id: string) => read<{ channel: string; reason: string | null; audit: { entityType: string; diff: { path: string; before: unknown; after: unknown }[] }[] }>(request, entrySite, bearer, `/changes/${id}?expand=audit`);
    const details = await Promise.all(made.map(async (change) => ({ change, detail: await detail(change.id) })));
    const moveChange = details.find((one) => one.detail.audit.some((record) => record.entityType === 'projects'))?.change as Change;
    const allocationChange = details.find((one) => one.detail.audit.some((record) => record.entityType === 'assignments'))?.change as Change;
    const move = await detail(moveChange.id);
    expect(move).toMatchObject({ channel: 'ui', reason: null });
    expect(move.audit.flatMap((record) => record.diff.map((diff) => `${record.entityType}${diff.path}: ${String(diff.before)} → ${String(diff.after)}`)).sort()).toEqual(['milestones/date: 2027-02-12 → 2027-02-22', 'projects/startDate: 2027-01-04 → 2027-01-11']);
    const allocation = await detail(allocationChange.id);
    expect(allocation).toMatchObject({ channel: 'ui', reason: null });
    expect(allocation.audit.flatMap((record) => record.diff.map((diff) => `${record.entityType}${diff.path}: ${String(diff.before)} → ${String(diff.after)}`))).toEqual([`assignments/allocationPercent: 50 → ${by.morePeople.allocationNeeded}`]);

    // both are undone from the Undo history, the newer first: every value is what it was after the slip; then the move is redone
    await visit(page, entrySite, '/history', 'history-ready');
    await page.getByTestId(`history-button-${allocationChange.id}`).click();
    await expect.poll(async () => (await state()).allocation).toBe(50);
    await page.getByTestId(`history-button-${moveChange.id}`).click();
    await expect.poll(async () => (await state()).start).toBe('2027-01-04');
    expect(await state()).toEqual(slipped);
    await page.getByTestId(`history-button-${moveChange.id}`).click();
    await expect.poll(async () => (await state()).start).toBe('2027-01-11');
    expect(await state()).toEqual(afterMove);
    await expectNoSeriousViolations(page, 'J2: the Undo history');
  });
});
