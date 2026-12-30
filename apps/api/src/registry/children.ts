// P4a: the milestones and tasks operations (API section 3.5). Every write is a change set through the services; the
// handlers shape input and output only. MCP bindings arrive with P12 (`mcp: null`). Role, scope and group are recorded
// and unused in Releases 1-3 (REL-118); the G06 operations record the ownership rule and the allow-list of API-022 and
// API-163 so that R4-ACCOUNTS can enforce them. Assignments, dependencies and external references are P4b.
import { z } from 'zod';
import {
  DeadlineType, ExternalRef, MilId, MilestoneKind, MilestoneStatus, MilestoneView, PlanDate, TaskStatus, TaskView, TskId, milestoneCreateShape, milestonePatchShape, taskCreateShape, taskPatchShape,
} from '@pp/schema';
import { defineOperation } from './types.ts';
import type { OpContext, OperationDef, OperationInput } from './types.ts';
import type { ListSpec } from '../http/list.ts';
import type { ProjectContext } from '../services/projects/projects.ts';
import { MILESTONE_STATUS_KEYS } from '../services/children/milestones.ts';
import { TASK_STATUS_KEYS } from '../services/children/tasks.ts';
import { Bool, Reason, base, ifMatch, problem, withoutReason, write, wireExample } from './reference.ts';

const ref = (ctx: OpContext): ProjectContext => ({
  access: ctx.access, actor: ctx.actor, channel: ctx.channel, requestId: ctx.requestId, today: ctx.today, audience: ctx.audience, ...(ctx.session ? { session: ctx.session } : {}),
});

const PROJECT_ID = 'prj_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const MILESTONE_ID = 'mil_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const TASK_ID = 'tsk_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const CHANGE_SET_ID = 'chg_01JD5K8Q2M7R4T9W3XAB6C0DEF';
const projectRefPath = z.strictObject({ projectRef: z.string().min(1).max(128) });
const milestonePath = z.strictObject({ milestoneId: MilId });
const taskPath = z.strictObject({ taskId: TskId });
const Audience = z.enum(['internal', 'presentation']).optional();

const milestoneExample = {
  id: MILESTONE_ID, ...wireExample, projectId: PROJECT_ID, kind: 'milestone', number: 1, name: 'Test environment upgraded', doneWhen: 'QA runs release 12 and the smoke tests pass', date: '2027-02-19',
  dateNote: null, deadlineType: null, status: 'upcoming', externalRefs: [],
};
const taskExample = {
  id: TASK_ID, ...wireExample, projectId: PROJECT_ID, name: 'Upgrade QA', description: 'QA runs release 12', effortDays: 3.5, milestoneId: MILESTONE_ID, status: 'not-started', actualFinish: null,
  externalRefs: [], sortOrder: 1,
};
const staleVersion = (path: string, what: string) => ({ name: 'stale version', status: 409, response: problem('version_conflict', 409, 'Version conflict', `The ${what} changed since you read it.`, path) });
const missingIfMatch = (path: string) => ({ name: 'if-match missing', status: 428, response: problem('precondition_required', 428, 'Precondition required', 'The If-Match header is required.', path) });
const invalid = (path: string, code: string, field: string, message = 'Invalid value.') => ({ name: 'invalid', status: 422, response: problem('validation', 422, 'Validation failed', 'The request has 1 error.', path, [{ source: 'body', path: field, code, message }]) });
const WARNING = (code: string, message: string, entity: string, id: string) => ({ code, severity: 'warning' as const, message, entity, entityId: id, projectId: PROJECT_ID });

// ---- milestones -------------------------------------------------------------------------------------------------

const milestoneFilters: ListSpec['filters'] = {
  kind: { type: 'string', values: MilestoneKind.options },
  status: { type: 'string', values: MilestoneStatus.options },
  deadlineType: { type: 'string', values: DeadlineType.options },
  date: { type: 'plandate' },
};
const milestonesListSpec: ListSpec = { sortable: ['date', 'number', 'name'], defaultSort: 'date,number', filters: milestoneFilters, textFields: ['name', 'doneWhen'] };
const milestonesQuerySpec: ListSpec = {
  ...milestonesListSpec,
  filters: { ...milestoneFilters, projectId: { type: 'string' }, number: { type: 'number' }, externalRef: { type: 'string' }, externalSystem: { type: 'string' }, hasExternalRef: { type: 'boolean' } },
};
const milestoneBase = (read: boolean, actions: ('create' | 'update' | 'delete')[] = []) => base({ area: 'milestones', read, entities: ['milestones'], actions });
const g06 = (area: 'milestones' | 'tasks', actions: ('create' | 'update' | 'delete')[]) => base({ area, read: false, group: 'G06', role: 'contributor', scopes: ['status', 'plan:write'], entities: [area], actions });

const createBody = milestoneCreateShape.omit({ projectId: true }).extend({ reason: Reason });
const patchBody = milestonePatchShape.extend({ reason: Reason });

export const milestonesList: OperationDef = defineOperation({
  ...milestoneBase(true),
  name: 'milestones.list',
  summary: 'List the milestones of a project',
  description: 'Milestones and deadlines of one project, by `date` (undated last) then `number`; or by `number` or `name`. `number` is the milestone\'s place in the project\'s order (OWN-D85: 1 to N, whatever the dates), so the default order by date may read 2, 1, 3; sort by `number` for the order. Filters `kind`, `status`, `deadlineType`, `date` (with `.gte` and `.lte`); `q` searches the name and the completion criterion.',
  input: { path: projectRefPath, query: z.strictObject({ audience: Audience }) },
  output: z.array(MilestoneView),
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/projects/{projectRef}/milestones', successStatus: 200 },
  list: milestonesListSpec,
  examples: [{ name: 'milestones', request: { path: { projectRef: 'alpha-upgrade' } }, response: { data: [milestoneExample], page: { limit: 50, nextCursor: null, hasMore: false } } }],
  problemStatuses: [404],
  handler: async (ctx, input) => {
    const out = await ctx.services.milestones.list(ref(ctx), String(input.path.projectRef), { list: input.list as NonNullable<OperationInput['list']>, spec: milestonesListSpec });
    return { data: out.rows, page: out.page, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

export const milestonesQuery: OperationDef = defineOperation({
  ...milestoneBase(true),
  name: 'milestones.query',
  summary: 'Query milestones across projects',
  description: 'The filters of `milestones.list` plus `projectId`, `number` (with `projectId`), `externalRef`, `externalSystem` and `hasExternalRef`. `kind` defaults to `milestone`: a deadline is returned only when `kind` asks for it.',
  input: { query: z.strictObject({ audience: Audience }) },
  output: z.array(MilestoneView),
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/milestones', successStatus: 200 },
  list: milestonesQuerySpec,
  examples: [{ name: 'upcoming', response: { data: [milestoneExample], page: { limit: 50, nextCursor: null, hasMore: false } } }],
  handler: async (ctx, input) => {
    const out = await ctx.services.milestones.query(ref(ctx), { list: input.list as NonNullable<OperationInput['list']>, spec: milestonesQuerySpec });
    return { data: out.rows, page: out.page, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

export const milestonesGet: OperationDef = defineOperation({
  ...milestoneBase(true),
  name: 'milestones.get',
  summary: 'Read one milestone',
  description: 'The milestone or deadline with its version.',
  input: { path: milestonePath, query: z.strictObject({ audience: Audience }) },
  output: MilestoneView,
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/milestones/{milestoneId}', successStatus: 200 },
  examples: [
    { name: 'milestone', request: { path: { milestoneId: MILESTONE_ID } }, response: { data: milestoneExample } },
    { name: 'unknown', status: 404, response: problem('not_found', 404, 'Not found', 'No such resource.', `/api/v1/milestones/${MILESTONE_ID}`) },
  ],
  problemStatuses: [404],
  handler: async (ctx, input) => {
    const out = await ctx.services.milestones.get(ref(ctx), String(input.path.milestoneId));
    return { data: out.view, etag: out.etag, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

export const milestonesCreate: OperationDef = defineOperation({
  ...milestoneBase(false, ['create']),
  name: 'milestones.create',
  summary: 'Add a milestone or deadline',
  description:
    '`name` is required; `kind` defaults to `milestone`. A milestone goes to the end of the project\'s order, or in at `number` when it is sent (a whole number from 1 to the number of milestones plus 1, else 422): the ones from there on move by one, are written in the same change set and are listed in `meta.sideEffects` (OWN-D85). The project version rises. It needs a `date` on an event project; an undated milestone on a work project is valid: it is calculated from its tasks (OWN-D80). A deadline takes no number; a deadline needs a `date` and may carry a `deadlineType`.',
  input: { path: projectRefPath, body: createBody },
  output: MilestoneView,
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'POST', path: '/projects/{projectRef}/milestones', successStatus: 201 },
  examples: [
    { name: 'create', request: { path: { projectRef: 'alpha-upgrade' }, body: { name: 'Test environment upgraded', date: '2027-02-19' } }, response: { data: milestoneExample, warnings: [], changeSetId: CHANGE_SET_ID } },
    { name: 'deadline without a type', request: { path: { projectRef: 'alpha-upgrade' }, body: { kind: 'deadline', name: 'Vendor support ends', date: '2027-03-31' } }, response: { data: { ...milestoneExample, kind: 'deadline', number: null, name: 'Vendor support ends' }, warnings: [WARNING('milestone.deadline_type_missing', 'The deadline has no type.', 'milestones', MILESTONE_ID)], changeSetId: CHANGE_SET_ID } },
    invalid('/api/v1/projects/alpha-upgrade/milestones', 'too_big', '/operations/0/data/number', 'Enter a whole number from 1 to 3.'),
  ],
  problemStatuses: [404, 422],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    const w = await ctx.services.milestones.create(ref(ctx), String(input.path.projectRef), data, reason);
    return write(w, { location: `/api/v1/milestones/${String(w.view.id)}` });
  },
});

export const milestonesUpdate: OperationDef = defineOperation({
  ...g06('milestones', ['update']),
  name: 'milestones.update',
  summary: 'Change a milestone',
  description:
    'Patches the milestone. `projectId` and `kind` never change (422 `immutable_field`). `number` reorders (OWN-D85): a whole number from 1 to N, the number of milestones of the project (anything else is 422, "Enter a whole number from 1 to N."). The milestone goes in at that number and the ones between move by one toward the place it left, in the same change set (one undo); each is in `meta.sideEffects` and gets a new version, so an edit based on its old version is 409. The version check of this request is for this milestone only. In `changes.apply` every `number` sent is the one after the whole change set; the same one twice is 422 `milestone.number_duplicate`. No date moves, but planned dates and task end dates are worked out in number order and may. A milestone has no owner, no actual date and no date confirmation (OWN-D37): sending `ownerId`, `actualDate`, `dateConfirmed` or `needsMoreResourcing` is 422. A deadline\'s `date` changes only here. On a work project a milestone\'s `date` null makes it calculated: it reads at its planned date, a forecast that moves with the End date (OWN-D95, `plannedDate` of `plan.project` and `plan.sizing`); a date pins it. `status` done with no date sets the date to its planned date, else today, and the date of a done milestone cannot be cleared (422 `milestone.date_required`). With a token, a `reason` is needed unless only `status` and `externalRefs` are sent (API-162, API-163).',
  input: { path: milestonePath, body: patchBody },
  output: MilestoneView,
  concurrency: 'if_match',
  audience: 'redacts',
  rest: { method: 'PATCH', path: '/milestones/{milestoneId}', successStatus: 200 },
  examples: [
    { name: 'redate', request: { path: { milestoneId: MILESTONE_ID }, body: { date: '2027-02-26', reason: 'Vendor moved the release.' } }, response: { data: { ...milestoneExample, version: 2, date: '2027-02-26' }, warnings: [], changeSetId: CHANGE_SET_ID } },
    staleVersion(`/api/v1/milestones/${MILESTONE_ID}`, 'milestone'),
    missingIfMatch(`/api/v1/milestones/${MILESTONE_ID}`),
    invalid(`/api/v1/milestones/${MILESTONE_ID}`, 'immutable_field', '/kind'),
  ],
  // OWN-D37: the contributor rule rested on the milestone's owner; with none, a contributor may not change a milestone until the owner decides otherwise (least privilege)
  authz: { ...g06('milestones', ['update']).authz, minRole: 'planner', fieldAllowList: [...MILESTONE_STATUS_KEYS] },
  problemStatuses: [403, 404, 409, 422, 428],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    return write(await ctx.services.milestones.update(ref(ctx), String(input.path.milestoneId), data, ifMatch(ctx), reason));
  },
});

const statusBody = z.strictObject({ status: MilestoneStatus, upsertExternalRefs: z.array(ExternalRef.partial({ url: true, note: true })).max(20).optional(), reason: Reason });
export const milestonesSetStatus: OperationDef = defineOperation({
  ...g06('milestones', ['update']),
  name: 'milestones.setStatus',
  summary: 'Set the status of a milestone',
  description:
    'A deadline is `done` when met. Marking a milestone of a work project done sets its `date` to its planned (calculated) date, or today when it has neither (OWN-D80, changed 2026-12-22; listed in `meta.sideEffects`); a date it has is kept, and moving it back to `upcoming` leaves the date. A done milestone still holds the project\'s End date at its `date`. The status group needs no `reason`: with none, the service writes "Milestone <name> marked done". A request for the status the milestone holds is a no-op (`changeSetId` null). `upsertExternalRefs` updates or appends references in the same write.',
  input: { path: milestonePath, body: statusBody },
  output: MilestoneView,
  concurrency: 'if_match',
  audience: 'redacts',
  planWrite: false,
  rest: { method: 'POST', path: '/milestones/{milestoneId}/status', successStatus: 200 },
  examples: [
    { name: 'done', request: { path: { milestoneId: MILESTONE_ID }, body: { status: 'done' } }, response: { data: { ...milestoneExample, version: 2, status: 'done' }, warnings: [], changeSetId: CHANGE_SET_ID } },
    staleVersion(`/api/v1/milestones/${MILESTONE_ID}/status`, 'milestone'),
  ],
  authz: { ...g06('milestones', ['update']).authz, minRole: 'planner' }, // OWN-D37: see milestones.update
  problemStatuses: [403, 404, 409, 422, 428],
  handler: async (ctx, input) => {
    const out = await ctx.services.milestones.setStatus(ref(ctx), String(input.path.milestoneId), input.body as never, ifMatch(ctx));
    return write(out, out.meta ? { meta: out.meta } : {});
  },
});

export const milestonesDelete: OperationDef = defineOperation({
  ...milestoneBase(false, ['delete']),
  name: 'milestones.delete',
  summary: 'Delete a milestone',
  description:
    'A hard delete; the audit record keeps the prior document. While tasks or dependencies reference the milestone it is refused: 422 `validation`, `errors[0].code = milestone.delete_referenced`, `params` `{taskCount, dependencyCount}`. With `detach=true` the references are set to null in the same change set and listed in `meta.sideEffects`. The milestones after it move up by one so that the numbers stay 1 to N (in `meta.sideEffects`). A token needs a `reason` (query parameter).',
  input: { path: milestonePath, query: z.strictObject({ detach: Bool.optional(), reason: Reason }) },
  output: z.strictObject({ id: MilId, deleted: z.literal(true) }),
  concurrency: 'if_match',
  rest: { method: 'DELETE', path: '/milestones/{milestoneId}', successStatus: 200 },
  examples: [
    { name: 'deleted', request: { path: { milestoneId: MILESTONE_ID }, query: { detach: 'true', reason: 'Dropped from scope.' } }, response: { data: { id: MILESTONE_ID, deleted: true }, warnings: [], changeSetId: CHANGE_SET_ID, meta: { sideEffects: [{ entity: 'tasks', id: TASK_ID, field: 'milestoneId', before: MILESTONE_ID, after: null }] } } },
    { name: 'still referenced', status: 422, response: problem('validation', 422, 'Validation failed', 'The request has 1 error.', `/api/v1/milestones/${MILESTONE_ID}`, [{ source: 'body', path: '/operations/0', code: 'milestone.delete_referenced', message: 'Milestone is still referenced.', params: { taskCount: 2, dependencyCount: 0 } }]) },
    staleVersion(`/api/v1/milestones/${MILESTONE_ID}`, 'milestone'),
  ],
  problemStatuses: [404, 409, 422, 428],
  handler: async (ctx, input) => {
    const out = await ctx.services.milestones.delete(ref(ctx), String(input.path.milestoneId), { ifMatch: ifMatch(ctx), detach: input.query.detach === 'true', reason: input.query.reason as string | undefined });
    return { data: { id: out.view.id, deleted: true }, changeSetId: out.changeSetId, warnings: out.warnings, ...(out.sideEffects.length > 0 ? { meta: { sideEffects: out.sideEffects } } : {}) };
  },
});

// ---- tasks ------------------------------------------------------------------------------------------------------

const taskFilters: ListSpec['filters'] = { status: { type: 'string', values: TaskStatus.options }, milestoneId: { type: 'string' } };
const tasksListSpec: ListSpec = { sortable: ['sortOrder', 'name'], defaultSort: 'sortOrder', filters: taskFilters, textFields: ['name', 'description'] };
const tasksQuerySpec: ListSpec = {
  ...tasksListSpec,
  filters: { ...taskFilters, projectId: { type: 'string' }, milestoneNumber: { type: 'number' }, externalRef: { type: 'string' }, externalSystem: { type: 'string' }, hasExternalRef: { type: 'boolean' } },
};
const taskBase = (read: boolean, actions: ('create' | 'update' | 'delete')[] = []) => base({ area: 'tasks', read, entities: ['tasks'], actions });

export const tasksList: OperationDef = defineOperation({
  ...taskBase(true),
  name: 'tasks.list',
  summary: 'List the tasks of a project',
  description: 'In the project\'s own order (`sortOrder`, default) or by `name`. Filters `status` and `milestoneId` (`none` is the tasks that lead to no milestone); `q` searches the name and the description. A task has no owner and no dates, so there is no such filter.',
  input: { path: projectRefPath, query: z.strictObject({ audience: Audience }) },
  output: z.array(TaskView),
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/projects/{projectRef}/tasks', successStatus: 200 },
  list: tasksListSpec,
  examples: [{ name: 'tasks', request: { path: { projectRef: 'alpha-upgrade' } }, response: { data: [taskExample], page: { limit: 50, nextCursor: null, hasMore: false } } }],
  problemStatuses: [404],
  handler: async (ctx, input) => {
    const out = await ctx.services.tasks.list(ref(ctx), String(input.path.projectRef), { list: input.list as NonNullable<OperationInput['list']>, spec: tasksListSpec });
    return { data: out.rows, page: out.page, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

export const tasksQuery: OperationDef = defineOperation({
  ...taskBase(true),
  name: 'tasks.query',
  summary: 'Query tasks across projects',
  description: 'The filters of `tasks.list` plus `projectId`, `milestoneNumber` (with `projectId`), `externalRef`, `externalSystem` and `hasExternalRef`. `?projectId=...&status=not-started,under-way` is a project\'s open work.',
  input: { query: z.strictObject({ audience: Audience }) },
  output: z.array(TaskView),
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/tasks', successStatus: 200 },
  list: tasksQuerySpec,
  examples: [{ name: 'open work', response: { data: [taskExample], page: { limit: 50, nextCursor: null, hasMore: false } } }],
  handler: async (ctx, input) => {
    const out = await ctx.services.tasks.query(ref(ctx), { list: input.list as NonNullable<OperationInput['list']>, spec: tasksQuerySpec });
    return { data: out.rows, page: out.page, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

export const tasksGet: OperationDef = defineOperation({
  ...taskBase(true),
  name: 'tasks.get',
  summary: 'Read one task',
  description: 'The task with its version.',
  input: { path: taskPath, query: z.strictObject({ audience: Audience }) },
  output: TaskView,
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'GET', path: '/tasks/{taskId}', successStatus: 200 },
  examples: [
    { name: 'task', request: { path: { taskId: TASK_ID } }, response: { data: taskExample } },
    { name: 'unknown', status: 404, response: problem('not_found', 404, 'Not found', 'No such resource.', `/api/v1/tasks/${TASK_ID}`) },
  ],
  problemStatuses: [404],
  handler: async (ctx, input) => {
    const out = await ctx.services.tasks.get(ref(ctx), String(input.path.taskId));
    return { data: out.view, etag: out.etag, ...(out.meta ? { meta: out.meta } : {}) };
  },
});

export const tasksCreate: OperationDef = defineOperation({
  ...taskBase(false, ['create']),
  name: 'tasks.create',
  summary: 'Add a task',
  description:
    '`name` is required. `effortDays` is days of work (one person, one full day at 100 %), 0 to 1000 with at most 3 decimals; empty or null is stored as null (the task counts 0 days and warns `task.unsized`). `milestoneId` must be a milestone of this project (not a deadline). `sortOrder` defaults to the end. A task on an event project is 422 `task.on_event_project`. A task has no owner, no dates and no `datesPinned`.',
  input: { path: projectRefPath, body: taskCreateShape.omit({ projectId: true }).extend({ reason: Reason }) },
  output: TaskView,
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'POST', path: '/projects/{projectRef}/tasks', successStatus: 201 },
  examples: [
    { name: 'create', request: { path: { projectRef: 'alpha-upgrade' }, body: { name: 'Upgrade QA', effortDays: 3.5, milestoneId: MILESTONE_ID } }, response: { data: taskExample, warnings: [], changeSetId: CHANGE_SET_ID } },
    { name: 'unsized', request: { path: { projectRef: 'alpha-upgrade' }, body: { name: 'Plan the cut-over' } }, response: { data: { ...taskExample, name: 'Plan the cut-over', effortDays: null, milestoneId: null }, warnings: [WARNING('task.unsized', 'The task has no days; it counts 0 days.', 'tasks', TASK_ID)], changeSetId: CHANGE_SET_ID } },
    invalid('/api/v1/projects/alpha-upgrade/tasks', 'task.effort_invalid', '/operations/0/data/effortDays'),
  ],
  problemStatuses: [404, 422],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    const w = await ctx.services.tasks.create(ref(ctx), String(input.path.projectRef), data, reason);
    return write(w, { location: `/api/v1/tasks/${String(w.view.id)}` });
  },
});

export const tasksUpdate: OperationDef = defineOperation({
  ...g06('tasks', ['update']),
  name: 'tasks.update',
  summary: 'Change a task',
  description:
    'Patches the task. `projectId` never changes. `actualFinish` is written only when sent and needs status `done`: moving to `done` without it records no date, but for the last open task of a project in the plan, which gets today; leaving `done` clears it. With a token, a `reason` is needed unless only `status`, `actualFinish` and `externalRefs` are sent: `effortDays` without one is 422 `reason_required` and writes nothing (API-162, API-163).',
  input: { path: taskPath, body: taskPatchShape.omit({ sortOrder: true }).extend({ reason: Reason }) },
  output: TaskView,
  concurrency: 'if_match',
  audience: 'redacts',
  rest: { method: 'PATCH', path: '/tasks/{taskId}', successStatus: 200 },
  examples: [
    { name: 'resize', request: { path: { taskId: TASK_ID }, body: { effortDays: 5, reason: 'Re-estimated after the spike.' } }, response: { data: { ...taskExample, version: 2, effortDays: 5 }, warnings: [], changeSetId: CHANGE_SET_ID } },
    staleVersion(`/api/v1/tasks/${TASK_ID}`, 'task'),
    missingIfMatch(`/api/v1/tasks/${TASK_ID}`),
    invalid(`/api/v1/tasks/${TASK_ID}`, 'task.milestone_missing', '/operations/0/data/milestoneId'),
  ],
  authz: { ...g06('tasks', ['update']).authz, ownership: 'task_project_member', fieldAllowList: [...TASK_STATUS_KEYS] },
  problemStatuses: [403, 404, 409, 422, 428],
  handler: async (ctx, input) => {
    const { data, reason } = withoutReason(input.body);
    return write(await ctx.services.tasks.update(ref(ctx), String(input.path.taskId), data, ifMatch(ctx), reason));
  },
});

export const tasksSetStatus: OperationDef = defineOperation({
  ...g06('tasks', ['update']),
  name: 'tasks.setStatus',
  summary: 'Set the status of a task',
  description:
    'Moving to `done` records `actualFinish` when it is sent and no date when it is not, but for the last open task of a project in the plan, which gets today; moving to any other status clears it. A date after today is 422 `task.actual_finish_future`. The status group needs no `reason`: with none, the service writes "Task <name> marked done". A request for the status the task holds is a no-op (`changeSetId` null). `upsertExternalRefs` updates or appends references in the same write.',
  input: { path: taskPath, body: z.strictObject({ status: TaskStatus, actualFinish: PlanDate.optional(), upsertExternalRefs: z.array(ExternalRef.partial({ url: true, note: true })).max(20).optional(), reason: Reason }) },
  output: TaskView,
  concurrency: 'if_match',
  audience: 'redacts',
  planWrite: false,
  rest: { method: 'POST', path: '/tasks/{taskId}/status', successStatus: 200 },
  examples: [
    { name: 'done', request: { path: { taskId: TASK_ID }, body: { status: 'done' } }, response: { data: { ...taskExample, version: 2, status: 'done' }, warnings: [], changeSetId: CHANGE_SET_ID } },
    { name: 'done on a day', request: { path: { taskId: TASK_ID }, body: { status: 'done', actualFinish: '2026-12-03' } }, response: { data: { ...taskExample, version: 2, status: 'done', actualFinish: '2026-12-03' }, warnings: [], changeSetId: CHANGE_SET_ID } },
    staleVersion(`/api/v1/tasks/${TASK_ID}/status`, 'task'),
    invalid(`/api/v1/tasks/${TASK_ID}/status`, 'task.actual_finish_future', '/operations/0/data/actualFinish'),
  ],
  authz: { ...g06('tasks', ['update']).authz, ownership: 'task_project_member' },
  problemStatuses: [403, 404, 409, 422, 428],
  handler: async (ctx, input) => {
    const out = await ctx.services.tasks.setStatus(ref(ctx), String(input.path.taskId), input.body as never, ifMatch(ctx));
    return write(out, out.meta ? { meta: out.meta } : {});
  },
});

export const tasksReorder: OperationDef = defineOperation({
  ...taskBase(false, ['update']),
  name: 'tasks.reorder',
  summary: 'Reorder the tasks of a project',
  description: '`taskIds` is a permutation of the project\'s tasks. It rewrites `sortOrder` as 1 to n in one change set; only the tasks whose position changes get a new version. Without a version check: the order is read inside the transaction.',
  input: { path: projectRefPath, body: z.strictObject({ taskIds: z.array(TskId).min(1).max(1500), reason: Reason }) },
  output: z.array(TaskView),
  concurrency: 'none',
  audience: 'redacts',
  rest: { method: 'POST', path: '/projects/{projectRef}/tasks/reorder', successStatus: 200 },
  examples: [
    { name: 'reorder', request: { path: { projectRef: 'alpha-upgrade' }, body: { taskIds: [TASK_ID] } }, response: { data: [taskExample], warnings: [], changeSetId: CHANGE_SET_ID } },
    invalid('/api/v1/projects/alpha-upgrade/tasks/reorder', 'invalid_value', '/taskIds'),
  ],
  problemStatuses: [404, 422],
  handler: async (ctx, input) => {
    const out = await ctx.services.tasks.reorder(ref(ctx), String(input.path.projectRef), input.body.taskIds as string[], input.body.reason as string | undefined);
    return { data: out.rows, changeSetId: out.changeSetId, warnings: out.warnings };
  },
});

export const tasksDelete: OperationDef = defineOperation({
  ...taskBase(false, ['delete']),
  name: 'tasks.delete',
  summary: 'Delete a task',
  description: 'A hard delete; the audit record keeps the prior document. Nothing references a task. A token needs a `reason` (query parameter).',
  input: { path: taskPath, query: z.strictObject({ reason: Reason }) },
  output: z.strictObject({ id: TskId, deleted: z.literal(true) }),
  concurrency: 'if_match',
  rest: { method: 'DELETE', path: '/tasks/{taskId}', successStatus: 200 },
  examples: [
    { name: 'deleted', request: { path: { taskId: TASK_ID }, query: { reason: 'Duplicate of another task.' } }, response: { data: { id: TASK_ID, deleted: true }, warnings: [], changeSetId: CHANGE_SET_ID } },
    staleVersion(`/api/v1/tasks/${TASK_ID}`, 'task'),
  ],
  problemStatuses: [404, 409, 428],
  handler: async (ctx, input) => {
    const out = await ctx.services.tasks.delete(ref(ctx), String(input.path.taskId), ifMatch(ctx), input.query.reason as string | undefined);
    return { data: { id: out.view.id, deleted: true }, changeSetId: out.changeSetId, warnings: out.warnings };
  },
});

export const CHILD_OPERATIONS: readonly OperationDef[] = [
  milestonesList, milestonesQuery, milestonesGet, milestonesCreate, milestonesUpdate, milestonesSetStatus, milestonesDelete,
  tasksList, tasksQuery, tasksGet, tasksCreate, tasksUpdate, tasksSetStatus, tasksReorder, tasksDelete,
];
