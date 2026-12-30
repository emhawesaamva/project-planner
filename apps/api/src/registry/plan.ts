// P5c: the thirteen Release 1 `plan.*` read models (API section 4). Handlers shape input and output only; the plan service loads one
// snapshot and the engine calculates (CV-03), and `plan.finishBy` (R3-ASSIST, OWN-D145; `plan.deadlineFit` in API section 4); `plan.explain` and
// `plan.variance` are withdrawn (OWN-D138, OWN-D121). MCP bindings arrive with P12 (`mcp: null`).
import { z } from 'zod';
import { PerId, PlanDate } from '@pp/schema';
import {
  DependencyTrackerView, FinishByView, GoalsView, HealthView, LoadView, PlanEventsView, PlanPersonView, PlanProjectView, PlanProjectsView, PlanSummaryView, QuartersView, RoadmapView, ScheduleNotesView, SizingView } from '@pp/schema/plan';
import { defineOperation } from './types.ts';
import type { OpContext, OperationDef } from './types.ts';
import type { PlanReadContext } from '../services/plan/index.ts';
import { base } from './reference.ts';

const read = (ctx: OpContext): PlanReadContext => ({ access: ctx.access, actor: ctx.actor, today: ctx.today, asOf: ctx.asOf ?? null, audience: ctx.audience });

const YM = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'a month, YYYY-MM');
const Bool = z.enum(['true', 'false']);
const shared = {
  audience: z.enum(['internal', 'presentation']).optional(),
  asOf: PlanDate.optional(),
  compact: Bool.optional(),
};
const range = { from: YM.optional(), to: YM.optional() };
const variant = { variant: z.enum(['low', 'mid', 'high']).optional() };
const fields = { fields: z.string().max(500).optional() };
const text = z.string().min(1).max(500);
const filterList = z.string().min(1).max(2000);
const FILTERS = { goal: filterList.optional(), person: filterList.optional(), group: filterList.optional(), lifecycle: filterList.optional(), q: text.optional() };
const projectRefPath = z.strictObject({ projectRef: z.string().min(1).max(128) });

const PROJECT_ID = 'prj_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const PERSON_ID = 'per_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const META = { today: '2026-12-04', asOf: null, audience: 'internal', generatedAt: '2026-12-04T09:30:00.000Z', engineVersion: '1.0.0' };
const SCHEDULE = {
  start: '2027-01-04', finish: '2027-02-26', finishSource: 'calculated', state: 'scheduled', missing: [], driver: 'effort', effortFinish: '2027-02-26', lastMilestoneDate: null, lastMilestoneId: null, lastWaitEnd: null, waitDays: 0,
  anchor: '2027-01-04', sizeDays: 12, sizeSource: 'tasks', sizeBand: 'S', remainingDays: 12, doneDays: 0, ratePerDay: 0.56, durationWorkingDays: 38, governingDeadline: null,
};
const MONTH = { ym: '2026-12', index: 24323, label: 'Dec 26', start: '2026-12-01', end: '2026-12-31', weekdays: 22, fiscalYear: 2027, fiscalQuarter: 1, fiscalLabel: 'Q1 FY2027' };
const example = (data: unknown, extra: Record<string, unknown> = {}) => [{ name: 'ok', response: { data, meta: { ...META, ...extra } } }];

const MODEL_NOTE = ' Every `plan.*` response is `{data, meta}` with `meta.today`, `asOf`, `audience`, `generatedAt` and `engineVersion` (API-094); one database snapshot serves the whole response (API-106); a parameter the model does not use is 422 `unknown_parameter` (API-085). `asOf` is for owners and planners (403 otherwise).';

const model = (def: Omit<OperationDef, 'area' | 'mcp' | 'planWrite' | 'audience' | 'asOf' | 'since' | 'outputKind' | 'mutating' | 'rateLimit' | 'authz' | 'audit' | 'idempotency' | 'concurrency' | 'problemStatuses'> & { problemStatuses?: number[]; rateLimit?: OperationDef['rateLimit'] }): OperationDef =>
  defineOperation({
    ...base({ area: 'plan', read: true, entities: [] }),
    audience: 'redacts',
    asOf: true,
    concurrency: 'none',
    ...def,
    problemStatuses: def.problemStatuses ?? [422],
  } as OperationDef);

export const planSummary = model({
  name: 'plan.summary', summary: 'The plan summary (counts, order, gaps, load, tracker, health)',
  description: `The "sync plan" report: counts, the plan order with each project's schedule, gaps, load, the dependency tracker, schedule notes, health and standing warnings. Who is over-allocated (\`overAllocated\`, \`load.overAllocatedPeople\`) is of every month in which anyone has load, as in the notes and the health check, unless \`from\` or \`to\` is given; \`load.months\`, \`team\` and \`peakTeamWork\` are of the window. Counts, order, gaps, notes and health omit restricted projects; load still counts their work (API-097).${MODEL_NOTE}`,
  input: { query: z.strictObject({ ...range, ...variant, ...fields, ...shared }) }, output: PlanSummaryView,
  rest: { method: 'GET', path: '/plan/summary', successStatus: 200 },
  examples: example({
    version: '1.0.0',
    counts: {
      projectsInPlan: 1, byLifecycle: { proposed: 0, active: 1, paused: 0 }, byHealth: { 'on-track': 1, 'at-risk': 0, 'off-track': 0 }, schedules: { scheduled: 1, unscheduled: 0, beyondHorizon: 0 },
      notInPlan: { complete: 0, deferred: 0, cancelled: 0 }, people: { team: 1, placeholder: 0 }, milestones: { total: 0, upcoming: 0, done: 0, deadlines: 0, withoutDate: 0 },
      tasks: { total: 0, notStarted: 0, inProgress: 0, done: 0, unsized: 0 }, assignments: { total: 1, withAllocation: 1, noAllocation: 0 }, datedItems: 0,
    },
    order: [{ rank: 1, projectId: PROJECT_ID, version: 1, key: 'alpha-upgrade', title: 'Alpha Upgrade', type: 'work', groupId: null, groupName: null, schedule: SCHEDULE }], groups: [],
    gaps: { noOneAssigned: [], noTasks: [], noEpic: [] },
    load: { months: ['2026-12'], team: [10], overAllocatedPeople: [], peakTeamWork: { ym: '2026-12', workDays: 10 } },
    dependencies: { rows: 0, open: 0, overdue: 0, soon: 0, later: 0, nodate: 0, done: 0, noOwner: 0, soonDays: 14, soonUntil: '2026-12-18', overdueGroups: [], soonGroups: [] },
    scheduleNotes: { count: 0, byCode: {} }, health: { ok: true, counts: { warning: 0, info: 0 }, checks: [] }, warnings: [], overdueMilestones: 0, overAllocated: { people: 0, months: 0 },
    feedCursor: 'fc_0', window: { from: '2026-12-01', to: '2027-11-30', firstMonthLabel: 'Dec 26', lastMonthLabel: 'Nov 27' },
  }),
  handler: async (ctx, input) => ({ ...(await ctx.services.plan.summary(read(ctx), input.query)) }),
});

export const planRoadmap = model({
  name: 'plan.roadmap', summary: 'The roadmap: everything the Gantt needs',
  description: `Rows in BR-ORDER then BR-FOLLOWS with group heading rows, each project with its schedule, geometry in percent of the window, milestones, deadlines, open dependencies and schedule notes (API-098). A milestone with \`date\` null is placed at its \`plannedDate\` (OWN-D80). \`include\` (comma list of milestones, keyDates, deadlines, events, notes, dependencies, people), \`detailProjects\` and \`projectId\` (at most 20 project references each) narrow the response; filters are applied to the output and never change what the engine calculates (API-096).${MODEL_NOTE}`,
  input: { query: z.strictObject({ ...range, ...FILTERS, include: z.string().max(200).optional(), detailProjects: z.string().max(3000).optional(), projectId: z.string().max(3000).optional(), ...fields, ...shared }) }, output: RoadmapView,
  rest: { method: 'GET', path: '/plan/roadmap', successStatus: 200 },
  examples: example({ today: '2026-12-04', months: [MONTH], rows: [], events: [] }, { window: { from: '2026-12-01', to: '2026-12-31', months: [MONTH] } }),
  handler: async (ctx, input) => ({ ...(await ctx.services.plan.roadmap(read(ctx), input.query)) }),
});

export const planLoad = model({
  name: 'plan.load', summary: 'The load model: allocation per person and month',
  description: `A cell is what a person's allocations claim in the month, in percent (BR-LOAD): each allocation times the working days it is worked on, divided by the working days of the month on which the person is available (capacity above 0; \`availableWeekdays\` of a contribution). A day at any other capacity counts whole, so the figure is not weighted by capacity; a month with no available day is 0. \`band\` and \`qBand\` name the colour range of a cell, from the five thresholds in \`bands\` (\`none\`, \`light\`, \`under\`, \`full\`, \`heavy\`, \`over\`, \`critical\`; BR-LOAD-9); over-allocated is \`over\` and \`qOver\` (above 110.05), not the band. With a filter that leaves projects out (\`goal\`, \`group\`, \`lifecycle\`, \`q\`) the figures count the kept projects only, while the bands, \`over\`, \`qOver\`, \`overMonths\` and \`overAllocated\` stay those of the person's whole load, which \`allocatedAll\` then gives per month. A person of kind \`project-manager\` is not measured: every \`band\` and \`qBand\` is \`light\` and no \`over\` is true, while the figures, the work and \`team\` count as for everyone. A stakeholder has no capacity: no row, no work and no part of \`team\`. \`person\` restricts rows only; \`team\` still sums every row of the kept projects (API-099). \`detail=matrix\` omits the contributions and the cell strings; \`kinds\` filters person rows by kind. Restricted work is summed into one contribution per cell, labelled "Restricted project" ("Other work" under the presentation audience).${MODEL_NOTE}`,
  input: { query: z.strictObject({ ...range, ...variant, ...FILTERS, detail: z.enum(['cells', 'matrix']).optional(), kinds: z.string().max(200).optional(), ...fields, ...shared }) }, output: LoadView,
  rest: { method: 'GET', path: '/plan/load', successStatus: 200 },
  examples: example({ months: [MONTH], variant: 'mid', bands: [0.75, 0.9, 1.1, 1.3, 1.5], rows: [], team: [0], teamAvailableDays: [0], overAllocated: [], contributions: [], quarters: [], teamQ: [], unownedProjectIds: [] }, { variant: 'mid' }),
  handler: async (ctx, input) => ({ ...(await ctx.services.plan.load(read(ctx), input.query)) }),
});

export const planQuarters = model({
  name: 'plan.quarters', summary: 'Projects by fiscal quarter',
  description: `Per fiscal quarter of the range, the projects active in it in BR-ORDER with their status in the quarter, team, size text and the milestone, deadline and ask items (BR-FISCAL, API-100). A project with no start date is in no quarter: it is listed once in \`noStart\`, whatever the range, with what its schedule misses and no dates. Restricted projects are omitted.${MODEL_NOTE}`,
  input: { query: z.strictObject({ ...range, ...FILTERS, ...shared }) }, output: QuartersView,
  rest: { method: 'GET', path: '/plan/quarters', successStatus: 200 },
  examples: example({ quarters: [], noStart: [], tail: { projectsContinuingPastLastQuarter: 0 } }),
  handler: async (ctx, input) => ({ ...(await ctx.services.plan.quarters(read(ctx), input.query)) }),
});

export const planDependencyTracker = model({
  name: 'plan.dependencyTracker', summary: 'The dependency tracker',
  description: `Open and conflicting dependencies grouped by what is needed and by when (BR-DEPTRACK, API-101). Row notes are calculated before filtering; the group counts are recomputed from the kept groups. \`type\` and \`state\` (overdue, soon, later, nodate, done) narrow the groups.${MODEL_NOTE}`,
  input: { query: z.strictObject({ goal: filterList.optional(), person: filterList.optional(), type: z.string().max(200).optional(), state: z.string().max(200).optional(), projectId: z.string().max(3000).optional(), ...fields, ...shared }) }, output: DependencyTrackerView,
  rest: { method: 'GET', path: '/plan/dependency-tracker', successStatus: 200 },
  examples: example({ today: '2026-12-04', soonUntil: '2026-12-18', groups: [], counts: { rows: 0, open: 0, overdue: 0, soon: 0, later: 0, nodate: 0, done: 0, noOwner: 0 } }),
  handler: async (ctx, input) => ({ ...(await ctx.services.plan.dependencyTracker(read(ctx), input.query)) }),
});

export const planEvents = model({
  name: 'plan.events', summary: 'Dated items of the plan',
  description: `The \`extractEvents\` list: deadlines, milestones, calendar windows, asks, starts and ends in the range (a milestone with no entered date at its planned date, \`calculated\` true; OWN-D80), each with \`refType\`, \`refId\` and \`refVersion\` (API-102). \`types\` narrows the list.${MODEL_NOTE}`,
  input: { query: z.strictObject({ ...range, ...FILTERS, types: z.string().max(200).optional(), ...shared }) }, output: PlanEventsView,
  rest: { method: 'GET', path: '/plan/events', successStatus: 200 },
  examples: example([]),
  handler: async (ctx, input) => ({ ...(await ctx.services.plan.events(read(ctx), input.query)) }),
});

export const planScheduleNotes = model({
  name: 'plan.scheduleNotes', summary: 'Schedule notes',
  description: `The schedule notes of BR-SCHEDNOTES in the engine's order, each with a stable \`key\`, its entity (milestone, project or person) with id and version, and the counts by code (API-103). \`person.over_allocated\` covers every month in which anyone has load. \`limit\` (1 to 500, default 200) and \`cursor\` page the notes; the counts cover every note of the filter.${MODEL_NOTE}`,
  input: { query: z.strictObject({ projectId: z.string().max(3000).optional(), code: z.string().max(500).optional(), person: filterList.optional(), goal: filterList.optional(), group: filterList.optional(), limit: z.string().regex(/^\d{1,3}$/).optional(), cursor: z.string().max(200).optional(), ...shared }) }, output: ScheduleNotesView,
  rest: { method: 'GET', path: '/plan/schedule-notes', successStatus: 200 },
  examples: [{ name: 'ok', response: { data: { counts: { total: 0, byCode: {} }, notes: [] }, meta: META, page: { limit: 200, nextCursor: null, hasMore: false } } }],
  handler: async (ctx, input) => ({ ...(await ctx.services.plan.scheduleNotes(read(ctx), input.query)) }),
});

export const planHealth = model({
  name: 'plan.health', summary: 'The plan health report',
  description: `The checks of BR-HEALTH in their fixed order, each with its findings; with no \`from\` and \`to\` the load check reads every month in which anyone has load (\`window\` of the answer says which); \`check\` narrows them and \`itemsPerCheck\` (1 to 200) cuts each list and adds \`findingCount\` and \`truncated\` (API-104). Info findings never make \`ok\` false.${MODEL_NOTE}`,
  input: { query: z.strictObject({ check: z.string().max(300).optional(), projectId: z.string().max(3000).optional(), ...range, itemsPerCheck: z.string().regex(/^\d{1,3}$/).optional(), ...shared }) }, output: HealthView,
  rest: { method: 'GET', path: '/plan/health', successStatus: 200 },
  examples: example({ today: '2026-12-04', window: { from: '2026-12-01', to: '2027-11-30' }, checks: [], counts: { warning: 0, info: 0 }, ok: true }),
  handler: async (ctx, input) => ({ ...(await ctx.services.plan.health(read(ctx), input.query)) }),
});

export const planSizing = model({
  name: 'plan.sizing', summary: 'The size and finish breakdown of one project',
  description: `BR-SIZE: where a project's size, rate and End date come from. Read-only: it writes nothing. A project that cannot be scheduled is not an error: the breakdown is returned with \`missing\` filled and \`schedule.state = 'unscheduled'\`; a deferred or cancelled project returns \`schedule: null\` (API-174). \`milestones\` lists the project's milestones in number order with \`taskEnd\`: the working day the tasks that lead to each finish at the project's rate, milestone by milestone, done tasks left out (null when it cannot be placed or has no open task; OWN-D62), and \`plannedDate\`, the forecast a milestone with \`date\` null is read at: \`taskEnd\`; when its tasks are all done, the latest \`actualFinish\` entered on them, else the first working day from today or the start; with no task, the date of the milestone before it. It moves with the End date (OWN-D95). Unknown, deleted or hidden projects are 404.${MODEL_NOTE}`,
  input: { path: projectRefPath, query: z.strictObject({ ...shared }) }, output: SizingView,
  rest: { method: 'GET', path: '/plan/sizing/{projectRef}', successStatus: 200 },
  rateLimit: 'heavy', // SEC-210, API-080
  problemStatuses: [404, 422],
  examples: example({
    projectId: PROJECT_ID, projectVersion: 1, type: 'work', lifecycle: 'active', closure: null, schedule: SCHEDULE, referenceDay: '2027-01-04', rateChangesOn: null, enteredSizeDays: 10, enteredRemainingDays: null, remainingAsOf: null, taskSum: 12,
    tasks: [], assignments: [], waits: [], missing: [], bands: [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }],
    milestones: [{ milestoneId: 'mil_01JD5K8Q2M7R4T9W3XAB6C0DEF', milestoneVersion: 1, number: 1, name: 'Test environment upgraded', date: '2027-02-19', status: 'upcoming', taskEnd: '2027-02-12', plannedDate: '2027-02-12' }],
  }),
  handler: async (ctx, input) => ({ ...(await ctx.services.plan.sizing(read(ctx), input.path.projectRef as string, input.query)) }),
});

export const planFinishBy = model({
  name: 'plan.finishBy', summary: 'What it would take for one project to finish by a date',
  description: `BR-DEADLINEFIT as OWN-D145 rewrote it. \`date\` is required: no deadline of the project is read. Three answers, each enough on its own: \`morePeople\` (full-time people, allocation x capacity, on average over the days up to the date; the same as total allocation; \`withinLimit\`: the people now on the project can give it without anyone going above 110% in a month; \`overNow\`: those of them who are above 110% already, who can give no more; \`peopleFirstDay\`: the people on the first day counted, the figure of the project page, where \`peopleNow\` is the average up to the date), \`lessScope\` (the days of work left that fit, what goes, and the Scope that leaves) and \`earlierStart\` (the latest start date, with the open dated milestones and the waits moved along as \`projects.update\` moves them). An answer that is not possible has \`possible\` false and a \`reason\`: \`held\` (\`heldBy\` lists the dated milestones and waits that end after the date), \`no_work_left\`, \`no_days\`, \`no_capacity\`, \`counts_from_today\` (the start has come) or \`before_today\`. When the project already finishes by the date \`already\` is true and the answers are null. \`finish\` is null beyond the planning horizon. It writes nothing and chooses nobody and no task. An event, a closed project and one with no schedule are 422 \`project.finish_by_unavailable\`; unknown, deleted or hidden projects are 404.${MODEL_NOTE}`,
  input: { path: projectRefPath, query: z.strictObject({ date: PlanDate, ...shared }) }, output: FinishByView,
  rest: { method: 'GET', path: '/plan/projects/{projectRef}/finish-by', successStatus: 200 },
  rateLimit: 'heavy',
  problemStatuses: [404, 422],
  examples: example({
    projectId: PROJECT_ID, projectVersion: 1, date: '2027-02-26', finish: '2027-03-03', already: false, startDate: '2027-02-01', anchor: '2027-02-17', remainingDays: 6, sizeDays: 10, sizeSource: 'entered', heldBy: [],
    morePeople: { possible: true, peopleNow: 0.56, peopleNeeded: 0.75, allocationNow: 70, allocationNeeded: 93.8, withinLimit: true, finish: '2027-02-26', peopleFirstDay: 0.56, overNow: [] },
    lessScope: { possible: true, remainingDays: 4.48, cutDays: 1.52, sizeDays: 8.48, finish: '2027-02-26' }, earlierStart: { possible: false, reason: 'counts_from_today' },
  }),
  handler: async (ctx, input) => ({ ...(await ctx.services.plan.finishBy(read(ctx), input.path.projectRef as string, input.query)) }),
});

export const planGoals = model({
  name: 'plan.goals', summary: 'Goals with their projects',
  description: `Each goal with its in-plan projects in plan order, their schedules, the summed size, the number at risk and the next milestone; projects with no goal are under \`noGoal\` (API 4.14). Filters: \`person\`, \`group\`, \`lifecycle\`, \`q\`.${MODEL_NOTE}`,
  input: { query: z.strictObject({ person: filterList.optional(), group: filterList.optional(), lifecycle: filterList.optional(), q: text.optional(), ...fields, ...shared }) }, output: GoalsView,
  rest: { method: 'GET', path: '/plan/goals', successStatus: 200 },
  examples: example({ goals: [], noGoal: { projectCount: 0, projects: [] } }),
  handler: async (ctx, input) => ({ ...(await ctx.services.plan.goals(read(ctx), input.query)) }),
});

export const planProjects = model({
  name: 'plan.projects', summary: 'The projects table in plan order',
  description: `One row per in-plan project in BR-ORDER with group heading flags, the entered size and dates, the calculated \`schedule\` (API-186), people, counts and the next milestone (API-180). Closed projects are in \`projects.list\`.${MODEL_NOTE}`,
  input: { query: z.strictObject({ ...range, ...FILTERS, ...fields, ...shared }) }, output: PlanProjectsView,
  rest: { method: 'GET', path: '/plan/projects', successStatus: 200 },
  examples: example([]),
  handler: async (ctx, input) => ({ ...(await ctx.services.plan.projects(read(ctx), input.query)) }),
});

export const planProject = model({
  name: 'plan.project', summary: 'The computed view of one project',
  description: `The project with its schedule, people (availability and load period), milestones with their tasks and \`taskEnd\` (the working day the tasks that lead to the milestone finish at the project's rate, milestone by milestone in number order, done tasks left out; null when it cannot be placed; OWN-D62) and \`plannedDate\` (the forecast a milestone with \`date\` null is read at: \`taskEnd\`, and a date too when its tasks are all done or it has none, as in \`plan.sizing\`; OWN-D95), deadlines, tasks, dependencies, dated items and schedule notes. A readable project that is not in the plan is answered, never 404 (API 4.14).${MODEL_NOTE}`,
  input: { path: projectRefPath, query: z.strictObject({ ...fields, ...shared }) }, output: PlanProjectView,
  rest: { method: 'GET', path: '/plan/projects/{projectRef}', successStatus: 200 }, problemStatuses: [404, 422],
  examples: example({ project: { id: PROJECT_ID, version: 1, key: 'alpha-upgrade', title: 'Alpha Upgrade' }, schedule: SCHEDULE, people: [], milestones: [], deadlines: [], tasks: [], dependencies: [], datedItems: [], scheduleNotes: [] }),
  handler: async (ctx, input) => ({ ...(await ctx.services.plan.project(read(ctx), input.path.projectRef as string, input.query)) }),
});

export const planPerson = model({
  name: 'plan.person', summary: 'The person page: availability, assignments and load',
  description: `\`include\` (any of capacity, assignments, load; default all) and \`from\`, \`to\` (default the plan window, as in \`plan.load\`) shape the page. Assignments, milestones and dependencies of hidden projects are omitted; their allocation still counts in \`load\`.${MODEL_NOTE}`,
  input: { path: z.strictObject({ personId: PerId }), query: z.strictObject({ include: z.string().max(100).optional(), ...range, ...variant, ...fields, ...shared }) }, output: PlanPersonView,
  rest: { method: 'GET', path: '/plan/people/{personId}', successStatus: 200 }, problemStatuses: [404, 422],
  examples: example({ person: { id: PERSON_ID, version: 1, name: 'Avery' } }),
  handler: async (ctx, input) => ({ ...(await ctx.services.plan.person(read(ctx), input.path.personId as string, input.query)) }),
});

export const PLAN_OPERATIONS: readonly OperationDef[] = [planSummary, planRoadmap, planLoad, planQuarters, planDependencyTracker, planEvents, planScheduleNotes, planHealth, planSizing, planFinishBy, planGoals, planProjects, planProject, planPerson];
