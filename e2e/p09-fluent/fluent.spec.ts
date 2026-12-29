// R3-FLUENT (OWN-D138, OWN-D140): the P9 criteria of mark done with follow-ups, shift dates and duplicate a project, on the synthetic `plan` fixture in a
// database of its own. The other rules of the slice are in e2e/r3-fluent. Today of the site is Friday 2026-12-04; 2/15/27 is a holiday (Washington's Birthday).
import type { APIRequestContext, Page } from '@playwright/test';
import { planTest } from '../p07-capacity/plan-site.ts';
import { expect, read, visit, write } from '../support/screens.ts';
import { writesOf } from '../support/entry.ts';
import type { Site } from '../support/site.ts';

const test = planTest('fn');
test.describe.configure({ mode: 'serial' });

interface Project { id: string; key: string; title: string; version: number; type: string; lifecycle: string; rank: number | null; epic: string | null; groupId: string | null; goalIds: string[]; tags: string[]; summary: string | null; health: string; healthNote: string | null; startDate: string | null; finishDate: string | null; sizeDays: number | null; remainingDays: number | null; nextMilestoneNumber: number; closure: unknown; visibility: string }
interface Milestone { id: string; projectId: string; kind: string; number: number | null; name: string; date: string | null; status: string; externalRefs: unknown[] }
interface Wait { id: string; projectId: string; name: string; startDate: string; days: number }
interface Dependency { id: string; title: string; status: string; resolvedOn: string | null }
interface Task { id: string; name: string; status: string; effortDays: number | null; actualFinish: string | null; externalRefs: unknown[]; milestoneId: string | null }
interface Assignment { personId: string; allocationPercent: number | null; role: string | null }

const undo = async (page: Page): Promise<void> => {
  await page.getByTestId('toast-button-undo').last().click();
  await expect(page.getByTestId('toast-undone').last()).toBeVisible();
};

test('P09-AC-22 [e2e] mark done with follow-ups: with the dependency ticked it is resolved today in the same change set and "Tied to finished work" reads 0; with the box cleared it reads 1; Undo restores all of it', async ({ page, request, planSite, bearer }) => {
  const GAMMA = '/projects/gamma-hand-over';
  const get = <T>(path: string) => read<T>(request, planSite, bearer, path);
  const milestone = (await get<Milestone[]>(`${GAMMA}/milestones`)).find((m) => m.number === 2) as Milestone;
  const now = async () => {
    const [m, dependencies, tasks] = [await get<Milestone>(`/milestones/${milestone.id}`), await get<Dependency[]>(`${GAMMA}/dependencies`), await get<Task[]>(`${GAMMA}/tasks`)];
    const trainer = dependencies.find((row) => row.title === 'Trainer availability');
    return { milestone: m.status, date: m.date, dependency: trainer?.status, resolvedOn: trainer?.resolvedOn, sessions: tasks.find((task) => task.name === 'Training sessions')?.status };
  };
  const before = { milestone: 'upcoming', date: '2026-11-27', dependency: 'open', resolvedOn: null, sessions: 'in-progress' };
  expect(await now()).toEqual(before);
  const tied = async (count: string) => {
    await visit(page, planSite, '/dependencies', 'deps-ready');
    await expect(page.getByTestId('deps-kpi-value-done')).toHaveText(count);
    await visit(page, planSite, GAMMA, 'project-ready');
  };
  const openDialog = async () => {
    await page.getByTestId(`project-milestone-status-${milestone.id}`).click();
    await page.getByRole('menuitemradio', { name: 'Done' }).click();
    await expect(page.getByRole('dialog', { name: 'Mark milestone done' })).toBeVisible();
  };
  const dependency = page.getByRole('group', { name: 'Resolve the open dependency that waits on it' }).getByRole('checkbox', { name: 'Trainer availability' });
  const task = page.getByRole('group', { name: 'Mark its open task done' }).getByRole('checkbox', { name: 'Training sessions' });

  // the box cleared: the milestone alone
  await visit(page, planSite, GAMMA, 'project-ready');
  const sent = writesOf(page);
  await openDialog();
  await expect(dependency).toBeChecked();
  await expect(task).not.toBeChecked();
  expect(await now()).toEqual(before); // nothing is written before the confirm
  await dependency.uncheck();
  await page.getByTestId('project-followups-save').click();
  await expect(page.getByTestId('dialog-followups')).toHaveCount(0);
  expect(await now()).toEqual({ ...before, milestone: 'done' });
  await undo(page);
  expect(await now()).toEqual(before);
  await openDialog();
  await dependency.uncheck();
  await page.getByTestId('project-followups-save').click();
  await expect(page.getByTestId('dialog-followups')).toHaveCount(0);
  await tied('1');
  await write(request, planSite, bearer, 'post', `/milestones/${milestone.id}/status`, { status: 'upcoming' }, (await get<{ version: number }>(`/milestones/${milestone.id}`)).version);

  // ticked, and the task with it: one change set, one Undo
  await tied('0');
  sent.length = 0;
  await openDialog();
  await task.check();
  await page.getByTestId('project-followups-save').click();
  await expect(page.getByText('Milestone "Training complete" marked done. 1 dependency resolved, 1 task marked done.')).toBeVisible();
  expect(sent.map((one) => `${one.method} ${one.path}`)).toEqual(['POST /changes']);
  expect(await now()).toEqual({ milestone: 'done', date: '2026-11-27', dependency: 'resolved', resolvedOn: '2026-12-04', sessions: 'done' });
  await undo(page);
  expect(await now()).toEqual(before);
  expect(sent.map((one) => one.path.split('/').at(-1))).toEqual(['changes', 'undo']);
  await openDialog();
  await page.getByTestId('project-followups-save').click();
  await expect(page.getByTestId('dialog-followups')).toHaveCount(0);
  await tied('0');
});

/** Every date of the plan a shift could touch, by a name a reader can check. */
async function datesOf(request: APIRequestContext, site: Site, bearer: string): Promise<Map<string, string | null>> {
  const get = <T>(path: string) => read<T>(request, site, bearer, path);
  const projects = await get<Project[]>('/projects?limit=200');
  const key = new Map(projects.map((project) => [project.id, project.key] as const));
  return new Map([
    ...projects.flatMap((project): [string, string | null][] => [[`${project.key} start`, project.startDate], [`${project.key} end`, project.finishDate]]),
    ...(await get<Milestone[]>('/milestones?limit=200')).map((m): [string, string | null] => [`${key.get(m.projectId)} ${m.kind} ${m.name}`, m.date]),
    ...(await get<Wait[]>('/waits?limit=200')).map((w): [string, string | null] => [`${key.get(w.projectId)} wait ${w.name}`, w.startDate]),
  ]);
}

test('P09-AC-23 [e2e] Shift after 2/15/27 by 5 working days later moves exactly the open items dated on or after that day (start dates, dated milestones, waits, an event\'s dates), lists every deadline as kept, skips weekends and holidays, and shows the End dates of the server before the confirm', async ({ page, request, planSite, bearer }) => {
  await write(request, planSite, bearer, 'post', '/projects/beta-migration/waits', { name: 'Vendor audit', startDate: '2027-03-01', days: 5 });
  await write(request, planSite, bearer, 'post', '/projects/beta-migration/waits', { name: 'Data freeze', startDate: '2027-01-11', days: 2 });
  const before = await datesOf(request, planSite, bearer);
  await visit(page, planSite, '/projects?view=table', 'projects-ready');
  const sent = writesOf(page);
  await page.getByTestId('projects-select-all').check();
  await page.getByTestId('projects-bulkbar-shift').click();
  await expect(page.getByRole('dialog', { name: 'Shift dates' })).toBeVisible();
  await page.getByTestId('project-shiftform-from').fill('2/15/27');
  await page.getByTestId('project-shiftform-days').fill('5');
  const result = page.getByTestId('project-shift-result');
  await expect(result).toHaveAttribute('data-state', 'ready');
  await expect(result).toContainText('End date of Alpha Upgrade: 2/25/27 → 3/3/27.');
  await expect(result).not.toContainText('End date of Zeta Portal Refresh'); // nobody is on it: it has no End date, and the day that stands in for one is not said (OWN-D169)
  await expect(page.getByTestId('project-shift-kept')).toHaveText('Deadlines do not move: "Pilot sign-off" of Beta Migration 2/19/27; "Vendor support ends" of Alpha Upgrade 3/31/27; "Vendor decision" of Kappa Vendor Review 6/1/27.');
  expect(sent).toEqual([]);
  await page.getByTestId('project-shiftform-save').click();
  await expect(page.getByTestId('toast-shift')).toContainText('dates moved 5 working days later.');
  await expect(page.getByTestId('dialog-shift')).toHaveCount(0);

  const after = await datesOf(request, planSite, bearer);
  const moved = Object.fromEntries([...after].filter(([name, date]) => before.get(name) !== date).map(([name, date]) => [name, `${before.get(name)} ${date}`]));
  // worked out by hand: 5/8/27 is a Saturday (it counts as Mon 5/10); 5/31/27 (Memorial Day) and 7/5/27 (Independence Day, observed) are skipped
  expect(moved).toEqual({
    'alpha-upgrade milestone Design approved': '2027-02-17 2027-02-24',
    'alpha-upgrade milestone Go-live': '2027-02-24 2027-03-03',
    'beta-migration milestone Cutover rehearsal': '2027-02-18 2027-02-25',
    'beta-migration milestone Hand-over': '2027-02-26 2027-03-05',
    'beta-migration wait Vendor audit': '2027-03-01 2027-03-08',
    'epsilon-data-cleanse milestone Weekend load window': '2027-05-08 2027-05-17',
    'zeta-portal-refresh start': '2027-04-01 2027-04-08',
    'zeta-portal-refresh milestone Portal design': '2027-06-30 2027-07-08',
    'eta-reporting end': '2027-09-30 2027-10-07',
    'eta-reporting milestone Pilot dashboards': '2027-05-28 2027-06-07',
    'kappa-vendor-review milestone Vendor shortlist': '2027-06-01 2027-06-08',
    'restricted-sigma milestone Review start': '2027-03-31 2027-04-07',
  });
  expect(sent.map((one) => `${one.method} ${one.path}`)).toEqual(['POST /changes']);
  await undo(page);
  expect(await datesOf(request, planSite, bearer)).toEqual(before);
});

test('P09-AC-25 [e2e] Duplicate project: the copy is Proposed and unranked with its milestones numbered from 1, its people, allocations, waits and tasks (Not started, no finish date); no Epic, no Jira key, no deadline, no done milestone; one Undo takes it away', async ({ page, request, planSite, bearer }) => {
  const get = <T>(path: string) => read<T>(request, planSite, bearer, path);
  const source = await get<Project>('/projects/beta-migration');
  await visit(page, planSite, '/projects/beta-migration', 'project-ready');
  const sent = writesOf(page);
  await page.getByTestId('project-button-duplicate').click();
  const dialog = page.getByRole('dialog', { name: 'Duplicate project' });
  await expect(dialog.getByTestId('project-copyform-title')).toHaveValue('Beta Migration (copy)');
  await expect(dialog.getByTestId('project-copyform-key')).toHaveValue('beta-migration-copy');
  await expect(dialog.getByTestId('project-copyform-about')).toContainText('Not copied: 1 deadline, 4 dependencies, the Epic and Jira keys, attachments, the health note and the status.');
  await expect(dialog.getByTestId('project-copyform-result')).toContainText("The copy's End date: ");
  expect(sent).toEqual([]);
  await dialog.getByTestId('project-copyform-save').click();
  await expect(page).toHaveURL(/\/projects\/beta-migration-copy$/);
  await expect(page.getByTestId('project-header-title')).toHaveText('Beta Migration (copy)');
  expect(sent.map((one) => `${one.method} ${one.path}`)).toEqual(['POST /changes']);

  const copy = await get<Project>('/projects/beta-migration-copy');
  expect(copy).toMatchObject({ lifecycle: 'proposed', health: 'on-track', healthNote: null, rank: null, epic: null, closure: null, remainingDays: null, type: 'work', groupId: source.groupId, goalIds: source.goalIds, tags: source.tags, summary: source.summary, startDate: source.startDate, visibility: 'normal' });
  expect(source).toMatchObject({ epic: 'BETA-201', health: 'at-risk' }); // what the copy leaves behind was there
  const milestones = await get<Milestone[]>('/projects/beta-migration-copy/milestones');
  expect(milestones.map((m) => [m.kind, m.number, m.name, m.date, m.status])).toEqual([
    ['milestone', 1, 'Data mapping signed off', '2026-12-18', 'upcoming'], ['milestone', 2, 'Cutover rehearsal', '2027-02-18', 'upcoming'], ['milestone', 3, 'Hand-over', '2027-02-26', 'upcoming'],
  ]);
  expect(copy.nextMilestoneNumber).toBe(milestones.length + 1);
  const mine = async (key: string) => (await get<Task[]>(`/projects/${key}/tasks`)).map((task) => [task.name, task.effortDays]);
  expect(await mine('beta-migration-copy')).toEqual(await mine('beta-migration'));
  const tasks = await get<Task[]>('/projects/beta-migration-copy/tasks');
  expect(tasks).toHaveLength(7);
  for (const task of tasks) expect(task, task.name).toMatchObject({ status: 'not-started', actualFinish: null, externalRefs: [] });
  expect(tasks.find((task) => task.name === 'Extract scripts')?.milestoneId).toBe(milestones[1]?.id);
  const people = async (key: string) => (await get<Assignment[]>(`/projects/${key}/assignments`)).map((row) => [row.personId, row.allocationPercent, row.role]);
  expect(await people('beta-migration-copy')).toEqual(await people('beta-migration'));
  expect((await get<Wait[]>('/projects/beta-migration-copy/waits')).map((wait) => [wait.name, wait.startDate, wait.days])).toEqual([['Data freeze', '2027-01-11', 2], ['Vendor audit', '2027-03-01', 5]]);
  expect(await get<unknown[]>('/projects/beta-migration-copy/dependencies')).toEqual([]);
  expect(await get<unknown[]>('/projects/beta-migration-copy/attachments')).toEqual([]);

  await undo(page);
  expect((await get<Project[]>('/projects?limit=200')).map((project) => project.key)).not.toContain('beta-migration-copy');
  expect(await get<Project>('/projects/beta-migration')).toEqual(source); // the original was never written
});

test('OWN-D140 [e2e] a done milestone stays behind with the task that led to it free; the copy of a restricted project is restricted', async ({ page, request, planSite, bearer }) => {
  const get = <T>(path: string) => read<T>(request, planSite, bearer, path);
  const duplicate = async (key: string) => {
    await visit(page, planSite, `/projects/${key}`, 'project-ready');
    await page.getByTestId('project-button-duplicate').click();
    await expect(page.getByTestId('project-copyform-result')).not.toBeEmpty();
    await page.getByTestId('project-copyform-save').click();
    await expect(page).toHaveURL(new RegExp(`/projects/(?!${key}$).+-copy$`));
    return new URL(page.url()).pathname.split('/').at(-1) as string;
  };
  const gamma = await duplicate('gamma-hand-over');
  expect((await get<Milestone[]>(`/projects/${gamma}/milestones`)).map((m) => m.name)).not.toContain('Hand-over pack');
  expect((await get<Task[]>(`/projects/${gamma}/tasks`)).find((task) => task.name === 'Pack review')).toMatchObject({ status: 'not-started', milestoneId: null });
  const delta = await duplicate('restricted-delta');
  expect((await get<Project>('/projects/restricted-delta')).visibility).toBe('restricted');
  expect((await get<Project>(`/projects/${delta}`)).visibility).toBe('restricted');
});
