// QA-203: `loadFixture(db, { clock, target })`. It refuses unless OPS-104 holds, builds the real services with
// `createServices` and writes as `usr_system` on channel `system`; every write to a plan entity is a change set (CV-05).
// It prints counts, never text. Ids are deterministic (`ulidFor`), so test ids are identical on every machine.
// Slices (QA-203): P2 loads reference data (settings extras, people, goals, groups, events E1 and E3). Users stay the two
// reserved ones until R4-ACCOUNTS (the five-user table of QA-005 needs accounts). Events E2 and E4 name the projects Alpha
// and Beta, and DM-410 requires every named project to exist, so they load with the P3 slice that creates the projects:
// the 11 projects of QA-206 with their ranks as given (OWN-D24: a rank is a plain field, so the unused 8 stays unused), the two closed ones
// closed by an update (they hold no rank), and the attachments.
// Slice 4 (P4b) loads the children of QA-206 (milestones and deadlines, tasks, assignments, dependencies) and the
// external references; Theta's children and reference are written before it is closed.
// From the P10 slice (R1-BASE) the loader runs the STAGED mode (QA-203, V25), the default: stage 1 (clock 2026-12-01T09:00Z) loads the
// plan as it stood before the re-plan (Alpha milestone 1 on 2027-02-10, Alpha size 8, Avery's Alpha allocation 40 %, Iota active at
// rank 11, no Kappa); stage 2 (2026-12-03T09:00Z) is ONE change
// set with the reason "Re-plan after vendor slip", written by the owner user, that moves milestone 1 to 2027-02-17, sets Alpha's size
// to 10 and Avery's allocation to 50 %, adds Kappa with its milestones and defers Iota. Proposals and saved
// views wait for the slices that build them. The staged mode ends in the same documents as the merged mode (`mode: 'merged'`,
// one pass of the final state): P10-AC-19. The clock after the load is `FIXTURE_NOW`.
import type { Db } from 'mongodb';
import { createIdFactory, ulidFor } from '@pp/schema';
import type { IdFactory, IdPrefix } from '@pp/schema';
import { assertDestructiveAllowed } from '../../apps/api/src/db/guard.ts';
import { createServices } from '../../apps/api/src/services/create-services.ts';
import { systemPrincipal } from '../../apps/api/src/services/system-context.ts';
import { ownerPrincipal } from '../../apps/api/src/services/context.ts';
import type { ChangeContext } from '../../apps/api/src/services/changes/change-set.ts';

export interface LoadOptions {
  target: string;
  uri: string;
  dbName: string;
  nodeEnv: string | undefined;
  clock?: () => Date;
  /** Skip the database work (used before any fixture exists). */
  dryRun?: boolean;
  /** `staged` (default, QA-203): stage 1, then the stage-2 re-plan; `merged`: the final state in one pass. */
  mode?: 'staged' | 'merged';
}

/** "Today" of the plan fixture is Friday 2026-12-04 (QA-206). */
export const FIXTURE_NOW = '2026-12-04T09:00:00.000Z';
/** The injected, monotonic clock of the staged mode (QA-203). */
export const STAGE_1_AT = '2026-12-01T09:00:00.000Z';
export const STAGE_2_AT = '2026-12-03T09:00:00.000Z';
export const REPLAN_REASON = 'Re-plan after vendor slip';
/** The projects the re-plan touches (QA-206 "Stage-2 re-plan"). */
const KAPPA = 'kappa-vendor-review';
const IOTA = 'iota-chat-pilot';

const COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100']; // `s1`..`s4` of the goal palette (UI-919)
const marker = (field: string): string => `INTERNAL-MARKER-${field}`;

/** `key` of a fixture entity: the name in lower case with dashes. */
const keyOf = (name: string): string => name.toLowerCase().replaceAll(' ', '-');

const PEOPLE = [
  { name: 'Avery', kind: 'team', company: 'Example Corp', capacity: [{ from: null, percent: 80, note: null }] },
  { name: 'Blake', kind: 'team', capacity: [{ from: null, percent: 80, note: null }] },
  { name: 'Casey', kind: 'team', capacity: [{ from: null, percent: 70, note: null }, { from: '2027-03-01', percent: 90, note: null }] },
  { name: 'Devon', kind: 'team', capacity: [{ from: null, percent: null, note: 'not agreed' }] },
  { name: 'New Hire', kind: 'placeholder', capacity: [{ from: '2027-03-01', percent: 100, note: null }] },
  { name: 'Riley', kind: 'stakeholder', capacity: [] },
  { name: 'Quinn', kind: 'consultant', company: 'Vendor Example Ltd', capacity: [] },
] as const;
const GOALS = ['Security first', 'Member experience', 'Operational efficiency', 'Platform health'] as const;
const GROUPS = ['Platform renewal', 'Data services'] as const;
const EVENTS = [
  { key: 'e1', name: 'Year-end change freeze', kind: 'freeze', start: '2026-12-21', finish: '2027-01-04', scope: 'all', blocksMilestones: true },
  { key: 'e3', name: 'Presidents Day', kind: 'holiday', start: '2027-02-15', finish: '2027-02-15', scope: 'all', blocksMilestones: false },
] as const;

// ---- slice 3: projects and attachments (QA-206) ------------------------------------------------------------------

interface FixtureProject {
  key: string;
  title: string;
  lifecycle: string;
  health?: string;
  type?: string; // OWN-D47
  rank: number | null;
  group?: (typeof GROUPS)[number];
  goals: (typeof GOALS)[number][];
  startDate?: string;
  finishDate?: string;
  sizeDays?: number;
  restricted?: boolean;
  summary?: string;
  /** Alpha and Beta carry the marker in every internal field (QA-206). */
  marked?: boolean;
  closure?: { date: string; outcome: string };
}

const PROJECTS: FixtureProject[] = [
  { key: 'alpha-upgrade', title: 'Alpha Upgrade', lifecycle: 'active', rank: 1, group: 'Platform renewal', goals: ['Security first', 'Platform health'], startDate: '2027-02-01', sizeDays: 10, marked: true, summary: 'Upgrade the Alpha platform to the supported release.' },
  { key: 'gamma-hand-over', title: 'Gamma Hand-over', lifecycle: 'active', rank: 2, goals: ['Member experience'], startDate: '2026-11-09', summary: 'Hand the Gamma service over to the support team.' },
  { key: 'beta-migration', title: 'Beta Migration', lifecycle: 'active', health: 'at-risk', rank: 3, group: 'Platform renewal', goals: ['Operational efficiency'], startDate: '2026-11-02', sizeDays: 30, marked: true, summary: 'Migrate the Beta data stores.' },
  { key: 'restricted-delta', title: 'Delta', lifecycle: 'active', rank: 4, goals: ['Security first'], startDate: '2026-11-02', restricted: true, summary: 'Records review with the unique word KESTREL.' },
  { key: 'epsilon-data-cleanse', title: 'Epsilon Data Cleanse', lifecycle: 'active', rank: 5, goals: ['Operational efficiency'], startDate: '2026-11-23', sizeDays: 7, summary: 'Clean the Epsilon reference data.' },
  { key: 'zeta-portal-refresh', title: 'Zeta Portal Refresh', lifecycle: 'proposed', rank: 6, group: 'Data services', goals: ['Member experience'], startDate: '2027-04-01', sizeDays: 40, summary: 'Refresh the Zeta member portal.' },
  { key: 'eta-reporting', title: 'Eta Reporting', lifecycle: 'paused', type: 'event', rank: 7, group: 'Data services', goals: ['Operational efficiency'], startDate: '2026-10-05', finishDate: '2027-09-30', summary: 'Reporting pilot window.' },
  { key: 'kappa-vendor-review', title: 'Kappa Vendor Review', lifecycle: 'active', rank: 9, goals: ['Platform health'], summary: 'Review the vendor shortlist.' },
  { key: 'restricted-sigma', title: 'Sigma', lifecycle: 'active', rank: 10, goals: ['Security first'], startDate: '2027-01-11', restricted: true, summary: 'A second restricted project.' },
  { key: 'theta-legacy-retire', title: 'Theta Legacy Retire', lifecycle: 'complete', rank: null, goals: ['Platform health'], startDate: '2026-06-01', sizeDays: 20, closure: { date: '2026-10-30', outcome: 'Retired.' }, summary: 'Retire the legacy platform.' },
  { key: 'iota-chat-pilot', title: 'Iota Chat Pilot', lifecycle: 'deferred', rank: null, goals: ['Member experience'], sizeDays: 12, closure: { date: '2026-11-02', outcome: 'Deferred to next year.' }, summary: 'Pilot a chat channel.' },
];

const ATTACHMENTS = [
  { project: 'alpha-upgrade', key: 'alpha-charter', title: 'Alpha charter', url: 'https://example.test/alpha/charter', kind: 'link', note: marker('note') },
  { project: 'alpha-upgrade', key: 'alpha-ticket', title: 'Upgrade ticket', url: 'https://jira.example.test/browse/ALPHA-1', kind: 'jira', note: null },
  { project: 'alpha-upgrade', key: 'alpha-wiki', title: 'Alpha design notes', url: 'Projects/Alpha Upgrade.md', kind: 'wiki', note: null },
  { project: 'beta-migration', key: 'beta-plan', title: 'Beta cutover plan', url: 'https://example.test/sharepoint/beta-plan', kind: 'sharepoint', note: marker('note') },
  { project: 'gamma-hand-over', key: 'gamma-pack', title: 'Hand-over pack', url: 'https://example.test/gamma/pack', kind: 'link', note: null },
] as const;
const E2_E4 = [
  { key: 'e2', name: 'Monthly patch cycle', kind: 'cycle', start: '2027-02-09', finish: '2027-02-12', scope: 'projects', blocksMilestones: false, projects: ['alpha-upgrade', 'beta-migration'] },
  { key: 'e4', name: 'Vendor audit window', kind: 'other', start: '2027-02-22', finish: '2027-02-26', scope: 'projects', blocksMilestones: true, projects: ['alpha-upgrade'] },
] as const;


// ---- slice 4: milestones, tasks, assignments, dependencies and external references (QA-206 children table) ---------------

interface FixtureMilestone {
  n?: number | undefined;
  kind?: 'milestone' | 'deadline';
  name: string;
  date: string;
  /** OWN-D37: a milestone is done or upcoming; it has no owner, no actual date and no date confirmation. */
  done?: boolean;
  deadlineType?: 'hard' | 'soft';
  refs?: { system: string; key: string; url?: string }[];
}
interface FixtureTask { name: string; days: number | null; status: 'not-started' | 'in-progress' | 'done'; milestone: number; done?: string; refs?: { system: string; key: string; url?: string }[] }
interface FixtureAssignment { person: string; pct: number | null; role: string }
interface FixtureDependency {
  type: string;
  title: string;
  owner?: string;
  needBy?: string;
  milestone?: number;
  target?: { project: string; milestone?: number };
  event?: string;
  status?: string;
  resolvedOn?: string;
}
interface FixtureChildren { milestones: FixtureMilestone[]; tasks: FixtureTask[]; assignments: FixtureAssignment[]; dependencies: FixtureDependency[] }

const CHILDREN: Record<string, FixtureChildren> = {
  'alpha-upgrade': {
    milestones: [
      { n: 1, name: 'Design approved', date: '2027-02-17', refs: [{ system: 'jira', key: 'ALPHA-110' }] },
      { n: 2, name: 'Go-live', date: '2027-02-24' },
      { kind: 'deadline', name: 'Vendor support ends', date: '2027-03-31', deadlineType: 'hard' },
    ],
    tasks: [],
    assignments: [{ person: 'Avery', pct: 50, role: 'Lead' }, { person: 'Blake', pct: 20, role: 'Developer' }, { person: 'Devon', pct: null, role: 'Tester' }],
    dependencies: [
      { type: 'vendor', title: 'Vendor licence key', owner: 'Quinn', needBy: '2027-01-15' },
      { type: 'event', title: 'Year-end change freeze', event: 'e1' },
      { type: 'decision', title: 'Choose hosting option', owner: 'Riley', needBy: '2026-12-18', milestone: 1 },
    ],
  },
  'gamma-hand-over': {
    milestones: [
      { n: 1, name: 'Hand-over pack', date: '2026-11-20', done: true },
      { n: 2, name: 'Training complete', date: '2026-11-27' },
      { n: 3, name: 'Support readiness', date: '2027-01-29' },
      { kind: 'deadline', name: 'Training contract ends', date: '2027-01-22', deadlineType: 'hard' },
    ],
    tasks: [
      { name: 'Pack review', days: 2, status: 'done', milestone: 1, done: '2026-11-18' },
      { name: 'Training sessions', days: 6, status: 'in-progress', milestone: 2 },
      { name: 'Readiness checks', days: 4, status: 'not-started', milestone: 3 },
    ],
    assignments: [{ person: 'Casey', pct: 30, role: 'Lead' }, { person: 'Blake', pct: 40, role: 'Adviser' }],
    dependencies: [
      { type: 'staffing', title: 'Backfill for Devon' },
      { type: 'blocker', title: 'Training room booking', status: 'resolved', resolvedOn: '2026-11-20' },
      { type: 'blocker', title: 'Trainer availability', owner: 'Riley', needBy: '2026-12-11', milestone: 2 },
    ],
  },
  'beta-migration': {
    milestones: [
      { n: 1, name: 'Data mapping signed off', date: '2026-12-18' },
      { n: 2, name: 'Cutover rehearsal', date: '2027-02-18' },
      { n: 3, name: 'Hand-over', date: '2027-02-26' },
      { kind: 'deadline', name: 'Pilot sign-off', date: '2027-02-19', deadlineType: 'soft' },
    ],
    tasks: [
      { name: 'Kickoff', days: 2, status: 'done', milestone: 1, done: '2026-11-06' },
      { name: 'Data profiling', days: 4, status: 'not-started', milestone: 1 },
      { name: 'Mapping workshop', days: 6, status: 'in-progress', milestone: 1 },
      { name: 'Vendor sign-off', days: null, status: 'not-started', milestone: 1 },
      { name: 'Extract scripts', days: 10, status: 'in-progress', milestone: 2, refs: [{ system: 'jira', key: 'BETA-220', url: 'https://jira.example.test/browse/BETA-220' }] },
      { name: 'Post-freeze smoke test', days: 2, status: 'not-started', milestone: 2 },
      { name: 'Cutover rehearsal run', days: 4, status: 'not-started', milestone: 2 },
    ],
    assignments: [{ person: 'Casey', pct: 40, role: 'Developer' }, { person: 'Devon', pct: 30, role: 'Analyst' }, { person: 'Avery', pct: null, role: 'Reviewer' }],
    dependencies: [
      { type: 'project', title: 'Alpha Upgrade milestone 1', needBy: '2027-02-15', milestone: 2, target: { project: 'alpha-upgrade', milestone: 1 } },
      { type: 'vendor', title: 'Vendor licence key', owner: 'Quinn', needBy: '2026-12-01' },
      { type: 'event', title: 'Year-end change freeze', event: 'e1' },
      { type: 'task', title: 'Sign-off wait', status: 'superseded' },
    ],
  },
  'restricted-delta': {
    milestones: [{ n: 1, name: 'Review complete', date: '2027-01-29' }],
    tasks: [{ name: 'Records sampling', days: 5, status: 'in-progress', milestone: 1 }],
    assignments: [{ person: 'Blake', pct: 70, role: 'Lead' }, { person: 'Casey', pct: 20, role: 'Analyst' }],
    dependencies: [],
  },
  'epsilon-data-cleanse': {
    milestones: [{ n: 1, name: 'Rules agreed', date: '2026-12-30' }, { n: 2, name: 'Weekend load window', date: '2027-05-08' }],
    tasks: [],
    assignments: [{ person: 'Devon', pct: 25, role: 'Lead' }],
    dependencies: [
      { type: 'project', title: 'Gamma Hand-over milestone 3', needBy: '2027-02-01', target: { project: 'gamma-hand-over', milestone: 3 } },
      { type: 'project', title: 'Gamma Hand-over', status: 'resolved', resolvedOn: '2026-11-30', target: { project: 'gamma-hand-over' } },
    ],
  },
  'zeta-portal-refresh': {
    milestones: [{ n: 1, name: 'Portal design', date: '2027-06-30' }],
    tasks: [],
    assignments: [],
    dependencies: [{ type: 'project', title: 'Alpha Upgrade milestone 1', needBy: '2027-04-01', target: { project: 'alpha-upgrade', milestone: 1 } }],
  },
  'eta-reporting': {
    milestones: [{ n: 1, name: 'Pilot dashboards', date: '2027-05-28' }],
    tasks: [],
    assignments: [{ person: 'New Hire', pct: 20, role: 'Analyst' }],
    dependencies: [
      { type: 'project', title: 'Delta', target: { project: 'restricted-delta' } },
      { type: 'decision', title: 'Reporting platform choice', owner: 'Riley', status: 'conflict' },
    ],
  },
  'kappa-vendor-review': {
    milestones: [{ n: 1, name: 'Vendor shortlist', date: '2027-06-01' }, { kind: 'deadline', name: 'Vendor decision', date: '2027-06-01', deadlineType: 'soft' }],
    tasks: [], assignments: [], dependencies: [],
  },
  'restricted-sigma': { milestones: [{ n: 1, name: 'Review start', date: '2027-03-31' }], tasks: [], assignments: [], dependencies: [] },
  'theta-legacy-retire': {
    milestones: [{ n: 1, name: 'Retirement plan approved', date: '2026-08-14', done: true }, { n: 2, name: 'Platform retired', date: '2026-10-30', done: true }],
    tasks: [], assignments: [], dependencies: [],
  },
};
/** Project references (system, key, url): Alpha, Beta (two, one with a url) and Theta; milestone and task references sit in `CHILDREN`. */
/** OWN-D44: a project holds one Jira epic key (the fixture's projects had reference lists before; Beta's Confluence link is gone with them). */
const PROJECT_EPICS: Record<string, string> = { 'alpha-upgrade': 'ALPHA-101', 'beta-migration': 'BETA-201', 'theta-legacy-retire': 'THETA-9' };

/** Hands out the planned ids by prefix, in order; anything else (change sets, audit records) gets an ordinary id. */
function plannedIds(planned: Partial<Record<IdPrefix, string[]>>, clock: () => Date): IdFactory {
  const ordinary = createIdFactory(() => clock().getTime());
  return { ulid: ordinary.ulid, next: (prefix) => planned[prefix]?.shift() ?? ordinary.next(prefix) };
}

/** The stage-1 plan (QA-203): the project list and children as they stood before the re-plan; the merged mode loads `PROJECTS` and `CHILDREN` as they are. */
function stageOne(): { projects: FixtureProject[]; children: Record<string, FixtureChildren> } {
  const projects = PROJECTS.filter((project) => project.key !== KAPPA).map((project): FixtureProject => {
    if (project.key === 'alpha-upgrade') return { ...project, sizeDays: 8 };
    if (project.key === IOTA) {
      const { closure: _closure, ...rest } = project;
      void _closure;
      return { ...rest, lifecycle: 'active', rank: null }; // OWN-D24: deferring no longer clears a rank, so Iota never holds one
    }
    return project;
  });
  const children: Record<string, FixtureChildren> = { ...CHILDREN };
  delete children[KAPPA];
  const alpha = CHILDREN['alpha-upgrade'] as FixtureChildren;
  children['alpha-upgrade'] = {
    ...alpha,
    milestones: alpha.milestones.map((m) => (m.n === 1 ? { ...m, date: '2027-02-10' } : m)),
    assignments: alpha.assignments.map((a) => (a.person === 'Avery' ? { ...a, pct: 40 } : a)),
  };
  return { projects, children };
}

export async function loadFixture(db: Db | null, options: LoadOptions): Promise<Record<string, number>> {
  assertDestructiveAllowed({ command: 'loadFixture', nodeEnv: options.nodeEnv, uri: options.uri, dbName: options.dbName });
  if (options.dryRun || db === null) return {};
  const staged = (options.mode ?? 'staged') === 'staged';
  // staged: a clock the stages advance; merged: the one fixed clock of the final state
  let stageAt = new Date(STAGE_1_AT);
  const clock = staged ? () => new Date(stageAt.getTime()) : (options.clock ?? (() => new Date(FIXTURE_NOW)));
  const today = (): string => clock().toISOString().slice(0, 10);
  const { projects: PROJECT_LIST, children: CHILDREN_OF } = staged ? stageOne() : { projects: PROJECTS, children: CHILDREN };
  const planned: Partial<Record<IdPrefix, string[]>> = {};
  const services = createServices({ db, clock: { now: clock }, config: { nodeEnv: 'test' }, ids: plannedIds(planned, clock) });
  const principal = systemPrincipal('system');
  const ctx: ChangeContext = { access: principal.access, actor: principal.actor, channel: 'system', requestId: `req_${ulidFor('chs', `fixture:${options.target}`, 0).slice(4)}` };

  if ((await db.collection('people').countDocuments({})) > 0 || (await db.collection('goals').countDocuments({})) > 0) {
    throw new Error('loadFixture loads into an empty database; run `pnpm seed --reset`');
  }
  const create = async (entity: string, prefix: IdPrefix, rows: { key: string; data: Record<string, unknown> }[]): Promise<string[]> => {
    const ids = rows.map((row) => ulidFor(prefix, row.key, 0));
    planned[prefix] = [...ids];
    await services.changes.apply(ctx, { operations: rows.map((row) => ({ op: 'create' as const, entity, data: row.data })), reason: `Fixture: ${entity}` });
    planned[prefix] = [];
    return ids;
  };

  const peopleIds = await create('people', 'per', PEOPLE.map((person) => ({ key: keyOf(person.name), data: { ...person, capacity: [...person.capacity] } })));
  const goalIds = await create('goals', 'gol', GOALS.map((name, index) => ({ key: keyOf(name), data: { name, color: COLORS[index], sortOrder: index } })));
  const groupIds = await create('groups', 'grp', GROUPS.map((name) => ({ key: keyOf(name), data: { name } })));
  await create('events', 'evt', EVENTS.map(({ key, ...data }) => ({ key, data })));

  // slice 3: the projects, with their ranks as given (the gap at 8 survives, DM-756), then the two closures
  const projectData = (project: FixtureProject): Record<string, unknown> => ({
    key: project.key,
    title: project.title,
    summary: project.summary,
    lifecycle: project.closure ? 'active' : project.lifecycle,
    health: project.health ?? 'on-track',
    type: project.type ?? 'work',
    rank: project.rank ?? null,
    goalIds: project.goals.map((name) => goalIds[GOALS.indexOf(name)]),
    groupId: project.group ? groupIds[GROUPS.indexOf(project.group)] : null,
    startDate: project.startDate ?? null,
    finishDate: project.finishDate ?? null,
    sizeDays: project.sizeDays ?? null,
    brief: project.summary ?? null,
    ...(project.marked ? { healthNote: marker('healthNote') } : {}),
    ...(project.restricted ? { visibility: 'restricted', restrictedTo: [] } : {}),
  });
  const idOfProject = (key: string): string => ulidFor('prj', key, 0);
  const projectIds = await create('projects', 'prj', PROJECT_LIST.map((project) => ({ key: project.key, data: projectData(project) })));

  // slice 4: the children of QA-206, then the project references; Theta's children and reference come before its closure
  const personId = (name: string): string => peopleIds[PEOPLE.findIndex((person) => person.name === name)] as string;
  const mileKey = (project: string, m: FixtureMilestone, index: number): string => (m.n ? `${project}#${m.n}` : `${project}#${m.kind ?? 'milestone'}-${index}`);
  const mileId = (project: string, n: number): string => ulidFor('mil', `${project}#${n}`, 0);
  const sorted = PROJECT_LIST.map((project) => ({ project, children: CHILDREN_OF[project.key] ?? { milestones: [], tasks: [], assignments: [], dependencies: [] } }));
  const refsOf = (refs: { system: string; key: string; url?: string | null }[] | undefined) => (refs ?? []).map((ref) => ({ system: ref.system, key: ref.key, url: ref.url ?? null, note: null }));
  const milestoneData = (project: FixtureProject, m: FixtureMilestone, projectId: string): Record<string, unknown> => ({
    projectId, kind: m.kind ?? 'milestone', name: m.name, date: m.date,
    ...(m.deadlineType ? { deadlineType: m.deadlineType } : {}),
    ...(m.done ? { status: 'done' } : {}), ...(m.refs ? { externalRefs: refsOf(m.refs) } : {}),
  });
  await create('milestones', 'mil', sorted.flatMap(({ project, children }) => children.milestones.map((m, index) => ({ key: mileKey(project.key, m, index), data: milestoneData(project, m, idOfProject(project.key)) }))));
  await create('tasks', 'tsk', sorted.flatMap(({ project, children }) => children.tasks.map((t) => ({
    key: `${project.key}/${t.name}`,
    data: {
      projectId: idOfProject(project.key), name: t.name, effortDays: t.days, status: t.status, milestoneId: mileId(project.key, t.milestone),
      ...(t.done ? { actualFinish: t.done } : {}), ...(t.refs ? { externalRefs: refsOf(t.refs) } : {}),
    },
  }))));
  await create('assignments', 'asg', sorted.flatMap(({ project, children }) => children.assignments.map((a) => ({
    key: `${project.key}/${a.person}`,
    data: {
      projectId: idOfProject(project.key), personId: personId(a.person), allocationPercent: a.pct, role: a.role,
    },
  }))));
  await create('dependencies', 'dep', sorted.flatMap(({ project, children }) => children.dependencies.map((d) => ({
    key: `${project.key}/${d.title}`,
    data: {
      projectId: idOfProject(project.key), type: d.type, title: d.title, ...(d.owner ? { ownerId: personId(d.owner) } : {}), ...(d.needBy ? { needBy: d.needBy } : {}),
      ...(d.milestone ? { milestoneId: mileId(project.key, d.milestone) } : {}),
      ...(d.target ? { target: { projectId: idOfProject(d.target.project), milestoneId: d.target.milestone ? mileId(d.target.project, d.target.milestone) : null } } : {}),
      ...(d.event ? { eventId: ulidFor('evt', d.event, 0) } : {}), ...(d.status ? { status: d.status } : {}), ...(d.resolvedOn ? { resolvedOn: d.resolvedOn } : {}),
    },
  }))));
  const versionOf = async (key: string): Promise<number> => ((await db.collection('projects').findOne({ _id: idOfProject(key) as never })) as unknown as { version: number }).version;
  const refOps = [];
  for (const [key, epic] of Object.entries(PROJECT_EPICS)) refOps.push({ op: 'update' as const, entity: 'projects', id: idOfProject(key), expectedVersion: await versionOf(key), data: { epic } });
  await services.changes.apply(ctx, { operations: refOps, reason: 'Fixture: external references' });

  const closing = PROJECT_LIST.filter((project) => project.closure);
  const closeOps = [];
  for (const project of closing) {
    closeOps.push({ op: 'update' as const, entity: 'projects', id: idOfProject(project.key), expectedVersion: await versionOf(project.key), data: { lifecycle: project.lifecycle, closure: project.closure } });
  }
  await services.changes.apply(ctx, { operations: closeOps, reason: 'Fixture: closed projects' });
  await create('attachments', 'att', ATTACHMENTS.map(({ project, key, ...data }) => ({ key, data: { ...data, projectId: idOfProject(project) } })));
  await create('events', 'evt', E2_E4.map(({ key, projects, ...data }) => ({ key, data: { ...data, projectIds: projects.map(idOfProject) } })));

  const settings = await services.settings.get({ ...ctx, today: today() });
  await services.settings.update(
    { ...ctx, today: today() },
    { ifMatch: settings.etag, reason: 'Fixture: settings', patch: { horizonNotes: [{ month: '2027-10', note: 'Not yet planned' }], jiraBaseUrl: 'https://jira.example.test', peopleOrder: peopleIds.slice(0, 4) } },
  );

  if (staged) {
    // stage 2: one change set, the owner user as actor, on the seeding channel (DM-756 lets it supply Kappa's explicit rank)
    stageAt = new Date(STAGE_2_AT);
    const owner = ownerPrincipal('ui', 'Owner');
    const replanCtx: ChangeContext = { access: principal.access, actor: owner.actor, channel: 'system', requestId: `req_${ulidFor('chs', `fixture:${options.target}:stage2`, 0).slice(4)}` };
    const kappa = PROJECTS.find((project) => project.key === KAPPA) as FixtureProject;
    const iota = PROJECTS.find((project) => project.key === IOTA) as FixtureProject;
    const kappaChildren = CHILDREN[KAPPA] as FixtureChildren;
    const kappaMilestones = kappaChildren.milestones.map((m, index) => ({ key: mileKey(KAPPA, m, index), m }));
    const idAt = async (collection: string, id: string): Promise<number> => ((await db.collection(collection).findOne({ _id: id as never })) as unknown as { version: number }).version;
    const averyId = ulidFor('asg', 'alpha-upgrade/Avery', 0);
    planned.prj = [idOfProject(KAPPA)];
    planned.mil = kappaMilestones.map((entry) => ulidFor('mil', entry.key, 0));
    await services.changes.apply(replanCtx, {
      reason: REPLAN_REASON,
      operations: [
        { op: 'update', entity: 'milestones', id: mileId('alpha-upgrade', 1), expectedVersion: await idAt('milestones', mileId('alpha-upgrade', 1)), data: { date: '2027-02-17' } },
        { op: 'update', entity: 'projects', id: idOfProject('alpha-upgrade'), expectedVersion: await versionOf('alpha-upgrade'), data: { sizeDays: 10 } },
        { op: 'update', entity: 'assignments', id: averyId, expectedVersion: await idAt('assignments', averyId), data: { allocationPercent: 50 } },
        { op: 'create', entity: 'projects', tempId: 'kappa', data: projectData(kappa) },
        ...kappaChildren.milestones.map((m) => ({ op: 'create' as const, entity: 'milestones', data: milestoneData(kappa, m, '@kappa') })),
        { op: 'update', entity: 'projects', id: idOfProject(IOTA), expectedVersion: await versionOf(IOTA), data: { lifecycle: iota.lifecycle, closure: iota.closure } },
      ],
    });
    planned.prj = [];
    planned.mil = [];
  }

  stageAt = new Date(FIXTURE_NOW);

  const all = Object.values(CHILDREN);
  const refCount = Object.keys(PROJECT_EPICS).length + all.flatMap((c) => c.milestones.flatMap((m) => m.refs ?? [])).length + all.flatMap((c) => c.tasks.flatMap((t) => t.refs ?? [])).length;
  void projectIds;
  return {
    settings: 1, people: PEOPLE.length, goals: GOALS.length, groups: GROUPS.length, events: EVENTS.length + E2_E4.length, projects: PROJECTS.length, attachments: ATTACHMENTS.length,
    milestones: all.reduce((n, c) => n + c.milestones.length, 0), tasks: all.reduce((n, c) => n + c.tasks.length, 0), assignments: all.reduce((n, c) => n + c.assignments.length, 0),
    dependencies: all.reduce((n, c) => n + c.dependencies.length, 0), externalRefs: refCount,
  };
}
