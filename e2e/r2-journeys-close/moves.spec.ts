// R2-JOURNEYS close-out (2026-12-22): the two date moves of OWN-D62 as a planner makes them and then checks them on the other screens.
//   "Move all": every open milestone that is dated before its planned date goes to that date in ONE change set; done milestones and deadlines stay.
//   A start-date move: the open milestones and the waits go with the start; the project page, the Roadmap, the Projects list, the Dependencies and
//   Quarters screens and the API then say the same dates.
// The expected dates are read from the API (`plannedDate`, the dates after the write) and from the other screens, not written into the test. The plan is
// built through the API on a database of its own; the page does the writes under test. Today of the site is Friday 2026-12-04. Synthetic names only.
import type { APIRequestContext, Page } from '@playwright/test';
import { entryTest, expect, read, write, visit, writesOf } from '../support/entry.ts';
import type { Site } from '../support/entry.ts';

const test = entryTest('jm');
test.describe.configure({ mode: 'serial' });

const MOVES = 'close-moves';
const CARRY = 'close-carry';
/** `2026-12-18` as the screens write a day: `12/18/26`. */
const mdy = (iso: string): string => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}/${iso.slice(2, 4)}`;
/** A calendar day `days` later (UTC arithmetic: no clock, no zone). */
const later = (iso: string, days: number): string => new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) + days)).toISOString().slice(0, 10);

interface Milestone { id: string; version: number; kind: string; number: number | null; name: string; date: string | null; status: string; taskEnd?: string | null; plannedDate?: string | null }
interface Schedule { start: string; finish: string | null }
interface Wait { waitId: string; name: string; firstDay: string; endDate: string }
interface PlanProject { schedule: Schedule; milestones: Milestone[]; deadlines: { milestoneId: string }[]; datedItems: { type: string; level: string; date: string | null; refId: string }[]; scheduleNotes: { code: string }[] }
interface Sizing { schedule: Schedule; waits: Wait[] }
interface Roadmap { rows: { type: string; project?: { key: string; schedule: Schedule; milestones: { id: string; date: string | null }[]; deadlines: { id: string; date: string }[]; waits: { id: string; firstDay: string; endDate: string }[] } }[] }
interface Tracker { groups: { key: string; need: string | null; rows: { projectKey: string }[] }[] }
interface ChangeSet { id: string; reason: string | null }

type Api = { request: APIRequestContext; site: Site; bearer: string };
const milestonesOf = ({ request, site, bearer }: Api, key: string) => read<Milestone[]>(request, site, bearer, `/projects/${key}/milestones`);
const planOf = ({ request, site, bearer }: Api, key: string) => read<PlanProject>(request, site, bearer, `/plan/projects/${key}`);
const dateCell = (page: Page, number: number | null) => page.getByTestId(`project-milestone-${number}-date`);

test.describe('Date moves seen across the screens (R2-JOURNEYS)', () => {
  test('OWN-D62-AC-16 [e2e] "Move all" on the project page: the bar and each row say what will move and where to, one click sends ONE change set, every open milestone lands on its planned date, the done milestone and the deadline stay; the Roadmap and the history agree', async ({ page, request, entrySite, bearer }) => {
    const api: Api = { request, site: entrySite, bearer };
    page.on('dialog', () => { throw new Error('a native dialog was opened'); });
    const person = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Ada Close', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    await write(request, entrySite, bearer, 'post', '/projects', { key: MOVES, title: 'Close Moves', startDate: '2026-12-07', lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', `/projects/${MOVES}/assignments`, { personId: person.id, allocationPercent: 100 });
    const kickoff = await write<Milestone>(request, entrySite, bearer, 'post', `/projects/${MOVES}/milestones`, { name: 'Kickoff held', date: '2026-12-08' });
    const design = await write<Milestone>(request, entrySite, bearer, 'post', `/projects/${MOVES}/milestones`, { name: 'Design agreed', date: '2026-12-09' });
    const build = await write<Milestone>(request, entrySite, bearer, 'post', `/projects/${MOVES}/milestones`, { name: 'Build done', date: '2026-12-15' });
    await write(request, entrySite, bearer, 'post', `/projects/${MOVES}/milestones`, { kind: 'deadline', name: 'Audit window', date: '2026-12-10', deadlineType: 'soft' });
    await write(request, entrySite, bearer, 'post', `/projects/${MOVES}/tasks`, { name: 'Send the invitations', milestoneId: kickoff.id, effortDays: 1 });
    await write(request, entrySite, bearer, 'post', `/projects/${MOVES}/tasks`, { name: 'Draft the design', milestoneId: design.id, effortDays: 5 });
    await write(request, entrySite, bearer, 'post', `/projects/${MOVES}/tasks`, { name: 'Build it', milestoneId: build.id, effortDays: 8 });
    await write(request, entrySite, bearer, 'post', `/milestones/${kickoff.id}/status`, { status: 'done' }, kickoff.version); // done, with a task still open: its planned date differs too

    // what the server says each milestone's task end date is: the two open ones are dated before theirs, the done one differs as well
    const before = await planOf(api, MOVES);
    const stored = await milestonesOf(api, MOVES);
    const open = before.milestones.filter((m) => m.kind === 'milestone' && m.status !== 'done');
    const done = before.milestones.find((m) => m.status === 'done') as Milestone;
    const deadline = stored.find((m) => m.kind === 'deadline') as Milestone;
    expect(open.map((m) => m.name)).toEqual(['Design agreed', 'Build done']);
    for (const m of open) expect((m.plannedDate ?? '') > (m.date ?? ''), `${m.name} is dated before its planned date`).toBe(true);
    expect(done.plannedDate, 'the done milestone has a planned date that is not its date').not.toBe(done.date);
    expect(before.scheduleNotes.filter((note) => note.code === 'milestone.before_task_end')).toHaveLength(2);

    await visit(page, entrySite, `/projects/${MOVES}`, 'project-ready');
    const sent = writesOf(page);
    // the bar says how many move; each row's button says where its milestone goes
    const all = page.getByTestId('project-milestones-move-all');
    await expect(all).toHaveAccessibleDescription('Pin all 2 milestones to their planned dates');
    await expect(page.getByTestId('project-milestones-move-all')).toHaveAccessibleDescription('Pin all 2 milestones to their planned dates'); // the owner had the help text beside it removed (2026-12-22)
    for (const m of open) {
      const button = page.getByTestId(`project-milestone-${m.number}-move`);
      await expect(button).toHaveAccessibleDescription(`Pin to ${mdy(m.plannedDate as string)}`);
      await expect(button).toHaveAccessibleName(`Pin to ${mdy(m.plannedDate as string)}: milestone ${m.name}, its planned date`);
      await expect(dateCell(page, m.number)).toContainText(mdy(m.date as string));
    }
    await expect(page.getByTestId(`project-milestone-${done.number}-move`)).toHaveCount(0);
    await expect(page.getByTestId('project-deadlines-table').getByRole('button', { name: /^Move/ })).toHaveCount(0);
    await expect(page.getByTestId('project-schedule-notes-table')).toContainText('but its tasks finish on');
    const endText = async (): Promise<string> => (await page.getByTestId('project-header-end').innerText()).replace(/\s+/g, ' ').trim();
    const endBefore = await endText();
    expect(endBefore).toContain(mdy(before.schedule.finish as string));

    // one click: one change set that holds both moves, each with the version the page read
    await all.click();
    await expect(page.getByTestId('toast-milestone-move')).toHaveText(/2 milestones pinned to their planned dates\./);
    await expect(page.getByTestId('project-milestones-move-all')).toHaveCount(0);
    expect(sent.map((one) => `${one.method} ${one.path}`)).toEqual(['POST /changes']);
    const body = sent[0]?.body as { reason: string; operations: { op: string; entity: string; id: string; expectedVersion: number; data: Record<string, unknown> }[] };
    expect(body.reason).toBe('2 milestones pinned to their planned dates.');
    expect(body.operations).toEqual(open.map((m) => ({ op: 'update', entity: 'milestones', id: m.id, expectedVersion: m.version, data: { date: m.plannedDate } })));

    // the page: the open milestones read their planned dates, no Move is offered any more, the done milestone and the deadline are where they were
    for (const m of open) {
      await expect(dateCell(page, m.number)).toContainText(mdy(m.plannedDate as string));
      await expect(page.getByTestId(`project-milestone-${m.number}-move`)).toHaveCount(0);
    }
    await expect(dateCell(page, done.number)).toContainText(mdy(done.date as string));
    await expect(page.getByTestId(`project-deadline-${deadline.id}-date`)).toContainText(mdy(deadline.date as string));
    await expect(page.getByTestId('project-schedule-notes')).not.toContainText('but its tasks finish on'); // the notes that asked for the move are gone
    await expect.poll(endText).toBe(endBefore); // the work finishes when it did: the milestones went to it

    // the API: the same dates, one version step on the two that moved and none on the others; the history holds ONE change set for the click
    const after = await milestonesOf(api, MOVES);
    const byId = new Map(after.map((m) => [m.id, m] as const));
    for (const m of open) expect([byId.get(m.id)?.date, byId.get(m.id)?.version], m.name).toEqual([m.plannedDate, m.version + 1]);
    expect([byId.get(done.id)?.date, byId.get(done.id)?.version]).toEqual([done.date, done.version]);
    expect([byId.get(deadline.id)?.date, byId.get(deadline.id)?.version]).toEqual([deadline.date, deadline.version]);
    const plan = await planOf(api, MOVES);
    expect(plan.scheduleNotes.filter((note) => note.code === 'milestone.before_task_end')).toEqual([]);
    for (const m of plan.milestones.filter((x) => x.kind === 'milestone' && x.status !== 'done')) expect(m.plannedDate, `${m.name}: the planned date did not move with the milestone`).toBe(m.date);
    const history = await read<ChangeSet[]>(request, entrySite, bearer, '/changes?limit=50'); // every change set of this file so far (all at the fixed time)
    expect(history.map((set) => set.reason).filter((reason) => reason === body.reason), JSON.stringify(history.map((set) => set.reason))).toHaveLength(1);

    // the Roadmap: the marks of the project sit on the same days
    await visit(page, entrySite, `/roadmap?open=${MOVES}`, 'roadmap-ready');
    for (const m of after.filter((x) => x.kind === 'milestone')) await expect(page.getByTestId(`roadmap-milestone-${m.id}`)).toHaveAttribute('data-date', m.date as string);
    await expect(page.getByTestId(`roadmap-deadline-${deadline.id}`)).toHaveAttribute('data-date', deadline.date as string);
  });

  test('OWN-D62-AC-17 [e2e] a start date moved by a week on the project page: the open milestone, the wait and the dependency tied to the milestone go with it; the project page, the Roadmap, the Projects list, Dependencies, Quarters and the API say the same dates', async ({ page, request, entrySite, bearer }) => {
    const api: Api = { request, site: entrySite, bearer };
    const person = await write<{ id: string }>(request, entrySite, bearer, 'post', '/people', { name: 'Cy Close', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] });
    await write(request, entrySite, bearer, 'post', '/projects', { key: CARRY, title: 'Close Carry', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active' });
    await write(request, entrySite, bearer, 'post', `/projects/${CARRY}/assignments`, { personId: person.id, allocationPercent: 100 });
    const kickoff = await write<Milestone>(request, entrySite, bearer, 'post', `/projects/${CARRY}/milestones`, { name: 'Kickoff held', date: '2026-12-08' });
    const design = await write<Milestone>(request, entrySite, bearer, 'post', `/projects/${CARRY}/milestones`, { name: 'Design agreed', date: '2026-12-11' });
    await write(request, entrySite, bearer, 'post', `/milestones/${kickoff.id}/status`, { status: 'done' }, kickoff.version);
    const audit = await write<Milestone>(request, entrySite, bearer, 'post', `/projects/${CARRY}/milestones`, { kind: 'deadline', name: 'Audit window', date: '2027-01-29', deadlineType: 'soft' });
    await write(request, entrySite, bearer, 'post', `/projects/${CARRY}/waits`, { name: 'Vendor approval', startDate: '2026-12-14', days: 3 });
    await write(request, entrySite, bearer, 'post', `/projects/${CARRY}/dependencies`, { type: 'decision', title: 'Budget approved', milestoneId: design.id }); // needed by its milestone's date
    const sizingBefore = await read<Sizing>(request, entrySite, bearer, `/plan/sizing/${CARRY}`);
    const waitBefore = sizingBefore.waits[0] as Wait;

    // the planner moves the start by a week; the preview says what goes with it; only the start is sent
    await visit(page, entrySite, `/projects/${CARRY}`, 'project-ready');
    const sent = writesOf(page);
    await page.getByTestId('project-edit-startdate').click();
    await page.getByTestId('project-edit-startdate-input').fill('+1w');
    await expect(page.getByTestId('project-edit-startdate-note')).toContainText(`Mon ${mdy('2026-12-14')}`);
    await expect(page.getByTestId('project-edit-startdate-preview')).toContainText('moves 1 milestone and 1 wait with it');
    const saved = page.waitForResponse((response) => response.request().method() === 'PATCH' && response.url().includes('/api/v1/projects/')); // the header shows the new start before the answer
    await page.keyboard.press('Enter');
    expect((await saved).status()).toBe(200);
    await expect(page.getByTestId('project-header-start')).toContainText(mdy('2026-12-14'));
    expect(sent.map((one) => one.body)).toEqual([{ startDate: '2026-12-14' }]);

    // (d) the API after the write, and what a week later means for each record: the open milestone and the wait a week on, the done milestone and the deadline unmoved
    const stored = await milestonesOf(api, CARRY);
    const dateOf = (id: string) => stored.find((m) => m.id === id)?.date;
    expect(dateOf(design.id)).toBe(later(design.date as string, 7));
    expect(dateOf(kickoff.id)).toBe(kickoff.date);
    expect(dateOf(audit.id)).toBe(audit.date);
    const sizing = await read<Sizing>(request, entrySite, bearer, `/plan/sizing/${CARRY}`);
    const wait = sizing.waits[0] as Wait;
    expect([wait.firstDay, wait.endDate]).toEqual([later(waitBefore.firstDay, 7), later(waitBefore.endDate, 7)]);
    expect(sizing.schedule.start).toBe('2026-12-14');
    expect(sizing.schedule.finish).toBe(later(sizingBefore.schedule.finish as string, 8)); // a week, and a day more for the holiday 12/25 (OWN-D99)
    const finish = sizing.schedule.finish as string;
    const plan = await planOf(api, CARRY);
    const tracker = await read<Tracker>(request, entrySite, bearer, '/plan/dependency-tracker');
    const need = tracker.groups.find((group) => group.rows.some((row) => row.projectKey === CARRY))?.need;
    expect(need, 'the dependency is needed by its milestone, which moved').toBe(dateOf(design.id));
    const roadmap = await read<Roadmap>(request, entrySite, bearer, '/plan/roadmap');
    const bar = roadmap.rows.find((row) => row.project?.key === CARRY)?.project;
    expect(bar?.milestones.map((m) => [m.id, m.date]).sort()).toEqual(stored.filter((m) => m.kind === 'milestone').map((m) => [m.id, m.date]).sort());
    expect(bar?.waits.map((w) => [w.firstDay, w.endDate])).toEqual([[wait.firstDay, wait.endDate]]);
    expect(bar?.deadlines.map((d) => d.date)).toEqual([audit.date]);

    // (a) the project page: the header, the Milestones and Deadlines tables, the Waits table, the dependency row and the Dated items
    await expect(page.getByTestId('project-header-end')).toContainText(mdy(finish));
    for (const m of stored.filter((x) => x.kind === 'milestone')) await expect(dateCell(page, m.number), m.name).toContainText(mdy(m.date as string));
    await expect(page.getByTestId(`project-deadline-${audit.id}-date`)).toContainText(mdy(audit.date as string));
    await expect(page.getByTestId(`project-wait-${wait.waitId}-start`)).toHaveText(mdy(wait.firstDay));
    await expect(page.getByTestId(`project-wait-${wait.waitId}-end`)).toHaveText(mdy(wait.endDate));
    await expect(page.getByTestId('project-dependencies-table')).toContainText(mdy(need as string));
    const dated = page.getByTestId('project-dated-items-table');
    const dayItems = plan.datedItems.filter((item) => item.level === 'day' && item.date !== null);
    expect(dayItems.map((item) => item.type).sort()).toEqual(['deadline', 'milestone', 'milestone']); // a dependency needed by its milestone's date is not a dated item of its own
    for (const item of dayItems) {
      const row = dated.locator(`tr[data-testid$="-${item.type}-${item.refId}"]`);
      await expect(row.locator('[data-testid^="project-dated-when-"]'), `${item.type} ${item.refId}`).toHaveText(mdy(item.date as string));
    }
    for (const item of dayItems.filter((x) => x.type === 'milestone' || x.type === 'deadline')) expect(item.date, 'a dated item is the stored date of its record').toBe(dateOf(item.refId));

    // (b) the Roadmap: the bar, the milestone marks, the deadline flag and the wait
    await visit(page, entrySite, `/roadmap?open=${CARRY}`, 'roadmap-ready');
    const roadmapBar = page.getByTestId(`roadmap-bar-${CARRY}`);
    await expect(roadmapBar).toHaveAttribute('data-start', '2026-12-14');
    await expect(roadmapBar).toHaveAttribute('data-end', finish);
    for (const m of stored.filter((x) => x.kind === 'milestone')) await expect(page.getByTestId(`roadmap-milestone-${m.id}`), m.name).toHaveAttribute('data-date', m.date as string);
    await expect(page.getByTestId(`roadmap-deadline-${audit.id}`)).toHaveAttribute('data-date', audit.date as string);
    const roadmapWait = page.getByTestId(`roadmap-wait-${wait.waitId}`);
    await expect(roadmapWait).toHaveAttribute('data-start', wait.firstDay);
    await expect(roadmapWait).toHaveAttribute('data-end', wait.endDate);
    await expect(roadmapWait).toHaveAccessibleName(new RegExp(`${mdy(wait.firstDay)}.*${mdy(wait.endDate)}`)); // what a planner reads on the mark

    // (c) the Projects list: the table row, then the card with its milestones and dated items
    await visit(page, entrySite, '/projects?view=table', 'projects-ready');
    await expect(page.getByTestId(`projects-cell-${CARRY}-start`)).toContainText(mdy('2026-12-14'));
    await expect(page.getByTestId(`projects-cell-${CARRY}-end`)).toContainText(mdy(finish));
    await visit(page, entrySite, '/projects', 'projects-ready');
    await page.getByTestId(`projects-card-toggle-${CARRY}`).click();
    const peekMilestones = page.getByTestId(`projects-peek-milestones-${CARRY}`);
    for (const m of stored.filter((x) => x.kind === 'milestone')) await expect(peekMilestones).toContainText(`${m.name}, ${mdy(m.date as string)}`);
    const peekDated = page.getByTestId(`projects-peek-dated-${CARRY}`);
    for (const item of dayItems) await expect(peekDated).toContainText(`${mdy(item.date as string)}: `);
    await expect(peekDated.locator('li')).toHaveCount(plan.datedItems.length);

    // Dependencies and Quarters
    await visit(page, entrySite, '/dependencies', 'deps-ready');
    await expect(page.getByTestId('deps-need-decision-budget-approved')).toContainText(mdy(need as string));
    await visit(page, entrySite, '/quarters', 'quarters-ready');
    await expect(page.getByTestId(`quarters-project-${CARRY}`).first()).toContainText(`${mdy('2026-12-14')} to ${mdy(finish)}`);
  });
});
